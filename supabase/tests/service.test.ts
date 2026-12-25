import type { PGlite } from '@electric-sql/pglite';
import { IDBFactory } from 'fake-indexeddb';
import 'fake-indexeddb/auto';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AppStore } from '../../src/app/store';
import { IndexedDbRepository } from '../../src/storage/indexeddb';
import { SyncService } from '../../src/sync/service';
import { type Auth, OfflineError, type Remote, type RemoteRecord, SignInError } from '../../src/sync/types';
import { USER_A, USER_B, emptyDb, queryAs, startDb } from './local';

// First sign-in, signing out and switching accounts, against the real SQL.

let db: PGlite;
beforeAll(async () => { db = await startDb(); }, 30_000);
beforeEach(() => emptyDb(db));
const flush = () => new Promise((r) => setTimeout(r, 15));
const DAY = '2026-12-20';

class TestServer implements Auth, Remote {
  user: string | null = null;
  online = true;
  private check() { if (!this.online) throw new OfflineError(); }
  async signIn(email: string, password: string) {
    this.check();
    if (password !== 'right') throw new SignInError('The email or password is not correct.');
    this.user = email.startsWith('anna') ? USER_A : USER_B;
    return { id: this.user, email };
  }
  async signOut() { this.user = null; }
  async userId() { return this.user; }
  async push(changes: RemoteRecord[]) {
    this.check();
    const [row] = await queryAs<{ r: { rejected: RemoteRecord[] } }>(
      db, this.user, 'select public.sync_push($1::jsonb) as r', [JSON.stringify(changes)],
    );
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

async function device(...tasks: string[]) {
  const repo = new IndexedDbRepository({}, new IDBFactory());
  const store = new AppStore(repo);
  await store.init();
  const server = new TestServer();
  const service = new SyncService('test', store, repo, server);
  const add = (name: string) => store.toggleSlot(store.saveTask({
    name, categoryId: store.state.categories[0].id, color: '#000', slots: [''], startDate: '2026-12-01', schedule: { kind: 'daily' },
  }).id, DAY, 0);
  tasks.forEach(add);
  await flush();
  return {
    repo, store, server, service, add,
    signIn: (who = 'anna@example.com', password = 'right') => service.signIn(who, password),
    names: () => store.state.tasks.map((t) => t.name).sort(),
    categories: () => store.state.categories.map((c) => c.name),
  };
}

describe('first sign-in', () => {
  it('uploads the device to an empty account, and downloads to an empty device', async () => {
    const phone = await device('Pill');
    expect(await phone.signIn()).toBeNull();
    expect(phone.service.status).toMatchObject({ email: 'anna@example.com', phase: 'idle', pending: 0 });
    expect(phone.service.status.lastSyncedAt).toBeGreaterThan(0);
    const pc = await device();
    expect(await pc.signIn()).toBeNull();
    expect(pc.names()).toEqual(['Pill']);
    expect(pc.store.state.checkOffs).toHaveLength(1);
    expect(pc.categories()).toEqual(['Health']);
    expect(await pc.store.safetyCopies()).toEqual([]);
  });

  it('combines both when asked, with one Health category and a safety copy', async () => {
    const phone = await device('Pill');
    phone.store.addCategory('Sport');
    await phone.signIn();
    const pc = await device('Run', 'Pill');
    pc.store.addCategory(' sport ');
    pc.store.addCategory('Garden');
    await flush();
    const choice = await pc.signIn();
    expect(choice).toMatchObject({ accountTasks: 1, deviceTasks: 2 });
    expect(await pc.repo.syncState()).toBeNull();
    await choice!.combine();
    await phone.service.syncNow();
    for (const d of [phone, pc]) {
      expect(d.names()).toEqual(['Pill', 'Pill', 'Run']);
      expect(d.categories().sort()).toEqual(['Garden', 'Health', 'Sport']);
      expect(d.store.state.checkOffs).toHaveLength(3);
      const ids = new Set(d.store.state.categories.map((c) => c.id));
      expect(d.store.state.tasks.every((t) => ids.has(t.categoryId))).toBe(true);
      expect(d.service.status.pending).toBe(0);
    }
    const [copy] = await pc.store.safetyCopies();
    expect(copy.tasks).toHaveLength(2);
  });

  it('uses only the account when asked, and keeps the device data as a copy', async () => {
    const phone = await device('Pill');
    await phone.signIn();
    const pc = await device('Run');
    await (await pc.signIn())!.useAccount();
    await phone.service.syncNow();
    expect([phone.names(), pc.names()]).toEqual([['Pill'], ['Pill']]);
    expect((await pc.store.safetyCopies())[0].tasks[0].name).toBe('Run');
  });

  it('changes nothing when cancelled, refused or offline', async () => {
    const phone = await device('Pill');
    await phone.signIn();
    const pc = await device('Run');
    await (await pc.signIn())!.cancel();
    await expect(pc.signIn('anna@example.com', 'wrong')).rejects.toThrow('not correct');
    pc.server.online = false;
    await expect(pc.signIn()).rejects.toThrow('No connection');
    expect(pc.names()).toEqual(['Run']);
    expect(pc.server.user).toBeNull();
    expect(await pc.repo.syncState()).toBeNull();
  });
});

describe('signing out', () => {
  it('removes the data and copies from the device but not from the account', async () => {
    const d = await device('Pill');
    await d.signIn();
    expect(await d.service.unsent()).toBe(0);
    expect(await d.service.signOut()).toBe(true);
    expect(d.names()).toEqual([]);
    expect(d.categories()).toEqual(['Health']);
    expect((await d.repo.loadAll()).checkOffs).toEqual([]);
    expect(d.service.status.email).toBeNull();
    await d.signIn();
    expect(d.names()).toEqual(['Pill']);
  });

  it('protects unsent changes unless forced', async () => {
    const d = await device('Pill');
    await d.signIn();
    d.server.online = false;
    d.add('Unsent');
    await flush();
    expect(await d.service.unsent()).toBe(2);
    expect(d.service.status.phase).toBe('offline');
    expect(await d.service.signOut()).toBe(false);
    expect(d.names()).toEqual(['Pill', 'Unsent']);
    expect(await d.service.signOut(true)).toBe(true);
    expect(d.names()).toEqual([]);
  });
});

describe('an ended session', () => {
  it('keeps the app working and continues after signing in again', async () => {
    const d = await device('Pill');
    await d.signIn();
    d.server.user = null;
    d.add('Later');
    await flush();
    await d.service.syncNow();
    expect(d.service.status).toMatchObject({ phase: 'signedOut', pending: 2 });
    await d.signIn();
    expect(d.service.status).toMatchObject({ phase: 'idle', pending: 0 });
  });

  it('refuses another account on a connected device', async () => {
    const d = await device('Pill');
    await d.signIn();
    d.server.user = null;
    await expect(d.signIn('ben@example.com')).rejects.toThrow('belongs to anna@example.com');
    expect(d.server.user).toBeNull();
    expect(d.names()).toEqual(['Pill']);
    expect((await queryAs(db, USER_B, 'select 1 from public.records'))).toHaveLength(0);
  });
});
