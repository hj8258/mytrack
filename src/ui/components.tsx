import type { ComponentChildren } from 'preact';
import type { Category, Task } from '../domain/model';

export const COLORS = [
  '#2f7d6d', '#3a6ea5', '#6b5ca5', '#a8558a', '#c2453d',
  '#d07a2a', '#c9a227', '#6f8f3a', '#5b7083', '#8a6a52',
];

export const ICONS = [
  '💊', '💉', '🩺', '❤️', '🩸', '🦷', '👁️', '🧴', '💧', '🍎',
  '🥗', '☕', '🏃', '🚶', '🚴', '🏊', '🏋️', '🧘', '⚽', '🎾',
  '😴', '📖', '🧠', '🎵', '📞', '🏠', '🧹', '🌱', '🐕', '🛒',
];

export function Ring({ pct, size = 128, stroke = 12, label, sub }: {
  pct: number | null; size?: number; stroke?: number; label?: string; sub?: string;
}) {
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const value = pct ?? 0;
  return (
    <div class="ring" style={{ width: size, height: size }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--track)" stroke-width={stroke} />
        {pct !== null && pct > 0 && (
          <circle
            cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--accent)" stroke-width={stroke}
            stroke-linecap="round" stroke-dasharray={`${(c * value) / 100} ${c}`}
            transform={`rotate(-90 ${size / 2} ${size / 2})`} class="ring-arc"
          />
        )}
      </svg>
      <div class="ring-label">
        <strong>{label ?? (pct === null ? '–' : `${pct}%`)}</strong>
        {sub && <span>{sub}</span>}
      </div>
    </div>
  );
}

export function Check({ on, label, onClick, disabled }: {
  on: boolean; label?: string; onClick: () => void; disabled?: boolean;
}) {
  return (
    <button
      type="button" class={`check ${on ? 'on' : ''} ${label ? 'pill' : ''}`} onClick={onClick} disabled={disabled}
      aria-pressed={on} aria-label={label ?? (on ? 'Done, tap to undo' : 'Mark done')}
    >
      <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
        <path d="M5 12.5l4.2 4.2L19 7" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" />
      </svg>
      {label && <span>{label}</span>}
    </button>
  );
}

export function TaskBadge({ task }: { task: Task }) {
  return (
    <span class="badge" style={{ background: `${task.color}22`, color: task.color }}>
      {task.icon ?? task.name.slice(0, 1).toUpperCase()}
    </span>
  );
}

export function Banner({ kind = 'info', children, onClose }: {
  kind?: 'info' | 'warn' | 'error'; children: ComponentChildren; onClose?: () => void;
}) {
  return (
    <div class={`banner ${kind}`} role={kind === 'error' ? 'alert' : 'status'}>
      <div class="banner-body">{children}</div>
      {onClose && <button type="button" class="icon-btn" onClick={onClose} aria-label="Dismiss">×</button>}
    </div>
  );
}

export function Modal({ title, children, onClose }: { title: string; children: ComponentChildren; onClose: () => void }) {
  return (
    <div class="modal-backdrop" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div class="modal" role="dialog" aria-modal="true" aria-label={title}>
        <header class="modal-head">
          <h2>{title}</h2>
          <button type="button" class="icon-btn" onClick={onClose} aria-label="Close">×</button>
        </header>
        <div class="modal-body">{children}</div>
      </div>
    </div>
  );
}

export function categoryName(cats: Category[], id: string): string {
  return cats.find((c) => c.id === id)?.name ?? 'Other';
}

/** Groups tasks by category, in category order; unknown categories go last as "Other". */
export function groupByCategory<T extends { task: Task }>(items: T[], cats: Category[]) {
  const groups = new Map<string, T[]>();
  for (const it of items) {
    const key = cats.some((c) => c.id === it.task.categoryId) ? it.task.categoryId : '_other';
    (groups.get(key) ?? groups.set(key, []).get(key)!).push(it);
  }
  const ordered = [...cats.map((c) => c.id), '_other'].filter((k) => groups.has(k));
  return ordered.map((k) => ({ id: k, name: k === '_other' ? 'Other' : categoryName(cats, k), items: groups.get(k)! }));
}
