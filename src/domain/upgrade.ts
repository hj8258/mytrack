import type { ISODate } from './dates';
import { type CheckOff, type Task, isFlexible } from './model';

/**
 * ID of a check-off for a fixed task. The same item ticked on two devices gets the same ID,
 * so sync sees one record instead of two. Flexible tasks use random IDs (several per day are allowed).
 */
export function fixedCheckId(taskId: string, date: ISODate, slot: number): string {
  return `${taskId}|${date}|${slot}`;
}

/**
 * Upgrades version 1 check-offs to version 2: check-offs of fixed tasks get predictable IDs.
 * No record is dropped. If an item has several check-offs (possible when a flexible task became
 * a fixed one), the first gets the predictable ID and the others keep theirs.
 * Running it again changes nothing.
 */
export function upgradeCheckOffs(tasks: Task[], checkOffs: CheckOff[]): CheckOff[] {
  const fixed = new Set(tasks.filter((t) => t?.schedule && !isFlexible(t.schedule)).map((t) => t.id));
  const owner = new Map<string, CheckOff>();
  for (const c of checkOffs) {
    if (!fixed.has(c.taskId)) continue;
    const id = fixedCheckId(c.taskId, c.date, c.slot);
    const current = owner.get(id);
    if (!current || c.id === id || (current.id !== id && c.at < current.at)) owner.set(id, c);
  }
  return checkOffs.map((c) => {
    const id = fixedCheckId(c.taskId, c.date, c.slot);
    return owner.get(id) === c && c.id !== id ? { ...c, id } : c;
  });
}
