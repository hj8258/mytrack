import { describe, expect, it } from 'vitest';
import { addDays, dayNumber, eachDay, weekday, weekStart } from './dates';
import type { CheckOff, Schedule, Task } from './model';
import { describeSchedule, isDueOn, nthWeekdayOfMonth, validateSchedule } from './schedule';
import { CheckIndex, periodScore, quotaState, weeksOfMonth } from './scoring';

let n = 0;
function task(schedule: Schedule, extra: Partial<Task> = {}): Task {
  return {
    id: `t${++n}`, name: 'Task', categoryId: 'c', color: '#000', schedule, slots: [''],
    startDate: '2026-01-01', pauses: [], createdAt: 0, updatedAt: 0, ...extra,
  };
}
function check(t: Task, date: string, slot = 0): CheckOff {
  return { id: `${t.id}-${date}-${slot}-${Math.random()}`, taskId: t.id, date, slot, at: 0, createdAt: 0, updatedAt: 0 };
}
const dueDays = (t: Task, from: string, to: string) => [...eachDay(from, to)].filter((d) => isDueOn(t, d));

describe('dates', () => {
  it('knows weekdays', () => {
    expect(weekday('2026-12-21')).toBe(1); // Monday
    expect(weekday('2026-12-20')).toBe(7); // Sunday
    expect(weekStart('2026-12-20')).toBe('2026-12-14');
  });
  it('is not shifted by daylight saving', () => {
    expect(addDays('2026-03-07', 1)).toBe('2026-03-08');
    expect(addDays('2026-03-08', 1)).toBe('2026-03-09');
    expect(addDays('2026-10-31', 2)).toBe('2026-11-02');
    expect(dayNumber('2026-11-02') - dayNumber('2026-10-31')).toBe(2);
  });
  it('handles leap years', () => {
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29');
    expect(addDays('2027-02-28', 1)).toBe('2027-03-01');
  });
});

describe('schedules', () => {
  it('daily', () => {
    expect(dueDays(task({ kind: 'daily' }), '2026-01-01', '2026-01-07')).toHaveLength(7);
  });
  it('respects start date', () => {
    const t = task({ kind: 'daily' }, { startDate: '2026-01-05' });
    expect(dueDays(t, '2026-01-01', '2026-01-07')).toEqual(['2026-01-05', '2026-01-06', '2026-01-07']);
  });
  it('specific weekdays', () => {
    const t = task({ kind: 'weekdays', days: [1, 3, 5] });
    expect(dueDays(t, '2026-12-14', '2026-12-20')).toEqual(['2026-12-14', '2026-12-16', '2026-12-18']);
  });
  it('every N days from start', () => {
    const t = task({ kind: 'everyNDays', n: 3 }, { startDate: '2026-12-01' });
    expect(dueDays(t, '2026-12-01', '2026-12-10')).toEqual(['2026-12-01', '2026-12-04', '2026-12-07', '2026-12-10']);
  });
  it('every N days across a DST change', () => {
    const t = task({ kind: 'everyNDays', n: 2 }, { startDate: '2026-03-06' });
    expect(dueDays(t, '2026-03-06', '2026-03-12')).toEqual(['2026-03-06', '2026-03-08', '2026-03-10', '2026-03-12']);
  });
  it('every 2 weeks on Saturday, counted from the start week', () => {
    const t = task({ kind: 'everyNWeeks', n: 2, days: [6] }, { startDate: '2026-12-02' }); // Wed of week 30 Nov
    expect(dueDays(t, '2026-11-30', '2026-12-31')).toEqual(['2026-12-05', '2026-12-19']);
  });
  it('monthly on the 31st falls back to the last day', () => {
    const t = task({ kind: 'monthlyDate', day: 31 });
    expect(dueDays(t, '2026-01-01', '2026-04-30')).toEqual(['2026-01-31', '2026-02-28', '2026-03-31', '2026-04-30']);
    expect(dueDays(t, '2028-02-01', '2028-02-29')).toEqual(['2028-02-29']);
  });
  it('monthly on the first Monday and last Friday', () => {
    expect(nthWeekdayOfMonth(2026, 12, 1, 1)).toBe(7);
    expect(nthWeekdayOfMonth(2026, 12, 5, -1)).toBe(25);
    expect(nthWeekdayOfMonth(2027, 1, 5, -1)).toBe(29);
    const t = task({ kind: 'monthlyWeekday', nth: 1, weekday: 1 });
    expect(dueDays(t, '2027-01-01', '2027-03-31')).toEqual(['2027-01-04', '2027-02-01', '2027-03-01']);
  });
  it('pauses and archive', () => {
    const t = task({ kind: 'daily' }, { pauses: [{ from: '2026-01-03', to: '2026-01-04' }], archivedOn: '2026-01-07' });
    expect(dueDays(t, '2026-01-01', '2026-01-10')).toEqual(['2026-01-01', '2026-01-02', '2026-01-05', '2026-01-06']);
    const open = task({ kind: 'daily' }, { pauses: [{ from: '2026-01-03' }] });
    expect(dueDays(open, '2026-01-01', '2026-01-10')).toEqual(['2026-01-01', '2026-01-02']);
  });
  it('flexible tasks are never due on a day', () => {
    expect(dueDays(task({ kind: 'perWeek', times: 3 }), '2026-01-01', '2026-01-31')).toEqual([]);
  });
  it('describes schedules in plain language', () => {
    expect(describeSchedule({ kind: 'everyNWeeks', n: 2, days: [6] })).toBe('Every 2 weeks on Saturday');
    expect(describeSchedule({ kind: 'weekdays', days: [5, 1, 3] })).toBe('Every Mon, Wed, Fri');
    expect(describeSchedule({ kind: 'weekdays', days: [1, 2, 3, 4, 5, 6, 7] })).toBe('Every day');
    expect(describeSchedule({ kind: 'monthlyWeekday', nth: -1, weekday: 5 })).toBe('Monthly on the last Friday');
    expect(describeSchedule({ kind: 'monthlyDate', day: 15 })).toBe('Monthly on the 15th');
    expect(validateSchedule({ kind: 'weekdays', days: [] })).not.toBeNull();
  });
});

