import {
  and,
  asc,
  eq,
  gte,
  inArray,
  isNotNull,
  isNull,
  lte,
  not,
  or,
  sql,
  type SQL,
} from 'drizzle-orm';
import { generateKeyBetween, generateNKeysBetween } from 'fractional-indexing';
import { CLOSED_STATUSES, TICKET_KEY_PATTERN, type TicketStatus } from '../../shared/constants.ts';
import type {
  BulkUpdateInput,
  CreateTicketInput,
  MoveTicketInput,
  TicketFilter,
  UpdateTicketInput,
} from '../../shared/schemas/domain.ts';
import type { TicketDetail, TicketRelation, TicketSummary } from '../../shared/types.ts';
import { comments, ticketAliases, ticketLinks, ticketRelations, tickets } from '../db/schema.ts';
import { newId } from '../lib/crypto.ts';
import { listAttachments } from './attachments.ts';
import { recordActivity, type Changes } from './activity.ts';
import { invalid, notFound, type Ctx } from './context.ts';
import { resolveEpic } from './epics.ts';
import { assertActiveProject, projectRowById, projectRowByKey } from './projects.ts';
import { indexTicket, searchTicketIds } from './search.ts';

export type TicketRow = typeof tickets.$inferSelect;

// ── Lookup ────────────────────────────────────────────────────────────────

/**
 * Finds a non-deleted ticket by key ("WEB-42", case-insensitive), following
 * aliases left behind by cross-project moves.
 */
export function ticketRowByKey(
  ctx: Ctx,
  rawKey: string,
  opts: { includeDeleted?: boolean } = {},
): TicketRow {
  const key = rawKey.trim().toUpperCase();
  if (!TICKET_KEY_PATTERN.test(key))
    throw invalid(`"${rawKey}" isn't a ticket key.`, ['Ticket keys look like WEB-42.']);
  let row = ctx.db.select().from(tickets).where(eq(tickets.key, key)).get();
  if (!row) {
    const alias = ctx.db.select().from(ticketAliases).where(eq(ticketAliases.oldKey, key)).get();
    if (alias) row = ctx.db.select().from(tickets).where(eq(tickets.id, alias.ticketId)).get();
  }
  if (!row || !ctx.canSeeProject(row.projectId) || (row.deletedAt !== null && !opts.includeDeleted))
    throw notFound(
      `No ticket ${key}.`,
      row?.deletedAt ? ['It was deleted; restore it from Trash.'] : [],
    );
  return row;
}

const SUMMARY_COLUMNS = {
  id: tickets.id,
  key: tickets.key,
  number: tickets.number,
  projectId: tickets.projectId,
  epicId: tickets.epicId,
  title: tickets.title,
  status: tickets.status,
  priority: tickets.priority,
  dueDate: tickets.dueDate,
  sortKey: tickets.sortKey,
  claimedByTokenId: tickets.claimedByTokenId,
  startedAt: tickets.startedAt,
  completedAt: tickets.completedAt,
  createdAt: tickets.createdAt,
  updatedAt: tickets.updatedAt,
  commentCount: sql<number>`(SELECT count(*) FROM "comments" c WHERE c."ticket_id" = "tickets"."id" AND c."deleted_at" IS NULL)`,
};

const asSummary = (r: Omit<TicketSummary, 'priority'> & { priority: number }) => r as TicketSummary;

// ── Reads ─────────────────────────────────────────────────────────────────

/** Ticket summaries matching a condition (deleted tickets are always excluded). */
export function selectSummaries(ctx: Ctx, where: SQL | undefined): TicketSummary[] {
  return ctx.db
    .select(SUMMARY_COLUMNS)
    .from(tickets)
    .where(and(isNull(tickets.deletedAt), where))
    .all()
    .map(asSummary)
    .filter((t) => ctx.canSeeProject(t.projectId));
}

/**
 * Every non-deleted ticket in a project with list fields only: what boards
 * and lists filter and sort client-side. `version` changes whenever any
 * ticket in the project changes, for ETag revalidation.
 */
