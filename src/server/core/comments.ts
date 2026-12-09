import { and, asc, eq, isNull } from 'drizzle-orm';
import type { AddCommentInput } from '../../shared/schemas/domain.ts';
import type { Comment } from '../../shared/types.ts';
import { comments, tickets } from '../db/schema.ts';
import { newId } from '../lib/crypto.ts';
import { recordActivity } from './activity.ts';
import { CoreError, notFound, type Ctx } from './context.ts';
import { indexTicket } from './search.ts';
import { ticketRowByKey, touchTicket } from './tickets.ts';

const COLUMNS = {
  id: comments.id,
  ticketId: comments.ticketId,
  bodyMd: comments.bodyMd,
  kind: comments.kind,
  author: comments.author,
  createdAt: comments.createdAt,
  updatedAt: comments.updatedAt,
};

export function listComments(ctx: Ctx, ticketKey: string): Comment[] {
  ctx.require('read');
  const ticket = ticketRowByKey(ctx, ticketKey);
  return ctx.db
    .select(COLUMNS)
    .from(comments)
    .where(and(eq(comments.ticketId, ticket.id), isNull(comments.deletedAt)))
    .orderBy(asc(comments.createdAt))
    .all();
}

export function addComment(ctx: Ctx, ticketKey: string, input: AddCommentInput): Comment {
  ctx.require('write');
  return ctx.tx(() => {
    const ticket = ticketRowByKey(ctx, ticketKey);
    const now = ctx.now();
    const row = {
      id: newId(),
      ticketId: ticket.id,
      bodyMd: input.bodyMd,
      kind: input.kind ?? 'comment',
      author: ctx.actor,
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    } as const;
    ctx.db.insert(comments).values(row).run();
    touchTicket(ctx, ticket.id);
    indexTicket(ctx, ticket.id);
    recordActivity(ctx, {
      projectId: ticket.projectId,
      epicId: ticket.epicId,
      ticketId: ticket.id,
      action: `comment.added`,
      changes: { commentId: [null, row.id], kind: [null, row.kind] },
    });
    ctx.emit({ type: 'comment.added', projectId: ticket.projectId, ticketKey: ticket.key });
    const { deletedAt: _, ...comment } = row;
    return comment;
  });
}

function commentRow(ctx: Ctx, id: string) {
  const row = ctx.db.select().from(comments).where(eq(comments.id, id)).get();
  const ticket = row && ctx.db.select().from(tickets).where(eq(tickets.id, row.ticketId)).get();
  if (!row || !ticket || row.deletedAt || ticket.deletedAt || !ctx.canSeeProject(ticket.projectId))
    throw notFound('That comment no longer exists.');
  return { row, ticket };
}

/** Agents may only edit or delete their own comments; the owner may edit any. */
function assertAuthor(ctx: Ctx, author: string) {
  if (ctx.actor !== 'owner' && author !== ctx.actor)
    throw new CoreError('forbidden', 'API tokens can only change comments they wrote.');
}

export function updateComment(ctx: Ctx, id: string, bodyMd: string): Comment {
  ctx.require('write');
  return ctx.tx(() => {
    const { row, ticket } = commentRow(ctx, id);
    assertAuthor(ctx, row.author);
    const now = ctx.now();
    ctx.db.update(comments).set({ bodyMd, updatedAt: now }).where(eq(comments.id, id)).run();
    touchTicket(ctx, ticket.id);
    indexTicket(ctx, ticket.id);
    ctx.emit({ type: 'comment.updated', projectId: ticket.projectId, ticketKey: ticket.key });
    return ctx.db.select(COLUMNS).from(comments).where(eq(comments.id, id)).get()!;
  });
}

/** Soft delete: restorable from Trash for 30 days. */
export function deleteComment(ctx: Ctx, id: string) {
  ctx.require('write');
  return ctx.tx(() => {
    const { row, ticket } = commentRow(ctx, id);
    assertAuthor(ctx, row.author);
    const now = ctx.now();
    ctx.db
      .update(comments)
      .set({ deletedAt: now, updatedAt: now })
      .where(eq(comments.id, id))
      .run();
    touchTicket(ctx, ticket.id);
    indexTicket(ctx, ticket.id);
    recordActivity(ctx, {
      projectId: ticket.projectId,
      ticketId: ticket.id,
      action: 'comment.deleted',
      changes: { commentId: [id, null] },
    });
    ctx.emit({ type: 'comment.deleted', projectId: ticket.projectId, ticketKey: ticket.key });
    return { deleted: id };
  });
}
