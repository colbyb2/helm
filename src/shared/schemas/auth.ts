import { z } from 'zod';

/** Request bodies for the auth endpoints, shared by server and web. */

export const SetupBeginBody = z.object({ token: z.string().min(1) });

export const SetupCompleteBody = z.object({
  token: z.string().min(1),
  password: z.string(),
  totpSecret: z.string().regex(/^[A-Z2-7]+=*$/),
  totpCode: z.string().regex(/^\d{6}$/, 'Enter the 6-digit code'),
});

export const PasswordLoginBody = z.object({
  password: z.string().min(1).max(256),
  /** A 6-digit authenticator code or a recovery code. */
  code: z.string().min(6).max(32),
});

export const PasskeyVerifyBody = z.object({
  // Validated in depth by SimpleWebAuthn; we only check the shape we read.
  response: z.looseObject({ id: z.string(), type: z.literal('public-key') }),
});

export const PasskeyRegisterBody = PasskeyVerifyBody.extend({
  name: z.string().max(60).default('Passkey'),
});

export const RenamePasskeyBody = z.object({ name: z.string().min(1).max(60) });

export const ChangePasswordBody = z.object({ password: z.string() });

export interface AuthState {
  setupRequired: boolean;
  authenticated: boolean;
  hasPasskeys: boolean;
}

export interface SecurityOverview {
  passkeys: { id: string; name: string; createdAt: number; lastUsedAt: number | null }[];
  sessions: {
    id: string;
    userAgent: string | null;
    ip: string | null;
    createdAt: number;
    lastSeenAt: number;
    current: boolean;
  }[];
  recoveryCodesRemaining: number;
}
