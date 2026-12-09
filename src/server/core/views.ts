import { and, eq, inArray, lte, not } from 'drizzle-orm';
import { CLOSED_STATUSES, type TicketStatus } from '../../shared/constants.ts';
import type { ActivityItem, Focus, SearchResult } from '../../shared/types.ts';
import { apiTokens, tickets } from '../db/schema.ts';
import { listActivity } from './activity.ts';
import type { Ctx } from './context.ts';
import { listEpics } from './epics.ts';
import { listProjects } from './projects.ts';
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
