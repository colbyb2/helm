import { memo, useEffect, useMemo, useRef, useState } from 'react';
import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  TouchSensor,
  closestCenter,
  pointerWithin,
  rectIntersection,
  type CollisionDetection,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragOverEvent,
  type DragStartEvent,
} from '@dnd-kit/core';
import {
  SortableContext,
  arrayMove,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { cn } from 'cn';
import { generateKeyBetween } from 'fractional-indexing';
import { Plus } from 'lucide-react';
import { CLOSED_STATUSES, TICKET_STATUSES, type TicketStatus } from '@shared/constants';
import type { TicketSummary } from '@shared/types';
import { useBootstrap } from '@/lib/data';
import { bySortKey } from '@/lib/filters';
import { peekTicket } from '@/lib/nav';
import { updateTicket } from '@/lib/ops';
import { openQuickCreate, setUi, useUi } from '@/lib/ui-store';
import {
  AgentBadge,
  CommentCount,
  DueChip,
  EpicChip,
  PriorityIcon,
  StatusIcon,
  TicketKey,
  priorityLabel,
  statusLabel,
} from './atoms';
import { prefetchTicket } from './prefetch';

type Columns = Record<TicketStatus, string[]>;

/** Done fills up forever; show the most recent ones and let the rest be one click away. */
const DONE_LIMIT = 30;

function toColumns(tickets: TicketSummary[], statuses: readonly TicketStatus[]): Columns {
  const cols = Object.fromEntries(TICKET_STATUSES.map((s) => [s, [] as string[]])) as Columns;
  for (const t of [...tickets].sort(bySortKey))
    if (statuses.includes(t.status)) cols[t.status].push(t.key);
  return cols;
}

export function Board({
  tickets,
  projectKey,
  showCanceled,
  epicId,
}: {
  tickets: TicketSummary[];
  projectKey: string;
  showCanceled: boolean;
  epicId?: string;
}) {
  const statuses = useMemo(
    () => TICKET_STATUSES.filter((s) => s !== 'canceled' || showCanceled),
    [showCanceled],
  );
  const byKey = useMemo(() => new Map(tickets.map((t) => [t.key, t])), [tickets]);
  const [columns, setColumns] = useState(() => toColumns(tickets, statuses));
  const [active, setActive] = useState<string | null>(null);
  const [showAllDone, setShowAllDone] = useState(false);

  // Follow server data, except mid-drag (the drag owns the layout until it
  // ends; after a drop the optimistic update brings the data in line).
  const activeRef = useRef<string | null>(null);
  useEffect(() => {
    if (!activeRef.current) setColumns(toColumns(tickets, statuses));
  }, [tickets, statuses]);

  // J/K walk the cards column by column.
  useEffect(() => {
    setUi({ visible: statuses.flatMap((s) => columns[s]) });
  }, [columns, statuses]);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 220, tolerance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const columnOf = (id: string): TicketStatus | undefined =>
    (TICKET_STATUSES as readonly string[]).includes(id)
      ? (id as TicketStatus)
      : statuses.find((s) => columns[s].includes(id));

  /**
   * The column under the pointer (anywhere in it, header included) is the
   * target; within it, the nearest card decides the position. Falls back to
   * the column the dragged card overlaps when the pointer is in a gap.
   */
  const collision: CollisionDetection = (args) => {
    const isColumn = (id: unknown) => (TICKET_STATUSES as readonly unknown[]).includes(id);
    const under = pointerWithin(args);
    const column = (under.length ? under : rectIntersection(args)).find((c) => isColumn(c.id));
    if (!column) return [];
    const keys = columns[column.id as TicketStatus];
    const cards = args.droppableContainers.filter((c) => keys.includes(String(c.id)));
    if (!cards.length) return [column];
    const nearest = closestCenter({ ...args, droppableContainers: cards });
    return nearest.length ? nearest : [column];
  };

  function onDragStart(e: DragStartEvent) {
    activeRef.current = String(e.active.id);
    setActive(activeRef.current);
  }

  /** Moving across columns updates local state live, so the gap follows the pointer. */
  function onDragOver(e: DragOverEvent) {
    const id = String(e.active.id);
    const overId = e.over ? String(e.over.id) : null;
    if (!overId) return;
    const from = columnOf(id);
    const to = columnOf(overId);
    if (!from || !to || from === to) return;
    setColumns((cols) => {
      const target = cols[to].filter((k) => k !== id);
      const idx = target.indexOf(overId);
      target.splice(idx === -1 ? target.length : idx, 0, id);
      return { ...cols, [from]: cols[from].filter((k) => k !== id), [to]: target };
    });
  }

  function onDragEnd(e: DragEndEvent) {
    const id = String(e.active.id);
    const overId = e.over ? String(e.over.id) : null;
    activeRef.current = null;
    setActive(null);
    const ticket = byKey.get(id);
    const to = columnOf(id); // onDragOver already moved it into the target column
    if (!ticket || !to || !overId) return;

    let list = columns[to];
    const oldIdx = list.indexOf(id);
    const overIdx = list.indexOf(overId);
    if (overIdx !== -1 && overIdx !== oldIdx) list = arrayMove(list, oldIdx, overIdx);
    setColumns((cols) => ({ ...cols, [to]: list }));

    const unchanged = toColumns(tickets, statuses)[to].join() === list.join();
    if (to === ticket.status && unchanged) return;

    const idx = list.indexOf(id);
    const before = byKey.get(list[idx - 1] ?? '')?.sortKey ?? null;
    const after = byKey.get(list[idx + 1] ?? '')?.sortKey ?? null;
    let sortKey: string;
    try {
      sortKey = generateKeyBetween(before, after);
    } catch {
      sortKey = generateKeyBetween(null, before ?? after); // tied neighbours: go to the top
    }
    void updateTicket(ticket, to === ticket.status ? { sortKey } : { status: to, sortKey });
  }

  const activeTicket = active ? byKey.get(active) : undefined;

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={collision}
      onDragStart={onDragStart}
      onDragOver={onDragOver}
      onDragEnd={onDragEnd}
      onDragCancel={() => {
        activeRef.current = null;
        setActive(null);
        setColumns(toColumns(tickets, statuses));
      }}
    >
      <div className="flex h-full min-h-0 gap-3 overflow-x-auto px-4 pt-3 pb-4 [scrollbar-width:thin]">
        {statuses.map((status) => {
          const keys = columns[status];
          const limited = status === 'done' && !showAllDone ? keys.slice(0, DONE_LIMIT) : keys;
          return (
            <Column
              key={status}
              status={status}
              count={keys.length}
              dropping={!!active && keys.includes(active)}
              onAdd={() => openQuickCreate({ projectKey, status, epicId })}
            >
              <SortableContext items={limited} strategy={verticalListSortingStrategy}>
                {limited.map((k) => {
                  const t = byKey.get(k);
                  return t ? <SortableCard key={k} ticket={t} /> : null;
                })}
              </SortableContext>
              {limited.length < keys.length && (
                <button
                  type="button"
                  onClick={() => setShowAllDone(true)}
                  className="h-8 rounded-md text-sm text-mist hover:bg-deck hover:text-fog"
                >
                  Show {keys.length - limited.length} older
                </button>
              )}
            </Column>
          );
        })}
      </div>
      <DragOverlay dropAnimation={{ duration: 160, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' }}>
        {activeTicket ? <Card ticket={activeTicket} overlay /> : null}
      </DragOverlay>
    </DndContext>
  );
}

function Column({
  status,
  count,
  dropping,
  onAdd,
  children,
}: {
  status: TicketStatus;
  count: number;
  /** The dragged card is currently in this column. */
  dropping: boolean;
  onAdd: () => void;
  children: React.ReactNode;
}) {
  // The whole column (header and empty space included) is the drop target.
  const { setNodeRef } = useDroppable({ id: status });
  return (
    <section
      ref={setNodeRef}
      className={cn(
        'flex w-[17.5rem] shrink-0 flex-col rounded-lg bg-hull/60 transition-colors',
        dropping && 'bg-deck/50',
      )}
      aria-label={statusLabel(status)}
    >
      <header className="group flex h-10 shrink-0 items-center gap-2 px-3">
        <StatusIcon status={status} />
        <h2 className="text-sm font-medium">{statusLabel(status)}</h2>
        <span className="text-sm text-mist tabular-nums">{count}</span>
        {!CLOSED_STATUSES.includes(status) && (
          <button
            type="button"
            onClick={onAdd}
            className="ml-auto grid size-6 place-items-center rounded text-mist opacity-0 group-hover:opacity-100 hover:bg-deck hover:text-chart focus-visible:opacity-100"
            aria-label={`New ticket in ${statusLabel(status)}`}
          >
            <Plus size={14} />
          </button>
        )}
      </header>
      <div className="flex min-h-16 flex-1 flex-col gap-1.5 overflow-y-auto rounded-b-lg px-1.5 pb-2 [scrollbar-width:thin]">
        {children}
      </div>
    </section>
  );
}

const SortableCard = memo(function SortableCard({ ticket }: { ticket: TicketSummary }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: ticket.key,
  });
  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={cn(isDragging && 'opacity-30')}
      {...attributes}
      {...listeners}
    >
      <Card ticket={ticket} />
    </div>
  );
});

