import { weekdayShort } from './dates';
import type { Schedule } from './model';

function ordinal(n: number): string {
  const s = n % 100 >= 11 && n % 100 <= 13 ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' } as Record<number, string>)[n % 10] ?? 'th';
  return `${n}${s}`;
}

export type ScheduleFamily = 'daily' | 'days' | 'weekly' | 'monthly';

/** Groups schedules for color-coding: daily, every few days, weekly, monthly. */
export function scheduleFamily(s: Schedule): ScheduleFamily {
  switch (s.kind) {
    case 'daily': return 'daily';
    case 'everyNDays': return s.n === 1 ? 'daily' : 'days';
    case 'weekdays': return s.days.length === 7 ? 'daily' : 'weekly';
    case 'everyNWeeks':
    case 'perWeek': return 'weekly';
    default: return 'monthly';
  }
}

/** Short label for a list row, e.g. "Daily", "Mon, Wed, Fri", "Monthly · 15th", "3× a week". */
export function shortSchedule(s: Schedule): string {
  switch (s.kind) {
    case 'daily':
      return 'Daily';
    case 'weekdays': {
      const sorted = [...s.days].sort((a, b) => a - b);
      if (sorted.length === 7) return 'Daily';
      if (sorted.join() === '1,2,3,4,5') return 'Weekdays';
      if (sorted.join() === '6,7') return 'Weekends';
      if (sorted.length === 1) return `Weekly · ${weekdayShort(sorted[0])}`;
      return sorted.map(weekdayShort).join(', ');
    }
    case 'everyNDays':
      return s.n === 1 ? 'Daily' : `Every ${s.n} days`;
    case 'everyNWeeks': {
      const days = [...s.days].sort((a, b) => a - b).map(weekdayShort).join(', ');
      return s.n === 1 ? `Weekly · ${days}` : `Every ${s.n} weeks · ${days}`;
    }
    case 'monthlyDate':
      return `Monthly · ${ordinal(s.day)}`;
    case 'monthlyWeekday':
      return `Monthly · ${s.nth === -1 ? 'last' : ordinal(s.nth)} ${weekdayShort(s.weekday)}`;
    case 'perWeek':
      return `${s.times}× a week`;
    case 'perMonth':
      return `${s.times}× a month`;
  }
}
