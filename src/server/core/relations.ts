import { and, eq, or } from 'drizzle-orm';
import type { LinkKind } from '../../shared/constants.ts';
import type { AddLinkInput, AddRelationInput } from '../../shared/schemas/domain.ts';
import type { TicketDetail } from '../../shared/types.ts';
import { ticketLinks, ticketRelations, tickets } from '../db/schema.ts';
import { newId } from '../lib/crypto.ts';
import { recordActivity } from './activity.ts';
import { conflict, invalid, notFound, type Ctx } from './context.ts';
import { getTicket, ticketRowByKey, touchTicket } from './tickets.ts';

/**
 * Links two tickets. "blocked_by" is stored as the inverse "blocks";
 * symmetric types ("relates", "duplicate" direction aside) aren't duplicated.
 */
export function addRelation(ctx: Ctx, ticketKey: string, input: AddRelationInput): TicketDetail {
  ctx.require('write');
  return ctx.tx(() => {
    const a = ticketRowByKey(ctx, ticketKey);
    const b = ticketRowByKey(ctx, input.key);
    if (a.id === b.id) throw invalid('A ticket can’t be related to itself.');

    const [from, to, type] =
      input.type === 'blocked_by' ? [b, a, 'blocks' as const] : [a, b, input.type];

    const existing = ctx.db
      .select()
      .from(ticketRelations)
      .where(
        or(
          and(eq(ticketRelations.fromTicketId, from.id), eq(ticketRelations.toTicketId, to.id)),
          and(eq(ticketRelations.fromTicketId, to.id), eq(ticketRelations.toTicketId, from.id)),
        ),
      )
      .all();
    if (existing.some((r) => r.type === type && (type === 'relates' || r.fromTicketId === from.id)))
      throw conflict(`${a.key} and ${b.key} are already linked that way.`);
    if (type === 'blocks' && existing.some((r) => r.type === 'blocks'))
      throw conflict(`${a.key} and ${b.key} already block one another in the other direction.`, [
        'Remove that relation first if the dependency changed.',
      ]);

    ctx.db
      .insert(ticketRelations)
      .values({
        id: newId(),
        fromTicketId: from.id,
        toTicketId: to.id,
        type,
        createdAt: ctx.now(),
        createdBy: ctx.actor,
      })
      .run();
    for (const t of [a, b]) {
      touchTicket(ctx, t.id);
      ctx.emit({ type: 'relation.added', projectId: t.projectId, ticketKey: t.key });
    }
    recordActivity(ctx, {
      projectId: a.projectId,
      ticketId: a.id,
      action: 'relation.added',
      changes: { [input.type]: [null, b.key] },
    });
    return getTicket(ctx, a.key);
  });
}

export function removeRelation(ctx: Ctx, relationId: string) {
  ctx.require('write');
  return ctx.tx(() => {
    const rel = ctx.db
      .select()
      .from(ticketRelations)
      .where(eq(ticketRelations.id, relationId))
      .get();
    const from = rel && ctx.db.select().from(tickets).where(eq(tickets.id, rel.fromTicketId)).get();
    const to = rel && ctx.db.select().from(tickets).where(eq(tickets.id, rel.toTicketId)).get();
    if (
      !rel ||
      !from ||
      !to ||
      !ctx.canSeeProject(from.projectId) ||
      !ctx.canSeeProject(to.projectId)
    )
      throw notFound('That relation no longer exists.');
    ctx.db.delete(ticketRelations).where(eq(ticketRelations.id, relationId)).run();
    for (const t of [from, to]) {
      touchTicket(ctx, t.id);
      ctx.emit({ type: 'relation.removed', projectId: t.projectId, ticketKey: t.key });
    }
    recordActivity(ctx, {
      projectId: from.projectId,
      ticketId: from.id,
      action: 'relation.removed',
      changes: { [rel.type]: [to.key, null] },
    });
    return { removed: relationId };
  });
}

/** Recognizes GitHub pull requests and commits so the UI can show them distinctly. */
export function classifyLink(url: string): LinkKind {
  const u = new URL(url);
  if (u.hostname !== 'github.com') return 'url';
  if (/^\/[^/]+\/[^/]+\/pull\/\d+/.test(u.pathname)) return 'github_pr';
  if (/^\/[^/]+\/[^/]+\/commit\/[0-9a-f]{7,40}/i.test(u.pathname)) return 'github_commit';
  return 'url';
}

export function addLink(ctx: Ctx, ticketKey: string, input: AddLinkInput): TicketDetail {
  ctx.require('write');
  return ctx.tx(() => {
    const t = ticketRowByKey(ctx, ticketKey);
    const dup = ctx.db
      .select()
      .from(ticketLinks)
      .where(and(eq(ticketLinks.ticketId, t.id), eq(ticketLinks.url, input.url)))
      .get();
    if (dup) return getTicket(ctx, t.key); // idempotent: agents may retry
    ctx.db
      .insert(ticketLinks)
      .values({
        id: newId(),
        ticketId: t.id,
        url: input.url,
        title: input.title ?? null,
        kind: classifyLink(input.url),
        createdAt: ctx.now(),
        createdBy: ctx.actor,
      })
      .run();
    touchTicket(ctx, t.id);
    recordActivity(ctx, {
      projectId: t.projectId,
      ticketId: t.id,
      action: 'link.added',
      changes: { url: [null, input.url] },
    });
    ctx.emit({ type: 'link.added', projectId: t.projectId, ticketKey: t.key });
    return getTicket(ctx, t.key);
  });
}

export function removeLink(ctx: Ctx, linkId: string) {
  ctx.require('write');
  return ctx.tx(() => {
    const link = ctx.db.select().from(ticketLinks).where(eq(ticketLinks.id, linkId)).get();
    const t = link && ctx.db.select().from(tickets).where(eq(tickets.id, link.ticketId)).get();
    if (!link || !t || !ctx.canSeeProject(t.projectId))
      throw notFound('That link no longer exists.');
    ctx.db.delete(ticketLinks).where(eq(ticketLinks.id, linkId)).run();
    touchTicket(ctx, t.id);
    recordActivity(ctx, {
      projectId: t.projectId,
      ticketId: t.id,
      action: 'link.removed',
      changes: { url: [link.url, null] },
    });
    ctx.emit({ type: 'link.removed', projectId: t.projectId, ticketKey: t.key });
    return { removed: linkId };
  });
}
