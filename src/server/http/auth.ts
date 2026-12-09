import type { AuthenticationResponseJSON, RegistrationResponseJSON } from '@simplewebauthn/server';
import { Hono, type Context, type MiddlewareHandler } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import {
  PasskeyRegisterBody,
  PasskeyVerifyBody,
  PasswordLoginBody,
  SetupBeginBody,
  SetupCompleteBody,
  type AuthState,
} from '../../shared/schemas/auth.ts';
import { AuthError, type AuthService } from '../auth/service.ts';
import { createFailureLimiter } from '../auth/rate-limit.ts';
import type { Config } from '../config.ts';
import { signValue, verifySignedValue } from '../lib/crypto.ts';
import type { Logger } from '../logger.ts';
import { HttpError, parseJson, type AppEnv } from './context.ts';

export const SESSION_COOKIE = 'helm_session';
const CHALLENGE_COOKIE = 'helm_challenge';
const CHALLENGE_TTL_MS = 5 * 60_000;

type ChallengePurpose = 'login' | 'register' | 'reauth';

export function createAuthKit(deps: { auth: AuthService; config: Config; log: Logger }) {
  const { auth, config, log } = deps;
  const limiter = createFailureLimiter();
  const authPath = `${config.basePath}/auth`;

  // ── Cookies ───────────────────────────────────────────────────────────

  function setSessionCookie(c: Context, raw: string) {
    setCookie(c, SESSION_COOKIE, raw, {
      httpOnly: true,
      secure: config.secureCookies,
      sameSite: 'Lax',
      path: config.cookiePath,
      maxAge: Math.floor(auth.sessions.lifetimeMs / 1000),
    });
  }

  function startSession(c: Context<AppEnv>, opts: { reauth: boolean }) {
    const raw = auth.sessions.create({
      userAgent: c.req.header('user-agent'),
      ip: c.get('ip'),
      reauth: opts.reauth,
    });
    setSessionCookie(c, raw);
  }

  function setChallenge(c: Context, purpose: ChallengePurpose, challenge: string) {
    setCookie(c, CHALLENGE_COOKIE, signValue(config.secret, purpose, challenge, CHALLENGE_TTL_MS), {
      httpOnly: true,
      secure: config.secureCookies,
      sameSite: 'Strict',
      path: authPath,
      maxAge: CHALLENGE_TTL_MS / 1000,
    });
  }

  function takeChallenge(c: Context, purpose: ChallengePurpose): string {
    const signed = getCookie(c, CHALLENGE_COOKIE);
    deleteCookie(c, CHALLENGE_COOKIE, { path: authPath });
    const challenge = signed ? verifySignedValue(config.secret, purpose, signed) : null;
    if (!challenge)
      throw new HttpError(400, 'challenge_expired', 'The passkey prompt expired. Try again.');
    return challenge;
  }

  // ── Brute-force protection ──────────────────────────────────────────

  function assertNotLocked(c: Context<AppEnv>) {
    const wait = limiter.retryAfter(c.get('ip'));
    if (wait > 0) {
      const seconds = Math.ceil(wait / 1000);
      c.header('Retry-After', String(seconds));
      throw new HttpError(
        429,
        'too_many_attempts',
        `Too many failed attempts. Try again in ${formatWait(seconds)}.`,
      );
    }
  }

  /** Runs a credential check, recording failures/successes for the client IP. */
  async function guarded<T>(c: Context<AppEnv>, fn: () => Promise<T>): Promise<T> {
    assertNotLocked(c);
    try {
      const result = await fn();
      limiter.succeed(c.get('ip'));
      return result;
    } catch (err) {
      if (err instanceof AuthError) {
        limiter.fail(c.get('ip'));
        log.warn({ ip: c.get('ip'), code: err.code }, 'failed authentication attempt');
      }
      throw err;
    }
  }

  // ── Middleware ──────────────────────────────────────────────────────

  /** Resolves the session cookie (if any) on every request. */
  const loadSession: MiddlewareHandler<AppEnv> = async (c, next) => {
    const result = auth.sessions.validate(getCookie(c, SESSION_COOKIE));
    c.set('session', result?.session ?? null);
    if (result?.renewed) setSessionCookie(c, getCookie(c, SESSION_COOKIE)!);
    await next();
  };

  const requireSession: MiddlewareHandler<AppEnv> = async (c, next) => {
    if (!c.get('session')) throw new HttpError(401, 'unauthenticated', 'Sign in to continue.');
    await next();
  };

  /** Sensitive actions need a recent re-authentication (passkey or password + code). */
  const requireReauth: MiddlewareHandler<AppEnv> = async (c, next) => {
    const session = c.get('session');
    if (!session) throw new HttpError(401, 'unauthenticated', 'Sign in to continue.');
    if (!auth.sessions.hasFreshReauth(session))
      throw new HttpError(403, 'reauth_required', 'Confirm it’s you to continue.');
    await next();
  };

  // ── Routes (mounted at <base>/auth) ─────────────────────────────────

  const routes = new Hono<AppEnv>();

  routes.get('/state', (c) => {
    const state: AuthState = {
      setupRequired: !auth.isSetUp(),
      authenticated: !!c.get('session'),
      hasPasskeys: auth.isSetUp() && auth.hasPasskeys(),
    };
    return c.json(state);
  });

  // First-run setup
  routes.post('/setup/begin', async (c) => {
    const { token } = await parseJson(c, SetupBeginBody);
    return c.json(await guarded(c, () => auth.beginSetup(token)));
  });

  routes.post('/setup/complete', async (c) => {
    const body = await parseJson(c, SetupCompleteBody);
    const result = await guarded(c, () => auth.completeSetup(body));
    startSession(c, { reauth: true });
    log.info('owner account created');
    return c.json(result);
  });

  // Password + authenticator code (or recovery code)
  routes.post('/login/password', async (c) => {
    const { password, code } = await parseJson(c, PasswordLoginBody);
    const result = await guarded(c, () => auth.verifyPasswordAndCode(password, code));
    startSession(c, { reauth: true });
    return c.json({ ok: true, ...result });
  });

  // Passkey sign-in
  routes.post('/passkey/login/options', async (c) => {
    assertNotLocked(c);
    const options = await auth.passkeyAuthenticationOptions();
    setChallenge(c, 'login', options.challenge);
    return c.json(options);
  });

  routes.post('/passkey/login/verify', async (c) => {
    const { response } = await parseJson(c, PasskeyVerifyBody);
    const expectedChallenge = takeChallenge(c, 'login');
    await guarded(c, () =>
      auth.verifyPasskey({
        response: response as unknown as AuthenticationResponseJSON,
        expectedChallenge,
      }),
    );
    startSession(c, { reauth: true });
    return c.json({ ok: true });
  });

  // Step-up re-authentication for the current session
  routes.post('/reauth/password', requireSession, async (c) => {
    const { password, code } = await parseJson(c, PasswordLoginBody);
    await guarded(c, () => auth.verifyPasswordAndCode(password, code));
    auth.sessions.markReauth(c.get('session')!.idHash);
    return c.json({ ok: true });
  });

  routes.post('/reauth/passkey/options', requireSession, async (c) => {
    const options = await auth.passkeyAuthenticationOptions();
    setChallenge(c, 'reauth', options.challenge);
    return c.json(options);
  });

  routes.post('/reauth/passkey/verify', requireSession, async (c) => {
    const { response } = await parseJson(c, PasskeyVerifyBody);
    const expectedChallenge = takeChallenge(c, 'reauth');
    await guarded(c, () =>
      auth.verifyPasskey({
        response: response as unknown as AuthenticationResponseJSON,
        expectedChallenge,
      }),
    );
    auth.sessions.markReauth(c.get('session')!.idHash);
    return c.json({ ok: true });
  });

  // Passkey registration (signed in + recently re-authenticated)
  routes.post('/passkey/register/options', requireReauth, async (c) => {
    const options = await auth.passkeyRegistrationOptions();
    setChallenge(c, 'register', options.challenge);
    return c.json(options);
  });

  routes.post('/passkey/register/verify', requireReauth, async (c) => {
    const { response, name } = await parseJson(c, PasskeyRegisterBody);
    const expectedChallenge = takeChallenge(c, 'register');
    const passkey = await auth.registerPasskey({
      response: response as unknown as RegistrationResponseJSON,
      expectedChallenge,
      name,
    });
    return c.json({ id: passkey.id, name: passkey.name });
  });

  routes.post('/logout', (c) => {
    const session = c.get('session');
    if (session) auth.sessions.revoke(session.idHash);
    deleteCookie(c, SESSION_COOKIE, { path: config.cookiePath });
    return c.json({ ok: true });
  });

  /**
   * Caddy `forward_auth` target for sibling apps. 200 lets the request
   * through; otherwise the browser is sent to Helm's login and back.
   */
  routes.get('/verify', (c) => {
    if (c.get('session')) {
      c.header('X-Helm-User', 'owner');
      c.header('Cache-Control', 'no-store');
      return c.body(null, 200);
    }
    const next = safeNext(c.req.header('x-forwarded-uri'));
    const login = `${config.basePath}/login${next ? `?next=${encodeURIComponent(next)}` : ''}`;
    return c.redirect(login, 302);
  });

  return { routes, loadSession, requireSession, requireReauth, limiter };
}

/** Only same-host absolute paths are allowed as post-login destinations. */
export function safeNext(value: string | undefined | null): string | null {
  if (!value || !value.startsWith('/') || value.startsWith('//') || value.includes('\\'))
    return null;
  return value;
}

function formatWait(seconds: number) {
  if (seconds < 60) return `${seconds} seconds`;
  const minutes = Math.ceil(seconds / 60);
  return minutes === 1 ? '1 minute' : `${minutes} minutes`;
}
