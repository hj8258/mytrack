import { IDBFactory } from 'fake-indexeddb';
import 'fake-indexeddb/auto';
import { describe, expect, it, vi } from 'vitest';
import { AppStore, parseBackup } from '../app/store';
import type { BackupFile, CheckOff, Task } from '../domain/model';
import { IndexedDbRepository } from './indexeddb';

const flush = () => new Promise((r) => setTimeout(r, 20));
const TODAY = '2026-12-20';

const pill: Task = {
  id: 'pill', name: 'Pill', categoryId: 'health', color: '#f00', schedule: { kind: 'daily' }, slots: ['Morning', 'Evening'],
  startDate: '2026-12-01', pauses: [], createdAt: 1, updatedAt: 1,
};
const run: Task = { ...pill, id: 'run', name: 'Run', schedule: { kind: 'perWeek', times: 3 }, slots: [''] };
const check = (id: string, taskId: string, date: string, slot = 0): CheckOff =>
  ({ id, taskId, date, slot, at: 1, createdAt: 1, updatedAt: 1 });
const v1: BackupFile = {
  app: 'MyTrack', schemaVersion: 1, exportedAt: '2026-12-20T00:00:00Z',
  tasks: [pill, run],
  categories: [{ id: 'health', name: 'Health', order: 0, createdAt: 1, updatedAt: 1 }],
  checkOffs: [check('r1', 'pill', TODAY, 0), check('r2', 'run', TODAY), check('r3', 'run', TODAY)],
  settings: { id: 'settings', firstUseAt: 1, backupReminderDays: 7, updatedAt: 1 },
};
const upgradedIds = ['pill|2026-12-20|0', 'r2', 'r3'];

/** Creates a database exactly as app versions up to 0.3.0 did. */
function openV1(factory: IDBFactory, data?: BackupFile): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const open = factory.open('mytrack', 1);
    open.onupgradeneeded = () => {
      for (const s of ['tasks', 'categories', 'checkOffs', 'settings']) {
        const os = open.result.createObjectStore(s, { keyPath: 'id' });
        if (s === 'checkOffs') os.createIndex('byTask', 'taskId');
      }
    };
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      if (!data) return resolve(db);
      const tx = db.transaction(['tasks', 'categories', 'checkOffs', 'settings'], 'readwrite');
      data.tasks.forEach((r) => tx.objectStore('tasks').put(r));
      data.categories.forEach((r) => tx.objectStore('categories').put(r));
      data.checkOffs.forEach((r) => tx.objectStore('checkOffs').put(r));
      tx.objectStore('settings').put(data.settings);
      tx.oncomplete = () => resolve(db);
    };
  });
}
async function start(factory: IDBFactory) {
  const repo = new IndexedDbRepository({}, factory);
  const store = new AppStore(repo);
  await store.init();
  return { repo, store };
}

