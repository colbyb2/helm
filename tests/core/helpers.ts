import { Ctx, type CoreDeps } from '../../src/server/core/index.ts';
import { apiTokens } from '../../src/server/db/schema.ts';
import type { TokenScope } from '../../src/shared/constants.ts';
import { testDb } from '../helpers.ts';

/** A fresh database plus context factories with a controllable clock. */
export function coreSetup() {
  const { db, sqlite } = testDb();
  const clock = { t: Date.UTC(2026, 11, 9, 12, 0, 0) };
  const deps: CoreDeps = { db, sqlite, now: () => clock.t };
  const owner = Ctx.owner(deps);

  function token(opts: { scope?: TokenScope; projectIds?: string[] | null; name?: string } = {}) {
    const id = `tok_${Math.random().toString(36).slice(2, 8)}`;
    db.insert(apiTokens)
      .values({
        id,
        name: opts.name ?? 'Test agent',
        tokenHash: id,
        prefix: 'helm_test',
        scope: opts.scope ?? 'read-write-delete',
        projectIds: opts.projectIds ?? null,
        createdAt: clock.t,
      })
      .run();
    return new Ctx(deps, {
      actor: `token:${id}`,
      scope: opts.scope ?? 'read-write-delete',
      projectIds: opts.projectIds ?? null,
    });
  }

  const advance = (ms: number) => (clock.t += ms);
  return { db, sqlite, deps, owner, token, clock, advance };
}

export const MIN = 60_000;
export const DAY = 24 * 60 * MIN;
