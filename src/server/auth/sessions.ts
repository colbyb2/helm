import { eq, lt, ne } from 'drizzle-orm';
import type { Db } from '../db/client.ts';
import { sessions } from '../db/schema.ts';
import { randomToken, sha256 } from '../lib/crypto.ts';

const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;
/** Step-up re-authentication stays valid this long. */
export const REAUTH_WINDOW_MS = 10 * 60_000;

export interface SessionInfo {
  idHash: string;
  createdAt: number;
  lastSeenAt: number;
  expiresAt: number;
  reauthAt: number | null;
}

export function createSessionStore(db: Db, sessionDays: number, now: () => number = Date.now) {
  const lifetime = sessionDays * DAY;

  return {
    lifetimeMs: lifetime,

    /** Creates a session and returns the raw cookie value (never stored). */
    create(meta: { userAgent?: string | null; ip?: string | null; reauth?: boolean }): string {
      const raw = randomToken(32);
      const t = now();
      db.insert(sessions)
        .values({
          idHash: sha256(raw),
          userAgent: meta.userAgent?.slice(0, 300) ?? null,
          ip: meta.ip ?? null,
          createdAt: t,
          lastSeenAt: t,
          expiresAt: t + lifetime,
          reauthAt: meta.reauth ? t : null,
        })
        .run();
      return raw;
    },

    /**
     * Looks up a session by raw cookie value. Sliding expiry: the expiry is
     * pushed forward on use, but written at most once an hour to avoid a
     * database write on every request. `renewed` tells the caller to re-send
     * the cookie with a fresh Max-Age.
     */
    validate(raw: string | undefined): { session: SessionInfo; renewed: boolean } | null {
      if (!raw) return null;
      const idHash = sha256(raw);
      const row = db.select().from(sessions).where(eq(sessions.idHash, idHash)).get();
      if (!row) return null;
      const t = now();
      if (row.expiresAt <= t) {
        db.delete(sessions).where(eq(sessions.idHash, idHash)).run();
        return null;
      }
      if (t - row.lastSeenAt < HOUR) return { session: row, renewed: false };

      const updated = { lastSeenAt: t, expiresAt: t + lifetime };
      db.update(sessions).set(updated).where(eq(sessions.idHash, idHash)).run();
      return { session: { ...row, ...updated }, renewed: true };
    },

    markReauth(idHash: string) {
      db.update(sessions).set({ reauthAt: now() }).where(eq(sessions.idHash, idHash)).run();
    },

    hasFreshReauth(session: SessionInfo): boolean {
      return session.reauthAt !== null && now() - session.reauthAt < REAUTH_WINDOW_MS;
    },

    list() {
      return db.select().from(sessions).orderBy(sessions.lastSeenAt).all().reverse();
    },

    revoke(idHash: string) {
      return db.delete(sessions).where(eq(sessions.idHash, idHash)).run().changes > 0;
    },

    revokeAllExcept(idHash: string | null) {
      if (idHash) db.delete(sessions).where(ne(sessions.idHash, idHash)).run();
      else db.delete(sessions).run();
    },

    purgeExpired() {
      return db.delete(sessions).where(lt(sessions.expiresAt, now())).run().changes;
    },

    /** Test helper: backdate a session. */
    _touch(idHash: string, values: Partial<SessionInfo>) {
      db.update(sessions).set(values).where(eq(sessions.idHash, idHash)).run();
    },
  };
}

export type SessionStore = ReturnType<typeof createSessionStore>;
