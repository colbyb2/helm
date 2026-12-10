import { memo, useEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { cn } from 'cn';
import { Check, ChevronRight, Plus, Trash2, X } from 'lucide-react';
import {
  CLOSED_STATUSES,
  PRIORITY_LABELS,
  TICKET_STATUSES,
  type Priority,
  type TicketStatus,
} from '@shared/constants';
import type { Epic, TicketSummary } from '@shared/types';
import { Button } from '@/components/ui/button';
import { useBootstrap } from '@/lib/data';
import { bySortKey } from '@/lib/filters';
import { timeAgo } from '@/lib/format';
import { peekTicket } from '@/lib/nav';
import { cachedTicket, deleteTicket } from '@/lib/ops';
import { getUi, openQuickCreate, setUi, useUi } from '@/lib/ui-store';
import {
  AgentBadge,
  ColorDot,
  CommentCount,
  DueChip,
  EpicChip,
  PriorityIcon,
  StatusIcon,
  TicketKey,
  statusLabel,
} from './atoms';
import { PickerPopover, type PickerKind } from './pickers';
import { prefetchTicket } from './prefetch';

export type Grouping = 'status' | 'epic' | 'priority';

interface Group {
  id: string;
  label: string;
  icon: React.ReactNode;
  tickets: TicketSummary[];
  /** Defaults for "+" in this group. */
  create?: { status?: TicketStatus; epicId?: string | null };
}

const PRIORITY_GROUPS: Priority[] = [4, 3, 2, 1, 0];

function buildGroups(tickets: TicketSummary[], grouping: Grouping, epics: Epic[]): Group[] {
  const sorted = [...tickets].sort(bySortKey);
  if (grouping === 'priority')
    return PRIORITY_GROUPS.map((p) => ({
      id: `p${p}`,
      label: PRIORITY_LABELS[p],
      icon: <PriorityIcon priority={p} />,
      tickets: sorted.filter((t) => t.priority === p),
    }));
  if (grouping === 'epic')
    return [
      ...epics.map((e) => ({
        id: e.id,
        label: e.title,
        icon: <ColorDot color={e.color} className="mx-[3px]" />,
        tickets: sorted.filter((t) => t.epicId === e.id),
        create: { epicId: e.id },
      })),
      {
        id: 'none',
        label: 'No epic',
        icon: <ColorDot className="mx-[3px] opacity-40" />,
        tickets: sorted.filter((t) => !t.epicId || !epics.some((e) => e.id === t.epicId)),
        create: { epicId: null },
      },
    ];
  return TICKET_STATUSES.map((s) => ({
    id: s,
    label: statusLabel(s),
    icon: <StatusIcon status={s} />,
    tickets: sorted.filter((t) => t.status === s),
    create: { status: s },
  }));
}

/**
 * Dense, grouped rows. Click opens the peek panel; ⌘/Ctrl-click toggles
 * selection; Shift-click selects a range; X toggles the focused row.
 */
export function List({
  tickets,
  projectKey,
  grouping,
  epicId,
}: {
  tickets: TicketSummary[];
  projectKey: string;
  grouping: Grouping;
  epicId?: string;
}) {
  const b = useBootstrap();
  const projectId = tickets[0]?.projectId ?? b?.projects.find((p) => p.key === projectKey)?.id;
  const epics = useMemo(
    () => b?.epics.filter((e) => e.projectId === projectId && e.state !== 'archived') ?? [],
    [b, projectId],
  );
  const groups = useMemo(() => buildGroups(tickets, grouping, epics), [tickets, grouping, epics]);
  // Finished work is collapsed until asked for.
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set(CLOSED_STATUSES));
  const shown = useMemo(() => groups.filter((g) => g.tickets.length > 0), [groups]);
  const visible = useMemo(
    () => shown.flatMap((g) => (collapsed.has(g.id) ? [] : g.tickets.map((t) => t.key))),
    [shown, collapsed],
  );

  useEffect(() => setUi({ visible }), [visible]);
  // Leaving the view clears the selection.
  useEffect(() => () => setUi({ selected: [] }), []);

  const toggle = (id: string) =>
    setCollapsed((c) => {
      const next = new Set(c);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const showEpic = grouping !== 'epic' && !epicId;
  const header = (g: Group, sticky: boolean) => (
    <GroupHeader
      group={g}
      collapsed={collapsed.has(g.id)}
      sticky={sticky}
      onToggle={() => toggle(g.id)}
      onAdd={() => openQuickCreate({ projectKey, epicId, ...g.create })}
    />
  );

  if (tickets.length === 0) return null;

  if (visible.length > VIRTUALIZE_OVER)
    return <VirtualRows groups={shown} collapsed={collapsed} showEpic={showEpic} header={header} />;

  return (
    <div className="pb-24">
      {shown.map((g) => (
        <section key={g.id}>
          {header(g, true)}
          {!collapsed.has(g.id) &&
            g.tickets.map((t) => <Row key={t.key} ticket={t} showEpic={showEpic} />)}
        </section>
      ))}
      <BulkBar />
    </div>
  );
}

/** Long lists render only the rows on screen (TECH_SPEC §6.4). */
const VIRTUALIZE_OVER = 300;
const ROW_HEIGHT = 40;
const HEADER_HEIGHT = 36;

type Item = { kind: 'header'; group: Group } | { kind: 'row'; ticket: TicketSummary };

function VirtualRows({
  groups,
  collapsed,
  showEpic,
  header,
}: {
  groups: Group[];
  collapsed: Set<string>;
  showEpic: boolean;
  header: (g: Group, sticky: boolean) => React.ReactNode;
}) {
  const root = useRef<HTMLDivElement>(null);
  const items = useMemo<Item[]>(
    () =>
      groups.flatMap((g) => [
        { kind: 'header' as const, group: g },
        ...(collapsed.has(g.id) ? [] : g.tickets.map((t) => ({ kind: 'row' as const, ticket: t }))),
      ]),
    [groups, collapsed],
  );
  const virtual = useVirtualizer({
    count: items.length,
    getScrollElement: () => root.current?.parentElement ?? null,
    estimateSize: (i) => (items[i]!.kind === 'header' ? HEADER_HEIGHT : ROW_HEIGHT),
    overscan: 12,
  });

  // J/K can move to a row that isn't rendered yet: bring it into view.
  const focusedKey = useUi((s) => s.focusedKey);
  useEffect(() => {
    if (!focusedKey) return;
    const i = items.findIndex((it) => it.kind === 'row' && it.ticket.key === focusedKey);
    if (i !== -1) virtual.scrollToIndex(i, { align: 'auto' });
  }, [focusedKey, items, virtual]);

  return (
    <div ref={root} className="pb-24">
      <div className="relative" style={{ height: virtual.getTotalSize() }}>
        {virtual.getVirtualItems().map((v) => {
          const item = items[v.index]!;
          return (
            <div
              key={item.kind === 'header' ? `h:${item.group.id}` : item.ticket.key}
              className="absolute inset-x-0 top-0"
              style={{ transform: `translateY(${v.start}px)` }}
            >
              {item.kind === 'header' ? (
                header(item.group, false)
              ) : (
                <Row ticket={item.ticket} showEpic={showEpic} />
              )}
            </div>
          );
        })}
      </div>
      <BulkBar />
    </div>
  );
}

function GroupHeader({
  group: g,
  collapsed,
  sticky,
  onToggle,
  onAdd,
}: {
  group: Group;
  collapsed: boolean;
  sticky: boolean;
  onToggle: () => void;
  onAdd: () => void;
}) {
  return (
    <header
      className={cn(
        'group flex h-9 items-center gap-2 border-b border-rigging bg-hull/95 pr-3 pl-2 backdrop-blur',
        sticky && 'sticky top-0 z-[1]',
      )}
    >
      <button
        type="button"
        onClick={onToggle}
        className="flex h-7 items-center gap-2 rounded px-1.5 hover:bg-deck"
        aria-expanded={!collapsed}
      >
        <ChevronRight
          size={13}
          className={cn('text-mist transition-transform', !collapsed && 'rotate-90')}
        />
        {g.icon}
        <span className="text-sm font-medium">{g.label}</span>
        <span className="text-sm text-mist tabular-nums">{g.tickets.length}</span>
      </button>
      {g.create && !CLOSED_STATUSES.includes(g.id as TicketStatus) && (
        <button
          type="button"
          onClick={onAdd}
          className="ml-auto grid size-6 place-items-center rounded text-mist opacity-0 group-hover:opacity-100 hover:bg-deck hover:text-chart focus-visible:opacity-100"
          aria-label={`New ticket in ${g.label}`}
        >
          <Plus size={14} />
        </button>
      )}
    </header>
  );
}

function select(key: string, e: MouseEvent) {
  const { selected, visible, focusedKey } = getUi();
  if (e.shiftKey) {
    const anchor = selected.at(-1) ?? focusedKey ?? key;
    const [a, b] = [visible.indexOf(anchor), visible.indexOf(key)].sort((x, y) => x - y);
    const range = visible.slice(Math.max(a!, 0), b! + 1);
    setUi({ selected: [...new Set([...selected, ...range])] });
  } else {
    setUi({
      selected: selected.includes(key) ? selected.filter((k) => k !== key) : [...selected, key],
    });
  }
}

const Row = memo(function Row({
  ticket: t,
  showEpic,
}: {
  ticket: TicketSummary;
  showEpic: boolean;
}) {
  const b = useBootstrap();
  const epic = showEpic && t.epicId ? b?.epics.find((e) => e.id === t.epicId) : undefined;
  const agent = t.claimedByTokenId ? (b?.actors[`token:${t.claimedByTokenId}`] ?? 'Agent') : null;
  const focused = useUi((s) => s.focusedKey === t.key);
  const selected = useUi((s) => s.selected.includes(t.key));
  const selecting = useUi((s) => s.selected.length > 0);
  const closed = CLOSED_STATUSES.includes(t.status);

  return (
    <div
      role="row"
      data-ticket={t.key}
      onMouseEnter={() => {
        setUi({ focusedKey: t.key });
        prefetchTicket(t.key);
      }}
      onClick={(e) => {
        if (e.shiftKey || e.metaKey || e.ctrlKey || selecting) select(t.key, e);
        else peekTicket(t.key);
      }}
      className={cn(
        'group/row relative flex h-10 cursor-default items-center gap-2.5 border-b border-rigging/60 pr-4 pl-2 text-sm select-none',
        focused && 'bg-deck/70',
        selected && 'bg-brass-wash',
      )}
    >
      <button
        type="button"
        aria-label={selected ? `Deselect ${t.key}` : `Select ${t.key}`}
        onClick={(e) => {
          e.stopPropagation();
          select(t.key, e);
        }}
        className={cn(
          'grid size-4 shrink-0 place-items-center rounded border border-rigging-strong transition-opacity',
          selected
            ? 'border-brass bg-brass text-brass-ink'
            : 'opacity-0 group-hover/row:opacity-100',
          selecting && 'opacity-100',
        )}
      >
        {selected && <Check size={11} strokeWidth={3} />}
      </button>
      <InlinePicker kind="priority" ticket={t} label={`Priority: ${PRIORITY_LABELS[t.priority]}`}>
        <PriorityIcon priority={t.priority} />
      </InlinePicker>
      <TicketKey k={t.key} className="w-16" />
      <InlinePicker kind="status" ticket={t} label={`Status: ${statusLabel(t.status)}`}>
        <StatusIcon status={t.status} />
      </InlinePicker>
      <span className={cn('min-w-0 flex-1 truncate', closed && 'text-fog')}>{t.title}</span>
      <span className="hidden items-center gap-2 sm:flex">
        {agent && <AgentBadge name={agent} />}
        <CommentCount n={t.commentCount} />
        {epic && <EpicChip title={epic.title} color={epic.color} />}
        {t.dueDate && <DueChip date={t.dueDate} closed={closed} />}
        <span
          className="w-20 text-right text-xs text-mist"
          title={new Date(t.updatedAt).toLocaleString()}
        >
          {timeAgo(t.updatedAt)}
        </span>
      </span>
      {t.dueDate && <DueChip date={t.dueDate} closed={closed} className="sm:hidden" />}
    </div>
  );
});

function InlinePicker({
  kind,
  ticket,
  label,
  children,
}: {
  kind: PickerKind;
  ticket: TicketSummary;
  label: string;
  children: React.ReactNode;
}) {
  return (
    <PickerPopover kind={kind} targets={[ticket]}>
      <button
        type="button"
        aria-label={label}
        title={label}
        onClick={(e) => e.stopPropagation()}
        className="grid size-6 shrink-0 place-items-center rounded hover:bg-deck"
      >
        {children}
      </button>
    </PickerPopover>
  );
}

/** Floating actions for the multi-selection. */
function BulkBar() {
  const keys = useUi((s) => s.selected);
  if (keys.length === 0) return null;
  const targets = keys.map((k) => cachedTicket(k)).filter((t) => t !== undefined);
  const clear = () => setUi({ selected: [] });
  return (
    <div className="fixed inset-x-0 bottom-4 z-30 flex justify-center px-4 md:left-60">
      <div
        role="toolbar"
        aria-label="Selected tickets"
        className="flex items-center gap-1 rounded-lg bg-deck p-1 shadow-[var(--shadow-pop)] animate-in fade-in-0 slide-in-from-bottom-2"
      >
        <span className="px-2 text-sm tabular-nums">{keys.length} selected</span>
        {(['status', 'priority', 'epic', 'due'] as const).map((kind) => (
          <PickerPopover key={kind} kind={kind} targets={targets} align="center">
            <Button variant="ghost" size="sm" className="capitalize">
              {kind}
            </Button>
          </PickerPopover>
        ))}
        <Button
          variant="ghost"
          size="sm"
          className="text-danger hover:text-danger"
          onClick={() => {
            for (const t of targets) void deleteTicket(t);
            clear();
          }}
        >
          <Trash2 /> Delete
        </Button>
        <Button variant="ghost" size="icon-sm" onClick={clear} aria-label="Clear selection">
          <X />
        </Button>
      </div>
    </div>
  );
}
