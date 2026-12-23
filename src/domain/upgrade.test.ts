import { describe, expect, it } from 'vitest';
import { addDays, weekday } from './dates';
import type { CheckOff, Schedule, Task } from './model';
import { CheckIndex, periodScore } from './scoring';
import { fixedCheckId, upgradeCheckOffs } from './upgrade';

function task(id: string, schedule: Schedule, slots = ['']): Task {
  return {
    id, name: id, categoryId: 'c', color: '#000', schedule, slots,
    startDate: '2026-10-01', pauses: [], createdAt: 0, updatedAt: 0,
  };
}
const check = (id: string, taskId: string, date: string, slot = 0, at = 0): CheckOff =>
  ({ id, taskId, date, slot, at, createdAt: at, updatedAt: at });

describe('upgrade of check-offs to version 2', () => {
  const daily = task('daily', { kind: 'daily' }, ['Morning', 'Evening']);
  const flex = task('flex', { kind: 'perWeek', times: 3 });

  it('gives fixed check-offs predictable IDs and leaves flexible and unknown ones alone', () => {
    const list = [check('a', 'daily', '2026-12-01', 1), check('b', 'flex', '2026-12-01'), check('c', 'gone', '2026-12-01')];
    expect(upgradeCheckOffs([daily, flex], list).map((c) => c.id)).toEqual(['daily|2026-12-01|1', 'b', 'c']);
  });

  it('drops nothing when one item has several check-offs', () => {
    const list = [check('late', 'daily', '2026-12-01', 0, 20), check('early', 'daily', '2026-12-01', 0, 10)];
    const up = upgradeCheckOffs([daily], list);
    expect(up.map((c) => c.id)).toEqual(['late', fixedCheckId('daily', '2026-12-01', 0)]);
    expect(upgradeCheckOffs([daily], up)).toEqual(up);
  });

  it('keeps every day, week and month score identical', () => {
    const tasks = [
      daily, flex,
      task('weekdays', { kind: 'weekdays', days: [1, 3, 5] }),
      task('every3', { kind: 'everyNDays', n: 3 }),
      task('monthly', { kind: 'monthlyDate', day: 31 }),
      task('quota', { kind: 'perMonth', times: 5 }),
    ];
    let seed = 7;
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const checks: CheckOff[] = [];
    for (let i = 0; i < 90; i++) {
      const date = addDays('2026-10-01', i);
      for (const t of tasks) {
        for (let slot = 0; slot < t.slots.length; slot++) {
          const times = random() < 0.1 ? 2 : random() < 0.6 ? 1 : 0;
          for (let k = 0; k < times; k++) checks.push(check(`id${checks.length}`, t.id, date, slot, checks.length));
        }
      }
    }
    const upgraded = upgradeCheckOffs(tasks, checks);
    expect(upgraded).toHaveLength(checks.length);
    expect(new Set(upgraded.map((c) => c.id)).size).toBe(checks.length);
    const today = '2026-12-23';
    const scores = (list: CheckOff[]) => {
      const idx = new CheckIndex(list);
      const out = [];
      for (let i = 0; i < 90; i++) {
        const d = addDays('2026-10-01', i);
        out.push(periodScore('day', d, tasks, idx, today));
        if (weekday(d) === 1) out.push(periodScore('week', d, tasks, idx, today));
        if (d.endsWith('-01')) out.push(periodScore('month', d, tasks, idx, today));
      }
      return out;
    };
    expect(scores(upgraded)).toEqual(scores(checks));
  });
});
