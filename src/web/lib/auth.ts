import { queryOptions } from '@tanstack/react-query';
import {
  browserSupportsWebAuthn,
  startAuthentication,
  startRegistration,
} from '@simplewebauthn/browser';
import type { AuthState } from '../../shared/schemas/auth.ts';
import { ApiError, api } from './api.ts';

export const authStateQuery = queryOptions({
  queryKey: ['auth', 'state'],
  queryFn: () => api<AuthState>('/auth/state'),
  staleTime: 5 * 60_000,
});

export const passkeysSupported = () => browserSupportsWebAuthn();

/** Browsers throw NotAllowedError when the user dismisses the passkey prompt. */
function passkeyError(err: unknown): never {
  if (err instanceof ApiError) throw err;
  const name = err instanceof Error ? err.name : '';
  if (name === 'NotAllowedError' || name === 'AbortError')
    throw new ApiError(0, 'passkey_cancelled', 'The passkey prompt was closed before finishing.');
  if (name === 'InvalidStateError')
    throw new ApiError(0, 'passkey_exists', 'This device already has a passkey for Helm.');
  throw new ApiError(0, 'passkey_failed', 'The passkey couldn’t be used. Try again.');
}

/** Sign in, or confirm identity for a sensitive action, with a passkey. */
export async function verifyWithPasskey(mode: 'login' | 'reauth') {
  const base = mode === 'login' ? '/auth/passkey/login' : '/auth/reauth/passkey';
  try {
    const optionsJSON = await api<Parameters<typeof startAuthentication>[0]['optionsJSON']>(
      `${base}/options`,
      { method: 'POST' },
    );
    const response = await startAuthentication({ optionsJSON });
    await api(`${base}/verify`, { method: 'POST', body: { response } });
  } catch (err) {
    passkeyError(err);
  }
}

export async function addPasskey(name = deviceName()) {
  try {
    const optionsJSON = await api<Parameters<typeof startRegistration>[0]['optionsJSON']>(
      '/auth/passkey/register/options',
      { method: 'POST' },
    );
    const response = await startRegistration({ optionsJSON });
    return await api<{ id: string; name: string }>('/auth/passkey/register/verify', {
      method: 'POST',
      body: { response, name },
    });
  } catch (err) {
    passkeyError(err);
  }
}

/** A friendly default name for a new passkey, e.g. "Mac · Safari". */
export function deviceName(ua = navigator.userAgent): string {
  const { os, browser } = describeUserAgent(ua);
  return [os, browser].filter(Boolean).join(' · ') || 'Passkey';
}

export function describeUserAgent(ua: string | null): { os: string; browser: string } {
  if (!ua) return { os: '', browser: '' };
  const os = /iPhone/.test(ua)
    ? 'iPhone'
    : /iPad/.test(ua)
      ? 'iPad'
      : /Android/.test(ua)
        ? 'Android'
        : /Mac OS X/.test(ua)
          ? 'Mac'
          : /Windows/.test(ua)
            ? 'Windows'
            : /Linux/.test(ua)
              ? 'Linux'
              : '';
  const browser = /Edg\//.test(ua)
    ? 'Edge'
    : /Firefox\//.test(ua)
      ? 'Firefox'
      : /Chrome\//.test(ua)
        ? 'Chrome'
        : /Safari\//.test(ua)
          ? 'Safari'
          : '';
  return { os, browser };
}
