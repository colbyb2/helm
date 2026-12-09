import { describe, expect, it } from 'vitest';
import { createFailureLimiter } from '../../src/server/auth/rate-limit.ts';
import { createSessionStore, REAUTH_WINDOW_MS } from '../../src/server/auth/sessions.ts';
import { generateTotp, matchTotpStep, newTotpSecret } from '../../src/server/auth/totp.ts';
import { decrypt, encrypt, signValue, verifySignedValue } from '../../src/server/lib/crypto.ts';
import { safeNext } from '../../src/server/http/auth.ts';
import { testDb } from '../helpers.ts';

describe('crypto', () => {
  it('round-trips encrypted values and rejects the wrong key or purpose', () => {
    const enc = encrypt('secret-a', 'totp', 'JBSWY3DPEHPK3PXP');
    expect(decrypt('secret-a', 'totp', enc)).toBe('JBSWY3DPEHPK3PXP');
    expect(() => decrypt('secret-b', 'totp', enc)).toThrow();
    expect(() => decrypt('secret-a', 'other', enc)).toThrow();
  });

  it('signed values verify only for the same purpose, untampered and unexpired', () => {
    const v = signValue('k', 'login', 'challenge123', 60_000);
    expect(verifySignedValue('k', 'login', v)).toBe('challenge123');
    expect(verifySignedValue('k', 'register', v)).toBeNull();
    expect(verifySignedValue('k', 'login', v.replace('challenge123', 'challenge124'))).toBeNull();
    expect(verifySignedValue('k', 'login', signValue('k', 'login', 'x', -1))).toBeNull();
  });
});

describe('TOTP', () => {
  it('accepts the current code and ±1 step of drift, nothing further', () => {
    const secret = newTotpSecret();
    const now = Date.now();
    const step = Math.floor(now / 30_000);
    expect(matchTotpStep(secret, generateTotp(secret, now), now)).toBe(step);
    expect(matchTotpStep(secret, generateTotp(secret, now - 30_000), now)).toBe(step - 1);
    expect(matchTotpStep(secret, generateTotp(secret, now + 30_000), now)).toBe(step + 1);
    expect(matchTotpStep(secret, generateTotp(secret, now - 90_000), now)).toBeNull();
    expect(matchTotpStep(secret, 'abcdef', now)).toBeNull();
  });
});

describe('failure limiter', () => {
  it('allows 5 failures, then backs off exponentially, and resets on success', () => {
    let t = 0;
    const l = createFailureLimiter({ now: () => t });
    for (let i = 0; i < 5; i++) l.fail('ip');
    expect(l.retryAfter('ip')).toBe(0);
    l.fail('ip');
    expect(l.retryAfter('ip')).toBe(60_000);
    l.fail('ip');
    expect(l.retryAfter('ip')).toBe(120_000);
    t += 120_000;
    expect(l.retryAfter('ip')).toBe(0);
    l.succeed('ip');
    l.fail('ip');
    expect(l.retryAfter('ip')).toBe(0);
  });

  it('caps the lock at one hour', () => {
    const l = createFailureLimiter({ now: () => 0 });
    for (let i = 0; i < 30; i++) l.fail('ip');
    expect(l.retryAfter('ip')).toBe(60 * 60_000);
  });
});

describe('sessions', () => {
  it('slides expiry at most hourly and expires idle sessions', () => {
    const { db } = testDb();
    let t = 1_000_000;
    const store = createSessionStore(db, 30, () => t);
    const raw = store.create({ userAgent: 'test', ip: '1.2.3.4' });

    expect(store.validate(raw)?.renewed).toBe(false);
    t += 2 * 60 * 60_000;
    const renewed = store.validate(raw);
    expect(renewed?.renewed).toBe(true);
    expect(renewed?.session.expiresAt).toBe(t + 30 * 24 * 60 * 60_000);

    t += 31 * 24 * 60 * 60_000;
    expect(store.validate(raw)).toBeNull();
    expect(store.list()).toHaveLength(0);
  });

  it('tracks a 10-minute re-authentication window', () => {
    const { db } = testDb();
    let t = 1_000_000;
    const store = createSessionStore(db, 30, () => t);
    const raw = store.create({ reauth: true });
    const s = store.validate(raw)!.session;
    expect(store.hasFreshReauth(s)).toBe(true);
    t += REAUTH_WINDOW_MS + 1;
    expect(store.hasFreshReauth(store.validate(raw)!.session)).toBe(false);
  });

  it('never stores the raw session value', () => {
    const { db, sqlite } = testDb();
    const raw = createSessionStore(db, 30).create({});
    const dump = JSON.stringify(sqlite.prepare('SELECT * FROM sessions').all());
    expect(dump).not.toContain(raw);
  });
});

describe('safeNext', () => {
  it.each([
    ['/otherapp/page?x=1', '/otherapp/page?x=1'],
    ['/helm/', '/helm/'],
    ['//evil.com', null],
    ['https://evil.com', null],
    ['/\\evil.com', null],
    ['', null],
    [undefined, null],
  ])('%s → %s', (input, expected) => {
    expect(safeNext(input)).toBe(expected);
  });
});
