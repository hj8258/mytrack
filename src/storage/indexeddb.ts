import type { CheckOff, Settings, Task } from '../domain/model';
import { upgradeCheckOffs } from '../domain/upgrade';
import type { Change, Repository, SafetyCopy, Snapshot, StoreName } from './repository';

const DB_NAME = 'mytrack';
const DB_VERSION = 2;
const STORES: StoreName[] = ['tasks', 'categories', 'checkOffs', 'settings'];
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

export class IndexedDbRepository implements Repository {
  private dbp: Promise<IDBDatabase> | null = null;

  constructor(private events: DbEvents = {}, private factory: IDBFactory = indexedDB) {}

  private db(): Promise<IDBDatabase> {
    if (!this.dbp) {
      this.dbp = new Promise((resolve, reject) => {
        const open = this.factory.open(DB_NAME, DB_VERSION);
        open.onupgradeneeded = (e) => {
          const db = open.result;
          for (const s of STORES) {
            if (!db.objectStoreNames.contains(s)) {
              const os = db.createObjectStore(s, { keyPath: 'id' });
              if (s === 'checkOffs') os.createIndex('byTask', 'taskId');
            }
          }
          if (!db.objectStoreNames.contains(SAFETY)) db.createObjectStore(SAFETY, { keyPath: 'id' });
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
    const tx = db.transaction([...new Set(changes.map((c) => c.store))], 'readwrite');
    for (const c of changes) tx.objectStore(c.store).put(c.record);
    await done(tx);
  }

  async loadSafetyCopy(): Promise<SafetyCopy | null> {
    const db = await this.db();
    return (await req(db.transaction(SAFETY, 'readonly').objectStore(SAFETY).get(SAFETY_ID))) ?? null;
  }
}
