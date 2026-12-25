import { addDays, type ISODate } from '../domain/dates';
import {
  type BackupFile, type Category, type CheckOff, type Settings, type Task, SCHEMA_VERSION, isFlexible,
} from '../domain/model';
import { CheckIndex } from '../domain/scoring';
import { fixedCheckId, upgradeCheckOffs } from '../domain/upgrade';
import type { Change, Repository } from '../storage/repository';

export function uuid(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });
}

export interface State {
  ready: boolean;
  tasks: Task[];
  categories: Category[];
  checkOffs: CheckOff[];
  settings: Settings;
  index: CheckIndex;
  saveError: string | null;
}

export type TaskDraft = Omit<Task, 'id' | 'createdAt' | 'updatedAt' | 'deletedAt' | 'pauses' | 'archivedOn'> & { id?: string };

const defaultSettings = (): Settings => ({
  id: 'settings', firstUseAt: Date.now(), backupReminderDays: 7, updatedAt: Date.now(),
});

const live = <T extends { deletedAt?: number }>(list: T[]): T[] => list.filter((r) => !r.deletedAt);

const asDeleted = <T extends { updatedAt: number; deletedAt?: number }>(r: T, now: number): T =>
  ({ ...r, updatedAt: now, deletedAt: now });

/** In-memory state holds only live records; records marked as deleted stay in storage. */
export class AppStore {
  state: State = {
    ready: false, tasks: [], categories: [], checkOffs: [], settings: defaultSettings(),
    index: new CheckIndex([]), saveError: null,
  };
  private listeners = new Set<() => void>();
  /** Called when changes made here have been saved on the device. */
  onSaved: () => void = () => {};
  /** Counts changes made here, so reload() notices one made while it was reading. */
  private changes = 0;

  constructor(private repo: Repository) {}

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private set(patch: Partial<State>) {
    const next = { ...this.state, ...patch };
    if (patch.checkOffs) next.index = new CheckIndex(patch.checkOffs);
    this.state = next;
    this.listeners.forEach((l) => l());
  }

  /** Persist in the background; the screen has already updated. */
  private persist(...changes: Change[]) {
    if (changes.length === 0) return;
    this.changes++;
    this.repo.write(changes).then(() => this.onSaved()).catch((e) => {
      console.error(e);
      this.set({ saveError: 'A change could not be saved on this device. Please export a backup.' });
    });
  }

  async init(): Promise<void> {
    const snap = await this.repo.loadAll();
    let { settings } = snap;
    const tasks = live(snap.tasks);
    let categories = live(snap.categories);
    if (!settings) {
      settings = defaultSettings();
      await this.repo.write([{ store: 'settings', record: settings }]);
    }
    if (categories.length === 0 && tasks.length === 0) {
      const now = Date.now();
      const health: Category = { id: uuid(), name: 'Health', order: 0, createdAt: now, updatedAt: now };
      categories = [health];
      await this.repo.write([{ store: 'categories', record: health }]);
    }
    this.set({
      ready: true, tasks, categories: sortCats(categories), checkOffs: live(snap.checkOffs), settings,
    });
  }

  /** Shows what is stored now, after a sync brought in records from other devices. */
  async reload(): Promise<void> {
    for (;;) {
      const before = this.changes;
      const snap = await this.repo.loadAll();
      if (this.changes !== before) continue;
      this.set({ tasks: live(snap.tasks), categories: sortCats(live(snap.categories)), checkOffs: live(snap.checkOffs) });
      return;
    }
  }

  // ---------- tasks ----------

  saveTask(draft: TaskDraft): Task {
    const now = Date.now();
    const existing = draft.id ? this.state.tasks.find((t) => t.id === draft.id) : undefined;
    const task: Task = existing
      ? { ...existing, ...draft, id: existing.id, updatedAt: now }
      : { ...draft, id: uuid(), pauses: [], createdAt: now, updatedAt: now };
    const tasks = existing ? this.state.tasks.map((t) => (t.id === task.id ? task : t)) : [...this.state.tasks, task];
    this.set({ tasks });
    // Slots removed from a task: drop their check-offs so they don't linger.
    const stale = existing && task.slots.length < existing.slots.length
      ? this.state.checkOffs.filter((c) => c.taskId === task.id && c.slot >= task.slots.length)
      : [];
    this.persist({ store: 'tasks', record: task }, ...this.dropFromState(stale));
    return task;
  }

