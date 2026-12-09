/**
 * In-memory failure limiter with exponential backoff, keyed by client IP.
 * After `freeAttempts` failures, each further failure locks the key for
 * base × 2^(n − 1), capped at `maxLockMs`. A success clears the key.
 *
 * In-memory is deliberate: Helm is a single process, and a restart
 * resetting the counters is an acceptable trade for zero infrastructure.
 */
export function createFailureLimiter(opts?: {
  freeAttempts?: number;
  baseLockMs?: number;
  maxLockMs?: number;
  now?: () => number;
}) {
  const freeAttempts = opts?.freeAttempts ?? 5;
  const baseLockMs = opts?.baseLockMs ?? 60_000;
  const maxLockMs = opts?.maxLockMs ?? 60 * 60_000;
  const now = opts?.now ?? Date.now;
  const entries = new Map<string, { failures: number; lockedUntil: number; lastSeen: number }>();

  return {
    /** Milliseconds until `key` may try again (0 = allowed now). */
    retryAfter(key: string): number {
      const e = entries.get(key);
      return e ? Math.max(0, e.lockedUntil - now()) : 0;
    },

    fail(key: string) {
      const e = entries.get(key) ?? { failures: 0, lockedUntil: 0, lastSeen: 0 };
      e.failures += 1;
      e.lastSeen = now();
      const over = e.failures - freeAttempts;
      if (over > 0) e.lockedUntil = now() + Math.min(maxLockMs, baseLockMs * 2 ** (over - 1));
      entries.set(key, e);
    },

    succeed(key: string) {
      entries.delete(key);
    },

    /** Drop entries idle for a day, so the map can't grow without bound. */
    prune() {
      const cutoff = now() - 24 * 60 * 60_000;
      for (const [k, e] of entries)
        if (e.lastSeen < cutoff && e.lockedUntil < now()) entries.delete(k);
    },
  };
}

export type FailureLimiter = ReturnType<typeof createFailureLimiter>;
