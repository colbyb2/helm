import type { AuthService } from './auth/service.ts';
import type { FailureLimiter } from './auth/rate-limit.ts';
import { Ctx, purgeTrash, type CoreDeps } from './core/index.ts';
import type { Logger } from './logger.ts';

const HOUR = 60 * 60_000;

/**
 * In-process periodic jobs. Each is idempotent and runs once at startup,
 * so a restart never skips work. Returns a function that stops them.
 */
export function startJobs(
  deps: CoreDeps & { auth: AuthService; limiter: FailureLimiter; log: Logger },
) {
  const { auth, limiter, log } = deps;

  const jobs: { name: string; everyMs: number; run: () => void }[] = [
    {
      name: 'purge-expired-sessions',
      everyMs: 24 * HOUR,
      run: () => {
        const n = auth.sessions.purgeExpired();
        if (n) log.info({ removed: n }, 'purged expired sessions');
      },
    },
    {
      name: 'purge-trash',
      everyMs: 24 * HOUR,
      run: () => {
        const n = purgeTrash(Ctx.owner(deps), { olderThanRetention: true });
        if (n.tickets || n.comments) log.info(n, 'purged trash older than 30 days');
      },
    },
    { name: 'prune-rate-limiter', everyMs: HOUR, run: () => limiter.prune() },
  ];

  const timers = jobs.map((job) => {
    const safeRun = () => {
      try {
        job.run();
      } catch (err) {
        log.error({ err, job: job.name }, 'background job failed');
      }
    };
    safeRun();
    const t = setInterval(safeRun, job.everyMs);
    t.unref();
    return t;
  });

  return () => timers.forEach(clearInterval);
}
