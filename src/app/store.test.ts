import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { IndexedDbRepository } from '../storage/indexeddb';
import { AppStore, parseBackup } from './store';

const flush = () => new Promise((r) => setTimeout(r, 20));

describe('store + IndexedDB', () => {
  it('creates defaults, persists changes, and reloads them', async () => {
    const s1 = new AppStore(new IndexedDbRepository());
    await s1.init();
    expect(s1.state.categories.map((c) => c.name)).toEqual(['Health']);
    const t = s1.saveTask({
      name: 'Pill', categoryId: s1.state.categories[0].id, color: '#f00', schedule: { kind: 'daily' },
      slots: ['Morning', 'Evening'], startDate: '2026-12-01',
    });
    s1.toggleSlot(t.id, '2026-12-20', 1);
    s1.toggleSlot(t.id, '2026-12-20', 0);
    s1.toggleSlot(t.id, '2026-12-20', 0); // undo
    s1.pauseTask(t.id, '2026-12-20');
    await flush();

    const s2 = new AppStore(new IndexedDbRepository());
    await s2.init();
    expect(s2.state.tasks).toHaveLength(1);
    expect(s2.state.tasks[0].pauses).toEqual([{ from: '2026-12-20' }]);
    expect(s2.state.checkOffs.map((c) => c.slot)).toEqual([1]);

    s2.resumeTask(t.id, '2026-12-20'); // same-day resume removes the pause
    expect(s2.state.tasks[0].pauses).toEqual([]);

    const backup = JSON.parse(JSON.stringify(s2.exportBackup()));
    const parsed = parseBackup(backup);
    expect(typeof parsed).toBe('object');
    s2.deleteTask(t.id, true, '2026-12-20');
    expect(s2.state.checkOffs).toHaveLength(0);
    await s2.importBackup(parsed as never);
    expect(s2.state.tasks).toHaveLength(1);
    expect(s2.state.checkOffs).toHaveLength(1);
  });

  it('rejects files that are not backups', () => {
    expect(parseBackup({ foo: 1 })).toBe('This is not a MyTrack backup file.');
    expect(parseBackup({ app: 'MyTrack', schemaVersion: 99 })).toMatch(/newer version/);
  });
});
