import { Secret, TOTP } from 'otpauth';

const PERIOD = 30;

export function newTotpSecret(): string {
  return new Secret({ size: 20 }).base32;
}

function totp(secret: string, label = 'Helm') {
  return new TOTP({
    issuer: 'Helm',
    label,
    algorithm: 'SHA1', // what every authenticator app supports
    digits: 6,
    period: PERIOD,
    secret: Secret.fromBase32(secret),
  });
}

export function totpUri(secret: string, accountLabel: string): string {
  return totp(secret, accountLabel).toString();
}

/**
 * Validates a 6-digit code (±1 step for clock drift) and returns the matched
 * time step, or null. Callers must reject steps ≤ the last accepted one so a
 * code can't be replayed.
 */
export function matchTotpStep(secret: string, code: string, now = Date.now()): number | null {
  if (!/^\d{6}$/.test(code)) return null;
  const delta = totp(secret).validate({ token: code, timestamp: now, window: 1 });
  if (delta === null) return null;
  return Math.floor(now / 1000 / PERIOD) + delta;
}

/** For tests and tooling: the code for a given moment. */
export function generateTotp(secret: string, timestamp = Date.now()): string {
  return totp(secret).generate({ timestamp });
}
