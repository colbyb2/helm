import { Hono, type MiddlewareHandler } from 'hono';
import {
  ChangePasswordBody,
  RenamePasskeyBody,
  type SecurityOverview,
} from '../../../shared/schemas/auth.ts';
import type { AuthService } from '../../auth/service.ts';
import { HttpError, parseJson, type AppEnv } from '../context.ts';

/** Settings → Security. Mounted at <base>/api/security behind requireSession. */
export function securityRoutes(deps: {
  auth: AuthService;
  requireReauth: MiddlewareHandler<AppEnv>;
}) {
  const { auth, requireReauth } = deps;
  const r = new Hono<AppEnv>();

  r.get('/', (c) => {
    const current = c.get('session')!.idHash;
    const overview: SecurityOverview = {
      passkeys: auth.listPasskeys(),
      sessions: auth.sessions.list().map((s) => ({
        id: s.idHash,
        userAgent: s.userAgent,
        ip: s.ip,
        createdAt: s.createdAt,
        lastSeenAt: s.lastSeenAt,
        current: s.idHash === current,
      })),
      recoveryCodesRemaining: auth.recoveryCodesRemaining(),
    };
    return c.json(overview);
  });

  r.patch('/passkeys/:id', async (c) => {
    const { name } = await parseJson(c, RenamePasskeyBody);
    if (!auth.renamePasskey(c.req.param('id'), name))
      throw new HttpError(404, 'not_found', 'That passkey no longer exists.');
    return c.json({ ok: true });
  });

  r.delete('/passkeys/:id', requireReauth, (c) => {
    if (!auth.deletePasskey(c.req.param('id')))
      throw new HttpError(404, 'not_found', 'That passkey no longer exists.');
    return c.json({ ok: true });
  });

  r.delete('/sessions/:id', (c) => {
    if (!auth.sessions.revoke(c.req.param('id')))
      throw new HttpError(404, 'not_found', 'That session already ended.');
    return c.json({ ok: true });
  });

  r.post('/sessions/revoke-others', (c) => {
    auth.sessions.revokeAllExcept(c.get('session')!.idHash);
    return c.json({ ok: true });
  });

  r.post('/recovery-codes', requireReauth, (c) =>
    c.json({ recoveryCodes: auth.regenerateRecoveryCodes() }),
  );

  r.post('/password', requireReauth, async (c) => {
    const { password } = await parseJson(c, ChangePasswordBody);
    await auth.changePassword(password);
    return c.json({ ok: true });
  });

  return r;
}
