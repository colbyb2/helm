import { randomBytes } from 'node:crypto';
import { and, desc, eq, inArray, isNull } from 'drizzle-orm';
import type { CreateTokenInput } from '../../shared/schemas/domain.ts';
import type { ApiToken } from '../../shared/types.ts';
import { apiTokens, projects } from '../db/schema.ts';
import { newId, sha256 } from '../lib/crypto.ts';
import { conflict, Ctx, notFound, type CoreDeps } from './context.ts';
import { projectRowByKey } from './projects.ts';
import { releaseClaimsOf } from './work.ts';

/**
 * API tokens let agents act in Helm under their own name. A token is
 * `helm_` + 32 random bytes in base62; only its SHA-256 is stored (a
 * high-entropy secret doesn't need a slow hash), plus a short prefix so
 * tokens can be told apart in Settings.
 */

export const TOKEN_PREFIX = 'helm_';
const PREFIX_LENGTH = TOKEN_PREFIX.length + 6;
const DAY = 24 * 60 * 60_000;
/** last_used_at is written at most this often per token. */
const LAST_USED_RESOLUTION_MS = 60_000;

const BASE62 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';

function base62(bytes: Buffer): string {
  let n = BigInt(`0x${bytes.toString('hex')}`);
  let out = '';
  while (n > 0n) {
    out = BASE62[Number(n % 62n)] + out;
    n /= 62n;
  }
  return out.padStart(43, '0');
}

type TokenRow = typeof apiTokens.$inferSelect;

function toApiToken(row: TokenRow, keyById: Map<string, string>): ApiToken {
  return {
    id: row.id,
    name: row.name,
    prefix: row.prefix,
    scope: row.scope,
    projectKeys: row.projectIds
      ? row.projectIds.map((id) => keyById.get(id)).filter((k): k is string => !!k)
      : null,
    expiresAt: row.expiresAt,
    lastUsedAt: row.lastUsedAt,
    lastUsedIp: row.lastUsedIp,
    createdAt: row.createdAt,
    revokedAt: row.revokedAt,
  };
}

function projectKeyMap(ctx: Ctx) {
  return new Map(
    ctx.db
      .select({ id: projects.id, key: projects.key })
      .from(projects)
      .all()
      .map((p) => [p.id, p.key]),
  );
}

/** Every token, newest first; revoked ones stay listed (their names label history). */
export function listTokens(ctx: Ctx): ApiToken[] {
  ctx.requireOwner('manage API tokens');
  const keys = projectKeyMap(ctx);
  return ctx.db
    .select()
    .from(apiTokens)
    .orderBy(desc(apiTokens.createdAt))
    .all()
    .map((r) => toApiToken(r, keys));
}

/** Creates a token. The secret is returned only here and can't be recovered later. */
export function createToken(
  ctx: Ctx,
  input: CreateTokenInput,
): { token: ApiToken; secret: string } {
  ctx.requireOwner('manage API tokens');
  return ctx.tx(() => {
    const taken = ctx.db
      .select({ id: apiTokens.id })
      .from(apiTokens)
      .where(and(eq(apiTokens.name, input.name), isNull(apiTokens.revokedAt)))
      .get();
    if (taken)
      throw conflict(`A token named "${input.name}" already exists.`, [
        'Names label everything an agent does, so each active token needs its own.',
      ]);
    const projectIds = input.projectKeys?.length
      ? [...new Set(input.projectKeys.map((k) => projectRowByKey(ctx, k).id))]
      : null;
    const secret = TOKEN_PREFIX + base62(randomBytes(32));
    const now = ctx.now();
    const row: TokenRow = {
      id: newId(),
      name: input.name,
      tokenHash: sha256(secret),
      prefix: secret.slice(0, PREFIX_LENGTH),
      scope: input.scope,
      projectIds,
      expiresAt: input.expiresInDays ? now + input.expiresInDays * DAY : null,
      lastUsedAt: null,
      lastUsedIp: null,
      createdAt: now,
      revokedAt: null,
    };
    ctx.db.insert(apiTokens).values(row).run();
    return { token: toApiToken(row, projectKeyMap(ctx)), secret };
  });
}

/** Revoking is immediate and permanent. The row stays so history keeps the name. */
export function revokeToken(ctx: Ctx, id: string): ApiToken {
  ctx.requireOwner('manage API tokens');
  const row = ctx.db.select().from(apiTokens).where(eq(apiTokens.id, id)).get();
  if (!row) throw notFound('No such API token.');
  if (!row.revokedAt)
    ctx.tx(() => {
      ctx.db.update(apiTokens).set({ revokedAt: ctx.now() }).where(eq(apiTokens.id, id)).run();
      releaseClaimsOf(ctx, id); // nobody is working those tickets any more
    });
  return listTokens(ctx).find((t) => t.id === id)!;
}

/**
 * Resolves a bearer secret into a Ctx acting as that token, or null if it's
 * unknown, revoked, or expired. Records when and from where it was last used.
 */
export function authenticateToken(
  deps: CoreDeps,
  secret: string,
  ip: string,
): { ctx: Ctx; token: { id: string; name: string } } | null {
  if (!secret.startsWith(TOKEN_PREFIX) || secret.length > 100) return null;
  const now = (deps.now ?? Date.now)();
  const row = deps.db
    .select()
    .from(apiTokens)
    .where(eq(apiTokens.tokenHash, sha256(secret)))
    .get();
  if (!row || row.revokedAt !== null || (row.expiresAt !== null && row.expiresAt <= now))
    return null;
  if (
    row.lastUsedAt === null ||
    now - row.lastUsedAt >= LAST_USED_RESOLUTION_MS ||
    row.lastUsedIp !== ip
  )
    deps.db
      .update(apiTokens)
      .set({ lastUsedAt: now, lastUsedIp: ip })
      .where(eq(apiTokens.id, row.id))
      .run();
  const ctx = new Ctx(deps, {
    actor: `token:${row.id}`,
    scope: row.scope,
    projectIds: row.projectIds,
  });
  return { ctx, token: { id: row.id, name: row.name } };
}

/** Display names for token actors ("token:<id>" → "Claude Code"). */
export function tokenNames(ctx: Ctx, ids?: string[]): Map<string, string> {
  const rows = ctx.db
    .select({ id: apiTokens.id, name: apiTokens.name })
    .from(apiTokens)
    .where(ids ? inArray(apiTokens.id, ids) : undefined)
    .all();
  return new Map(rows.map((r) => [r.id, r.name]));
}
