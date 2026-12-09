import { useMemo, useState, useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import { cn } from 'cn';
import { Bot, CalendarDays, ListFilter, Search, SlidersHorizontal, X } from 'lucide-react';
import { PRIORITY_LABELS, TICKET_STATUSES, type Priority } from '@shared/constants';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { ticketsQuery, useEpics, useProject } from '@/lib/data';
import { applyFilters, hasFilters, listParam, statusesParam, type ViewSearch } from '@/lib/filters';
import { openQuickCreate } from '@/lib/ui-store';
import { ColorDot, PriorityIcon, StatusIcon, statusLabel } from './atoms';
import { Board } from './Board';
import { List, type Grouping } from './List';

export type UpdateSearch = (patch: Partial<ViewSearch>) => void;

const toggleIn = (list: string[], v: string) =>
  (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]).join(',') || undefined;

/** Board or list for a project (optionally pinned to one epic), with URL filters. */
export function TicketsView({
  projectKey,
  search,
  update,
  epicId,
}: {
  projectKey: string;
  search: ViewSearch;
  update: UpdateSearch;
  epicId?: string;
}) {
  const project = useProject(projectKey);
  const { data: tickets, isPending, error } = useQuery(ticketsQuery(projectKey));
  const filtered = useMemo(
    () => applyFilters(tickets ?? [], search, { fixedEpicId: epicId }),
    [tickets, search, epicId],
  );
  const view = search.view ?? 'board';

  if (error) return <p className="px-6 py-10 text-fog">{error.message}</p>;
  if (isPending || !project) return <div className="h-full" aria-busy="true" />;

  const total = epicId
    ? (tickets ?? []).filter((t) => t.epicId === epicId).length
    : (tickets ?? []).length;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <FilterBar
        search={search}
        update={update}
        projectId={project.id}
        epicFixed={!!epicId}
        view={view}
      />
      {total === 0 ? (
        <EmptyProject onCreate={() => openQuickCreate({ projectKey, epicId })} epic={!!epicId} />
      ) : filtered.length === 0 && hasFilters(search) ? (
        <div className="px-6 py-16 text-center">
          <p className="text-fog">No tickets match these filters.</p>
          <Button variant="ghost" size="sm" className="mt-3" onClick={() => update(CLEARED)}>
            Clear filters
          </Button>
        </div>
      ) : view === 'board' ? (
        <div className="min-h-0 flex-1">
          <Board
            tickets={filtered}
            projectKey={projectKey}
            showCanceled={search.closed === '1'}
            epicId={epicId}
          />
        </div>
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto">
          <List
            tickets={filtered}
            projectKey={projectKey}
            grouping={(search.group ?? 'status') as Grouping}
            epicId={epicId}
          />
        </div>
      )}
    </div>
  );
}

const CLEARED: Partial<ViewSearch> = {
  status: undefined,
  priority: undefined,
  epic: undefined,
  due: undefined,
  agent: undefined,
  q: undefined,
};

function EmptyProject({ onCreate, epic }: { onCreate: () => void; epic: boolean }) {
  return (
    <div className="mx-auto max-w-sm px-6 py-20 text-center">
      <p className="font-medium">{epic ? 'No tickets in this epic yet' : 'No tickets yet'}</p>
      <p className="mt-1.5 text-fog">
        Press <kbd className="rounded border border-rigging bg-deck px-1 text-xs">C</kbd> anywhere
        to create one, or paste several lines to create many at once.
      </p>
      <Button className="mt-5" onClick={onCreate}>
        New ticket
      </Button>
    </div>
  );
}

