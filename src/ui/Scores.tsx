import { useState } from 'preact/hooks';
import {
  type ISODate, addDays, addMonths, formatShort, monthName, parse, weekStart,
} from '../domain/dates';
import { isFlexible } from '../domain/model';
import {
  type PeriodKind, dailySeries, periodRange, periodScore, quotaState, weeksOfMonth,
} from '../domain/scoring';
import { TaskBadge } from './components';
import { DayDetail } from './DayDetail';
import { useStore } from './hooks';

export function Scores({ today, openDay }: { today: ISODate; openDay: (d: ISODate) => void }) {
  const [picked, setPicked] = useState<ISODate | null>(null);
  const [state] = useStore();
  const { tasks, index } = state;
  const [days, setDays] = useState<30 | 90>(30);
  const [kind, setKind] = useState<Exclude<PeriodKind, 'day'>>('week');
  const [anchor, setAnchor] = useState<ISODate>(today);

  const cards: { label: string; k: PeriodKind }[] = [
    { label: 'Today', k: 'day' }, { label: 'This week', k: 'week' }, { label: 'This month', k: 'month' },
  ];

  if (tasks.length === 0) {
    return (
      <section class="screen">
        <header class="screen-head"><h1>Scores</h1></header>
        <p class="muted pad">Scores appear here once you have tasks and start checking them off.</p>
      </section>
    );
  }

  const series = dailySeries(tasks, index, addDays(today, -(days - 1)), today, today);
  const scored = series.filter((s) => s.score.pct !== null);
  const avg = scored.length ? Math.round(scored.reduce((a, s) => a + s.score.pct!, 0) / scored.length) : null;

  const range = periodRange(kind, anchor);
  const isCurrent = range.from <= today && today <= range.to;
  const step = (dir: -1 | 1) => setAnchor(kind === 'week' ? addDays(weekStart(anchor), 7 * dir) : addMonths(anchor, dir));
  const canNext = range.to < today;
  const label = kind === 'week'
    ? `${formatShort(range.from)} – ${formatShort(range.to)}`
    : `${monthName(parse(range.from).m)} ${parse(range.from).y}`;

  const perTask = tasks
    .filter((t) => t.startDate <= range.to && (!t.archivedOn || t.archivedOn > range.from))
    .map((t) => {
      const s = periodScore(kind, anchor, [t], index, today);
      let running: string | null = null;
      if (isFlexible(t.schedule)) {
        const periods = t.schedule.kind === 'perMonth'
          ? (kind === 'month' ? [[range.from, range.to]] : [])
          : (kind === 'week' ? [[range.from, range.to]] : weeksOfMonth(anchor).map((m) => [m, addDays(m, 6)]));
        const open = periods.map(([f, to]) => quotaState(t, index, f, to, today)).find((q) => q && !q.counts);
        if (open) running = `${open.done} of ${open.times} so far`;
        if (periods.length === 0) running = 'Counted in month view';
      }
      return { task: t, s, running };
    })
    .filter((r) => r.s.due > 0 || r.running)
    .sort((a, b) => (a.s.pct ?? 101) - (b.s.pct ?? 101) || a.task.name.localeCompare(b.task.name));

  return (
    <section class="screen">
      <header class="screen-head"><h1>Scores</h1></header>

      <div class="score-cards">
        {cards.map(({ label: l, k }) => {
          const s = periodScore(k, today, tasks, index, today);
          return (
            <div class="card score-card" key={k}>
              <span class="eyebrow">{l}</span>
              <strong class="big">{s.pct === null ? '–' : `${s.pct}%`}</strong>
              <span class="muted small">{s.due ? `${s.done} of ${s.due} done` : 'Nothing counted yet'}</span>
            </div>
          );
        })}
      </div>

      <div class="card chart-card">
        <div class="card-head">
          <div>
            <h2>Daily score</h2>
            <p class="muted small">{avg === null ? 'No scored days yet' : `Average ${avg}% over the last ${days} days`} · fixed items only</p>
          </div>
          <div class="seg" role="group" aria-label="Range">
            <button type="button" class={days === 30 ? 'on' : ''} onClick={() => setDays(30)}>30 days</button>
            <button type="button" class={days === 90 ? 'on' : ''} onClick={() => setDays(90)}>90 days</button>
          </div>
        </div>
        <TrendChart series={series} avg={avg} onPick={setPicked} />
        <p class="muted small chart-hint">Tap a day to see its score and what was missed.</p>
      </div>

      <div class="card">
        <div class="card-head">
          <h2>Per task</h2>
          <div class="seg" role="group" aria-label="Period">
            <button type="button" class={kind === 'week' ? 'on' : ''} onClick={() => setKind('week')}>Week</button>
            <button type="button" class={kind === 'month' ? 'on' : ''} onClick={() => setKind('month')}>Month</button>
          </div>
        </div>
        <div class="period-nav">
          <button type="button" class="icon-btn" onClick={() => step(-1)} aria-label="Previous period">‹</button>
          <span>{label}{isCurrent && <em class="muted"> · current</em>}</span>
          <button type="button" class="icon-btn" onClick={() => step(1)} disabled={!canNext} aria-label="Next period">›</button>
        </div>
        {perTask.length === 0 ? <p class="muted pad">Nothing was due in this period.</p> : (
          <ul class="task-scores">
            {perTask.map(({ task, s, running }) => (
              <li key={task.id}>
                <TaskBadge task={task} />
                <div class="ts-main">
                  <div class="ts-top">
                    <span class="row-title">{task.name}{task.archivedOn && <span class="tag">Deleted</span>}</span>
                    <strong>{s.pct === null ? '–' : `${s.pct}%`}</strong>
                  </div>
                  <div class="bar"><i style={{ width: `${s.pct ?? 0}%`, background: task.color }} /></div>
                  <div class="muted small">
                    {s.due > 0 && `${s.done} of ${s.due}`}{s.due > 0 && running && ' · '}{running}
                  </div>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
      {picked && <DayDetail date={picked} today={today} onClose={() => setPicked(null)} onOpenDay={(d) => { setPicked(null); openDay(d); }} />}
    </section>
  );
}

function TrendChart({ series, avg, onPick }: { series: ReturnType<typeof dailySeries>; avg: number | null; onPick: (d: ISODate) => void }) {
  const W = 640, H = 180, L = 34, R = 8, T = 10, B = 24;
  const n = series.length;
  const bw = (W - L - R) / n;
  const y = (pct: number) => T + (H - T - B) * (1 - pct / 100);
  const labelEvery = n <= 31 ? 7 : 14;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} class="chart" role="img" aria-label={`Daily scores, average ${avg ?? 'none'}`}>
      {[0, 50, 100].map((g) => (
        <g key={g}>
          <line x1={L} x2={W - R} y1={y(g)} y2={y(g)} class="grid" />
          <text x={L - 6} y={y(g) + 4} class="axis" text-anchor="end">{g}%</text>
        </g>
      ))}
      {series.map(({ date, score }, i) => {
        const x = L + i * bw;
        const showLabel = (n - 1 - i) % labelEvery === 0;
        return (
          <g key={date}>
            {score.pct === null
              ? <circle cx={x + bw / 2} cy={y(0) - 3} r={Math.min(2.5, bw / 3)} class="nodata" />
              : <rect x={x + bw * 0.15} width={Math.max(1, bw * 0.7)} y={y(Math.max(score.pct, 2))} height={y(0) - y(Math.max(score.pct, 2))}
                  rx={Math.min(3, bw * 0.3)} class={score.pct === 100 ? 'bar-full' : 'bar-part'}>
                  <title>{`${formatShort(date)}: ${score.pct}% (${score.done} of ${score.due})`}</title>
                </rect>}
            <rect x={x} y={T} width={bw} height={H - T - B + 4} class="hit" onClick={() => onPick(date)}>
              <title>{`${formatShort(date)}: ${score.pct === null ? 'nothing due' : `${score.pct}%`}`}</title>
            </rect>
            {showLabel && <text x={x + bw / 2} y={H - 6} class="axis" text-anchor="middle">{formatShort(date)}</text>}
          </g>
        );
      })}
      {avg !== null && <line x1={L} x2={W - R} y1={y(avg)} y2={y(avg)} class="avg" />}
    </svg>
  );
}
