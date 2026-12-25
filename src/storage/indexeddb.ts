import type { Category, CheckOff, Settings, Task } from '../domain/model';
import { upgradeCheckOffs } from '../domain/upgrade';
import type { OutboxEntry, Pending, SyncedChange, SyncedStore, SyncState, SyncStorage } from '../sync/types';
import type { Change, Repository, SafetyCopy, Snapshot, StoreName } from './repository';

const DB_VERSION = 3;
const STORES: StoreName[] = ['tasks', 'categories', 'checkOffs', 'settings'];
const SYNCED: SyncedStore[] = ['tasks', 'categories', 'checkOffs'];
// Since version 3: records waiting to be sent, and the account this device syncs with.
const OUTBOX = 'outbox';
const SYNC_STATE = 'syncState';
const ACCOUNT = 'account';
const SAFETY = 'safety';
const SAFETY_ID = 'before-v2';

export interface DbEvents {
  /** Another window with an older version is open and holds up the upgrade. */
  onBlocked?: () => void;
  /** A newer version in another window needs the database; this window can no longer save. */
  onSuperseded?: () => void;
}

function req<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

function done(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error('Transaction aborted'));
  });
}

/**
 * Version 1 to 2, inside the browser's upgrade transaction: if anything fails,
 * the browser undoes all of it and the version 1 data stays as it was.
 */
function upgradeToV2(tx: IDBTransaction) {
  const data: Record<string, unknown[]> = {};
  let open = STORES.length;
  const convert = () => {
    const tasks = data.tasks as Task[];
    const checkOffs = data.checkOffs as CheckOff[];
    const settings = data.settings[0] as Settings | undefined;
    if (settings && (tasks.length || checkOffs.length)) {
      const copy: SafetyCopy = {
        id: SAFETY_ID,
        backup: {
          app: 'MyTrack', schemaVersion: 1, exportedAt: new Date().toISOString(),
          tasks, categories: data.categories, checkOffs, settings,
        } as SafetyCopy['backup'],
      };
      tx.objectStore(SAFETY).put(copy);
    }
    const os = tx.objectStore('checkOffs');
    upgradeCheckOffs(tasks, checkOffs).forEach((c, i) => {
      if (c === checkOffs[i]) return;
      os.delete(checkOffs[i].id);
      os.put(c);
    });
  };
  for (const s of STORES) {
    const r = tx.objectStore(s).getAll();
    r.onsuccess = () => {
      data[s] = r.result;
      if (--open === 0) convert();
    };
  }
}

const outboxEntry = (store: SyncedStore, record: { id: string; updatedAt: number }): OutboxEntry =>
  ({ key: `${store}|${record.id}`, store, id: record.id, updatedAt: record.updatedAt });

export class IndexedDbRepository implements Repository, SyncStorage {
  private dbp: Promise<IDBDatabase> | null = null;

  constructor(private events: DbEvents = {}, private factory: IDBFactory = indexedDB, private name = 'mytrack') {}

  private db(): Promise<IDBDatabase> {
    if (!this.dbp) {
      this.dbp = new Promise((resolve, reject) => {
        const open = this.factory.open(this.name, DB_VERSION);
        open.onupgradeneeded = (e) => {
          const db = open.result;
          for (const s of STORES) {
            if (!db.objectStoreNames.contains(s)) {
              const os = db.createObjectStore(s, { keyPath: 'id' });
              if (s === 'checkOffs') os.createIndex('byTask', 'taskId');
            }
          }
          if (!db.objectStoreNames.contains(OUTBOX)) db.createObjectStore(OUTBOX, { keyPath: 'key' });
          for (const s of [SAFETY, SYNC_STATE]) {
            if (!db.objectStoreNames.contains(s)) db.createObjectStore(s, { keyPath: 'id' });
          }
          if (e.oldVersion === 1) upgradeToV2(open.transaction!);
        };
        open.onblocked = () => this.events.onBlocked?.();
        open.onsuccess = () => {
          const db = open.result;
          db.onversionchange = () => {
            db.close();
            this.events.onSuperseded?.();
          };
          resolve(db);
        };
        open.onerror = () => reject(open.error);
      });
    }
    return this.dbp;
  }

  async loadAll(): Promise<Snapshot> {
    const db = await this.db();
    const tx = db.transaction(STORES, 'readonly');
    const [tasks, categories, checkOffs, settings] = await Promise.all(
      STORES.map((s) => req(tx.objectStore(s).getAll())),
    );
    return { tasks, categories, checkOffs, settings: settings[0] ?? null } as Snapshot;
  }

  async write(changes: Change[]): Promise<void> {
    if (changes.length === 0) return;
    const db = await this.db();
    const tx = db.transaction([...new Set(changes.map((c) => c.store)), OUTBOX, SYNC_STATE], 'readwrite');
    const account = tx.objectStore(SYNC_STATE).get(ACCOUNT);
    account.onsuccess = () => {
      for (const c of changes) {
        const os = tx.objectStore(c.store);
        if (c.store === 'settings') {
          os.put(c.record);
          continue;
        }
        // A change must be newer than what it replaces, even if this device's clock is behind.
        const { store, record } = c;
        const before = os.get(record.id);
        before.onsuccess = () => {
          const updatedAt = Math.max(record.updatedAt, (before.result?.updatedAt ?? 0) + 1);
          const next = { ...record, updatedAt };
          os.put(next);
          if (account.result) tx.objectStore(OUTBOX).put(outboxEntry(store, next));
        };
      }
    };
    await done(tx);
  }

  async loadSafetyCopies(): Promise<SafetyCopy[]> {
    const db = await this.db();
    return req(db.transaction(SAFETY, 'readonly').objectStore(SAFETY).getAll());
  }

