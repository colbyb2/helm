import { useState, type ReactNode } from 'react';
import { Check, CalendarX, FolderInput, Layers } from 'lucide-react';
import { TICKET_STATUSES, type Priority, type TicketStatus } from '@shared/constants';
import type { TicketSummary } from '@shared/types';
import {
  Command,
  CommandEmpty,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/command';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { bootstrapQuery } from '@/lib/data';
import { DUE_PRESETS, formatDue, parseDueInput } from '@/lib/dates';
import { bulkUpdate, moveTicket, updateTicket } from '@/lib/ops';
import { queryClient } from '@/lib/query';
import { ColorDot, PriorityIcon, StatusIcon, priorityLabel, statusLabel } from './atoms';

export type PickerKind = 'status' | 'priority' | 'epic' | 'due' | 'move';

export interface PickerOption {
  value: string;
  label: string;
  icon?: ReactNode;
  hint?: string;
  keywords?: string[];
}

export type Target = Pick<
  TicketSummary,
  'key' | 'projectId' | 'status' | 'priority' | 'epicId' | 'dueDate'
>;

export const PICKER_TITLES: Record<PickerKind, string> = {
  status: 'Change status…',
  priority: 'Set priority…',
  epic: 'Set epic…',
  due: 'Set due date…',
  move: 'Move to project…',
};

const PRIORITY_ORDER: Priority[] = [0, 4, 3, 2, 1];

/** The choices for a picker, given the tickets it acts on. */
export function pickerOptions(kind: PickerKind, targets: Target[], search = ''): PickerOption[] {
  const b = queryClient.getQueryData(bootstrapQuery.queryKey);
  switch (kind) {
    case 'status':
      return TICKET_STATUSES.map((s) => ({
        value: s,
        label: statusLabel(s),
        icon: <StatusIcon status={s} />,
      }));
    case 'priority':
      return PRIORITY_ORDER.map((p) => ({
        value: String(p),
        label: priorityLabel(p),
        icon: <PriorityIcon priority={p} />,
      }));
    case 'epic': {
      const projectId = targets[0]?.projectId;
      const epics =
        b?.epics.filter((e) => e.projectId === projectId && e.state !== 'archived') ?? [];
      return [
        { value: '', label: 'No epic', icon: <Layers className="text-mist" /> },
        ...epics.map((e) => ({
          value: e.id,
          label: e.title,
          icon: <ColorDot color={e.color} className="mx-[3px]" />,
        })),
      ];
    }
    case 'due': {
      const parsed = parseDueInput(search);
      const presets = DUE_PRESETS().map((p) => ({
        value: p.value,
        label: p.label,
        hint: formatDue(p.value),
      }));
      return [
        ...(parsed && !presets.some((p) => p.value === parsed)
          ? [{ value: parsed, label: formatDue(parsed), hint: parsed, keywords: [search] }]
          : []),
        ...presets,
        { value: '', label: 'No due date', icon: <CalendarX className="text-mist" /> },
      ];
    }
    case 'move': {
      const from = targets[0]?.projectId;
      return (b?.projects ?? [])
        .filter((p) => !p.archivedAt && p.id !== from)
        .map((p) => ({
          value: p.key,
          label: p.name,
          hint: p.key,
          icon: <ColorDot color={p.color} className="mx-[3px]" />,
        }));
    }
  }
}

function currentValue(kind: PickerKind, targets: Target[]): string | undefined {
  if (targets.length !== 1) return undefined;
  const t = targets[0]!;
  if (kind === 'status') return t.status;
  if (kind === 'priority') return String(t.priority);
  if (kind === 'epic') return t.epicId ?? '';
  if (kind === 'due') return t.dueDate ?? '';
  return undefined;
}

/** Applies a picked value to one ticket (with undo) or many (bulk). */
export function applyPick(kind: PickerKind, targets: Target[], value: string) {
  if (kind === 'move') {
    for (const t of targets) void moveTicket(t, value);
    return;
  }
  const patch =
    kind === 'status'
      ? { status: value as TicketStatus }
      : kind === 'priority'
        ? { priority: Number(value) }
        : kind === 'epic'
          ? { epicId: value || null }
          : { dueDate: value || null };
  if (targets.length === 1) void updateTicket(targets[0]!, patch);
  else if (targets.length > 1)
    void bulkUpdate(
      targets.map((t) => t.key),
      patch,
    );
}

/**
 * A filterable option list. Number keys pick the Nth option while the
 * search box is empty, so "S then 3" sets a status without a mouse.
 */
export function OptionList({
  kind,
  targets,
  onDone,
  onPick,
  autoFocus = true,
}: {
  kind: PickerKind;
  targets: Target[];
  onDone: () => void;
  /** Handle the choice yourself (forms) instead of updating the targets. */
  onPick?: (value: string) => void;
  autoFocus?: boolean;
}) {
  const [search, setSearch] = useState('');
  const options = pickerOptions(kind, targets, search);
  const current = currentValue(kind, targets);
  const pick = (value: string) => {
    if (onPick) onPick(value);
    else applyPick(kind, targets, value);
    onDone();
  };

  return (
    <Command
      loop
      onKeyDown={(e) => {
        if (!search && /^[1-9]$/.test(e.key) && !e.metaKey && !e.ctrlKey) {
          const opt = options[Number(e.key) - 1];
          if (opt) {
            e.preventDefault();
            pick(opt.value);
          }
        }
      }}
    >
      <CommandInput
        autoFocus={autoFocus}
        value={search}
        onValueChange={setSearch}
        placeholder={
          kind === 'due'
            ? 'Try “fri”, “3d”, “2w” or 2027-01-15'
            : PICKER_TITLES[kind].replace('…', '')
        }
      />
      <CommandList>
        <CommandEmpty>
          {kind === 'move'
            ? 'No other projects.'
            : kind === 'due'
              ? 'Not a date I understand.'
              : 'No matches.'}
        </CommandEmpty>
        {options.map((o, i) => (
          <CommandItem
            key={`${o.value}:${o.label}`}
            value={`${o.label} ${o.hint ?? ''} ${o.value}`}
            keywords={o.keywords}
            forceMount={o.keywords !== undefined}
            onSelect={() => pick(o.value)}
          >
            <span className="grid w-4 place-items-center">
              {o.icon ?? (kind === 'move' ? <FolderInput className="text-mist" /> : null)}
            </span>
            <span className="truncate">{o.label}</span>
            {o.hint && <span className="text-xs text-mist">{o.hint}</span>}
            <span className="ml-auto flex items-center gap-2">
              {current === o.value && <Check className="size-4 text-brass" />}
              {i < 9 && !search && (
                <span className="w-3 text-right text-xs text-mist">{i + 1}</span>
              )}
            </span>
          </CommandItem>
        ))}
      </CommandList>
    </Command>
  );
}

/** A property button that opens its picker in a popover. */
export function PickerPopover({
  kind,
  targets,
  children,
  onPick,
  align = 'start',
}: {
  kind: PickerKind;
  targets: Target[];
  children: ReactNode;
  onPick?: (value: string) => void;
  align?: 'start' | 'center' | 'end';
}) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>{children}</PopoverTrigger>
      <PopoverContent
        align={align}
        className="w-60 p-0"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => e.stopPropagation()}
      >
        {open && (
          <OptionList kind={kind} targets={targets} onPick={onPick} onDone={() => setOpen(false)} />
        )}
      </PopoverContent>
    </Popover>
  );
}