describe('upgrade of a version 1 database', () => {
  it('keeps all data, assigns new IDs and stores an importable safety copy', async () => {
    const factory = new IDBFactory();
    (await openV1(factory, v1)).close();
    const { store } = await start(factory);
    expect(store.state.tasks).toEqual(v1.tasks);
    expect(store.state.categories).toEqual(v1.categories);
    expect(store.state.settings).toEqual(v1.settings);
    expect(store.state.checkOffs.map((c) => c.id).sort()).toEqual(upgradedIds);

    const [copy] = await store.safetyCopies();
    expect(copy).toMatchObject({ schemaVersion: 1, tasks: v1.tasks, checkOffs: v1.checkOffs });
    expect(typeof parseBackup(JSON.parse(JSON.stringify(copy)))).toBe('object');

    const again = await start(factory);
    expect(again.store.state.checkOffs).toHaveLength(3);
  });

  it('makes no safety copy on a new device', async () => {
    const { store } = await start(new IDBFactory());
    expect(await store.safetyCopies()).toEqual([]);
    expect(store.state.categories.map((c) => c.name)).toEqual(['Health']);
  });

  it('leaves version 1 data untouched if the upgrade fails', async () => {
    const factory = new IDBFactory();
    (await openV1(factory, v1)).close();
    const upgrade = await import('../domain/upgrade');
    const spy = vi.spyOn(upgrade, 'upgradeCheckOffs').mockImplementation(() => { throw new Error('boom'); });
    await expect(start(factory)).rejects.toBeTruthy();
    spy.mockRestore();
    const db = await openV1(factory);
    expect(db.version).toBe(1);
    db.close();
    expect((await start(factory)).store.state.checkOffs).toHaveLength(3);
  });

  it('waits for an old open window, then continues', async () => {
    const factory = new IDBFactory();
    const old = await openV1(factory, v1);
    const onBlocked = vi.fn(() => old.close());
    const store = new AppStore(new IndexedDbRepository({ onBlocked }, factory));
    await store.init();
    expect(onBlocked).toHaveBeenCalledOnce();
    expect(store.state.tasks).toHaveLength(2);
  });

  it('gives way to a newer version', async () => {
    const factory = new IDBFactory();
    const onSuperseded = vi.fn();
    await new IndexedDbRepository({ onSuperseded }, factory).loadAll();
    await new Promise((resolve) => { factory.open('mytrack', 99).onsuccess = resolve; });
    expect(onSuperseded).toHaveBeenCalledOnce();
  });
});

describe('deletion markers', () => {
  it('hides deleted records but keeps them stored, and reuses the record when ticked again', async () => {
    const factory = new IDBFactory();
    (await openV1(factory, v1)).close();
    const { repo, store } = await start(factory);

    store.toggleSlot('pill', TODAY, 0);
    await flush();
    let stored = (await repo.loadAll()).checkOffs;
    expect(store.state.checkOffs).toHaveLength(2);
    expect(stored).toHaveLength(3);
    expect(stored.find((c) => c.id === upgradedIds[0])?.deletedAt).toBeGreaterThan(0);

    store.toggleSlot('pill', TODAY, 0);
    await flush();
    stored = (await repo.loadAll()).checkOffs;
    expect(stored).toHaveLength(3);
    expect(stored.every((c) => !c.deletedAt)).toBe(true);

    store.deleteTask('run', true, TODAY);
    store.addFlexCheck('run', TODAY); // task is gone: ignored
    await flush();
    const reloaded = await start(factory);
    expect(reloaded.store.state.tasks.map((t) => t.id)).toEqual(['pill']);
    expect(reloaded.store.state.checkOffs.map((c) => c.taskId)).toEqual(['pill']);
    expect((await repo.loadAll()).tasks).toHaveLength(2);
    expect(reloaded.store.exportBackup()).toMatchObject({ schemaVersion: 2, tasks: [{ id: 'pill' }] });
  });

  it('restores a version 1 backup and marks everything else as deleted', async () => {
    const { repo, store } = await start(new IDBFactory());
    const extra = store.saveTask({ ...pill, id: undefined, name: 'Extra' });
    store.toggleSlot(extra.id, TODAY, 0);
    const parsed = parseBackup(JSON.parse(JSON.stringify(v1)));
    if (typeof parsed === 'string') throw new Error(parsed);
    expect(parsed.schemaVersion).toBe(2);
    await store.importBackup(parsed);
    expect(store.state.tasks.map((t) => t.id)).toEqual(['pill', 'run']);
    expect(store.state.checkOffs.map((c) => c.id)).toEqual(upgradedIds);
    const all = await repo.loadAll();
    expect(all.tasks.find((t) => t.id === extra.id)?.deletedAt).toBeGreaterThan(0);
    expect(all.checkOffs.filter((c) => c.deletedAt)).toHaveLength(1);
    expect(all.categories.filter((c) => !c.deletedAt)).toHaveLength(1);
  });
});
