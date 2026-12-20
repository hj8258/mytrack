import { addDays, type ISODate } from '../domain/dates';
import {
  type BackupFile, type Category, type CheckOff, type Settings, type Task, SCHEMA_VERSION,
} from '../domain/model';
import { CheckIndex } from '../domain/scoring';
import type { Repository, Snapshot } from '../storage/repository';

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

export type TaskDraft = Omit<Task, 'id' | 'createdAt' | 'updatedAt' | 'pauses' | 'archivedOn'> & { id?: string };

const defaultSettings = (): Settings => ({
  id: 'settings', firstUseAt: Date.now(), backupReminderDays: 7, updatedAt: Date.now(),
});

export class AppStore {
  state: State = {
    ready: false, tasks: [], categories: [], checkOffs: [], settings: defaultSettings(),
    index: new CheckIndex([]), saveError: null,
  };
  private listeners = new Set<() => void>();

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
  private persist(p: Promise<void>) {
    p.catch((e) => {
      console.error(e);
      this.set({ saveError: 'A change could not be saved on this device. Please export a backup.' });
    });
  }

  async init(): Promise<void> {
    const snap = await this.repo.loadAll();
    let { settings, categories } = snap;
    if (!settings) {
      settings = defaultSettings();
      await this.repo.put('settings', settings);
    }
    if (categories.length === 0 && snap.tasks.length === 0) {
      const now = Date.now();
      const health: Category = { id: uuid(), name: 'Health', order: 0, createdAt: now, updatedAt: now };
      categories = [health];
      await this.repo.put('categories', health);
    }
    this.set({
      ready: true, tasks: snap.tasks, categories: sortCats(categories), checkOffs: snap.checkOffs, settings,
    });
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
    this.persist(this.repo.put('tasks', task));
    // Slots removed from a task: drop their check-offs so they don't linger.
    if (existing && task.slots.length < existing.slots.length) {
      const stale = this.state.checkOffs.filter((c) => c.taskId === task.id && c.slot >= task.slots.length);
      this.dropCheckOffs(stale);
    }
    return task;
  }

  deleteTask(id: string, withHistory: boolean, today: ISODate) {
    if (withHistory) {
      this.set({ tasks: this.state.tasks.filter((t) => t.id !== id) });
      this.persist(this.repo.remove('tasks', id));
      this.dropCheckOffs(this.state.checkOffs.filter((c) => c.taskId === id));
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
    this.persist(this.repo.put('tasks', next));
  }

  // ---------- check-offs ----------

  private addCheckOff(taskId: string, date: ISODate, slot: number) {
    const now = Date.now();
    const c: CheckOff = { id: uuid(), taskId, date, slot, at: now, createdAt: now, updatedAt: now };
    this.set({ checkOffs: [...this.state.checkOffs, c] });
    this.persist(this.repo.put('checkOffs', c));
  }

  private dropCheckOffs(list: CheckOff[]) {
    if (list.length === 0) return;
    const ids = new Set(list.map((c) => c.id));
    this.set({ checkOffs: this.state.checkOffs.filter((c) => !ids.has(c.id)) });
    this.persist(this.repo.removeMany('checkOffs', [...ids]));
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
    this.persist(this.repo.put('categories', c));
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
    if (this.categoryInUse(id)) return;
    this.set({ categories: this.state.categories.filter((c) => c.id !== id) });
    this.persist(this.repo.remove('categories', id));
  }

  private updateCategories(fn: (cs: Category[]) => Category[]) {
    const before = new Map(this.state.categories.map((c) => [c.id, c]));
    const next = sortCats(fn(this.state.categories));
    this.set({ categories: next });
    for (const c of next) if (before.get(c.id) !== c) this.persist(this.repo.put('categories', c));
  }

  // ---------- settings & backup ----------

  updateSettings(patch: Partial<Settings>) {
    const s = { ...this.state.settings, ...patch, updatedAt: Date.now() };
    this.set({ settings: s });
    this.persist(this.repo.put('settings', s));
  }

  exportBackup(): BackupFile {
    const { tasks, categories, checkOffs, settings } = this.state;
    return {
      app: 'MyTrack', schemaVersion: SCHEMA_VERSION, exportedAt: new Date().toISOString(),
      tasks, categories, checkOffs, settings,
    };
  }

  async importBackup(b: BackupFile): Promise<void> {
    const snap: Snapshot = {
      tasks: b.tasks, categories: b.categories, checkOffs: b.checkOffs,
      settings: { ...b.settings, lastBackupAt: Date.now(), updatedAt: Date.now() },
    };
    await this.repo.replaceAll(snap);
    this.set({
      tasks: snap.tasks, categories: sortCats(snap.categories), checkOffs: snap.checkOffs,
      settings: snap.settings!, saveError: null,
    });
  }
}

function sortCats(cs: Category[]): Category[] {
  return [...cs].sort((a, b) => a.order - b.order);
}

/** Checks a parsed JSON file and returns a backup or an error message. */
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
  return {
    ...b,
    tasks: b.tasks.map((t) => ({ ...t, pauses: Array.isArray(t.pauses) ? t.pauses : [] })),
  } as BackupFile;
}
