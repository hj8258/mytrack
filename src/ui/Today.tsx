import { useEffect, useRef, useState } from 'preact/hooks';
import { addDays, formatLong, type ISODate } from '../domain/dates';
import { isFlexible, type Task } from '../domain/model';
import { scheduleFamily, shortSchedule } from '../domain/labels';
import './freq.css';
import './daydetail.css';
import { itemsForDay, periodScore, quotaPeriod, quotaState } from '../domain/scoring';
import { Banner, Check, Ring, TaskBadge, groupByCategory } from './components';
import { isIOS, isStandalone, useStore } from './hooks';

interface Props {
  today: ISODate;
  date: ISODate;
  setDate: (d: ISODate) => void;
  goTo: (screen: 'tasks' | 'settings') => void;
  installPrompt: { prompt: () => void } | null;
}

type Row = { task: Task; kind: 'fixed' | 'flex'; done: boolean };

export function Today({ today, date, setDate, goTo, installPrompt }: Props) {
  const [state, store] = useStore();
  const { tasks, index, categories, settings } = state;
  const isFuture = date > today;
  const live = tasks.filter((t) => !t.archivedOn || date < t.archivedOn);
  const { fixed, flexible } = itemsForDay(live, date);
  const score = periodScore('day', date, tasks, index, today);
  const dateInput = useRef<HTMLInputElement>(null);

  const rows: Row[] = [
    ...fixed.map((t) => {
      const done = index.slotsDone(t.id, date);
      return { task: t, kind: 'fixed' as const, done: t.slots.every((_, i) => done.has(i)) };
    }),
    ...flexible.map((t) => {
      const p = quotaPeriod(t, date);
      const q = quotaState(t, index, p.from, p.to, today);
      return { task: t, kind: 'flex' as const, done: !!q && q.done >= q.times };
    }),
  ];
  const groups = groupByCategory(rows, categories).map((g) => ({
    ...g,
    items: [...g.items].sort((a, b) => Number(a.done) - Number(b.done) || a.task.name.localeCompare(b.task.name)),
  }));

  const backupDue = settings.backupReminderDays > 0 && tasks.length > 0 &&
    Date.now() - (settings.lastBackupAt ?? settings.firstUseAt) > settings.backupReminderDays * 86_400_000;
  const showInstall = !isStandalone() && !settings.installHintDismissed && (isIOS() || installPrompt);
  const dayLabel = date === today ? 'Today' : date === addDays(today, -1) ? 'Yesterday' : date === addDays(today, 1) ? 'Tomorrow' : null;
  const fixedDue = score.due;

  return (
    <section class="screen today">
      <header class="date-bar">
        <button type="button" class="icon-btn" onClick={() => setDate(addDays(date, -1))} aria-label="Previous day">‹</button>
        <button type="button" class="date-title" onClick={() => dateInput.current?.showPicker?.() ?? dateInput.current?.click()}>
          <span class="eyebrow">{dayLabel ?? ' '}</span>
          <span>{formatLong(date)}</span>
          <input
            ref={dateInput} type="date" class="sr-date" value={date} aria-label="Pick a date"
            onChange={(e) => e.currentTarget.value && setDate(e.currentTarget.value)}
          />
        </button>
        <button type="button" class="icon-btn" onClick={() => setDate(addDays(date, 1))} aria-label="Next day">›</button>
      </header>
      {date !== today && (
        <button type="button" class="link-btn back-today" onClick={() => setDate(today)}>Back to today</button>
      )}

      {state.saveError && <Banner kind="error">{state.saveError}</Banner>}
      {backupDue && date === today && (
        <Banner kind="warn">
          {settings.lastBackupAt ? 'Your last backup is more than ' + settings.backupReminderDays + ' days old.' : 'You haven’t made a backup yet.'}{' '}
          <button type="button" class="link-btn" onClick={() => goTo('settings')}>Back up now</button>
        </Banner>
      )}
      {showInstall && date === today && (
        <Banner onClose={() => store.updateSettings({ installHintDismissed: true })}>
          {installPrompt
            ? <>Install MyTrack for quick access. <button type="button" class="link-btn" onClick={() => installPrompt.prompt()}>Install</button></>
            : <>Install MyTrack: tap <strong>Share</strong> <ShareGlyph />, then <strong>Add to Home Screen</strong>. This also keeps your data safer.</>}
        </Banner>
      )}

      {tasks.length === 0 ? (
        <div class="empty">
          <div class="empty-mark">✓</div>
          <h2>Welcome to MyTrack</h2>
          <p>Add the things you want to do regularly, like a daily pill or exercise three times a week. Then tick them off here.</p>
          <button type="button" class="btn primary" onClick={() => goTo('tasks')}>Add your first task</button>
        </div>
      ) : (
        <>
          <div class="summary card">
            <Ring pct={isFuture ? null : score.pct} />
            <div>
              <h2>{isFuture ? 'Upcoming' : fixedDue === 0 ? 'Nothing scheduled' : score.done === score.due ? 'All done!' : `${score.done} of ${score.due} done`}</h2>
              <p class="muted">
                {isFuture ? 'You can check off items once the day comes.'
                  : fixedDue === 0 ? 'No fixed items are due this day.'
                  : date === today ? 'Today’s score so far.' : 'Score for this day.'}
              </p>
            </div>
          </div>

          {rows.length === 0 && <p class="muted center pad">Nothing due on this day.</p>}

          {groups.map((g) => (
            <div class="group" key={g.id}>
              <h3 class="group-title">{g.name}</h3>
              <ul class="list card">
                {g.items.map((r) => r.kind === 'fixed'
                  ? <FixedRow key={r.task.id} task={r.task} date={date} disabled={isFuture} past={date < today} />
                  : <FlexRow key={r.task.id} task={r.task} date={date} today={today} disabled={isFuture} />)}
              </ul>
            </div>
          ))}
        </>
      )}
    </section>
  );
}

