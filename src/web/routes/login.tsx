import { useQueryClient, useSuspenseQuery } from '@tanstack/react-query';
import { createFileRoute, redirect, useNavigate } from '@tanstack/react-router';
import { KeyRound } from 'lucide-react';
import { useEffect, useState } from 'react';
import { z } from 'zod';
import { AuthLayout, FormError } from '@/components/auth/AuthLayout';
import { PasswordCodeForm } from '@/components/auth/PasswordCodeForm';
import { Button } from '@/components/ui/button';
import { Separator } from '@/components/ui/separator';
import { api, errorMessage } from '@/lib/api';
import { authStateQuery, passkeysSupported, verifyWithPasskey } from '@/lib/auth';

export const Route = createFileRoute('/login')({
  validateSearch: z.object({ next: z.string().optional() }),
  beforeLoad: async ({ context, search }) => {
    const state = await context.queryClient.fetchQuery(authStateQuery);
    if (state.setupRequired) throw redirect({ to: '/setup' });
    if (state.authenticated && !safeNext(search.next)) throw redirect({ to: '/' });
  },
  component: LoginPage,
});

/** Same-host absolute paths only; mirrors the server's check. */
function safeNext(next: string | undefined): string | null {
  return next && next.startsWith('/') && !next.startsWith('//') && !next.includes('\\')
    ? next
    : null;
}

function LoginPage() {
  const { next } = Route.useSearch();
  const { data: state } = useSuspenseQuery(authStateQuery);
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const canPasskey = state.hasPasskeys && passkeysSupported();
  const [showPassword, setShowPassword] = useState(!canPasskey);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function signedIn() {
    const dest = safeNext(next);
    // A full load for `next`: it may be another app behind Helm's login.
    if (dest) return window.location.assign(dest);
    await queryClient.invalidateQueries({ queryKey: ['auth'] });
    await navigate({ to: '/' });
  }

  // Already signed in but sent here with a destination (e.g. from another app).
  useEffect(() => {
    if (state.authenticated) void signedIn();
  }, []); // run once on mount

  async function passkey() {
    setBusy(true);
    setError(null);
    try {
      await verifyWithPasskey('login');
      await signedIn();
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  return (
    <AuthLayout title="Sign in" description="Welcome back.">
      {canPasskey && (
        <>
          <Button className="w-full" onClick={passkey} disabled={busy} autoFocus>
            <KeyRound />
            {busy ? 'Waiting for passkey…' : 'Sign in with passkey'}
          </Button>
          <FormError message={error} />
          {!showPassword && (
            <button
              type="button"
              className="mt-4 w-full text-center text-sm text-fog hover:text-chart"
              onClick={() => setShowPassword(true)}
            >
              Use password and code instead
            </button>
          )}
        </>
      )}

      {canPasskey && showPassword && <Separator className="my-6" />}

      {showPassword && (
        <PasswordCodeForm
          submitLabel="Sign in"
          autoFocus={!canPasskey}
          onSubmit={async (password, code) => {
            const res = await api<{ factor: string; recoveryCodesRemaining: number }>(
              '/auth/login/password',
              { method: 'POST', body: { password, code } },
            );
            if (res.factor === 'recovery') {
              sessionStorage.setItem('helm:recovery-used', String(res.recoveryCodesRemaining));
            }
            await signedIn();
          }}
        />
      )}
    </AuthLayout>
  );
}
