import { describe, expect, it } from 'vitest';
import { createDb } from '../../src/server/db/client.ts';
import { runMigrations } from '../../src/server/db/migrate.ts';
import { generateTotp } from '../../src/server/auth/totp.ts';
import { createApp } from '../../src/server/http/app.ts';
import { fakeDist, silentLog, testConfig } from '../helpers.ts';

const ORIGIN = 'https://admin.example.com';
const PASSWORD = 'correct horse battery staple';

/** A tiny cookie-jar client around app.request(). */
function setup(env: Record<string, string> = {}) {
  const config = testConfig({ HELM_PUBLIC_URL: `${ORIGIN}/helm`, ...env });
  const { db, sqlite } = createDb(config.dbPath);
  runMigrations({ db, sqlite, backupsDir: config.backupsDir, log: silentLog });
  const app = createApp({ config, db, sqlite, log: silentLog, version: 't', distDir: fakeDist() });
  const jar = new Map<string, string>();

  async function req(
    method: string,
    path: string,
    body?: unknown,
    headers: Record<string, string> = {},
  ) {
    const cookie = [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
    const res = await app.request(`http://localhost/helm${path}`, {
      method,
      headers: {
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        ...(method !== 'GET' ? { origin: ORIGIN } : {}),
        ...(cookie ? { cookie } : {}),
        ...headers,
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    for (const c of res.headers.getSetCookie()) {
      const [pair] = c.split(';');
      const [k, v] = pair!.split('=');
      if (/max-age=0/i.test(c) || v === '') jar.delete(k!);
      else jar.set(k!, v!);
    }
    return res;
  }

  /** Runs first-run setup and returns the TOTP secret. */
  async function completeSetup() {
    const token = app.auth.setupTokens.issue();
    const begin = await (await req('POST', '/auth/setup/begin', { token })).json();
    const res = await req('POST', '/auth/setup/complete', {
      token,
      password: PASSWORD,
      totpSecret: begin.totpSecret,
      totpCode: generateTotp(begin.totpSecret),
    });
    expect(res.status).toBe(200);
    return { secret: begin.totpSecret as string, ...(await res.json()) };
  }

  return { app, req, jar, completeSetup, config };
}

describe('first-run setup', () => {
  it('reports setup required, then completes and signs the owner in', async () => {
    const { req, jar, completeSetup } = setup();
    expect(await (await req('GET', '/auth/state')).json()).toEqual({
      setupRequired: true,
      authenticated: false,
      hasPasskeys: false,
    });

    const { recoveryCodes } = await completeSetup();
    expect(recoveryCodes).toHaveLength(10);
    expect(recoveryCodes[0]).toMatch(/^[a-z2-9]{5}-[a-z2-9]{5}$/);
    expect(jar.has('helm_session')).toBe(true);
    expect((await (await req('GET', '/auth/state')).json()).authenticated).toBe(true);
  });

  it('rejects a bad setup token, a weak password, and a wrong code', async () => {
    const { app, req } = setup();
    expect((await req('POST', '/auth/setup/begin', { token: 'nope' })).status).toBe(403);

    const token = app.auth.setupTokens.issue();
    const { totpSecret } = await (await req('POST', '/auth/setup/begin', { token })).json();
    const weak = await req('POST', '/auth/setup/complete', {
      token,
      password: 'short',
      totpSecret,
      totpCode: generateTotp(totpSecret),
    });
    expect(weak.status).toBe(400);
    const wrong = await req('POST', '/auth/setup/complete', {
      token,
      password: PASSWORD,
      totpSecret,
      totpCode: '000000',
    });
    expect(wrong.status).toBe(401);
  });

  it('can only happen once', async () => {
    const { app, req, completeSetup } = setup();
    await completeSetup();
    const token = app.auth.setupTokens.issue();
    expect((await req('POST', '/auth/setup/begin', { token })).status).toBe(409);
  });

  it('sets a hardened session cookie scoped to the configured path', async () => {
    const { app, req } = setup({ HELM_COOKIE_PATH: '/' });
    const token = app.auth.setupTokens.issue();
    const { totpSecret } = await (await req('POST', '/auth/setup/begin', { token })).json();
    const res = await req('POST', '/auth/setup/complete', {
      token,
      password: PASSWORD,
      totpSecret,
      totpCode: generateTotp(totpSecret),
    });
    const cookie = res.headers.getSetCookie().find((c) => c.startsWith('helm_session='))!;
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/Secure/i);
    expect(cookie).toMatch(/SameSite=Lax/i);
    expect(cookie).toMatch(/Path=\/(;|$)/);
    expect(cookie).toMatch(/Max-Age=2592000/);
  });
});

describe('password + code sign-in', () => {
  it('signs in with password and a fresh TOTP code, and rejects replays', async () => {
    const { req, jar, completeSetup } = setup();
    const { secret } = await completeSetup();
    await req('POST', '/auth/logout');
    expect(jar.has('helm_session')).toBe(false);

    // The setup code's time step is used up; the next step is accepted.
    const code = generateTotp(secret, Date.now() + 30_000);
    expect((await req('POST', '/auth/login/password', { password: PASSWORD, code })).status).toBe(
      200,
    );
    await req('POST', '/auth/logout');
    expect((await req('POST', '/auth/login/password', { password: PASSWORD, code })).status).toBe(
      401,
    );
  });

  it('accepts each recovery code exactly once', async () => {
    const { req, completeSetup } = setup();
    const { recoveryCodes } = await completeSetup();
    await req('POST', '/auth/logout');
    const code = recoveryCodes[3].toUpperCase().replace('-', ' ');
    const ok = await req('POST', '/auth/login/password', { password: PASSWORD, code });
    expect(ok.status).toBe(200);
    expect((await ok.json()).recoveryCodesRemaining).toBe(9);
    await req('POST', '/auth/logout');
    expect(
      (await req('POST', '/auth/login/password', { password: PASSWORD, code: recoveryCodes[3] }))
        .status,
    ).toBe(401);
  });

  it('locks out an IP after repeated failures', async () => {
    const { req, completeSetup } = setup();
    await completeSetup();
    await req('POST', '/auth/logout');
    for (let i = 0; i < 6; i++) {
      await req('POST', '/auth/login/password', { password: 'wrong password!', code: '123456' });
    }
    const res = await req('POST', '/auth/login/password', {
      password: PASSWORD,
      code: '123456',
    });
    expect(res.status).toBe(429);
    expect(res.headers.get('retry-after')).toBeTruthy();
  });
});

describe('access control', () => {
  it('requires a session for the API', async () => {
    const { req } = setup();
    const res = await req('GET', '/api/security');
    expect(res.status).toBe(401);
    expect((await res.json()).error).toBe('unauthenticated');
  });

  it('blocks cross-site state-changing requests', async () => {
    const { req, completeSetup } = setup();
    await completeSetup();
    const res = await req('POST', '/api/security/sessions/revoke-others', undefined, {
      origin: 'https://evil.example',
    });
    expect(res.status).toBe(403);
    expect((await res.json()).error).toBe('bad_origin');
  });

  it('requires recent re-authentication for sensitive actions', async () => {
    const { app, req, jar, completeSetup } = setup();
    const { secret } = await completeSetup();

    // Fresh from setup: allowed.
    expect((await req('POST', '/api/security/recovery-codes')).status).toBe(200);

    // Age the re-auth past the window.
    const raw = jar.get('helm_session')!;
    const { session } = app.auth.sessions.validate(raw)!;
    app.auth.sessions._touch(session.idHash, { reauthAt: Date.now() - 11 * 60_000 });
    const blocked = await req('POST', '/api/security/recovery-codes');
    expect(blocked.status).toBe(403);
    expect((await blocked.json()).error).toBe('reauth_required');

    // Re-authenticate, then it's allowed again.
    const code = generateTotp(secret, Date.now() + 30_000);
    expect((await req('POST', '/auth/reauth/password', { password: PASSWORD, code })).status).toBe(
      200,
    );
    expect((await req('POST', '/api/security/recovery-codes')).status).toBe(200);
  });

  it('lists sessions, marks the current one, and revokes others', async () => {
    const { app, req, completeSetup } = setup();
    await completeSetup();
    app.auth.sessions.create({ userAgent: 'Other device' });
    let overview = await (await req('GET', '/api/security')).json();
    expect(overview.sessions).toHaveLength(2);
    expect(overview.sessions.filter((s: { current: boolean }) => s.current)).toHaveLength(1);

    await req('POST', '/api/security/sessions/revoke-others');
    overview = await (await req('GET', '/api/security')).json();
    expect(overview.sessions).toHaveLength(1);
  });

  it('issues passkey options with a challenge bound to a signed cookie', async () => {
    const { req, jar, completeSetup } = setup();
    await completeSetup();
    const res = await req('POST', '/auth/passkey/register/options');
    expect(res.status).toBe(200);
    const options = await res.json();
    expect(options.rp).toEqual({ name: 'Helm', id: 'admin.example.com' });
    expect(options.authenticatorSelection.residentKey).toBe('required');
    expect(jar.get('helm_challenge')).toContain(options.challenge);

    // A verify without a valid challenge cookie fails cleanly.
    jar.delete('helm_challenge');
    const verify = await req('POST', '/auth/passkey/register/verify', {
      response: { id: 'x', type: 'public-key' },
    });
    expect(verify.status).toBe(400);
    expect((await verify.json()).error).toBe('challenge_expired');
  });
});

describe('forward_auth verify', () => {
  it('redirects signed-out browsers to login with a safe return path', async () => {
    const { req } = setup();
    const res = await req('GET', '/auth/verify', undefined, {
      'x-forwarded-uri': '/otherapp/page?x=1',
    });
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('/helm/login?next=%2Fotherapp%2Fpage%3Fx%3D1');

    const evil = await req('GET', '/auth/verify', undefined, {
      'x-forwarded-uri': '//evil.com',
    });
    expect(evil.headers.get('location')).toBe('/helm/login');
  });

  it('lets signed-in requests through with the user header', async () => {
    const { req, completeSetup } = setup();
    await completeSetup();
    const res = await req('GET', '/auth/verify');
    expect(res.status).toBe(200);
    expect(res.headers.get('x-helm-user')).toBe('owner');
  });
});