function FixedRow({ task, date, disabled, past }: { task: Task; date: ISODate; disabled: boolean; past: boolean }) {
  const [state, store] = useStore();
  const done = state.index.slotsDone(task.id, date);
  const all = task.slots.every((_, i) => done.has(i));
  const single = task.slots.length <= 1;
  return (
    <li class={`row ${all ? 'done' : ''}`} style={{ '--c': task.color }}>
      <TaskBadge task={task} />
      <div class="row-main">
        <div class="row-title">{task.name}<Freq task={task} />{past && !all && <span class="missed-tag">{single ? 'Missed' : `${task.slots.length - task.slots.filter((_, i) => done.has(i)).length} missed`}</span>}</div>
        {task.notes && <div class="row-sub">{task.notes}</div>}
        {!single && (
          <div class="slots">
            {task.slots.map((s, i) => (
              <Check key={i} on={done.has(i)} label={s || `#${i + 1}`} disabled={disabled} onClick={() => store.toggleSlot(task.id, date, i)} />
            ))}
          </div>
        )}
      </div>
      {single && <Check on={done.has(0)} disabled={disabled} onClick={() => store.toggleSlot(task.id, date, 0)} />}
    </li>
  );
}

function FlexRow({ task, date, today, disabled }: { task: Task; date: ISODate; today: ISODate; disabled: boolean }) {
  const [state, store] = useStore();
  const [pulse, setPulse] = useState(false);
  useEffect(() => { if (!pulse) return; const id = setTimeout(() => setPulse(false), 400); return () => clearTimeout(id); }, [pulse]);
  if (!isFlexible(task.schedule)) return null;
  const p = quotaPeriod(task, date);
  const q = quotaState(task, state.index, p.from, p.to, today);
  const doneCount = q?.done ?? state.index.countInRange(task, p.from, p.to);
  const times = task.schedule.times;
  const thisDay = state.index.onDay(task.id, date).length;
  const reached = doneCount >= times;
  const current = p.from <= today && today <= p.to;
  const unit = `${current ? 'this' : 'that'} ${task.schedule.kind === 'perWeek' ? 'week' : 'month'}`;

  return (
    <li class={`row ${reached ? 'done' : ''}`} style={{ '--c': task.color }}>
      <TaskBadge task={task} />
      <div class="row-main">
        <div class="row-title">{task.name}<Freq task={task} /></div>
        <div class="row-sub">
          <span class={`quota ${reached ? 'met' : ''}`}>{Math.min(doneCount, 99)} of {times} {unit}</span>
          {thisDay > 0 && <> · {thisDay}× on this day</>}
          {task.notes && <> · {task.notes}</>}
        </div>
        <div class="dots" aria-hidden="true">
          {Array.from({ length: Math.min(times, 21) }, (_, i) => <i key={i} class={i < doneCount ? 'on' : ''} />)}
        </div>
      </div>
      <div class="flex-btns">
        {thisDay > 0 && (
          <button type="button" class="icon-btn small" disabled={disabled} aria-label="Undo one" onClick={() => store.removeFlexCheck(task.id, date)}>−</button>
        )}
        <button
          type="button" class={`check ${pulse ? 'pulse' : ''} ${reached ? 'on' : ''}`} disabled={disabled} aria-label="Add one"
          onClick={() => { store.addFlexCheck(task.id, date); setPulse(true); }}
        >
          <span class="plus">+1</span>
        </button>
      </div>
    </li>
  );
}

function ShareGlyph() {
  return (
    <svg viewBox="0 0 24 24" width="15" height="15" style={{ verticalAlign: '-2px' }} aria-label="Share icon">
      <path d="M12 3v12M8 7l4-4 4 4M5 11v9h14v-9" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" />
    </svg>
  );
}

function Freq({ task }: { task: Task }) {
  return <span class={`freq freq-${scheduleFamily(task.schedule)}`}>{shortSchedule(task.schedule)}</span>;
}