export function projectTicketIndex(ctx: Ctx, projectKey: string) {
  ctx.require('read');
  const project = projectRowByKey(ctx, projectKey);
  const v = ctx.db
    .select({ n: sql<number>`count(*)`, max: sql<number>`coalesce(max(${tickets.updatedAt}), 0)` })
    .from(tickets)
    .where(eq(tickets.projectId, project.id))
    .get()!;
  const commentsMax =
    ctx.db
      .select({ max: sql<number>`coalesce(max(${comments.updatedAt}), 0)` })
      .from(comments)
      .innerJoin(tickets, eq(tickets.id, comments.ticketId))
      .where(eq(tickets.projectId, project.id))
      .get()?.max ?? 0;
  const version = `${v.n}-${v.max}-${commentsMax}`;
  const list = () =>
    ctx.db
      .select(SUMMARY_COLUMNS)
      .from(tickets)
      .where(and(eq(tickets.projectId, project.id), isNull(tickets.deletedAt)))
      .orderBy(asc(tickets.sortKey))
      .all()
      .map(asSummary);
  return { projectId: project.id, version, list };
}

export function getTicket(ctx: Ctx, key: string): TicketDetail {
  ctx.require('read');
  const row = ticketRowByKey(ctx, key);
  const project = projectRowById(ctx, row.projectId);
  const summary = asSummary(
    ctx.db.select(SUMMARY_COLUMNS).from(tickets).where(eq(tickets.id, row.id)).get()!,
  );
  return {
    ...summary,
    descriptionMd: row.descriptionMd,
    createdBy: row.createdBy,
    projectKey: project.key,
    relations: relationsFor(ctx, row.id),
    links: ctx.db
      .select({
        id: ticketLinks.id,
        url: ticketLinks.url,
        title: ticketLinks.title,
        kind: ticketLinks.kind,
        createdAt: ticketLinks.createdAt,
        createdBy: ticketLinks.createdBy,
      })
      .from(ticketLinks)
      .where(eq(ticketLinks.ticketId, row.id))
      .orderBy(asc(ticketLinks.createdAt))
      .all(),
    comments: ctx.db
      .select({
        id: comments.id,
        ticketId: comments.ticketId,
        bodyMd: comments.bodyMd,
        kind: comments.kind,
        author: comments.author,
        createdAt: comments.createdAt,
        updatedAt: comments.updatedAt,
      })
      .from(comments)
      .where(and(eq(comments.ticketId, row.id), isNull(comments.deletedAt)))
      .orderBy(asc(comments.createdAt))
      .all(),
    attachments: listAttachments(ctx, row.id),
  };
}

/** Both directions of every relation, phrased from this ticket's point of view. */
function relationsFor(ctx: Ctx, ticketId: string): TicketRelation[] {
  const rows = ctx.db
    .select()
    .from(ticketRelations)
    .where(or(eq(ticketRelations.fromTicketId, ticketId), eq(ticketRelations.toTicketId, ticketId)))
    .all();
  const otherIds = rows.map((r) => (r.fromTicketId === ticketId ? r.toTicketId : r.fromTicketId));
  if (otherIds.length === 0) return [];
  const others = new Map(
    ctx.db
      .select({
        id: tickets.id,
        key: tickets.key,
        title: tickets.title,
        status: tickets.status,
        projectId: tickets.projectId,
      })
      .from(tickets)
      .where(and(inArray(tickets.id, otherIds), isNull(tickets.deletedAt)))
      .all()
      .filter((t) => ctx.canSeeProject(t.projectId))
      .map((t) => [t.id, t]),
  );
  const out: TicketRelation[] = [];
  for (const r of rows) {
    const outgoing = r.fromTicketId === ticketId;
    const other = others.get(outgoing ? r.toTicketId : r.fromTicketId);
    if (!other) continue;
    const type =
      r.type === 'relates'
        ? 'relates'
        : r.type === 'blocks'
          ? outgoing
            ? 'blocks'
            : 'blocked_by'
          : outgoing
            ? 'duplicate_of'
            : 'duplicated_by';
    out.push({
      id: r.id,
      type,
      ticket: { key: other.key, title: other.title, status: other.status },
    });
  }
  return out;
}

