import { formatLong, type ISODate } from '../domain/dates';
import type { Task } from '../domain/model';
import { itemsForDay, periodScore } from '../domain/scoring';
import { Modal, TaskBadge } from './components';
import { useStore } from './hooks';
import './daydetail.css';

interface Line { task: Task; slot?: string; extra?: string }

/** One day's score with everything that was done and everything that was missed. */
export function DayDetail({ date, today, onClose, onOpenDay }: {
  date: ISODate; today: ISODate; onClose: () => void; onOpenDay: (d: ISODate) => void;
}) {
  const [state] = useStore();
  const { tasks, index } = state;
  const score = periodScore('day', date, tasks, index, today);
  const { fixed, flexible } = itemsForDay(tasks, date);

  const missed: Line[] = [];
  const done: Line[] = [];
  for (const t of fixed) {
    const slotsDone = index.slotsDone(t.id, date);
    const names = t.slots.length > 1 ? t.slots : [''];
    names.forEach((s, i) => (slotsDone.has(i) ? done : missed).push({ task: t, slot: s || undefined }));
  }
  for (const t of flexible) {
    const n = index.onDay(t.id, date).length;
    if (n > 0) done.push({ task: t, extra: n > 1 ? `${n}×` : undefined });
  }
  const sortByName = (a: Line, b: Line) => a.task.name.localeCompare(b.task.name);
  missed.sort(sortByName);
  done.sort(sortByName);

  const list = (lines: Line[], kind: 'missed' | 'done') => (
    <ul class={`dd-list ${kind}`}>
      {lines.map((l, i) => (
        <li key={i}>
          <TaskBadge task={l.task} />
          <span class="dd-name">{l.task.name}</span>
          {l.slot && <span class="dd-slot">{l.slot}</span>}
          {l.extra && <span class="dd-slot">{l.extra}</span>}
        </li>
      ))}
    </ul>
  );

  return (
    <Modal title={formatLong(date)} onClose={onClose}>
      <div class="dd-score">
        <strong>{score.pct === null ? '–' : `${score.pct}%`}</strong>
        <span class="muted">{score.due ? `${score.done} of ${score.due} done` : 'Nothing fixed was due this day'}</span>
      </div>

      {missed.length > 0 && (
        <>
          <h3 class="dd-head missed">Missed ({missed.length})</h3>
          {list(missed, 'missed')}
        </>
      )}
      {done.length > 0 && (
        <>
          <h3 class="dd-head">Done ({done.length})</h3>
          {list(done, 'done')}
        </>
      )}
      {missed.length === 0 && score.due > 0 && <p class="dd-all">Nothing missed. Well done!</p>}

      <div class="stack">
        <button type="button" class="btn primary" onClick={() => onOpenDay(date)}>Open this day to change check-offs</button>
      </div>
    </Modal>
  );
}
