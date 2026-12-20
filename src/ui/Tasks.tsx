import { useState } from 'preact/hooks';
import { type ISODate, weekdayShort } from '../domain/dates';
import { type Schedule, type Task, isFlexible } from '../domain/model';
import { describeSchedule, isPausedNow, validateSchedule } from '../domain/schedule';
import { COLORS, ICONS, Modal, TaskBadge, groupByCategory } from './components';
import { useStore } from './hooks';

export function Tasks({ today }: { today: ISODate }) {
  const [state] = useStore();
  const [editing, setEditing] = useState<Task | 'new' | null>(null);
  const live = state.tasks.filter((t) => !t.archivedOn);
  const groups = groupByCategory(live.map((task) => ({ task })), state.categories)
    .map((g) => ({ ...g, items: [...g.items].sort((a, b) => a.task.name.localeCompare(b.task.name)) }));

  return (
    <section class="screen">
      <header class="screen-head">
        <h1>Tasks</h1>
        <button type="button" class="btn primary" onClick={() => setEditing('new')}>+ New task</button>
      </header>
      {live.length === 0 && <p class="muted pad">No tasks yet. Tap “New task” to add one.</p>}
      {groups.map((g) => (
        <div class="group" key={g.id}>
          <h3 class="group-title">{g.name}</h3>
          <ul class="list card">
            {g.items.map(({ task }) => {
              const paused = isPausedNow(task);
              return (
                <li key={task.id} class={`row tap ${paused ? 'paused' : ''}`} style={{ '--c': task.color }}>
                  <button type="button" class="row-btn" onClick={() => setEditing(task)}>
                    <TaskBadge task={task} />
                    <div class="row-main">
                      <div class="row-title">{task.name} {paused && <span class="tag">Paused</span>}</div>
                      <div class="row-sub">
                        {describeSchedule(task.schedule)}
                        {!isFlexible(task.schedule) && task.slots.length > 1 && ` · ${task.slots.join(', ')}`}
                      </div>
                    </div>
                    <span class="chev" aria-hidden="true">›</span>
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
      {editing && <TaskEditor task={editing === 'new' ? null : editing} today={today} onClose={() => setEditing(null)} />}
    </section>
  );
}

type Kind = Schedule['kind'];
const KINDS: { kind: Kind; label: string }[] = [
  { kind: 'daily', label: 'Every day' },
  { kind: 'weekdays', label: 'On specific weekdays' },
  { kind: 'everyNDays', label: 'Every few days' },
  { kind: 'everyNWeeks', label: 'Every few weeks' },
  { kind: 'monthlyDate', label: 'Monthly on a date' },
  { kind: 'monthlyWeekday', label: 'Monthly on a weekday' },
  { kind: 'perWeek', label: 'A number of times per week' },
  { kind: 'perMonth', label: 'A number of times per month' },
];

interface Params { days: number[]; n: number; day: number; nth: 1 | 2 | 3 | 4 | -1; weekday: number; times: number }

function toParams(s: Schedule | undefined, today: ISODate): Params {
  const p: Params = { days: [1, 3, 5], n: 2, day: Number(today.slice(8)), nth: 1, weekday: 1, times: 3 };
  if (!s) return p;
  if ('days' in s) p.days = s.days;
  if ('n' in s) p.n = s.n;
  if ('day' in s) p.day = s.day;
  if ('nth' in s) { p.nth = s.nth; p.weekday = s.weekday; }
  if ('times' in s) p.times = s.times;
  return p;
}

function toSchedule(kind: Kind, p: Params): Schedule {
  switch (kind) {
    case 'daily': return { kind };
    case 'weekdays': return { kind, days: [...p.days].sort() };
    case 'everyNDays': return { kind, n: p.n };
    case 'everyNWeeks': return { kind, n: p.n, days: [...p.days].sort() };
    case 'monthlyDate': return { kind, day: p.day };
    case 'monthlyWeekday': return { kind, nth: p.nth, weekday: p.weekday };
    case 'perWeek': return { kind, times: p.times };
    case 'perMonth': return { kind, times: p.times };
  }
}

const SLOT_DEFAULTS = [[''], ['Morning', 'Evening'], ['Morning', 'Midday', 'Evening'], ['Morning', 'Midday', 'Evening', 'Night']];
const num = (v: string, fallback: number) => (Number.isFinite(parseInt(v, 10)) ? parseInt(v, 10) : fallback);

function TaskEditor({ task, today, onClose }: { task: Task | null; today: ISODate; onClose: () => void }) {
  const [state, store] = useStore();
  const [name, setName] = useState(task?.name ?? '');
  const [categoryId, setCategoryId] = useState(task?.categoryId ?? state.categories[0]?.id ?? '');
  const [newCat, setNewCat] = useState('');
  const [color, setColor] = useState(task?.color ?? COLORS[0]);
  const [icon, setIcon] = useState<string | undefined>(task?.icon ?? '💊');
  const [notes, setNotes] = useState(task?.notes ?? '');
  const [startDate, setStartDate] = useState(task?.startDate ?? today);
  const [kind, setKind] = useState<Kind>(task?.schedule.kind ?? 'daily');
  const [p, setP] = useState<Params>(toParams(task?.schedule, today));
  const [slots, setSlots] = useState<string[]>(task?.slots.length ? task.slots : ['']);
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const schedule = toSchedule(kind, p);
  const flexible = isFlexible(schedule);
  const setParam = <K extends keyof Params>(k: K, v: Params[K]) => setP({ ...p, [k]: v });
  const toggleDay = (d: number) => setParam('days', p.days.includes(d) ? p.days.filter((x) => x !== d) : [...p.days, d]);

  const setSlotCount = (n: number) => {
    const c = Math.max(1, Math.min(6, n));
    const def = SLOT_DEFAULTS[c - 1] ?? [];
    setSlots(Array.from({ length: c }, (_, i) => (slots.length === c ? slots[i] : def[i] ?? `#${i + 1}`)));
  };

  const save = () => {
    if (!name.trim()) return setError('Please enter a name.');
    const err = validateSchedule(schedule);
    if (err) return setError(err);
    let cat = categoryId;
    if (cat === '_new') {
      if (!newCat.trim()) return setError('Please enter a name for the new category.');
      cat = store.addCategory(newCat).id;
    }
    store.saveTask({
      id: task?.id, name: name.trim(), categoryId: cat, color, icon, notes: notes.trim() || undefined,
      schedule, slots: flexible ? [''] : slots.map((s) => s.trim()), startDate,
    });
    onClose();
  };

  if (confirmDelete && task) {
    return (
      <Modal title={`Delete “${task.name}”?`} onClose={() => setConfirmDelete(false)}>
        <p>You can keep its past check-offs in your scores, or remove everything.</p>
        <div class="stack">
          <button type="button" class="btn" onClick={() => { store.deleteTask(task.id, false, today); onClose(); }}>
            Delete, keep history in scores
          </button>
          <button type="button" class="btn danger" onClick={() => { store.deleteTask(task.id, true, today); onClose(); }}>
            Delete with all history
          </button>
          <button type="button" class="btn ghost" onClick={() => setConfirmDelete(false)}>Cancel</button>
        </div>
      </Modal>
    );
  }

  const paused = task && isPausedNow(task);

  return (
    <Modal title={task ? 'Edit task' : 'New task'} onClose={onClose}>
      <form class="form" onSubmit={(e) => { e.preventDefault(); save(); }}>
        <label class="field">
          <span>Name</span>
          <input value={name} onInput={(e) => setName(e.currentTarget.value)} placeholder="e.g. Blood pressure pill" autoFocus={!task} maxLength={80} />
        </label>

        <div class="preview" style={{ '--c': color }}>
          <TaskBadge task={{ ...(task ?? ({} as Task)), name: name || '?', color, icon }} />
          <div>
            <strong>{name || 'New task'}</strong>
            <div class="muted small">{validateSchedule(schedule) ?? describeSchedule(schedule)}{!flexible && slots.length > 1 ? ` · ${slots.length}× a day` : ''}</div>
          </div>
        </div>

        <label class="field">
          <span>Repeats</span>
          <select value={kind} onChange={(e) => setKind(e.currentTarget.value as Kind)}>
            {KINDS.map((k) => <option key={k.kind} value={k.kind}>{k.label}</option>)}
          </select>
        </label>

        {(kind === 'everyNDays' || kind === 'everyNWeeks') && (
          <label class="field inline">
            <span>Every</span>
            <input type="number" inputMode="numeric" min={1} max={kind === 'everyNDays' ? 365 : 52} value={p.n}
              onInput={(e) => setParam('n', num(e.currentTarget.value, 1))} />
            <span>{kind === 'everyNDays' ? 'days' : 'weeks'}</span>
          </label>
        )}

        {(kind === 'weekdays' || kind === 'everyNWeeks') && (
          <div class="field">
            <span>On</span>
            <div class="weekday-pick">
              {[1, 2, 3, 4, 5, 6, 7].map((d) => (
                <button type="button" key={d} class={p.days.includes(d) ? 'on' : ''} aria-pressed={p.days.includes(d)} onClick={() => toggleDay(d)}>
                  {weekdayShort(d)}
                </button>
              ))}
            </div>
          </div>
        )}

        {kind === 'monthlyDate' && (
          <label class="field inline">
            <span>On day</span>
            <input type="number" inputMode="numeric" min={1} max={31} value={p.day} onInput={(e) => setParam('day', num(e.currentTarget.value, 1))} />
            <span>of each month</span>
          </label>
        )}

        {kind === 'monthlyWeekday' && (
          <div class="field inline">
            <span>On the</span>
            <select value={p.nth} onChange={(e) => setParam('nth', Number(e.currentTarget.value) as Params['nth'])} aria-label="Which week">
              <option value={1}>first</option><option value={2}>second</option><option value={3}>third</option>
              <option value={4}>fourth</option><option value={-1}>last</option>
            </select>
            <select value={p.weekday} onChange={(e) => setParam('weekday', Number(e.currentTarget.value))} aria-label="Weekday">
              {[1, 2, 3, 4, 5, 6, 7].map((d) => <option key={d} value={d}>{['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'][d - 1]}</option>)}
            </select>
          </div>
        )}

        {flexible && (
          <label class="field inline">
            <input type="number" inputMode="numeric" min={1} max={kind === 'perWeek' ? 21 : 62} value={p.times}
              onInput={(e) => setParam('times', num(e.currentTarget.value, 1))} aria-label="Times" />
            <span>times per {kind === 'perWeek' ? 'week (Mon–Sun)' : 'calendar month'}</span>
          </label>
        )}

        {!flexible && (
          <div class="field">
            <span>Times per day</span>
            <div class="stepper">
              <button type="button" onClick={() => setSlotCount(slots.length - 1)} disabled={slots.length <= 1} aria-label="Fewer">−</button>
              <strong>{slots.length}</strong>
              <button type="button" onClick={() => setSlotCount(slots.length + 1)} disabled={slots.length >= 6} aria-label="More">+</button>
            </div>
            {slots.length > 1 && (
              <div class="slot-names">
                {slots.map((s, i) => (
                  <input key={i} value={s} maxLength={20} aria-label={`Name of time ${i + 1}`}
                    onInput={(e) => setSlots(slots.map((x, j) => (j === i ? e.currentTarget.value : x)))} />
                ))}
              </div>
            )}
          </div>
        )}

        <label class="field">
          <span>Category</span>
          <select value={categoryId} onChange={(e) => setCategoryId(e.currentTarget.value)}>
            {state.categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            <option value="_new">+ New category…</option>
          </select>
        </label>
        {categoryId === '_new' && (
          <label class="field">
            <span>New category name</span>
            <input value={newCat} onInput={(e) => setNewCat(e.currentTarget.value)} placeholder="e.g. Exercise" maxLength={30} />
          </label>
        )}

        <div class="field">
          <span>Color</span>
          <div class="swatches">
            {COLORS.map((c) => (
              <button type="button" key={c} class={c === color ? 'on' : ''} style={{ background: c }} aria-label={`Color ${c}`} aria-pressed={c === color} onClick={() => setColor(c)} />
            ))}
          </div>
        </div>

        <div class="field">
          <span>Icon</span>
          <div class="icons">
            <button type="button" class={!icon ? 'on' : ''} onClick={() => setIcon(undefined)} aria-label="No icon">Aa</button>
            {ICONS.map((i) => (
              <button type="button" key={i} class={i === icon ? 'on' : ''} onClick={() => setIcon(i)} aria-pressed={i === icon}>{i}</button>
            ))}
          </div>
        </div>

        <label class="field">
          <span>Notes <em class="muted">(optional)</em></span>
          <input value={notes} onInput={(e) => setNotes(e.currentTarget.value)} placeholder="e.g. 10 mg with breakfast" maxLength={120} />
        </label>

        <label class="field">
          <span>Starts on</span>
          <input type="date" value={startDate} onChange={(e) => e.currentTarget.value && setStartDate(e.currentTarget.value)} />
        </label>

        {task && <p class="muted small">Changing the schedule or start date also recalculates past scores.</p>}
        {error && <p class="error" role="alert">{error}</p>}

        <div class="form-actions">
          <button type="submit" class="btn primary">Save</button>
          <button type="button" class="btn ghost" onClick={onClose}>Cancel</button>
        </div>

        {task && (
          <div class="form-actions secondary">
            {paused
              ? <button type="button" class="btn" onClick={() => { store.resumeTask(task.id, today); onClose(); }}>Resume task</button>
              : <button type="button" class="btn" onClick={() => { store.pauseTask(task.id, today); onClose(); }}>Pause task</button>}
            <button type="button" class="btn danger ghost" onClick={() => setConfirmDelete(true)}>Delete…</button>
          </div>
        )}
      </form>
    </Modal>
  );
}