/** Filtered, paginated ticket search across projects (the MCP search_tickets tool). */
export function searchTickets(
  ctx: Ctx,
  filter: TicketFilter,
): { items: (TicketSummary & { snippet?: string })[]; nextCursor: string | null } {
  ctx.require('read');
  const limit = filter.limit ?? 25;

  let projectIds: string[] | undefined;
  if (filter.projectKeys?.length)
    projectIds = filter.projectKeys.map((k) => projectRowByKey(ctx, k).id);
  if (ctx.projectIds)
    projectIds = (projectIds ?? [...ctx.projectIds]).filter((id) => ctx.canSeeProject(id));

  // Text search narrows to FTS hits, ranked by relevance.
  let hits: Map<string, { snippet: string; order: number }> | undefined;
  if (filter.text) {
    hits = new Map(
      searchTicketIds(ctx, filter.text, 500).map((h, i) => [
        h.ticketId,
        { snippet: h.snippet, order: i },
      ]),
    );
    if (hits.size === 0) return { items: [], nextCursor: null };
  }

  const closed = CLOSED_STATUSES as TicketStatus[];
  const conds = [
    isNull(tickets.deletedAt),
    projectIds ? inArray(tickets.projectId, projectIds) : undefined,
    filter.epicId ? eq(tickets.epicId, filter.epicId) : undefined,
    filter.statuses?.length ? inArray(tickets.status, filter.statuses) : undefined,
    !filter.statuses?.length && !filter.includeClosed
      ? not(inArray(tickets.status, closed))
      : undefined,
    filter.priorities?.length ? inArray(tickets.priority, filter.priorities) : undefined,
    filter.dueBefore ? lte(tickets.dueDate, filter.dueBefore) : undefined,
    filter.dueAfter ? gte(tickets.dueDate, filter.dueAfter) : undefined,
    filter.overdueAsOf
      ? and(sql`${tickets.dueDate} < ${filter.overdueAsOf}`, not(inArray(tickets.status, closed)))
      : undefined,
    filter.claimed === true ? isNotNull(tickets.claimedByTokenId) : undefined,
    filter.claimed === false ? isNull(tickets.claimedByTokenId) : undefined,
    hits ? inArray(tickets.id, [...hits.keys()]) : undefined,
  ].filter(Boolean);

  let rows = ctx.db
    .select(SUMMARY_COLUMNS)
    .from(tickets)
    .where(and(...conds))
    .all()
    .map(asSummary);

  // Relevance order for text search; otherwise most recently updated first.
  rows = hits
    ? rows.sort((a, b) => hits!.get(a.id)!.order - hits!.get(b.id)!.order)
    : rows.sort((a, b) => b.updatedAt - a.updatedAt || (a.id < b.id ? 1 : -1));

  const start = filter.cursor ? Number(filter.cursor) || 0 : 0;
  const page = rows
    .slice(start, start + limit)
    .map((r) => (hits ? { ...r, snippet: hits.get(r.id)!.snippet } : r));
  return { items: page, nextCursor: start + limit < rows.length ? String(start + limit) : null };
}

// ── Writes ────────────────────────────────────────────────────────────────

/** Sort key that puts a ticket at the top of its status column. */
function topSortKey(ctx: Ctx, projectId: string, status: TicketStatus) {
  const first = ctx.db
    .select({ sortKey: tickets.sortKey })
    .from(tickets)
    .where(
      and(eq(tickets.projectId, projectId), eq(tickets.status, status), isNull(tickets.deletedAt)),
    )
    .orderBy(asc(tickets.sortKey))
    .limit(1)
    .get();
  return generateKeyBetween(null, first?.sortKey ?? null);
}

/** Timestamps implied by a status change. */
function statusTimestamps(
  before: Pick<TicketRow, 'startedAt' | 'completedAt'>,
  status: TicketStatus,
  now: number,
) {
  const out: Partial<TicketRow> = {};
  if (status === 'in_progress' && before.startedAt === null) out.startedAt = now;
  if (CLOSED_STATUSES.includes(status)) out.completedAt = before.completedAt ?? now;
  else out.completedAt = null;
  return out;
}

function allocateNumber(ctx: Ctx, projectId: string): number {
  const row = ctx.sqlite
    .prepare(
      'UPDATE projects SET next_ticket_number = next_ticket_number + 1 WHERE id = ? RETURNING next_ticket_number - 1 AS n',
    )
    .get(projectId) as { n: number };
  return row.n;
}