function FilterBar({
  search,
  update,
  projectId,
  epicFixed,
  view,
}: {
  search: ViewSearch;
  update: UpdateSearch;
  projectId: string;
  epicFixed: boolean;
  view: 'board' | 'list';
}) {
  const epics = useEpics(projectId);
  const statuses = statusesParam(search.status);
  const priorities = listParam(search.priority);
  // Typing filters immediately; the URL catches up a moment later.
  const [text, setText] = useState(search.q ?? '');
  useEffect(() => setText(search.q ?? ''), [search.q]);
  useEffect(() => {
    const id = setTimeout(() => {
      if ((search.q ?? '') !== text) update({ q: text || undefined });
    }, 150);
    return () => clearTimeout(id);
  }, [text, search.q, update]);

  const chips: { label: string; clear: Partial<ViewSearch> }[] = [];
  if (statuses.length)
    chips.push({
      label: `Status: ${statuses.map(statusLabel).join(', ')}`,
      clear: { status: undefined },
    });
  if (priorities.length)
    chips.push({
      label: `Priority: ${priorities.map((p) => PRIORITY_LABELS[Number(p) as Priority]).join(', ')}`,
      clear: { priority: undefined },
    });
  if (search.epic && !epicFixed)
    chips.push({
      label: `Epic: ${search.epic === 'none' ? 'None' : (epics.find((e) => e.id === search.epic)?.title ?? '?')}`,
      clear: { epic: undefined },
    });
  if (search.due)
    chips.push({
      label:
        search.due === 'overdue'
          ? 'Overdue'
          : search.due === 'week'
            ? 'Due this week'
            : 'Has due date',
      clear: { due: undefined },
    });
  if (search.agent === '1') chips.push({ label: 'Agent working', clear: { agent: undefined } });

  return (
    <div className="flex min-h-11 shrink-0 flex-wrap items-center gap-1.5 border-b border-rigging px-4 py-1.5">
      <label className="relative flex items-center">
        <Search size={13} className="pointer-events-none absolute left-2 text-mist" />
        <input
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => e.key === 'Escape' && (e.currentTarget.blur(), setText(''))}
          placeholder="Filter…"
          aria-label="Filter tickets by text"
          className="h-7 w-36 rounded-md border border-transparent bg-transparent pr-2 pl-7 text-[16px] outline-none placeholder:text-mist hover:border-rigging focus:w-52 focus:border-rigging-strong focus:bg-deck sm:text-sm transition-[width]"
        />
      </label>

      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="sm" className="text-fog">
            <ListFilter /> Filter
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuSub>
            <DropdownMenuSubTrigger>
              <StatusIcon status="todo" /> Status
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent>
              {TICKET_STATUSES.map((s) => (
                <DropdownMenuCheckboxItem
                  key={s}
                  checked={statuses.includes(s)}
                  onSelect={(e) => e.preventDefault()}
                  onCheckedChange={() => update({ status: toggleIn(statuses, s) })}
                >
                  <StatusIcon status={s} /> {statusLabel(s)}
                </DropdownMenuCheckboxItem>
              ))}
            </DropdownMenuSubContent>
          </DropdownMenuSub>
          <DropdownMenuSub>
            <DropdownMenuSubTrigger>
              <PriorityIcon priority={3} /> Priority
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent>
              {([4, 3, 2, 1, 0] as Priority[]).map((p) => (
                <DropdownMenuCheckboxItem
                  key={p}
                  checked={priorities.includes(String(p))}
                  onSelect={(e) => e.preventDefault()}
                  onCheckedChange={() => update({ priority: toggleIn(priorities, String(p)) })}
                >
                  <PriorityIcon priority={p} /> {PRIORITY_LABELS[p]}
                </DropdownMenuCheckboxItem>
              ))}
            </DropdownMenuSubContent>
          </DropdownMenuSub>
          {!epicFixed && (
            <DropdownMenuSub>
              <DropdownMenuSubTrigger>
                <ColorDot className="mx-[3px]" /> Epic
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent>
                {[
                  ...epics.map((e) => ({ id: e.id, title: e.title, color: e.color })),
                  { id: 'none', title: 'No epic', color: undefined },
                ].map((e) => (
                  <DropdownMenuCheckboxItem
                    key={e.id}
                    checked={search.epic === e.id}
                    onCheckedChange={(on) => update({ epic: on ? e.id : undefined })}
                  >
                    <ColorDot
                      color={e.color}
                      className={cn('mx-[3px]', !e.color && 'opacity-40')}
                    />
                    <span className="truncate">{e.title}</span>
                  </DropdownMenuCheckboxItem>
                ))}
              </DropdownMenuSubContent>
            </DropdownMenuSub>
          )}
          <DropdownMenuSub>
            <DropdownMenuSubTrigger>
              <CalendarDays /> Due date
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent>
              {(
                [
                  ['overdue', 'Overdue'],
                  ['week', 'Due within a week'],
                  ['any', 'Has a due date'],
                ] as const
              ).map(([v, label]) => (
                <DropdownMenuCheckboxItem
                  key={v}
                  checked={search.due === v}
                  onCheckedChange={(on) => update({ due: on ? v : undefined })}
                >
                  {label}
                </DropdownMenuCheckboxItem>
              ))}
            </DropdownMenuSubContent>
          </DropdownMenuSub>
          <DropdownMenuCheckboxItem
            checked={search.agent === '1'}
            onCheckedChange={(on) => update({ agent: on ? '1' : undefined })}
          >
            <Bot /> Agent working on it
          </DropdownMenuCheckboxItem>
        </DropdownMenuContent>
      </DropdownMenu>

      {chips.map((c) => (
        <span
          key={c.label}
          className="inline-flex h-7 max-w-64 items-center gap-1 rounded-md border border-rigging bg-deck pr-1 pl-2 text-xs"
        >
          <span className="truncate">{c.label}</span>
          <button
            type="button"
            onClick={() => update(c.clear)}
            className="grid size-5 place-items-center rounded text-mist hover:text-chart"
            aria-label={`Remove filter ${c.label}`}
          >
            <X size={12} />
          </button>
        </span>
      ))}
      {chips.length > 1 && (
        <Button variant="ghost" size="sm" className="text-mist" onClick={() => update(CLEARED)}>
          Clear
        </Button>
      )}

      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="sm" className="ml-auto text-fog">
            <SlidersHorizontal /> Display
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {view === 'list' ? (
            <>
              <DropdownMenuLabel>Group by</DropdownMenuLabel>
              {(['status', 'epic', 'priority'] as const).map((g) => (
                <DropdownMenuCheckboxItem
                  key={g}
                  className="capitalize"
                  checked={(search.group ?? 'status') === g}
                  onCheckedChange={() => update({ group: g === 'status' ? undefined : g })}
                >
                  {g}
                </DropdownMenuCheckboxItem>
              ))}
            </>
          ) : (
            <DropdownMenuCheckboxItem
              checked={search.closed === '1'}
              onCheckedChange={(on) => update({ closed: on ? '1' : undefined })}
            >
              Show Canceled column
            </DropdownMenuCheckboxItem>
          )}
          <DropdownMenuSeparator />
          <DropdownMenuLabel className="font-normal">
            Press <kbd className="font-sans">V</kbd> to switch board/list
          </DropdownMenuLabel>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
