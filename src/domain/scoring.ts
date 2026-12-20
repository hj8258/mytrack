import {
  type ISODate, addDays, eachDay, minDate, monthEnd, monthStart, weekStart,
} from './dates';
import { type CheckOff, type Task, isFlexible } from './model';
import { isActiveOn, isDueOn } from './schedule';

export interface ScoreResult {
  done: number;
  due: number;
  /** Whole percent, or null when nothing was due. */
  pct: number | null;
}

export type PeriodKind = 'day' | 'week' | 'month';

/** Fast lookup of check-offs by task and day. */
export class CheckIndex {
  private byTaskDay = new Map<string, CheckOff[]>();
  private byTask = new Map<string, CheckOff[]>();

  constructor(checks: Iterable<CheckOff>) {
    for (const c of checks) {
      const k = `${c.taskId}|${c.date}`;
      (this.byTaskDay.get(k) ?? this.byTaskDay.set(k, []).get(k)!).push(c);
      (this.byTask.get(c.taskId) ?? this.byTask.set(c.taskId, []).get(c.taskId)!).push(c);
    }
  }

  onDay(taskId: string, d: ISODate): CheckOff[] {
    return this.byTaskDay.get(`${taskId}|${d}`) ?? [];
  }

  slotsDone(taskId: string, d: ISODate): Set<number> {
    return new Set(this.onDay(taskId, d).map((c) => c.slot));
  }

  /** Check-offs of a task in [from, to] that fall on days the task was active. */
  countInRange(task: Task, from: ISODate, to: ISODate): number {
    let n = 0;
    for (const c of this.byTask.get(task.id) ?? []) {
      if (c.date >= from && c.date <= to && isActiveOn(task, c.date)) n++;
    }
    return n;
  }
}

function result(done: number, due: number): ScoreResult {
  return { done, due, pct: due === 0 ? null : Math.round((done / due) * 100) };
}

function fixedTally(tasks: Task[], idx: CheckIndex, from: ISODate, to: ISODate, today: ISODate) {
  let done = 0;
  let due = 0;
  const last = minDate(to, today);
  if (from > last) return { done, due };
  for (const d of eachDay(from, last)) {
    for (const t of tasks) {
      if (!isDueOn(t, d)) continue;
      const slots = Math.max(1, t.slots.length);
      due += slots;
      for (const s of idx.slotsDone(t.id, d)) if (s < slots) done++;
    }
  }
  return { done, due };
}

export interface QuotaState {
  task: Task;
  from: ISODate;
  to: ISODate;
  done: number;
  times: number;
  /** True once the quota is reached or its period has ended: then it counts in the percentage. */
  counts: boolean;
}

/** State of a flexible task's quota for the period [from, to], or null if it doesn't apply. */
export function quotaState(task: Task, idx: CheckIndex, from: ISODate, to: ISODate, today: ISODate): QuotaState | null {
  if (!isFlexible(task.schedule) || from > today) return null;
  let active = false;
  for (const d of eachDay(from, to)) {
    if (isActiveOn(task, d)) { active = true; break; }
  }
  if (!active) return null;
  const done = idx.countInRange(task, from, to);
  const times = task.schedule.times;
  return { task, from, to, done, times, counts: done >= times || to < today };
}

/** The [from, to] of the quota period containing day d for a flexible task. */
export function quotaPeriod(task: Task, d: ISODate): { from: ISODate; to: ISODate } {
  if (task.schedule.kind === 'perWeek') {
    const from = weekStart(d);
    return { from, to: addDays(from, 6) };
  }
  return { from: monthStart(d), to: monthEnd(d) };
}

export function periodRange(kind: PeriodKind, anchor: ISODate): { from: ISODate; to: ISODate } {
  if (kind === 'day') return { from: anchor, to: anchor };
  if (kind === 'week') {
    const from = weekStart(anchor);
    return { from, to: addDays(from, 6) };
  }
  return { from: monthStart(anchor), to: monthEnd(anchor) };
}

/** Mondays whose weeks belong to the month of `anchor` (a week belongs to the month its Monday falls in). */
export function weeksOfMonth(anchor: ISODate): ISODate[] {
  const ms = monthStart(anchor);
  const me = monthEnd(anchor);
  let w = weekStart(ms);
  if (w < ms) w = addDays(w, 7);
  const out: ISODate[] = [];
  for (; w <= me; w = addDays(w, 7)) out.push(w);
  return out;
}

/** Score for a day, week or month. Pass a single task in `tasks` for a per-task score. */
export function periodScore(
  kind: PeriodKind, anchor: ISODate, tasks: Task[], idx: CheckIndex, today: ISODate,
): ScoreResult {
  const { from, to } = periodRange(kind, anchor);
  let { done, due } = fixedTally(tasks, idx, from, to, today);
  if (kind === 'day') return result(done, due);

  const add = (q: QuotaState | null) => {
    if (q && q.counts) {
      due += q.times;
      done += Math.min(q.done, q.times);
    }
  };
  for (const t of tasks) {
    if (t.schedule.kind === 'perWeek') {
      const mondays = kind === 'week' ? [from] : weeksOfMonth(anchor);
      for (const m of mondays) add(quotaState(t, idx, m, addDays(m, 6), today));
    } else if (t.schedule.kind === 'perMonth' && kind === 'month') {
      add(quotaState(t, idx, from, to, today));
    }
  }
  return result(done, due);
}

/** Daily scores (fixed items only) for every day in [from, to]. */
export function dailySeries(tasks: Task[], idx: CheckIndex, from: ISODate, to: ISODate, today: ISODate) {
  const out: { date: ISODate; score: ScoreResult }[] = [];
  for (const d of eachDay(from, to)) out.push({ date: d, score: periodScore('day', d, tasks, idx, today) });
  return out;
}

/** Items to show on a day: fixed tasks due that day and flexible tasks with an open quota period. */
export function itemsForDay(tasks: Task[], d: ISODate) {
  const fixed = tasks.filter((t) => isDueOn(t, d));
  const flexible = tasks.filter((t) => isFlexible(t.schedule) && isActiveOn(t, d));
  return { fixed, flexible };
}
