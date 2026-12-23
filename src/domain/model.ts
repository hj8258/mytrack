import type { ISODate } from './dates';

/** Weekday numbers: 1 = Monday … 7 = Sunday. */
export type Schedule =
  | { kind: 'daily' }
  | { kind: 'weekdays'; days: number[] }
  | { kind: 'everyNDays'; n: number }
  | { kind: 'everyNWeeks'; n: number; days: number[] }
  | { kind: 'monthlyDate'; day: number }
  | { kind: 'monthlyWeekday'; nth: 1 | 2 | 3 | 4 | -1; weekday: number }
  | { kind: 'perWeek'; times: number }
  | { kind: 'perMonth'; times: number };

export type FixedSchedule = Exclude<Schedule, { kind: 'perWeek' } | { kind: 'perMonth' }>;
export type FlexibleSchedule = Extract<Schedule, { kind: 'perWeek' } | { kind: 'perMonth' }>;

export function isFlexible(s: Schedule): s is FlexibleSchedule {
  return s.kind === 'perWeek' || s.kind === 'perMonth';
}

/** A period during which the task was paused. `to` is the last paused day; open while still paused. */
export interface PauseRange {
  from: ISODate;
  to?: ISODate;
}

export interface Task {
  id: string;
  name: string;
  categoryId: string;
  color: string;
  icon?: string;
  notes?: string;
  schedule: Schedule;
  /** Named slots for fixed schedules, e.g. ['Morning', 'Evening']. Always at least one entry. */
  slots: string[];
  startDate: ISODate;
  pauses: PauseRange[];
  /** Set when the task is deleted but its history is kept. Not due from this day on. */
  archivedOn?: ISODate;
  createdAt: number;
  updatedAt: number;
  /** Set when the record is deleted. It stays stored so sync can pass the deletion on. */
  deletedAt?: number;
}

export interface Category {
  id: string;
  name: string;
  order: number;
  createdAt: number;
  updatedAt: number;
  /** Set when the record is deleted. It stays stored so sync can pass the deletion on. */
  deletedAt?: number;
}

export interface CheckOff {
  /** Predictable for fixed tasks (see fixedCheckId), random for flexible ones. */
  id: string;
  taskId: string;
  /** The day this check-off counts for. */
  date: ISODate;
  /** Slot index for fixed tasks; always 0 for flexible tasks. */
  slot: number;
  /** When the user tapped it. */
  at: number;
  createdAt: number;
  updatedAt: number;
  /** Set when the record is deleted. It stays stored so sync can pass the deletion on. */
  deletedAt?: number;
}

export interface Settings {
  id: 'settings';
  firstUseAt: number;
  lastBackupAt?: number;
  /** 0 = backup reminder off. */
  backupReminderDays: number;
  installHintDismissed?: boolean;
  updatedAt: number;
}

/** 2 (app 0.4.0): deletedAt markers, predictable IDs for check-offs of fixed tasks. */
export const SCHEMA_VERSION = 2;

export interface BackupFile {
  app: 'MyTrack';
  schemaVersion: number;
  exportedAt: string;
  tasks: Task[];
  categories: Category[];
  checkOffs: CheckOff[];
  settings: Settings;
}
