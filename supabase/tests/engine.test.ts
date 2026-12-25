import type { PGlite } from '@electric-sql/pglite';
import { IDBFactory } from 'fake-indexeddb';
import 'fake-indexeddb/auto';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppStore, parseBackup } from '../../src/app/store';
import { periodScore } from '../../src/domain/scoring';
import { IndexedDbRepository } from '../../src/storage/indexeddb';
import { SyncEngine } from '../../src/sync/engine';
import type { Remote, RemoteRecord } from '../../src/sync/types';
import { USER_A, USER_B, emptyDb, queryAs, startDb } from './local';

// Complete devices (store, IndexedDB, sync engine) talking to the real SQL in a local Postgres.

let db: PGlite;
beforeAll(async () => { db = await startDb(); }, 30_000);
beforeEach(() => emptyDb(db));

const DAY = '2026-12-20';
const flush = () => new Promise((r) => setTimeout(r, 15));

class TestRemote implements Remote {
  online = true;
  loseReplies = 0;
  beforePushReply: (() => Promise<void>) | null = null;
  constructor(public user: string | null) {}
  private check() { if (!this.online) throw new TypeError('Failed to fetch'); }
  async userId() { return this.user; }
  async push(changes: RemoteRecord[]) {
    this.check();
    const [row] = await queryAs<{ r: { rejected: RemoteRecord[] } }>(
      db, this.user, 'select public.sync_push($1::jsonb) as r', [JSON.stringify(changes)],
    );
    await this.beforePushReply?.();
    if (this.loseReplies > 0) { this.loseReplies--; throw new TypeError('Failed to fetch'); }
    return row.r.rejected;
  }
  async pull(after: number, limit: number) {
    this.check();
    return queryAs<RemoteRecord & { rev: number }>(
      db, this.user,
      'select kind, id, data, updated_at, deleted_at, rev from public.records where rev > $1 order by rev limit $2', [after, limit],
    );
  }
}

async function device(user: string) {
  const repo = new IndexedDbRepository({}, new IDBFactory());
  const store = new AppStore(repo);
  await store.init();
  const remote = new TestRemote(user);
  const engine = new SyncEngine(repo, remote, () => store.reload());
  await repo.connect({ account: { id: user, email: 'x@example.com' } });
  const sync = async () => { await flush(); return engine.sync(); };
  const addTask = (name: string, flexible = false) => store.saveTask({
    name, categoryId: store.state.categories[0].id, color: '#000', slots: [''], startDate: '2026-12-01',
    schedule: flexible ? { kind: 'perWeek', times: 3 } : { kind: 'daily' },
  });
  return { repo, store, remote, engine, sync, addTask, names: () => store.state.tasks.map((t) => t.name).sort() };
}
/** Two devices of one user that both know the same task. */
async function pair(flexible = false) {
  const phone = await device(USER_A);
  const pc = await device(USER_A);
  const task = phone.addTask('Pill', flexible);
  await phone.sync();
  await pc.sync();
  await phone.sync();
  return { phone, pc, task };
}
/** Runs an action with this device's clock off by `ms`. */
function withClock(ms: number, action: () => void) {
  const real = Date.now;
  const spy = vi.spyOn(Date, 'now').mockImplementation(() => real() + ms);
  action();
  spy.mockRestore();
}
const checks = (d: Awaited<ReturnType<typeof device>>) => d.store.state.checkOffs.length;

