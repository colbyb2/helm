import { and, eq, isNotNull, isNull, sql } from 'drizzle-orm';
import { CLAIM_EXPIRY_HOURS } from '../../shared/constants.ts';
import type {
  CompleteWorkInput,
  ReleaseWorkInput,
  StartWorkInput,
} from '../../shared/schemas/domain.ts';
import type { TicketDetail } from '../../shared/types.ts';
import { tickets } from '../db/schema.ts';
import { CoreError, conflict, invalid, type Ctx } from './context.ts';
import { addComment } from './comments.ts';
import { addLink } from './relations.ts';
import { ticketRowByKey, updateTicket, type TicketRow } from './tickets.ts';
import { tokenNames } from './tokens.ts';

/**
 * The agent work loop: claim a ticket (start), report progress, then
 * complete or release it. A claim tells the owner and other agents who is
 * working on what; it expires if the agent goes quiet.
 */

const CLAIM_EXPIRY_MS = CLAIM_EXPIRY_HOURS * 60 * 60_000;

/** The calling token's id. Claims belong to agents, not the owner. */
function agentId(ctx: Ctx): string {
  if (!ctx.actor.startsWith('token:'))
    throw invalid('Only agents (API tokens) can claim tickets.', [
      'Set the status directly instead.',
    ]);
  return ctx.actor.slice('token:'.length);
}

function agentName(ctx: Ctx, tokenId: string) {
  return tokenNames(ctx, [tokenId]).get(tokenId) ?? 'another agent';
}

/** Throws unless the ticket is unclaimed, claimed by the caller, or `force` is set. */
function assertClaimable(ctx: Ctx, t: TicketRow, me: string, force?: boolean) {
  if (!t.claimedByTokenId || t.claimedByTokenId === me || force) return;
  const hours = Math.max(1, Math.round((ctx.now() - (t.claimedAt ?? ctx.now())) / 3_600_000));
  throw conflict(
    `${t.key} is claimed by ${agentName(ctx, t.claimedByTokenId)} (for about ${hours}h).`,
    [
      'Pick another ticket (search_tickets with claimed: false),',
      'or pass force: true to take it over if that agent has stopped.',
    ],
  );
}

/** Claims a ticket and moves it to In Progress. Repeating it is harmless. */
export function startWork(ctx: Ctx, key: string, input: StartWorkInput = {}): TicketDetail {
  ctx.require('write');
  const me = agentId(ctx);
  return ctx.tx(() => {
    const t = ticketRowByKey(ctx, key);
    assertClaimable(ctx, t, me, input.force);
    const takeover = t.claimedByTokenId && t.claimedByTokenId !== me;
    if (t.claimedByTokenId === me && t.status === 'in_progress')
      return updateTicket(ctx, t.key, {});
    return updateTicket(
      ctx,
      t.key,
      { status: 'in_progress' },
      {
        action: 'work.started',
        changes: takeover ? { claimedBy: [`token:${t.claimedByTokenId}`, ctx.actor] } : {},
        set: { claimedByTokenId: me, claimedAt: ctx.now() },
      },
    );
  });
}

/** A progress update, shown distinctly in the ticket timeline. */
export function postProgress(ctx: Ctx, key: string, bodyMd: string) {
  return addComment(ctx, key, { bodyMd, kind: 'progress' });
}

/**
 * Finishes work: attaches links, posts the summary, releases the claim and
 * moves the ticket to In Review (or Done). Works without a prior start.
 */
export function completeWork(ctx: Ctx, key: string, input: CompleteWorkInput): TicketDetail {
  ctx.require('write');
  const me = agentId(ctx);
  return ctx.tx(() => {
    const t = ticketRowByKey(ctx, key);
    assertClaimable(ctx, t, me, input.force);
    for (const link of input.links ?? []) {
      try {
        addLink(ctx, t.key, link);
      } catch (err) {
        // Already linked is fine; anything else is a real problem.
        if (!(err instanceof CoreError && err.kind === 'conflict')) throw err;
      }
    }
    addComment(ctx, t.key, { bodyMd: input.summaryMd, kind: 'completion' });
    return updateTicket(
      ctx,
      t.key,
      { status: input.status ?? 'in_review' },
      { action: 'work.completed', set: { claimedByTokenId: null, claimedAt: null } },
    );
  });
}

/** Stops working without finishing (blocked, out of scope, gave up). */
export function releaseWork(ctx: Ctx, key: string, input: ReleaseWorkInput): TicketDetail {
  ctx.require('write');
  const me = agentId(ctx);
  return ctx.tx(() => {
    const t = ticketRowByKey(ctx, key);
    assertClaimable(ctx, t, me, input.force);
    addComment(ctx, t.key, { bodyMd: `**Stopped working:** ${input.reason}`, kind: 'progress' });
    return updateTicket(
      ctx,
      t.key,
      { status: input.status ?? 'todo' },
      { action: 'work.released', set: { claimedByTokenId: null, claimedAt: null } },
    );
  });
}

/** Releases every claim held by a token (used when it's revoked). Runs as the owner. */
export function releaseClaimsOf(ctx: Ctx, tokenId: string) {
  const held = ctx.db
    .select({ key: tickets.key })
    .from(tickets)
    .where(and(eq(tickets.claimedByTokenId, tokenId), isNull(tickets.deletedAt)))
    .all();
  for (const { key } of held) {
    updateTicket(
      ctx,
      key,
      {},
      {
        action: 'work.released',
        changes: { claimedBy: [`token:${tokenId}`, null] },
        set: { claimedByTokenId: null, claimedAt: null },
      },
    );
  }
  return held.length;
}

/**
 * Releases claims whose agent has gone quiet: no change to the ticket or
 * its comments by the claiming token for 24 hours. Tickets keep their
 * status; the activity log notes the expiry.
 */
export function expireClaims(ctx: Ctx): number {
  const cutoff = ctx.now() - CLAIM_EXPIRY_MS;
  const stale = ctx.db
    .select({ key: tickets.key, tokenId: tickets.claimedByTokenId })
    .from(tickets)
    .where(
      and(
        isNotNull(tickets.claimedByTokenId),
        isNull(tickets.deletedAt),
        sql`max(${tickets.claimedAt}, coalesce((
          SELECT max(a."created_at") FROM "activity" a
          WHERE a."ticket_id" = ${tickets.id} AND a."actor" = 'token:' || ${tickets.claimedByTokenId}
        ), 0)) < ${cutoff}`,
      ),
    )
    .all();
  return ctx.tx(() => {
    for (const s of stale) {
      updateTicket(
        ctx,
        s.key,
        {},
        {
          action: 'work.expired',
          changes: { claimedBy: [`token:${s.tokenId}`, null] },
          set: { claimedByTokenId: null, claimedAt: null },
        },
      );
    }
    return stale.length;
  });
}
