import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from 'node:crypto';
import { v7 as uuidv7 } from 'uuid';

/** Time-sortable unique id for database rows. */
export const newId = () => uuidv7();

/** A URL-safe random token with `bytes` of entropy. */
export const randomToken = (bytes = 32) => randomBytes(bytes).toString('base64url');

export const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');

export const hmac = (key: string, value: string) =>
  createHmac('sha256', key).update(value).digest('base64url');

/** Constant-time string comparison. */
export function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}

const keyFor = (secret: string, purpose: string) =>
  createHash('sha256').update(`helm:${purpose}:${secret}`).digest();

/** AES-256-GCM encryption for small secrets at rest (e.g. the TOTP seed). */
export function encrypt(secret: string, purpose: string, plaintext: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', keyFor(secret, purpose), iv);
  const ct = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return ['v1', iv.toString('base64url'), tag.toString('base64url'), ct.toString('base64url')].join(
    '.',
  );
}

export function decrypt(secret: string, purpose: string, payload: string): string {
  const [version, iv, tag, ct] = payload.split('.');
  if (version !== 'v1' || !iv || !tag || !ct) throw new Error('Unrecognized encrypted payload');
  const decipher = createDecipheriv(
    'aes-256-gcm',
    keyFor(secret, purpose),
    Buffer.from(iv, 'base64url'),
  );
  decipher.setAuthTag(Buffer.from(tag, 'base64url'));
  return Buffer.concat([decipher.update(Buffer.from(ct, 'base64url')), decipher.final()]).toString(
    'utf8',
  );
}

/**
 * A tamper-proof, expiring value: "<value>.<expiresAt>.<signature>".
 * Used for WebAuthn challenges so they need no server-side storage.
 */
export function signValue(secret: string, purpose: string, value: string, ttlMs: number): string {
  const exp = Date.now() + ttlMs;
  return `${value}.${exp}.${hmac(secret, `${purpose}:${value}:${exp}`)}`;
}

export function verifySignedValue(secret: string, purpose: string, signed: string): string | null {
  const parts = signed.split('.');
  if (parts.length !== 3) return null;
  const [value, expStr, sig] = parts as [string, string, string];
  const exp = Number(expStr);
  if (!Number.isFinite(exp) || exp < Date.now()) return null;
  return safeEqual(sig, hmac(secret, `${purpose}:${value}:${exp}`)) ? value : null;
}