export function createTicket(ctx: Ctx, projectKey: string, input: CreateTicketInput): TicketDetail {
  ctx.require('write');
  return ctx.tx(() => {
    const project = projectRowByKey(ctx, projectKey);
    assertActiveProject(project);
    const status = input.status ?? 'backlog';
    const epicId = input.epicId ? resolveEpic(ctx, project.id, input.epicId).id : null;
    const number = allocateNumber(ctx, project.id);
    const now = ctx.now();
    const row: TicketRow = {
      id: newId(),
      projectId: project.id,
      number,
      key: `${project.key}-${number}`,
      epicId,
      title: input.title,
      descriptionMd: input.descriptionMd ?? '',
      status,
      priority: input.priority ?? 0,
      dueDate: input.dueDate ?? null,
      sortKey: input.sortKey ?? topSortKey(ctx, project.id, status),
      claimedByTokenId: null,
      claimedAt: null,
      startedAt: null,
      completedAt: null,
      createdAt: now,
      updatedAt: now,
      createdBy: ctx.actor,
      deletedAt: null,
      ...statusTimestamps({ startedAt: null, completedAt: null }, status, now),
    };
    ctx.db.insert(tickets).values(row).run();
    indexTicket(ctx, row.id);
    recordActivity(ctx, {
      projectId: project.id,
      epicId,
      ticketId: row.id,
      action: 'ticket.created',
    });
    ctx.emit({ type: 'ticket.created', projectId: project.id, ticketKey: row.key });
    return getTicket(ctx, row.key);
  });
}

/**
 * Creates several tickets in one transaction (all or nothing). They're
 * numbered in the order given and appear in that order, above whatever is
 * already in each status column.
 */
export function createTickets(
  ctx: Ctx,
  projectKey: string,
  inputs: CreateTicketInput[],
): TicketDetail[] {
  ctx.require('write');
  return ctx.tx(() => {
    const project = projectRowByKey(ctx, projectKey);
    const byStatus = new Map<TicketStatus, number[]>();
    inputs.forEach((t, i) => {
      if (t.sortKey) return;
      const s = t.status ?? 'backlog';
      byStatus.set(s, [...(byStatus.get(s) ?? []), i]);
    });
    const keys: (string | undefined)[] = inputs.map((t) => t.sortKey);
    for (const [status, idxs] of byStatus) {
      const top = ctx.db
        .select({ sortKey: tickets.sortKey })
        .from(tickets)
        .where(
          and(
            eq(tickets.projectId, project.id),
            eq(tickets.status, status),
            isNull(tickets.deletedAt),
          ),
        )
        .orderBy(asc(tickets.sortKey))
        .limit(1)
        .get();
      const fresh = generateNKeysBetween(null, top?.sortKey ?? null, idxs.length);
      idxs.forEach((i, n) => (keys[i] = fresh[n]));
    }
    return inputs.map((t, i) => createTicket(ctx, project.key, { ...t, sortKey: keys[i] }));
  });
}

/**
 * Changes a ticket's fields. Internal callers (the agent work loop) can also
 * set claim columns and record the change under their own activity action.
 */
export function updateTicket(
  ctx: Ctx,
  key: string,
  input: UpdateTicketInput,
  opts: {
    action?: string;
    changes?: Changes;
    set?: Partial<Pick<TicketRow, 'claimedByTokenId' | 'claimedAt'>>;
  } = {},
): TicketDetail {
  ctx.require('write');
  return ctx.tx(() => {
    const before = ticketRowByKey(ctx, key);
    const next: Partial<TicketRow> = { ...opts.set };
    const changes: Changes = { ...opts.changes };
    const now = ctx.now();

    for (const [field, value] of Object.entries(input) as [keyof UpdateTicketInput, unknown][]) {
      if (value === undefined) continue;
      let v = value;
      if (field === 'epicId' && v !== null) v = resolveEpic(ctx, before.projectId, v as string).id;
      if (before[field] === v) continue;
      (next as Record<string, unknown>)[field] = v;
      // sortKey changes are noise in the history; descriptions are recorded as "changed".
      if (field === 'sortKey') continue;
      changes[field] = field === 'descriptionMd' ? true : [before[field], v];
    }
    if (next.status) Object.assign(next, statusTimestamps(before, next.status, now));
    // Closing a ticket ends any agent's claim on it.
    if (next.status && CLOSED_STATUSES.includes(next.status) && before.claimedByTokenId) {
      next.claimedByTokenId = null;
      next.claimedAt = null;
    }
    // Moving to another status without an explicit position: put it on top.
    if (next.status && input.sortKey === undefined)
      next.sortKey = topSortKey(ctx, before.projectId, next.status);

    if (Object.keys(next).length === 0 && !opts.action) return getTicket(ctx, before.key);

    ctx.db
      .update(tickets)
      .set({ ...next, updatedAt: now })
      .where(eq(tickets.id, before.id))
      .run();
    if (next.title !== undefined || next.descriptionMd !== undefined) indexTicket(ctx, before.id);
    if (Object.keys(changes).length > 0 || opts.action) {
      recordActivity(ctx, {
        projectId: before.projectId,
        epicId: next.epicId ?? before.epicId,
        ticketId: before.id,
        action: opts.action ?? 'ticket.updated',
        changes: Object.keys(changes).length ? changes : null,
      });
    }
    ctx.emit({ type: 'ticket.updated', projectId: before.projectId, ticketKey: before.key });
    return getTicket(ctx, before.key);
  });
}

