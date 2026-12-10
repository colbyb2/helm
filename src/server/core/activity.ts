import { and, desc, eq, like, lt, sql } from 'drizzle-orm';
import { activity, documents, tickets } from '../db/schema.ts';
import type { Actor } from '../../shared/constants.ts';
import { newId } from '../lib/crypto.ts';
import type { Ctx } from './context.ts';

/** Field-level change: [before, after]. Long text fields record only that they changed. */
export type Changes = Record<string, [unknown, unknown] | true>;

export interface ActivityEntry {
  id: string;
  projectId: string;
  epicId: string | null;
  ticketId: string | null;
  ticketKey: string | null;
  ticketTitle: string | null;
  documentId: string | null;
  documentTitle: string | null;
  actor: string;
  action: string;
  changes: Changes | null;
  createdAt: number;
}

/** Edits to the same text by the same actor within this window merge into one entry. */
const COALESCE_MS = 10 * 60_000;

export function recordActivity(
  ctx: Ctx,
  entry: {
    projectId: string;
    epicId?: string | null;
    ticketId?: string | null;
    documentId?: string | null;
    action: string;
    changes?: Changes | null;
  },
) {
  const now = ctx.now();

  // Autosaving editors produce many small text edits; keep one entry.
  const subject =
    entry.action === 'ticket.updated' && entry.ticketId
      ? eq(activity.ticketId, entry.ticketId)
      : entry.action === 'doc.updated' && entry.documentId
        ? eq(activity.documentId, entry.documentId)
        : null;
  if (subject && isTextOnly(entry.changes)) {
    const last = ctx.db
      .select()
      .from(activity)
      .where(subject)
      .orderBy(desc(activity.id))
      .limit(1)
      .get();
    if (
      last &&
      last.actor === ctx.actor &&
      last.action === entry.action &&
      now - last.createdAt < COALESCE_MS &&
      isTextOnly(last.changes as Changes | null)
    ) {
      ctx.db
        .update(activity)
        .set({ changes: { ...(last.changes as Changes), ...entry.changes }, createdAt: now })
        .where(eq(activity.id, last.id))
        .run();
      return;
    }
  }

  ctx.db
    .insert(activity)
    .values({
      id: newId(),
      projectId: entry.projectId,
      epicId: entry.epicId ?? null,
      ticketId: entry.ticketId ?? null,
      documentId: entry.documentId ?? null,
      actor: ctx.actor,
      action: entry.action,
      changes: entry.changes ?? null,
      createdAt: now,
    })
    .run();
}

function isTextOnly(changes: Changes | null | undefined) {
  if (!changes) return false;
  const keys = Object.keys(changes);
  return keys.length > 0 && keys.every((k) => k === 'descriptionMd' || k === 'bodyMd');
}

/** Newest first, cursor-paginated by id (UUIDv7 ids sort by time). */
export function listActivity(
  ctx: Ctx,
  filter: {
    ticketId?: string;
    documentId?: string;
    projectId?: string;
    epicId?: string;
    agentsOnly?: boolean;
    actor?: string;
    cursor?: string;
    limit?: number;
  },
): { items: ActivityEntry[]; nextCursor: string | null } {
  ctx.require('read');
  const limit = Math.min(filter.limit ?? 50, 200);
  const conds = [
    filter.ticketId ? eq(activity.ticketId, filter.ticketId) : undefined,
    filter.documentId ? eq(activity.documentId, filter.documentId) : undefined,
    filter.projectId ? eq(activity.projectId, filter.projectId) : undefined,
    filter.epicId ? eq(activity.epicId, filter.epicId) : undefined,
    filter.agentsOnly ? like(activity.actor, 'token:%') : undefined,
    filter.actor ? eq(activity.actor, filter.actor as Actor) : undefined,
    filter.cursor ? lt(activity.id, filter.cursor) : undefined,
    ctx.projectIds
      ? sql`${activity.projectId} IN (${sql.join(
          ctx.projectIds.map((id) => sql`${id}`),
          sql`, `,
        )})`
      : undefined,
  ].filter(Boolean);

  const rows = ctx.db
    .select({
      id: activity.id,
      projectId: activity.projectId,
      epicId: activity.epicId,
      ticketId: activity.ticketId,
      ticketKey: tickets.key,
      ticketTitle: tickets.title,
      documentId: activity.documentId,
      documentTitle: documents.title,
      actor: activity.actor,
      action: activity.action,
      changes: activity.changes,
      createdAt: activity.createdAt,
    })
    .from(activity)
    .leftJoin(tickets, eq(tickets.id, activity.ticketId))
    .leftJoin(documents, eq(documents.id, activity.documentId))
    .where(conds.length ? and(...conds) : undefined)
    .orderBy(desc(activity.id))
    .limit(limit + 1)
    .all();

  const items = rows.slice(0, limit) as ActivityEntry[];
  return { items, nextCursor: rows.length > limit ? items[items.length - 1]!.id : null };
}
