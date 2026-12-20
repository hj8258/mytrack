import {
  type ISODate, daysInMonth, diffDays, fromParts, parse, weekday, weekStart, weekdayName, weekdayShort,
} from './dates';
import { type Schedule, type Task, isFlexible } from './model';

/** True if the task exists, has started, isn't archived and isn't paused on this day. */
export function isActiveOn(task: Task, d: ISODate): boolean {
  if (d < task.startDate) return false;
  if (task.archivedOn && d >= task.archivedOn) return false;
  for (const p of task.pauses) {
    if (d >= p.from && (p.to === undefined || d <= p.to)) return false;
  }
  return true;
}

export function isPausedNow(task: Task): boolean {
  return task.pauses.some((p) => p.to === undefined);
}

/** Day of month (1–31) of the nth weekday in a month; nth = -1 means the last one. */
export function nthWeekdayOfMonth(y: number, m: number, wd: number, nth: number): number {
  const first = fromParts(y, m, 1);
  const firstWd = weekday(first);
  const firstMatch = 1 + ((wd - firstWd + 7) % 7);
  if (nth > 0) return firstMatch + (nth - 1) * 7;
  const dim = daysInMonth(y, m);
  let last = firstMatch;
  while (last + 7 <= dim) last += 7;
  return last;
}

/** Whether a fixed schedule falls on this day, ignoring start/pause/archive. */
export function scheduleMatches(s: Schedule, startDate: ISODate, d: ISODate): boolean {
  switch (s.kind) {
    case 'daily':
      return true;
    case 'weekdays':
      return s.days.includes(weekday(d));
    case 'everyNDays': {
      const diff = diffDays(d, startDate);
      return diff >= 0 && diff % Math.max(1, s.n) === 0;
    }
    case 'everyNWeeks': {
      const weeks = diffDays(weekStart(d), weekStart(startDate)) / 7;
      return weeks >= 0 && weeks % Math.max(1, s.n) === 0 && s.days.includes(weekday(d));
    }
    case 'monthlyDate': {
      const { y, m, day } = parse(d);
      return day === Math.min(s.day, daysInMonth(y, m));
    }
    case 'monthlyWeekday': {
      const { y, m, day } = parse(d);
      return day === nthWeekdayOfMonth(y, m, s.weekday, s.nth);
    }
    case 'perWeek':
    case 'perMonth':
      return false;
  }
}

/** Whether a fixed task is due on this day. Flexible tasks are never "due on a day". */
export function isDueOn(task: Task, d: ISODate): boolean {
  if (isFlexible(task.schedule)) return false;
  return isActiveOn(task, d) && scheduleMatches(task.schedule, task.startDate, d);
}

const NTH = { 1: 'first', 2: 'second', 3: 'third', 4: 'fourth', [-1]: 'last' } as Record<number, string>;

function ordinal(n: number): string {
  const s = n % 100 >= 11 && n % 100 <= 13 ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' } as Record<number, string>)[n % 10] ?? 'th';
  return `${n}${s}`;
}

function dayList(days: number[]): string {
  const sorted = [...days].sort((a, b) => a - b);
  if (sorted.length === 7) return 'every day';
  if (sorted.join() === '1,2,3,4,5') return 'weekdays';
  if (sorted.join() === '6,7') return 'weekends';
  if (sorted.length === 1) return weekdayName(sorted[0]);
  return sorted.map(weekdayShort).join(', ');
}

/** Plain-language summary, e.g. "Every 2 weeks on Saturday". */
export function describeSchedule(s: Schedule): string {
  switch (s.kind) {
    case 'daily':
      return 'Every day';
    case 'weekdays':
      return s.days.length === 0 ? 'No days chosen' : `Every ${dayList(s.days)}`.replace('Every every day', 'Every day');
    case 'everyNDays':
      return s.n === 1 ? 'Every day' : `Every ${s.n} days`;
    case 'everyNWeeks':
      if (s.days.length === 0) return 'No days chosen';
      return s.n === 1 ? `Every week on ${dayList(s.days)}` : `Every ${s.n} weeks on ${dayList(s.days)}`;
    case 'monthlyDate':
      return s.day >= 29 ? `Monthly on the ${ordinal(s.day)} (or the last day)` : `Monthly on the ${ordinal(s.day)}`;
    case 'monthlyWeekday':
      return `Monthly on the ${NTH[s.nth]} ${weekdayName(s.weekday)}`;
    case 'perWeek':
      return `${s.times}× a week, any days`;
    case 'perMonth':
      return `${s.times}× a month, any days`;
  }
}

/** Validation for the editor. Returns an error message or null. */
export function validateSchedule(s: Schedule): string | null {
  switch (s.kind) {
    case 'weekdays':
    case 'everyNWeeks':
      if (s.days.length === 0) return 'Choose at least one weekday.';
      if (s.kind === 'everyNWeeks' && !(s.n >= 1 && s.n <= 52)) return 'Weeks must be between 1 and 52.';
      return null;
    case 'everyNDays':
      return s.n >= 1 && s.n <= 365 ? null : 'Days must be between 1 and 365.';
    case 'monthlyDate':
      return s.day >= 1 && s.day <= 31 ? null : 'Day must be between 1 and 31.';
    case 'perWeek':
      return s.times >= 1 && s.times <= 21 ? null : 'Times per week must be between 1 and 21.';
    case 'perMonth':
      return s.times >= 1 && s.times <= 62 ? null : 'Times per month must be between 1 and 62.';
    default:
      return null;
  }
}
