import { useQuery } from '@tanstack/react-query';
import { KeyRound } from 'lucide-react';
import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { api, errorMessage, isApiError } from '@/lib/api';
import { authStateQuery, passkeysSupported, verifyWithPasskey } from '@/lib/auth';
import { FormError } from './AuthLayout';
import { PasswordCodeForm } from './PasswordCodeForm';

export class ReauthCancelled extends Error {}

type Run = <T>(action: () => Promise<T>) => Promise<T>;
const ReauthContext = createContext<Run | null>(null);

/**
 * Wrap sensitive actions with `run(action)`. If the server answers
 * `reauth_required`, the user confirms with a passkey or password + code,
 * and the action is retried. Cancelling rejects with ReauthCancelled.
 */
export function useReauth(): Run {
  const run = useContext(ReauthContext);
  if (!run) throw new Error('useReauth must be used inside <ReauthProvider>');
  return run;
}

export function ReauthProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const pending = useRef<{ resolve: () => void; reject: (e: Error) => void } | null>(null);

  const run = useCallback<Run>(async (action) => {
    try {
      return await action();
    } catch (err) {
      if (!isApiError(err, 'reauth_required')) throw err;
      await new Promise<void>((resolve, reject) => {
        pending.current = { resolve, reject };
        setOpen(true);
      });
      return action();
    }
  }, []);

  function finish(ok: boolean) {
    setOpen(false);
    if (ok) pending.current?.resolve();
    else pending.current?.reject(new ReauthCancelled('Cancelled'));
    pending.current = null;
  }

  return (
    <ReauthContext.Provider value={run}>
      {children}
      <Dialog open={open} onOpenChange={(o) => !o && finish(false)}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Confirm it’s you</DialogTitle>
            <DialogDescription>
              This change affects how you sign in, so Helm asks again.
            </DialogDescription>
          </DialogHeader>
          {open && <ReauthForm onDone={() => finish(true)} />}
        </DialogContent>
      </Dialog>
    </ReauthContext.Provider>
  );
}

function ReauthForm({ onDone }: { onDone: () => void }) {
  const { data: state } = useQuery(authStateQuery);
  const canPasskey = !!state?.hasPasskeys && passkeysSupported();
  const [mode, setMode] = useState<'passkey' | 'password'>(canPasskey ? 'passkey' : 'password');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function withPasskey() {
    setBusy(true);
    setError(null);
    try {
      await verifyWithPasskey('reauth');
      onDone();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  if (mode === 'passkey') {
    return (
      <div className="flex flex-col gap-3">
        <Button onClick={withPasskey} disabled={busy} autoFocus>
          <KeyRound />
          {busy ? 'Waiting for passkey…' : 'Confirm with passkey'}
        </Button>
        <button
          type="button"
          className="text-sm text-fog hover:text-chart"
          onClick={() => setMode('password')}
        >
          Use password and code instead
        </button>
        <FormError message={error} />
      </div>
    );
  }

  return (
    <PasswordCodeForm
      submitLabel="Confirm"
      onSubmit={async (password, code) => {
        await api('/auth/reauth/password', { method: 'POST', body: { password, code } });
        onDone();
      }}
    />
  );
}
