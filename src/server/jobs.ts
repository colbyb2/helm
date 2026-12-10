import type { AuthService } from './auth/service.ts';
import type { FailureLimiter } from './auth/rate-limit.ts';
import { Ctx, expireClaims, purgeTrash, sweepAttachments, type CoreDeps } from './core/index.ts';
import type { Logger } from './logger.ts';

const HOUR = 60 * 60_000;

/**
 * In-process periodic jobs. Each is idempotent and runs once at startup,
 * so a restart never skips work. Returns a function that stops them.
 */
export function startJobs(
  deps: CoreDeps & {
    auth: AuthService;
    limiter: FailureLimiter;
    log: Logger;
    attachmentsDir: string;
  },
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
        if (n.tickets || n.comments || n.documents) log.info(n, 'purged trash older than 30 days');
        // After purging, so files of just-purged tickets go too.
        const swept = sweepAttachments(Ctx.owner(deps), deps.attachmentsDir);
        if (swept.rows || swept.files) log.info(swept, 'cleaned up attachment storage');
      },
    },
    {
      name: 'expire-claims',
      everyMs: 15 * 60_000,
      run: () => {
        const n = expireClaims(Ctx.owner(deps));
        if (n) log.info({ released: n }, 'released stale agent claims');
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