/** Applies the same change to many tickets in one transaction. */
export function bulkUpdateTickets(ctx: Ctx, input: BulkUpdateInput) {
  ctx.require('write');
  return ctx.tx(() => input.keys.map((k) => updateTicket(ctx, k, input.changes).key));
}

/**
 * Moves a ticket to another project. It gets a new key there; the old key
 * keeps resolving. Its epic is cleared unless one from the target is given.
 */
export function moveTicket(ctx: Ctx, key: string, input: MoveTicketInput): TicketDetail {
  ctx.require('write');
  return ctx.tx(() => {
    const before = ticketRowByKey(ctx, key);
    const target = projectRowByKey(ctx, input.projectKey);
    if (target.id === before.projectId) throw invalid(`${before.key} is already in ${target.key}.`);
    assertActiveProject(target);
    const epicId = input.epicId ? resolveEpic(ctx, target.id, input.epicId).id : null;
    const number = allocateNumber(ctx, target.id);
    const newKey = `${target.key}-${number}`;

    ctx.db.insert(ticketAliases).values({ oldKey: before.key, ticketId: before.id }).run();
    ctx.db
      .update(tickets)
      .set({
        projectId: target.id,
        number,
        key: newKey,
        epicId,
        sortKey: topSortKey(ctx, target.id, before.status),
        updatedAt: ctx.now(),
      })
      .where(eq(tickets.id, before.id))
      .run();
    indexTicket(ctx, before.id);
    const changes: Changes = { key: [before.key, newKey] };
    recordActivity(ctx, {
      projectId: before.projectId,
      ticketId: before.id,
      action: 'ticket.moved',
      changes,
    });
    recordActivity(ctx, {
      projectId: target.id,
      epicId,
      ticketId: before.id,
      action: 'ticket.moved',
      changes,
    });
    ctx.emit({ type: 'ticket.moved', projectId: before.projectId, ticketKey: before.key });
    ctx.emit({ type: 'ticket.moved', projectId: target.id, ticketKey: newKey });
    return getTicket(ctx, newKey);
  });
}

/** Soft delete: the ticket goes to Trash for 30 days. */
export function deleteTicket(ctx: Ctx, key: string) {
  ctx.require('delete');
  return ctx.tx(() => {
    const row = ticketRowByKey(ctx, key);
    const now = ctx.now();
    ctx.db
      .update(tickets)
      .set({ deletedAt: now, updatedAt: now })
      .where(eq(tickets.id, row.id))
      .run();
    indexTicket(ctx, row.id); // removes it from search
    recordActivity(ctx, { projectId: row.projectId, ticketId: row.id, action: 'ticket.deleted' });
    ctx.emit({ type: 'ticket.deleted', projectId: row.projectId, ticketKey: row.key });
    return { deleted: row.key };
  });
}

export function restoreTicket(ctx: Ctx, key: string): TicketDetail {
  ctx.require('write');
  return ctx.tx(() => {
    const row = ticketRowByKey(ctx, key, { includeDeleted: true });
    if (row.deletedAt === null) return getTicket(ctx, row.key);
    const project = projectRowById(ctx, row.projectId);
    // The epic may have been deleted meanwhile (FK already nulled it); the project must exist.
    ctx.db
      .update(tickets)
      .set({
        deletedAt: null,
        updatedAt: ctx.now(),
        sortKey: topSortKey(ctx, project.id, row.status),
      })
      .where(eq(tickets.id, row.id))
      .run();
    indexTicket(ctx, row.id);
    recordActivity(ctx, { projectId: row.projectId, ticketId: row.id, action: 'ticket.restored' });
    ctx.emit({ type: 'ticket.restored', projectId: row.projectId, ticketKey: row.key });
    return getTicket(ctx, row.key);
  });
}

/** Bumps updated_at (e.g. after a comment), so cached lists revalidate. */
export function touchTicket(ctx: Ctx, ticketId: string) {
  ctx.db.update(tickets).set({ updatedAt: ctx.now() }).where(eq(tickets.id, ticketId)).run();
}
