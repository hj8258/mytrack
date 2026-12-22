import { describe, expect, it } from 'vitest';
import { scheduleFamily, shortSchedule } from './labels';
describe('short schedule labels', () => {
  it('labels and families', () => {
    expect(shortSchedule({ kind: 'daily' })).toBe('Daily');
    expect(shortSchedule({ kind: 'weekdays', days: [5, 1, 3] })).toBe('Mon, Wed, Fri');
    expect(shortSchedule({ kind: 'everyNWeeks', n: 2, days: [6] })).toBe('Every 2 weeks · Sat');
    expect(shortSchedule({ kind: 'everyNWeeks', n: 1, days: [4] })).toBe('Weekly · Thu');
    expect(shortSchedule({ kind: 'monthlyDate', day: 15 })).toBe('Monthly · 15th');
    expect(shortSchedule({ kind: 'monthlyWeekday', nth: 1, weekday: 1 })).toBe('Monthly · 1st Mon');
    expect(shortSchedule({ kind: 'perWeek', times: 3 })).toBe('3× a week');
    expect(scheduleFamily({ kind: 'everyNDays', n: 3 })).toBe('days');
    expect(scheduleFamily({ kind: 'perMonth', times: 2 })).toBe('monthly');
    expect(scheduleFamily({ kind: 'weekdays', days: [1, 3] })).toBe('weekly');
  });
});