  deleteTask(id: string, withHistory: boolean, today: ISODate) {
    if (withHistory) {
      const task = this.state.tasks.find((t) => t.id === id);
      if (!task) return;
      this.set({ tasks: this.state.tasks.filter((t) => t.id !== id) });
      this.persist(
        { store: 'tasks', record: asDeleted(task, Date.now()) },
        ...this.dropFromState(this.state.checkOffs.filter((c) => c.taskId === id)),
      );
    } else {
      this.updateTask(id, (t) => ({ ...t, archivedOn: today }));
    }
  }

  pauseTask(id: string, today: ISODate) {
    this.updateTask(id, (t) => (t.pauses.some((p) => !p.to) ? t : { ...t, pauses: [...t.pauses, { from: today }] }));
  }

  resumeTask(id: string, today: ISODate) {
    this.updateTask(id, (t) => ({
      ...t,
      pauses: t.pauses
        .map((p) => (p.to ? p : { ...p, to: addDays(today, -1) }))
        .filter((p) => p.to! >= p.from),
    }));
  }

  private updateTask(id: string, fn: (t: Task) => Task) {
    const t = this.state.tasks.find((x) => x.id === id);
    if (!t) return;
    const next = { ...fn(t), updatedAt: Date.now() };
    this.set({ tasks: this.state.tasks.map((x) => (x.id === id ? next : x)) });
    this.persist({ store: 'tasks', record: next });
  }

  // ---------- check-offs ----------

  private addCheckOff(taskId: string, date: ISODate, slot: number) {
    const now = Date.now();
    const task = this.state.tasks.find((t) => t.id === taskId);
    if (!task) return;
    const id = isFlexible(task.schedule) ? uuid() : fixedCheckId(taskId, date, slot);
    const c: CheckOff = { id, taskId, date, slot, at: now, createdAt: now, updatedAt: now };
    this.set({ checkOffs: [...this.state.checkOffs, c] });
    this.persist({ store: 'checkOffs', record: c });
  }

  /** Takes check-offs off the screen and returns the changes that mark them as deleted in storage. */
  private dropFromState(list: CheckOff[]): Change[] {
    if (list.length === 0) return [];
    const now = Date.now();
    const ids = new Set(list.map((c) => c.id));
    this.set({ checkOffs: this.state.checkOffs.filter((c) => !ids.has(c.id)) });
    return list.map((c) => ({ store: 'checkOffs', record: asDeleted(c, now) }));
  }

  private dropCheckOffs(list: CheckOff[]) {
    this.persist(...this.dropFromState(list));
  }

  toggleSlot(taskId: string, date: ISODate, slot: number) {
    const existing = this.state.index.onDay(taskId, date).filter((c) => c.slot === slot);
    if (existing.length) this.dropCheckOffs(existing);
    else this.addCheckOff(taskId, date, slot);
  }

  addFlexCheck(taskId: string, date: ISODate) {
    this.addCheckOff(taskId, date, 0);
  }

  removeFlexCheck(taskId: string, date: ISODate) {
    const list = this.state.index.onDay(taskId, date);
    if (list.length) this.dropCheckOffs([list.reduce((a, b) => (a.at > b.at ? a : b))]);
  }

  // ---------- categories ----------

  addCategory(name: string): Category {
    const now = Date.now();
    const order = Math.max(-1, ...this.state.categories.map((c) => c.order)) + 1;
    const c: Category = { id: uuid(), name: name.trim(), order, createdAt: now, updatedAt: now };
    this.set({ categories: [...this.state.categories, c] });
    this.persist({ store: 'categories', record: c });
    return c;
  }

  renameCategory(id: string, name: string) {
    this.updateCategories((cs) => cs.map((c) => (c.id === id ? { ...c, name: name.trim(), updatedAt: Date.now() } : c)));
  }

