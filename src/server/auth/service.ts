import { hash as argonHash, verify as argonVerify } from '@node-rs/argon2';
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type RegistrationResponseJSON,
} from '@simplewebauthn/server';
import { and, eq, isNull, sql } from 'drizzle-orm';
import QRCode from 'qrcode';
import type { Config } from '../config.ts';
import type { Db, Sqlite } from '../db/client.ts';
import { owner, passkeys, recoveryCodes, sessions } from '../db/schema.ts';
import { decrypt, encrypt, hmac, newId } from '../lib/crypto.ts';
import { createSessionStore } from './sessions.ts';
import { createSetupTokens } from './setup-token.ts';
import { matchTotpStep, newTotpSecret, totpUri } from './totp.ts';

export const PASSWORD_MIN = 12;
export const PASSWORD_MAX = 256;
const RECOVERY_CODE_COUNT = 10;
// Unambiguous lowercase alphabet (no 0/o, 1/l/i).
const RECOVERY_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';

export type AuthErrorCode =
  | 'invalid_credentials'
  | 'invalid_setup_token'
  | 'already_set_up'
  | 'weak_password'
  | 'passkey_failed';

export class AuthError extends Error {
  code: AuthErrorCode;
  constructor(code: AuthErrorCode, message: string) {
    super(message);
    this.code = code;
  }
}

/**
 * Everything about the single owner's credentials. HTTP-free so it can be
 * unit-tested and reused by the CLI.
 */
