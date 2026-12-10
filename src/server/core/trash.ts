import { and, desc, eq, isNotNull, isNull, lt } from 'drizzle-orm';
import { TRASH_RETENTION_DAYS } from '../../shared/constants.ts';
import type { TrashItem } from '../../shared/types.ts';
import { comments, documents, projects, tickets } from '../db/schema.ts';
import { recordActivity } from './activity.ts';
import { notFound, type Ctx } from './context.ts';
import { restoreDocument } from './documents.ts';
import { indexTicket } from './search.ts';
import { restoreTicket, touchTicket } from './tickets.ts';

const RETENTION_MS = TRASH_RETENTION_DAYS * 24 * 60 * 60_000;

export function listTrash(ctx: Ctx): TrashItem[] {
  ctx.require('read');
  const deletedTickets = ctx.db
    .select({
      id: tickets.id,
      key: tickets.key,
      title: tickets.title,
      deletedAt: tickets.deletedAt,
      projectId: tickets.projectId,
    })
    .from(tickets)
    .where(isNotNull(tickets.deletedAt))
    .orderBy(desc(tickets.deletedAt))
    .all()
    .filter((t) => ctx.canSeeProject(t.projectId))
    .map((t): TrashItem => ({
      kind: 'ticket',
      id: t.id,
      ticketKey: t.key,
      title: t.title,
      deletedAt: t.deletedAt!,
    }));

  // Comments whose ticket still exists (a deleted ticket brings its comments with it).
  const deletedComments = ctx.db
    .select({
      id: comments.id,
      body: comments.bodyMd,
      deletedAt: comments.deletedAt,
      key: tickets.key,
      projectId: tickets.projectId,
    })
    .from(comments)
    .innerJoin(tickets, eq(tickets.id, comments.ticketId))
    .where(and(isNotNull(comments.deletedAt), isNull(tickets.deletedAt)))
    .orderBy(desc(comments.deletedAt))
    .all()
    .filter((c) => ctx.canSeeProject(c.projectId))
    .map((c): TrashItem => ({
      kind: 'comment',
      id: c.id,
      ticketKey: c.key,
      title: c.body.replace(/\s+/g, ' ').slice(0, 120),
      deletedAt: c.deletedAt!,
    }));

  const deletedDocs = ctx.db
    .select({
      id: documents.id,
      title: documents.title,
      kind: documents.kind,
      deletedAt: documents.deletedAt,
      projectId: documents.projectId,
      projectKey: projects.key,
    })
    .from(documents)
    .innerJoin(projects, eq(projects.id, documents.projectId))
    .where(isNotNull(documents.deletedAt))
    .all()
    .filter((d) => ctx.canSeeProject(d.projectId))
    .map((d): TrashItem => ({
      kind: 'document',
      id: d.id,
      projectKey: d.projectKey,
      documentKind: d.kind,
      title: d.title,
      deletedAt: d.deletedAt!,
    }));

  return [...deletedTickets, ...deletedComments, ...deletedDocs].sort(
    (a, b) => b.deletedAt - a.deletedAt,
  );
}

export function restoreFromTrash(
  ctx: Ctx,
  item: { kind: 'ticket' | 'comment' | 'document'; id: string },
) {
  ctx.require('write');
  return ctx.tx(() => {
    if (item.kind === 'document') {
      const d = ctx.db.select().from(documents).where(eq(documents.id, item.id)).get();
      if (!d || !d.deletedAt || !ctx.canSeeProject(d.projectId))
        throw notFound('That item isn’t in Trash.');
      return { restored: restoreDocument(ctx, d.id).id };
    }
    if (item.kind === 'ticket') {
      const t = ctx.db.select().from(tickets).where(eq(tickets.id, item.id)).get();
      if (!t || !t.deletedAt || !ctx.canSeeProject(t.projectId))
        throw notFound('That item isn’t in Trash.');
      return { restored: restoreTicket(ctx, t.key).key };
    }
    const c = ctx.db.select().from(comments).where(eq(comments.id, item.id)).get();
    const t = c && ctx.db.select().from(tickets).where(eq(tickets.id, c.ticketId)).get();
    if (!c || !c.deletedAt || !t || t.deletedAt || !ctx.canSeeProject(t.projectId))
      throw notFound('That item isn’t in Trash.');
    ctx.db
      .update(comments)
      .set({ deletedAt: null, updatedAt: ctx.now() })
      .where(eq(comments.id, c.id))
      .run();
    touchTicket(ctx, t.id);
    indexTicket(ctx, t.id);
    recordActivity(ctx, {
      projectId: t.projectId,
      ticketId: t.id,
      action: 'comment.restored',
      changes: { commentId: [null, c.id] },
    });
    ctx.emit({ type: 'comment.restored', projectId: t.projectId, ticketKey: t.key });
    return { restored: c.id };
  });
}

/**
 * Permanently removes trashed items: everything (Empty Trash), or only items
 * older than the retention window (the background purge job).
 */
export function purgeTrash(ctx: Ctx, opts: { olderThanRetention: boolean }) {
  ctx.requireOwner('empty the trash');
  return ctx.tx(() => {
    const cutoff = opts.olderThanRetention ? ctx.now() - RETENTION_MS : Number.MAX_SAFE_INTEGER;
    const visible = <T extends { projectId: string }>(rows: T[]) =>
      rows.filter((r) => ctx.canSeeProject(r.projectId));

    const oldTickets = visible(
      ctx.db
        .select({ id: tickets.id, projectId: tickets.projectId })
        .from(tickets)
        .where(and(isNotNull(tickets.deletedAt), lt(tickets.deletedAt, cutoff)))
        .all(),
    );
    for (const t of oldTickets) {
      ctx.sqlite.prepare('DELETE FROM tickets_fts WHERE ticket_id = ?').run(t.id);
      ctx.db.delete(tickets).where(eq(tickets.id, t.id)).run(); // cascades comments, links, relations
    }
    const oldComments = visible(
      ctx.db
        .select({ id: comments.id, projectId: tickets.projectId })
        .from(comments)
        .innerJoin(tickets, eq(tickets.id, comments.ticketId))
        .where(and(isNotNull(comments.deletedAt), lt(comments.deletedAt, cutoff)))
        .all(),
    );
    for (const c of oldComments) ctx.db.delete(comments).where(eq(comments.id, c.id)).run();
    const oldDocs = visible(
      ctx.db
        .select({ id: documents.id, projectId: documents.projectId })
        .from(documents)
        .where(and(isNotNull(documents.deletedAt), lt(documents.deletedAt, cutoff)))
        .all(),
    );
    for (const d of oldDocs) {
      ctx.sqlite.prepare('DELETE FROM documents_fts WHERE document_id = ?').run(d.id);
      ctx.db.delete(documents).where(eq(documents.id, d.id)).run(); // cascades its files
    }
    return { tickets: oldTickets.length, comments: oldComments.length, documents: oldDocs.length };
  });
}
