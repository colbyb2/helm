import { cn } from 'cn';
import { Bot, CalendarDays, MessageSquare } from 'lucide-react';
import type { Priority, TicketStatus } from '@shared/constants';
import { STATUS_LABELS, PRIORITY_LABELS } from '@shared/constants';
import { dueState, formatDue } from '@/lib/dates';

/** CSS color for a preset palette name (theme-aware). */
export const colorVar = (c: string | undefined) => `var(--c-${c ?? 'slate'})`;

export function ColorDot({ color, className }: { color?: string; className?: string }) {
  return (
    <span
      aria-hidden
      className={cn('inline-block size-2 shrink-0 rounded-full', className)}
      style={{ background: colorVar(color) }}
    />
  );
}

const STATUS_COLOR: Record<TicketStatus, string> = {
  backlog: 'var(--status-backlog)',
  todo: 'var(--status-todo)',
  in_progress: 'var(--status-progress)',
  in_review: 'var(--status-review)',
  done: 'var(--status-done)',
  canceled: 'var(--status-canceled)',
};

/**
 * One glyph per status, readable without color: dashed ring (backlog),
 * empty ring (todo), filling pie (in progress → in review), solid check
 * (done), struck ring (canceled).
 */
export function StatusIcon({ status, size = 14 }: { status: TicketStatus; size?: number }) {
  const c = STATUS_COLOR[status];
  const common = { width: size, height: size, viewBox: '0 0 14 14', 'aria-hidden': true } as const;
  if (status === 'done')
    return (
      <svg {...common}>
        <circle cx="7" cy="7" r="6" fill={c} />
        <path
          d="M4.4 7.2l1.8 1.8 3.5-3.6"
          fill="none"
          stroke="var(--ink)"
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    );
  if (status === 'canceled')
    return (
      <svg {...common}>
        <circle cx="7" cy="7" r="6" fill={c} />
        <path d="M5 5l4 4M9 5l-4 4" stroke="var(--ink)" strokeWidth="1.4" strokeLinecap="round" />
      </svg>
    );
  const fill = status === 'in_progress' ? 0.5 : status === 'in_review' ? 0.75 : 0;
  return (
    <svg {...common}>
      <circle
        cx="7"
        cy="7"
        r="5.5"
        fill="none"
        stroke={c}
        strokeWidth="1.5"
        strokeDasharray={status === 'backlog' ? '2 2.1' : undefined}
      />
      {fill > 0 && (
        <circle
          cx="7"
          cy="7"
          r="1.75"
          fill="none"
          stroke={c}
          strokeWidth="3.5"
          strokeDasharray={`${fill * 11} 11`}
          transform="rotate(-90 7 7)"
        />
      )}
    </svg>
  );
}

/** Signal bars for low/medium/high; a filled alert square for urgent. */
export function PriorityIcon({ priority, size = 14 }: { priority: Priority; size?: number }) {
  const common = { width: size, height: size, viewBox: '0 0 14 14', 'aria-hidden': true } as const;
  if (priority === 4)
    return (
      <svg {...common}>
        <rect x="1" y="1" width="12" height="12" rx="3" fill="var(--danger)" />
        <path d="M7 3.8v3.7" stroke="var(--ink)" strokeWidth="1.6" strokeLinecap="round" />
        <circle cx="7" cy="10" r="0.95" fill="var(--ink)" />
      </svg>
    );
  if (priority === 0)
    return (
      <svg {...common}>
        {[2.5, 6, 9.5].map((x) => (
          <rect key={x} x={x} y="6.4" width="2" height="1.2" rx="0.6" fill="var(--mist)" />
        ))}
      </svg>
    );
  return (
    <svg {...common}>
      {[0, 1, 2].map((i) => (
        <rect
          key={i}
          x={2 + i * 3.5}
          y={10 - (i + 1) * 2.6}
          width="2.4"
          height={(i + 1) * 2.6 + 1}
          rx="0.8"
          fill={i < priority ? 'var(--fog)' : 'var(--rigging-strong)'}
        />
      ))}
    </svg>
  );
}

export const statusLabel = (s: TicketStatus) => STATUS_LABELS[s];
export const priorityLabel = (p: Priority) => PRIORITY_LABELS[p];

export function DueChip({
  date,
  closed,
  className,
}: {
  date: string;
  closed?: boolean;
  className?: string;
}) {
  const state = closed ? 'later' : dueState(date);
  return (
    <span
      className={cn(
        'inline-flex h-5 shrink-0 items-center gap-1 rounded px-1.5 text-xs tabular-nums',
        state === 'overdue' && 'bg-danger/12 text-danger',
        state === 'soon' && 'bg-brass-wash text-brass',
        state === 'later' && 'text-fog',
        className,
      )}
      title={`Due ${date}`}
    >
      <CalendarDays className="size-3" />
      {formatDue(date)}
    </span>
  );
}

export function EpicChip({
  title,
  color,
  className,
}: {
  title: string;
  color?: string;
  className?: string;
}) {
  return (
    <span
      className={cn(
        'inline-flex h-5 max-w-40 min-w-0 shrink items-center gap-1.5 rounded border border-rigging px-1.5 text-xs text-fog',
        className,
      )}
    >
      <ColorDot color={color} className="size-1.5" />
      <span className="truncate">{title}</span>
    </span>
  );
}

export function CommentCount({ n }: { n: number }) {
  if (!n) return null;
  return (
    <span className="inline-flex items-center gap-1 text-xs text-mist tabular-nums">
      <MessageSquare className="size-3" />
      {n}
    </span>
  );
}

/** Shown on a ticket an agent is actively working. */
export function AgentBadge({ name }: { name: string }) {
  return (
    <span
      className="inline-flex h-5 max-w-36 shrink-0 items-center gap-1 rounded bg-brass-wash px-1.5 text-xs text-brass"
      title={`${name} is working on this`}
    >
      <Bot className="size-3" />
      <span className="truncate">{name}</span>
    </span>
  );
}

export function TicketKey({ k, className }: { k: string; className?: string }) {
  return (
    <span className={cn('shrink-0 font-mono text-xs text-mist tabular-nums', className)}>{k}</span>
  );
}

export function Kbd({ children }: { children: string }) {
  return (
    <kbd className="inline-grid h-5 min-w-5 place-items-center rounded border border-rigging bg-deck px-1 font-sans text-[11px] text-fog">
      {children}
    </kbd>
  );
}