function Card({ ticket: t, overlay }: { ticket: TicketSummary; overlay?: boolean }) {
  const b = useBootstrap();
  const epic = t.epicId ? b?.epics.find((e) => e.id === t.epicId) : undefined;
  const agent = t.claimedByTokenId ? (b?.actors[`token:${t.claimedByTokenId}`] ?? 'Agent') : null;
  const focused = useUi((s) => s.focusedKey === t.key);
  return (
    <article
      onClick={() => peekTicket(t.key)}
      onMouseEnter={() => {
        setUi({ focusedKey: t.key });
        prefetchTicket(t.key);
      }}
      data-ticket={t.key}
      className={cn(
        'cursor-default rounded-md border border-rigging bg-deck px-3 py-2.5 select-none',
        'transition-[border-color,box-shadow] hover:border-rigging-strong',
        focused && 'border-rigging-strong ring-1 ring-brass/40',
        overlay && 'rotate-[1.5deg] cursor-grabbing shadow-[var(--shadow-pop)]',
      )}
    >
      <div className="flex items-center gap-2">
        <TicketKey k={t.key} />
        {agent && <AgentBadge name={agent} />}
        {t.priority > 0 && (
          <span className="ml-auto" title={priorityLabel(t.priority)}>
            <PriorityIcon priority={t.priority} />
          </span>
        )}
      </div>
      <p className="mt-1 line-clamp-3 text-[13.5px] leading-snug text-chart">{t.title}</p>
      {(epic || t.dueDate || t.commentCount > 0) && (
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          {epic && <EpicChip title={epic.title} color={epic.color} />}
          {t.dueDate && <DueChip date={t.dueDate} closed={CLOSED_STATUSES.includes(t.status)} />}
          <span className="ml-auto">
            <CommentCount n={t.commentCount} />
          </span>
        </div>
      )}
    </article>
  );
}
