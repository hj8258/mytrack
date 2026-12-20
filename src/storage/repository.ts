import type { Category, CheckOff, Settings, Task } from '../domain/model';

export interface Snapshot {
  tasks: Task[];
  categories: Category[];
  checkOffs: CheckOff[];
  settings: Settings | null;
}

export type StoreName = 'tasks' | 'categories' | 'checkOffs' | 'settings';

/**
 * Storage abstraction. Stage 1 uses IndexedDB on the device; stage 2 swaps in an
 * implementation that talks to the server API, without changing the screens.
 */
export interface Repository {
  loadAll(): Promise<Snapshot>;
  put(store: StoreName, record: { id: string }): Promise<void>;
  remove(store: StoreName, id: string): Promise<void>;
  removeMany(store: StoreName, ids: string[]): Promise<void>;
  replaceAll(snapshot: Snapshot): Promise<void>;
}
