import type { Repository, Snapshot, StoreName } from './repository';

const DB_NAME = 'mytrack';
const DB_VERSION = 1;
const STORES: StoreName[] = ['tasks', 'categories', 'checkOffs', 'settings'];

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

export class IndexedDbRepository implements Repository {
  private dbp: Promise<IDBDatabase> | null = null;

  constructor(private factory: IDBFactory = indexedDB) {}

  private db(): Promise<IDBDatabase> {
    if (!this.dbp) {
      this.dbp = new Promise((resolve, reject) => {
        const open = this.factory.open(DB_NAME, DB_VERSION);
        open.onupgradeneeded = () => {
          const db = open.result;
          for (const s of STORES) {
            if (!db.objectStoreNames.contains(s)) {
              const os = db.createObjectStore(s, { keyPath: 'id' });
              if (s === 'checkOffs') os.createIndex('byTask', 'taskId');
            }
          }
        };
        open.onsuccess = () => resolve(open.result);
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

  async put(store: StoreName, record: { id: string }): Promise<void> {
    const db = await this.db();
    const tx = db.transaction(store, 'readwrite');
    tx.objectStore(store).put(record);
    await done(tx);
  }

  async remove(store: StoreName, id: string): Promise<void> {
    await this.removeMany(store, [id]);
  }

  async removeMany(store: StoreName, ids: string[]): Promise<void> {
    if (ids.length === 0) return;
    const db = await this.db();
    const tx = db.transaction(store, 'readwrite');
    const os = tx.objectStore(store);
    for (const id of ids) os.delete(id);
    await done(tx);
  }

  async replaceAll(s: Snapshot): Promise<void> {
    const db = await this.db();
    const tx = db.transaction(STORES, 'readwrite');
    for (const name of STORES) tx.objectStore(name).clear();
    for (const t of s.tasks) tx.objectStore('tasks').put(t);
    for (const c of s.categories) tx.objectStore('categories').put(c);
    for (const c of s.checkOffs) tx.objectStore('checkOffs').put(c);
    if (s.settings) tx.objectStore('settings').put(s.settings);
    await done(tx);
  }
}
