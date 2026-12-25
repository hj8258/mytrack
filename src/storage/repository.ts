import type { BackupFile, Category, CheckOff, Settings, Task } from '../domain/model';

/** Everything stored on the device, including records marked as deleted (`deletedAt`). */
export interface Snapshot {
  tasks: Task[];
  categories: Category[];
  checkOffs: CheckOff[];
  settings: Settings | null;
}

export type Change =
  | { store: 'tasks'; record: Task }
  | { store: 'categories'; record: Category }
  | { store: 'checkOffs'; record: CheckOff }
  | { store: 'settings'; record: Settings };

export type StoreName = Change['store'];

/** Copy of the data as it was before an upgrade of the storage format or before connecting to an account. */
export interface SafetyCopy {
  id: string;
  backup: BackupFile;
}

/**
 * Storage on the device. Records are never removed, only marked with `deletedAt`,
 * so that a later sync can pass deletions on to other devices.
 */
export interface Repository {
  loadAll(): Promise<Snapshot>;
  /** Adds or replaces records. Either all changes are saved or none. */
  write(changes: Change[]): Promise<void>;
  loadSafetyCopies(): Promise<SafetyCopy[]>;
}