  moveCategory(id: string, dir: -1 | 1) {
    const cs = [...this.state.categories];
    const i = cs.findIndex((c) => c.id === id);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= cs.length) return;
    [cs[i], cs[j]] = [cs[j], cs[i]];
    this.updateCategories(() => cs.map((c, k) => ({ ...c, order: k, updatedAt: Date.now() })));
  }

  /** Only categories with no current tasks can be deleted. */
  categoryInUse(id: string): boolean {
    return this.state.tasks.some((t) => t.categoryId === id && !t.archivedOn);
  }

  deleteCategory(id: string) {
    const cat = this.state.categories.find((c) => c.id === id);
    if (!cat || this.categoryInUse(id)) return;
    this.set({ categories: this.state.categories.filter((c) => c.id !== id) });
    this.persist({ store: 'categories', record: asDeleted(cat, Date.now()) });
  }

  private updateCategories(fn: (cs: Category[]) => Category[]) {
    const before = new Map(this.state.categories.map((c) => [c.id, c]));
    const next = sortCats(fn(this.state.categories));
    this.set({ categories: next });
    this.persist(...next.filter((c) => before.get(c.id) !== c).map((c): Change => ({ store: 'categories', record: c })));
  }

  // ---------- settings & backup ----------

  updateSettings(patch: Partial<Settings>) {
    const s = { ...this.state.settings, ...patch, updatedAt: Date.now() };
    this.set({ settings: s });
    this.persist({ store: 'settings', record: s });
  }

  exportBackup(): BackupFile {
    const { tasks, categories, checkOffs, settings } = this.state;
    return {
      app: 'MyTrack', schemaVersion: SCHEMA_VERSION, exportedAt: new Date().toISOString(),
      tasks, categories, checkOffs, settings,
    };
  }

  /** Replaces all data: current records missing from the backup are marked as deleted. */
  async importBackup(b: BackupFile): Promise<void> {
    const now = Date.now();
    const restored = <T extends { updatedAt: number }>(list: T[]) => list.map((r) => ({ ...r, updatedAt: now }));
    const missing = <T extends { id: string; updatedAt: number; deletedAt?: number }>(current: T[], next: T[]) => {
      const ids = new Set(next.map((r) => r.id));
      return current.filter((r) => !ids.has(r.id)).map((r) => asDeleted(r, now));
    };
    const tasks = restored(b.tasks);
    const categories = restored(b.categories);
    const checkOffs = restored(b.checkOffs);
    const settings: Settings = { ...b.settings, lastBackupAt: now, updatedAt: now };
    await this.repo.write([
      ...[...missing(this.state.tasks, tasks), ...tasks].map((record): Change => ({ store: 'tasks', record })),
      ...[...missing(this.state.categories, categories), ...categories].map((record): Change => ({ store: 'categories', record })),
      ...[...missing(this.state.checkOffs, checkOffs), ...checkOffs].map((record): Change => ({ store: 'checkOffs', record })),
      { store: 'settings', record: settings },
    ]);
    this.set({ tasks, categories: sortCats(categories), checkOffs, settings, saveError: null });
    this.onSaved();
  }

  /** Copies of the data from before a storage upgrade or before connecting to an account, oldest first. */
  async safetyCopies(): Promise<BackupFile[]> {
    const copies = (await this.repo.loadSafetyCopies()).map((c) => c.backup);
    return copies.sort((a, b) => a.exportedAt.localeCompare(b.exportedAt));
  }
}

function sortCats(cs: Category[]): Category[] {
  return [...cs].sort((a, b) => a.order - b.order);
}

/** Checks a parsed JSON file and returns a backup in the current format, or an error message. */
export function parseBackup(raw: unknown): BackupFile | string {
  const b = raw as Partial<BackupFile>;
  if (!b || typeof b !== 'object' || b.app !== 'MyTrack') return 'This is not a MyTrack backup file.';
  if (typeof b.schemaVersion !== 'number' || b.schemaVersion > SCHEMA_VERSION) {
    return 'This backup comes from a newer version of MyTrack. Update the app first.';
  }
  if (!Array.isArray(b.tasks) || !Array.isArray(b.categories) || !Array.isArray(b.checkOffs) || !b.settings) {
    return 'The backup file is incomplete or damaged.';
  }
  const bad = b.tasks.find((t) => !t?.id || !t.name || !t.schedule || !Array.isArray(t.slots) || !t.startDate)
    ?? b.checkOffs.find((c) => !c?.id || !c.taskId || !/^\d{4}-\d{2}-\d{2}$/.test(c.date ?? ''));
  if (bad) return 'The backup file contains damaged records.';
  const tasks = live(b.tasks).map((t) => ({ ...t, pauses: Array.isArray(t.pauses) ? t.pauses : [] }));
  return {
    ...b,
    schemaVersion: SCHEMA_VERSION,
    tasks,
    categories: live(b.categories),
    checkOffs: upgradeCheckOffs(tasks, live(b.checkOffs)),
  } as BackupFile;
}