  // ---------- sync ----------

  async syncState(): Promise<SyncState | null> {
    const db = await this.db();
    return (await req(db.transaction(SYNC_STATE, 'readonly').objectStore(SYNC_STATE).get(ACCOUNT))) ?? null;
  }

  async connect({ account, copy, replaceWith, combineWith = [] }: Parameters<SyncStorage['connect']>[0]): Promise<void> {
    const db = await this.db();
    const tx = db.transaction([...SYNCED, OUTBOX, SYNC_STATE, SAFETY], 'readwrite');
    const outbox = tx.objectStore(OUTBOX);
    outbox.clear();
    const state: SyncState = { id: ACCOUNT, userId: account.id, email: account.email, rev: replaceWith?.rev ?? 0 };
    tx.objectStore(SYNC_STATE).put(state);
    if (copy) tx.objectStore(SAFETY).put(copy);

    if (replaceWith) {
      for (const s of SYNCED) tx.objectStore(s).clear();
      for (const c of replaceWith.changes) tx.objectStore(c.store).put(c.record);
    } else {
      const nameKey = (name: string) => name.trim().toLowerCase();
      const theirs = combineWith.filter((c) => c.store === 'categories').map((c) => c.record as Category);
      const theirIds = new Set(theirs.map((c) => c.id));
      const byName = new Map(theirs.filter((c) => !c.deletedAt).map((c) => [nameKey(c.name), c.id]));
      const merged = new Map<string, string>();
      const categories = tx.objectStore('categories');
      const mine = categories.getAll();
      mine.onsuccess = () => {
        for (const c of mine.result as Category[]) {
          const same = byName.get(nameKey(c.name));
          if (same && !c.deletedAt && !theirIds.has(c.id)) {
            merged.set(c.id, same);
            categories.delete(c.id);
          } else outbox.put(outboxEntry('categories', c));
        }
        const tasks = tx.objectStore('tasks');
        const all = tasks.getAll();
        all.onsuccess = () => {
          for (const t of all.result as Task[]) {
            const categoryId = merged.get(t.categoryId);
            if (categoryId) tasks.put({ ...t, categoryId });
            outbox.put(outboxEntry('tasks', t));
          }
        };
        const checks = tx.objectStore('checkOffs').getAll();
        checks.onsuccess = () => (checks.result as CheckOff[]).forEach((c) => outbox.put(outboxEntry('checkOffs', c)));
      };
    }
    await done(tx);
  }

  async disconnect(force: boolean): Promise<boolean> {
    const db = await this.db();
    const stores = [...SYNCED, OUTBOX, SYNC_STATE, SAFETY];
    const tx = db.transaction(stores, 'readwrite');
    let removed = false;
    const unsent = tx.objectStore(OUTBOX).count();
    unsent.onsuccess = () => {
      if (unsent.result > 0 && !force) return;
      for (const s of stores) tx.objectStore(s).clear();
      removed = true;
    };
    await done(tx);
    return removed;
  }

  async markSynced(at: number): Promise<void> {
    const db = await this.db();
    const tx = db.transaction(SYNC_STATE, 'readwrite');
    const state = tx.objectStore(SYNC_STATE).get(ACCOUNT);
    state.onsuccess = () => { if (state.result) tx.objectStore(SYNC_STATE).put({ ...state.result, syncedAt: at }); };
    await done(tx);
  }

  async pending(limit: number): Promise<Pending[]> {
    const db = await this.db();
    const tx = db.transaction([...SYNCED, OUTBOX], 'readonly');
    const out: Pending[] = [];
    const entries = tx.objectStore(OUTBOX).getAll(null, limit);
    entries.onsuccess = () => {
      for (const entry of entries.result as OutboxEntry[]) {
        const r = tx.objectStore(entry.store).get(entry.id);
        r.onsuccess = () => out.push({ entry, change: { store: entry.store, record: r.result } as SyncedChange });
      }
    };
    await done(tx);
    return out;
  }

  async pendingCount(): Promise<number> {
    const db = await this.db();
    return req(db.transaction(OUTBOX, 'readonly').objectStore(OUTBOX).count());
  }

  async acknowledge(sent: OutboxEntry[], rejected: SyncedChange[]): Promise<void> {
    const db = await this.db();
    const tx = db.transaction([...SYNCED, OUTBOX], 'readwrite');
    const outbox = tx.objectStore(OUTBOX);
    const serverVersion = new Map(rejected.map((c) => [outboxEntry(c.store, c.record).key, c]));
    for (const entry of sent) {
      const current = outbox.get(entry.key);
      current.onsuccess = () => {
        if (current.result?.updatedAt !== entry.updatedAt) return; // changed again: stays in the outbox
        outbox.delete(entry.key);
        const c = serverVersion.get(entry.key);
        if (c) tx.objectStore(c.store).put(c.record);
      };
    }
    await done(tx);
  }

  async applyRemote(changes: SyncedChange[], rev: number): Promise<void> {
    const db = await this.db();
    const tx = db.transaction([...SYNCED, OUTBOX, SYNC_STATE], 'readwrite');
    for (const c of changes) {
      const unsent = tx.objectStore(OUTBOX).get(outboxEntry(c.store, c.record).key);
      unsent.onsuccess = () => { if (!unsent.result) tx.objectStore(c.store).put(c.record); };
    }
    const states = tx.objectStore(SYNC_STATE);
    const state = states.get(ACCOUNT);
    state.onsuccess = () => { if (state.result) states.put({ ...state.result, rev }); };
    await done(tx);
  }
}