export function createAuthService(opts: { db: Db; sqlite: Sqlite; config: Config }) {
  const { db, sqlite, config } = opts;
  const sessionStore = createSessionStore(db, config.sessionDays);
  const setupTokens = createSetupTokens(config.dataDir);
  const accountLabel = `owner@${config.rpId}`;

  const getOwner = () => db.select().from(owner).get();
  const hashRecovery = (code: string) => hmac(config.secret, `recovery:${normalizeRecovery(code)}`);

  function checkPassword(password: string) {
    if (password.length < PASSWORD_MIN)
      throw new AuthError('weak_password', `Use at least ${PASSWORD_MIN} characters.`);
    if (password.length > PASSWORD_MAX)
      throw new AuthError('weak_password', `Use at most ${PASSWORD_MAX} characters.`);
  }

  function issueRecoveryCodes(): string[] {
    const codes = Array.from({ length: RECOVERY_CODE_COUNT }, generateRecoveryCode);
    sqlite.transaction(() => {
      db.delete(recoveryCodes).run();
      db.insert(recoveryCodes)
        .values(codes.map((c) => ({ id: newId(), codeHash: hashRecovery(c) })))
        .run();
    })();
    return codes;
  }

  /** Verifies a TOTP code (with replay protection) or consumes a recovery code. */
  function verifySecondFactor(code: string): 'totp' | 'recovery' | null {
    const o = getOwner();
    if (!o) return null;
    const trimmed = code.replace(/\s/g, '');

    if (/^\d{6}$/.test(trimmed) && o.totpSecretEnc) {
      const secret = decrypt(config.secret, 'totp', o.totpSecretEnc);
      const step = matchTotpStep(secret, trimmed);
      if (step === null || (o.totpLastStep !== null && step <= o.totpLastStep)) return null;
      db.update(owner).set({ totpLastStep: step }).where(eq(owner.id, o.id)).run();
      return 'totp';
    }

    const codeHash = hashRecovery(trimmed);
    const consumed = db
      .update(recoveryCodes)
      .set({ usedAt: Date.now() })
      .where(and(eq(recoveryCodes.codeHash, codeHash), isNull(recoveryCodes.usedAt)))
      .run();
    return consumed.changes > 0 ? 'recovery' : null;
  }

  function recoveryCodesRemaining(): number {
    return (
      db
        .select({ n: sql<number>`count(*)` })
        .from(recoveryCodes)
        .where(isNull(recoveryCodes.usedAt))
        .get()?.n ?? 0
    );
  }

  function webauthnCredential(row: typeof passkeys.$inferSelect) {
    return {
      id: row.credentialId,
      publicKey: new Uint8Array(Buffer.from(row.publicKey, 'base64url')),
      counter: row.counter,
      transports: row.transports ?? undefined,
    };
  }

  return {
    sessions: sessionStore,
    setupTokens,

    isSetUp: () => getOwner() !== undefined,

    hasPasskeys: () =>
      (db
        .select({ n: sql<number>`count(*)` })
        .from(passkeys)
        .get()?.n ?? 0) > 0,

    // ── First-run setup ────────────────────────────────────────────────

    /** Starts setup: returns a fresh TOTP secret for the client to enroll. */
    async beginSetup(token: string) {
      if (getOwner()) throw new AuthError('already_set_up', 'Helm is already set up.');
      if (!setupTokens.verify(token))
        throw new AuthError(
          'invalid_setup_token',
          'This setup link is invalid or has expired. Run `helm setup` on the server for a new one.',
        );
      const secret = newTotpSecret();
      const uri = totpUri(secret, accountLabel);
      const qrSvg = await QRCode.toString(uri, {
        type: 'svg',
        margin: 0,
        errorCorrectionLevel: 'M',
      });
      return { totpSecret: secret, otpauthUri: uri, qrSvg };
    },

    /** Creates the owner. Returns recovery codes, shown to the user exactly once. */
    async completeSetup(input: {
      token: string;
      password: string;
      totpSecret: string;
      totpCode: string;
    }) {
      if (getOwner()) throw new AuthError('already_set_up', 'Helm is already set up.');
      if (!setupTokens.verify(input.token))
        throw new AuthError('invalid_setup_token', 'This setup link is invalid or has expired.');
      checkPassword(input.password);
      const step = matchTotpStep(input.totpSecret, input.totpCode);
      if (step === null)
        throw new AuthError(
          'invalid_credentials',
          "That code didn't match. Check your authenticator app and try the current code.",
        );

      const passwordHash = await argonHash(input.password);
      db.insert(owner)
        .values({
          id: newId(),
          passwordHash,
          totpSecretEnc: encrypt(config.secret, 'totp', input.totpSecret),
          totpLastStep: step,
          createdAt: Date.now(),
        })
        .run();
      setupTokens.clear();
      return { recoveryCodes: issueRecoveryCodes() };
    },

    /** Wipes credentials and sessions (not data). Used by `helm reset-auth`. */
    resetAuth() {
      sqlite.transaction(() => {
        db.delete(sessions).run();
        db.delete(passkeys).run();
        db.delete(recoveryCodes).run();
        db.delete(owner).run();
      })();
    },

    // ── Password + second factor ────────────────────────────────────────

    async verifyPasswordAndCode(password: string, code: string) {
      const o = getOwner();
      // Hash anyway when there's no owner, so timing doesn't reveal state.
      const passwordOk = o
        ? await argonVerify(o.passwordHash, password).catch(() => false)
        : (await argonHash(password), false);
      if (!passwordOk) throw new AuthError('invalid_credentials', 'Incorrect password or code.');
      const factor = verifySecondFactor(code);
      if (!factor) throw new AuthError('invalid_credentials', 'Incorrect password or code.');
      return { factor, recoveryCodesRemaining: recoveryCodesRemaining() };
    },

    async changePassword(newPassword: string) {
      checkPassword(newPassword);
      const o = getOwner();
      if (!o) throw new AuthError('invalid_credentials', 'Not set up.');
      db.update(owner)
        .set({ passwordHash: await argonHash(newPassword) })
        .where(eq(owner.id, o.id))
        .run();
    },

    recoveryCodesRemaining,

    regenerateRecoveryCodes: issueRecoveryCodes,

    // ── Passkeys ────────────────────────────────────────────────────────

    async passkeyRegistrationOptions() {
      const o = getOwner();
      if (!o) throw new AuthError('invalid_credentials', 'Not set up.');
      const existing = db.select().from(passkeys).all();
      return generateRegistrationOptions({
        rpName: 'Helm',
        rpID: config.rpId,
        userName: accountLabel,
        userDisplayName: 'Helm owner',
        userID: new TextEncoder().encode(o.id),
        attestationType: 'none',
        excludeCredentials: existing.map((p) => ({
          id: p.credentialId,
          transports: p.transports ?? undefined,
        })),
        authenticatorSelection: { residentKey: 'required', userVerification: 'preferred' },
      });
    },

    async registerPasskey(input: {
      response: RegistrationResponseJSON;
      expectedChallenge: string;
      name: string;
    }) {
      const result = await verifyRegistrationResponse({
        response: input.response,
        expectedChallenge: input.expectedChallenge,
        expectedOrigin: config.origin,
        expectedRPID: config.rpId,
      }).catch(() => null);
      if (!result?.verified)
        throw new AuthError('passkey_failed', "The passkey couldn't be verified. Try again.");
      const { credential } = result.registrationInfo;
      const row = {
        id: newId(),
        credentialId: credential.id,
        publicKey: Buffer.from(credential.publicKey).toString('base64url'),
        counter: credential.counter,
        transports: credential.transports ?? null,
        name: input.name.trim().slice(0, 60) || 'Passkey',
        createdAt: Date.now(),
      };
      db.insert(passkeys).values(row).run();
      return row;
    },

    passkeyAuthenticationOptions: () =>
      // Empty allowCredentials = discoverable credentials: the browser lists the owner's passkeys.
      generateAuthenticationOptions({ rpID: config.rpId, userVerification: 'preferred' }),

    async verifyPasskey(input: {
      response: AuthenticationResponseJSON;
      expectedChallenge: string;
    }) {
      const row = db
        .select()
        .from(passkeys)
        .where(eq(passkeys.credentialId, input.response.id))
        .get();
      if (!row)
        throw new AuthError('passkey_failed', "That passkey isn't registered with this Helm.");
      const result = await verifyAuthenticationResponse({
        response: input.response,
        expectedChallenge: input.expectedChallenge,
        expectedOrigin: config.origin,
        expectedRPID: config.rpId,
        credential: webauthnCredential(row),
      }).catch(() => null);
      if (!result?.verified)
        throw new AuthError('passkey_failed', "The passkey couldn't be verified. Try again.");
      db.update(passkeys)
        .set({ counter: result.authenticationInfo.newCounter, lastUsedAt: Date.now() })
        .where(eq(passkeys.id, row.id))
        .run();
    },

    listPasskeys: () =>
      db
        .select({
          id: passkeys.id,
          name: passkeys.name,
          createdAt: passkeys.createdAt,
          lastUsedAt: passkeys.lastUsedAt,
        })
        .from(passkeys)
        .orderBy(passkeys.createdAt)
        .all(),

    renamePasskey: (id: string, name: string) =>
      db
        .update(passkeys)
        .set({ name: name.trim().slice(0, 60) || 'Passkey' })
        .where(eq(passkeys.id, id))
        .run().changes > 0,

    deletePasskey: (id: string) => db.delete(passkeys).where(eq(passkeys.id, id)).run().changes > 0,
  };
}

export type AuthService = ReturnType<typeof createAuthService>;

/** 10 characters from a 31-symbol alphabet (~49 bits), e.g. "k7m2p-x9q4r". */
function generateRecoveryCode(): string {
  const n = RECOVERY_ALPHABET.length;
  const limit = 256 - (256 % n); // rejection sampling avoids modulo bias
  let out = '';
  while (out.length < 10) {
    for (const b of crypto.getRandomValues(new Uint8Array(16))) {
      if (b < limit && out.length < 10) out += RECOVERY_ALPHABET[b % n];
    }
  }
  return `${out.slice(0, 5)}-${out.slice(5)}`;
}

function normalizeRecovery(code: string) {
  return code.toLowerCase().replace(/[^a-z0-9]/g, '');
}