describe('scoring', () => {
  const today = '2026-12-20'; // Sunday

  it('day score counts slots', () => {
    const pill = task({ kind: 'daily' }, { slots: ['Morning', 'Evening'] });
    const idx = new CheckIndex([check(pill, '2026-12-19', 0)]);
    expect(periodScore('day', '2026-12-19', [pill], idx, today)).toEqual({ done: 1, due: 2, pct: 50 });
  });
  it('a duplicate check-off of the same slot counts once', () => {
    const pill = task({ kind: 'daily' });
    const idx = new CheckIndex([check(pill, '2026-12-19'), check(pill, '2026-12-19')]);
    expect(periodScore('day', '2026-12-19', [pill], idx, today).pct).toBe(100);
  });
  it('nothing due gives null, not 0%', () => {
    const gym = task({ kind: 'weekdays', days: [1] });
    expect(periodScore('day', '2026-12-20', [gym], new CheckIndex([]), today).pct).toBeNull();
  });
  it('future days in the current period do not count', () => {
    const t = task({ kind: 'daily' });
    const idx = new CheckIndex([check(t, '2026-12-14'), check(t, '2026-12-15')]);
    // Wednesday 16 Dec as "today": Mon+Tue done, Wed open → 2 of 3
    expect(periodScore('week', '2026-12-16', [t], idx, '2026-12-16')).toEqual({ done: 2, due: 3, pct: 67 });
  });
  it('weekly quota counts once reached or once the week ends', () => {
    const ex = task({ kind: 'perWeek', times: 3 });
    const idx = new CheckIndex([check(ex, '2026-12-14'), check(ex, '2026-12-15')]);
    // Week still running, 2 of 3: not in the percentage yet
    expect(periodScore('week', '2026-12-16', [ex], idx, '2026-12-16').due).toBe(0);
    // Week ended with 2 of 3
    expect(periodScore('week', '2026-12-16', [ex], idx, '2026-12-21')).toEqual({ done: 2, due: 3, pct: 67 });
    // Reached early: counts while running
    const idx3 = new CheckIndex([check(ex, '2026-12-14'), check(ex, '2026-12-14'), check(ex, '2026-12-15')]);
    expect(periodScore('week', '2026-12-16', [ex], idx3, '2026-12-16')).toEqual({ done: 3, due: 3, pct: 100 });
  });
  it('extra check-offs beyond the quota earn nothing', () => {
    const ex = task({ kind: 'perWeek', times: 2 });
    const idx = new CheckIndex(['2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17'].map((d) => check(ex, d)));
    expect(periodScore('week', '2026-12-14', [ex], idx, today)).toEqual({ done: 2, due: 2, pct: 100 });
  });
  it('a week belongs to the month its Monday falls in', () => {
    // Dec 2026: Mondays 7, 14, 21, 28 (week of 30 Nov belongs to November)
    expect(weeksOfMonth('2026-12-10')).toEqual(['2026-12-07', '2026-12-14', '2026-12-21', '2026-12-28']);
    // June 2026 starts on a Monday
    expect(weeksOfMonth('2026-06-15')[0]).toBe('2026-06-01');
  });
  it('month score combines fixed, monthly and weekly quotas', () => {
    const daily = task({ kind: 'daily' }, { startDate: '2026-12-01' });
    const monthly = task({ kind: 'perMonth', times: 2 });
    const weekly = task({ kind: 'perWeek', times: 1 });
    const checks = [
      ...[...eachDay('2026-12-01', '2026-12-10')].map((d) => check(daily, d)),
      check(monthly, '2026-12-05'),
      check(weekly, '2026-12-08'),
    ];
    const s = periodScore('month', '2026-12-15', [daily, monthly, weekly], new CheckIndex(checks), '2026-12-15');
    // fixed: 10 of 15 (1–15 Dec). monthly 1/2 still running → excluded.
    // weekly: week 7 Dec done (1/1), week 14 Dec running & not reached → excluded. Weeks 21, 28 in future.
    expect(s).toEqual({ done: 11, due: 16, pct: 69 });
  });
  it('quota check-offs on paused days do not count', () => {
    const ex = task({ kind: 'perWeek', times: 2 }, { pauses: [{ from: '2026-12-15', to: '2026-12-16' }] });
    const idx = new CheckIndex([check(ex, '2026-12-14'), check(ex, '2026-12-15')]);
    expect(quotaState(ex, idx, '2026-12-14', '2026-12-20', '2026-12-22')?.done).toBe(1);
  });
  it('a task paused all week has no quota', () => {
    const ex = task({ kind: 'perWeek', times: 2 }, { pauses: [{ from: '2026-12-10' }] });
    expect(quotaState(ex, new CheckIndex([]), '2026-12-14', '2026-12-20', '2026-12-22')).toBeNull();
  });
});
