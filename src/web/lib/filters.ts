import { CLOSED_STATUSES, TICKET_STATUSES, type TicketStatus } from '@shared/constants';
import type { TicketSummary } from '@shared/types';
import { addDays, localToday } from './dates.ts';

/**
 * Board/list view state, kept in the URL so every view is linkable.
 * Values are short strings (comma lists) rather than JSON for readable URLs.
 */
export interface ViewSearch {
  view?: 'board' | 'list';
  group?: 'status' | 'epic' | 'priority';
  /** Comma list of statuses. */
  status?: string;
  /** Comma list of priorities 0–4. */
  priority?: string;
  /** Epic id, or "none" for tickets without one. */
  epic?: string;
  due?: 'overdue' | 'week' | 'any';
  /** "1": only tickets an agent is working on. */
  agent?: string;
  q?: string;
  /** "1": include Done and Canceled in the list / Canceled on the board. */
  closed?: string;
  /** Ticket open in the peek panel. */
  t?: string;
}

const str = (v: unknown) => (typeof v === 'string' && v ? v : undefined);
const oneOf = <T extends string>(v: unknown, allowed: readonly T[]) =>
  allowed.includes(v as T) ? (v as T) : undefined;

export function parseViewSearch(raw: Record<string, unknown>): ViewSearch {
  return {
    view: oneOf(raw.view, ['board', 'list'] as const),
    group: oneOf(raw.group, ['status', 'epic', 'priority'] as const),
    status: str(raw.status),
    priority: raw.priority === undefined ? undefined : String(raw.priority),
    epic: str(raw.epic),
    due: oneOf(raw.due, ['overdue', 'week', 'any'] as const),
    agent: raw.agent === undefined ? undefined : String(raw.agent),
    q: str(raw.q),
    closed: raw.closed === undefined ? undefined : String(raw.closed),
    t: str(raw.t),
  };
}

export const listParam = (v: string | undefined) => (v ? v.split(',').filter(Boolean) : []);

export const statusesParam = (v: string | undefined) =>
  listParam(v).filter((s): s is TicketStatus => (TICKET_STATUSES as readonly string[]).includes(s));

export function hasFilters(s: ViewSearch) {
  return Boolean(s.status || s.priority || s.epic || s.due || s.agent || s.q);
}

/** Applies URL filters to a ticket index. Fast enough to run on every render. */
export function applyFilters(
  tickets: TicketSummary[],
  s: ViewSearch,
  opts: { fixedEpicId?: string } = {},
): TicketSummary[] {
  const statuses = statusesParam(s.status);
  const priorities = listParam(s.priority).map(Number);
  const today = localToday();
  const weekEnd = addDays(today, 7);
  const words = (s.q ?? '').toLowerCase().split(/\s+/).filter(Boolean);
  const epic = opts.fixedEpicId ?? s.epic;

  return tickets.filter((t) => {
    if (statuses.length && !statuses.includes(t.status)) return false;
    if (priorities.length && !priorities.includes(t.priority)) return false;
    if (epic === 'none' ? t.epicId !== null : epic && t.epicId !== epic) return false;
    if (s.agent === '1' && !t.claimedByTokenId) return false;
    if (s.due) {
      if (!t.dueDate) return false;
      const closed = CLOSED_STATUSES.includes(t.status);
      if (s.due === 'overdue' && (closed || t.dueDate >= today)) return false;
      if (s.due === 'week' && t.dueDate > weekEnd) return false;
    }
    if (words.length) {
      const hay = `${t.key} ${t.title}`.toLowerCase();
      if (!words.every((w) => hay.includes(w))) return false;
    }
    return true;
  });
}

export const bySortKey = (a: TicketSummary, b: TicketSummary) =>
  a.sortKey < b.sortKey ? -1 : a.sortKey > b.sortKey ? 1 : 0;