describe('two devices', () => {
  it('exchange tasks and check-offs, and then have nothing left to send', async () => {
    const { phone, pc, task } = await pair();
    expect(pc.names()).toEqual(['Pill']);
    pc.store.toggleSlot(task.id, DAY, 0);
    await pc.sync();
    await phone.sync();
    expect(phone.store.state.checkOffs).toEqual(pc.store.state.checkOffs);
    expect(await phone.repo.pendingCount()).toBe(0);
    expect(await pc.repo.pendingCount()).toBe(0);
  });

  it('work offline and catch up later', async () => {
    const { phone, pc, task } = await pair();
    phone.remote.online = false;
    phone.store.toggleSlot(task.id, DAY, 0);
    phone.addTask('Offline');
    await expect(phone.sync()).rejects.toThrow(/fetch/);
    expect(checks(phone)).toBe(1);
    pc.addTask('Meanwhile');
    await pc.sync();
    phone.remote.online = true;
    await phone.sync();
    await pc.sync();
    expect(phone.names()).toEqual(['Meanwhile', 'Offline', 'Pill']);
    expect(pc.names()).toEqual(phone.names());
    expect(checks(pc)).toBe(1);
  });

  it('count a fixed item ticked on both once, and flexible ones twice', async () => {
    const fixed = await pair();
    for (const d of [fixed.phone, fixed.pc]) d.store.toggleSlot(fixed.task.id, DAY, 0);
    await fixed.phone.sync(); await fixed.pc.sync(); await fixed.phone.sync();
    for (const d of [fixed.phone, fixed.pc]) {
      expect(checks(d)).toBe(1);
      expect(periodScore('day', DAY, d.store.state.tasks, d.store.state.index, DAY).pct).toBe(100);
    }
    await emptyDb(db);
    const flex = await pair(true);
    for (const d of [flex.phone, flex.pc]) d.store.addFlexCheck(flex.task.id, DAY);
    await flex.phone.sync(); await flex.pc.sync(); await flex.phone.sync();
    expect([checks(flex.phone), checks(flex.pc)]).toEqual([2, 2]);
  });

  it('pass on unticking, ticking again and deleting', async () => {
    const { phone, pc, task } = await pair();
    for (const expected of [1, 0, 1]) {
      phone.store.toggleSlot(task.id, DAY, 0);
      await phone.sync(); await pc.sync();
      expect(checks(pc)).toBe(expected);
    }
    pc.store.deleteTask(task.id, true, DAY);
    await pc.sync(); await phone.sync();
    expect(phone.names()).toEqual([]);
    expect(checks(phone)).toBe(0);
  });

  it('keep the newest of two edits, whichever is sent first', async () => {
    const { phone, pc, task } = await pair();
    withClock(1000, () => phone.store.saveTask({ ...task, name: 'Older' }));
    withClock(2000, () => pc.store.saveTask({ ...task, name: 'Newer' }));
    // Wait until the server's clock has passed both edits, so it doesn't limit them.
    await new Promise((r) => setTimeout(r, 2100));
    await pc.sync(); await phone.sync(); await pc.sync();
    expect([phone.names(), pc.names()]).toEqual([['Newer'], ['Newer']]);
  });

  it('accept an edit from a device whose clock is behind', async () => {
    const { phone, pc, task } = await pair();
    withClock(-86_400_000, () => pc.store.saveTask({ ...pc.store.state.tasks[0], name: 'Slow clock' }));
    await pc.sync(); await phone.sync();
    expect(phone.names()).toEqual(['Slow clock']);
    expect(task.id).toBe(phone.store.state.tasks[0].id);
  });

  it('recover from a clock far in the future', async () => {
    const { phone, pc, task } = await pair();
    withClock(86_400_000 * 365, () => phone.store.saveTask({ ...task, name: 'From 2027' }));
    await phone.sync(); await pc.sync();
    await flush();
    pc.store.saveTask({ ...pc.store.state.tasks[0], name: 'Today' });
    await pc.sync(); await phone.sync();
    expect([phone.names(), pc.names()]).toEqual([['Today'], ['Today']]);
  });

  it('apply a restored backup everywhere', async () => {
    const { phone, pc } = await pair();
    const backup = parseBackup(JSON.parse(JSON.stringify(phone.store.exportBackup())));
    if (typeof backup === 'string') throw new Error(backup);
    pc.addTask('Later');
    pc.store.deleteTask(pc.store.state.tasks.find((t) => t.name === 'Pill')!.id, true, DAY);
    await pc.sync(); await phone.sync();
    expect(phone.names()).toEqual(['Later']);
    await phone.store.importBackup(backup);
    await phone.sync(); await pc.sync();
    expect([phone.names(), pc.names()]).toEqual([['Pill'], ['Pill']]);
  });
});

describe('interruptions', () => {
  it('sends again after a lost reply without duplicating anything', async () => {
    const { phone, pc, task } = await pair(true);
    phone.store.addFlexCheck(task.id, DAY);
    phone.remote.loseReplies = 1;
    await expect(phone.sync()).rejects.toThrow(/fetch/);
    expect(await phone.repo.pendingCount()).toBe(1);
    await phone.sync(); await pc.sync();
    expect([checks(phone), checks(pc)]).toEqual([1, 1]);
    expect(await phone.repo.pendingCount()).toBe(0);
  });

  it('keeps a change made while an earlier one is being sent', async () => {
    const { phone, pc, task } = await pair();
    phone.store.saveTask({ ...task, name: 'First' });
    phone.remote.beforePushReply = async () => {
      phone.remote.beforePushReply = null;
      phone.store.saveTask({ ...task, name: 'Second' });
      await flush();
    };
    await phone.sync(); await pc.sync();
    expect([phone.names(), pc.names()]).toEqual([['Second'], ['Second']]);
  });

  it('runs once more when asked during a running sync', async () => {
    const { phone, pc } = await pair();
    const first = phone.engine.sync();
    phone.addTask('During');
    await flush();
    expect(phone.engine.sync()).toBeInstanceOf(Promise);
    await first;
    await phone.sync(); await pc.sync();
    expect(pc.names()).toContain('During');
  });

  it('transfers more records than fit in one batch', async () => {
    const phone = await device(USER_A);
    const task = phone.addTask('Walk', true);
    for (let i = 0; i < 1100; i++) phone.store.addFlexCheck(task.id, DAY);
    await phone.sync();
    const pc = await device(USER_A);
    await pc.sync();
    expect(checks(pc)).toBe(1100);
  }, 20_000);
});

describe('accounts', () => {
  it('stay separate', async () => {
    const mine = await device(USER_A);
    const hers = await device(USER_B);
    mine.addTask('Mine');
    await mine.sync(); await hers.sync();
    expect(hers.names()).toEqual([]);
  });

  it('never send data to a different account or without a session', async () => {
    const d = await device(USER_A);
    d.addTask('Private');
    d.remote.user = USER_B;
    expect(await d.sync()).toBe('wrongAccount');
    d.remote.user = null;
    expect(await d.sync()).toBe('signedOut');
    expect((await db.query('select 1 from public.records')).rows).toHaveLength(0);
  });

  it('are optional: without one nothing is queued', async () => {
    const repo = new IndexedDbRepository({}, new IDBFactory());
    const store = new AppStore(repo);
    await store.init();
    store.addCategory('Exercise');
    await flush();
    expect(await repo.pendingCount()).toBe(0);
    expect(await new SyncEngine(repo, new TestRemote(USER_A)).sync()).toBe('off');
  });
});
