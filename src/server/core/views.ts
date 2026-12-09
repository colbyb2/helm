import { and, eq, inArray, isNull, lte, not } from 'drizzle-orm';
import { TICKET_STATUSES } from '../../shared/constants.ts';
import { CLOSED_STATUSES, type TicketStatus } from '../../shared/constants.ts';
import type {
  ActivityItem,
  Epic,
  Focus,
  Project,
  SearchResult,
  TicketSummary,
} from '../../shared/types.ts';
import { apiTokens, ticketRelations, tickets } from '../db/schema.ts';
import { listActivity } from './activity.ts';
import type { Ctx } from './context.ts';
import { getEpic, listEpics, resolveEpic } from './epics.ts';
import { getProject, listProjects } from './projects.ts';
import { searchTicketIds } from './search.ts';
import { selectSummaries } from './tickets.ts';

/** Adds `days` to a YYYY-MM-DD date. */
export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

const AGENT_WINDOW_MS = 48 * 60 * 60_000;

/**
 * The cross-project home view, over active (non-archived) projects. `today`
 * comes from the client, because "due soon" depends on the viewer's time
 * zone, not the server's.
 */
export function getFocus(ctx: Ctx, today: string): Focus {
  ctx.require('read');
  const active = listProjects(ctx).map((p) => p.id);
  if (active.length === 0) return { inProgress: [], inReview: [], dueSoon: [], agentActivity: [] };
  const inActive = inArray(tickets.projectId, active);

  const inProgress = selectSummaries(ctx, and(inActive, eq(tickets.status, 'in_progress'))).sort(
    (a, b) => b.priority - a.priority || b.updatedAt - a.updatedAt,
  );
  const inReview = selectSummaries(ctx, and(inActive, eq(tickets.status, 'in_review'))).sort(
    (a, b) => b.updatedAt - a.updatedAt,
  );
  const dueSoon = selectSummaries(
    ctx,
    and(
      inActive,
      lte(tickets.dueDate, addDays(today, 3)),
      not(inArray(tickets.status, CLOSED_STATUSES as TicketStatus[])),
    ),
  ).sort((a, b) => a.dueDate!.localeCompare(b.dueDate!) || b.priority - a.priority);

  const since = ctx.now() - AGENT_WINDOW_MS;
  const agentActivity = listActivity(ctx, { agentsOnly: true, limit: 20 }).items.filter(
    (a) => a.createdAt >= since && active.includes(a.projectId),
  ) as ActivityItem[];

  return { inProgress, inReview, dueSoon, agentActivity };
}

/** Quick search for the command palette: an exact key match first, then full-text. */
export function quickSearch(ctx: Ctx, text: string, limit = 20): SearchResult[] {
  ctx.require('read');
  const q = text.trim();
  if (!q) return [];
  const results: SearchResult[] = [];
  const seen = new Set<string>();
  const add = (
    t: { id: string; key: string; title: string; status: TicketStatus; projectId: string },
    snippet: string,
  ) => {
    if (seen.has(t.id) || !ctx.canSeeProject(t.projectId)) return;
    seen.add(t.id);
    results.push({ key: t.key, title: t.title, status: t.status, projectId: t.projectId, snippet });
  };

  if (/^[A-Za-z][A-Za-z0-9]{1,4}-\d+$/.test(q)) {
    for (const t of selectSummaries(ctx, eq(tickets.key, q.toUpperCase()))) add(t, '');
  }
  const hits = searchTicketIds(ctx, q, limit * 2);
  if (hits.length) {
    const byId = new Map(
      selectSummaries(
        ctx,
        inArray(
          tickets.id,
          hits.map((h) => h.ticketId),
        ),
      ).map((t) => [t.id, t]),
    );
    for (const h of hits) {
      const t = byId.get(h.ticketId);
      if (t) add(t, h.snippet);
    }
  }
  return results.slice(0, limit);
}

/** Everything the UI needs at startup, in one request. */
export function getBootstrap(ctx: Ctx) {
  ctx.require('read');
  return {
    projects: listProjects(ctx, { includeArchived: true }),
    epics: listEpics(ctx, { includeArchived: true }),
    /** Display names for actors in activity ("token:…" → "Claude Code"), revoked tokens included. */
    actors: Object.fromEntries(
      ctx.db
        .select({ id: apiTokens.id, name: apiTokens.name })
        .from(apiTokens)
        .all()
        .map((t) => [`token:${t.id}`, t.name]),
    ) as Record<string, string>,
  };
}

export type Bootstrap = ReturnType<typeof getBootstrap>;

export interface Summary {
  project: Project;
  epic: Epic | null;
  counts: Record<TicketStatus, number>;
  /** Done vs. total, canceled excluded. */
  progress: { done: number; total: number };
  inProgress: TicketSummary[];
  /** Open tickets waiting on another open ticket. */
  blocked: { ticket: TicketSummary; blockedBy: string[] }[];
  overdue: TicketSummary[];
  recentActivity: ActivityItem[];
}

/**
 * Raw material for a status report on a project or one of its epics:
 * counts, progress, what's moving, what's stuck, what's late. The agent
 * writes the prose.
 */
export function summarize(
  ctx: Ctx,
  input: { projectKey: string; epic?: string; today: string },
): Summary {
  ctx.require('read');
  const project = getProject(ctx, input.projectKey);
  const epic = input.epic ? getEpic(ctx, resolveEpic(ctx, project.id, input.epic).id) : null;
  const scope = and(
    eq(tickets.projectId, project.id),
    epic ? eq(tickets.epicId, epic.id) : undefined,
  );
  const all = selectSummaries(ctx, scope);
  const closed = CLOSED_STATUSES as readonly TicketStatus[];
  const open = all.filter((t) => !closed.includes(t.status));

  const counts = Object.fromEntries(TICKET_STATUSES.map((s) => [s, 0])) as Record<
    TicketStatus,
    number
  >;
  for (const t of all) counts[t.status]++;

  // Blockers may live outside the scope (or project), so look them up directly.
  const openIds = open.map((t) => t.id);
  const blockers = openIds.length
    ? ctx.db
        .select({ blocked: ticketRelations.toTicketId, key: tickets.key, status: tickets.status })
        .from(ticketRelations)
        .innerJoin(tickets, eq(tickets.id, ticketRelations.fromTicketId))
        .where(
          and(
            eq(ticketRelations.type, 'blocks'),
            inArray(ticketRelations.toTicketId, openIds),
            not(inArray(tickets.status, closed as TicketStatus[])),
            isNull(tickets.deletedAt),
          ),
        )
        .all()
    : [];
  const blockedBy = new Map<string, string[]>();
  for (const b of blockers) blockedBy.set(b.blocked, [...(blockedBy.get(b.blocked) ?? []), b.key]);

  return {
    project,
    epic,
    counts,
    progress: { done: counts.done, total: all.length - counts.canceled },
    inProgress: open.filter((t) => t.status === 'in_progress'),
    blocked: open
      .filter((t) => blockedBy.has(t.id))
      .map((t) => ({ ticket: t, blockedBy: blockedBy.get(t.id)! })),
    overdue: open
      .filter((t) => t.dueDate && t.dueDate < input.today)
      .sort((a, b) => a.dueDate!.localeCompare(b.dueDate!)),
    recentActivity: listActivity(ctx, {
      projectId: project.id,
      epicId: epic?.id,
      limit: 15,
    }).items as ActivityItem[],
  };
}
