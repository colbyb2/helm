import { useQuery, useQueryClient } from '@tanstack/react-query';
import { createFileRoute, redirect, useNavigate } from '@tanstack/react-router';
import { Check, Copy, KeyRound } from 'lucide-react';
import { useState, useSyncExternalStore, type FormEvent } from 'react';
import { AuthLayout, FormError } from '@/components/auth/AuthLayout';
import { CodeInput } from '@/components/auth/CodeInput';
import { RecoveryCodes } from '@/components/auth/RecoveryCodes';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { api, errorMessage } from '@/lib/api';
import { addPasskey, authStateQuery, passkeysSupported } from '@/lib/auth';

const PASSWORD_MIN = 12;

export const Route = createFileRoute('/setup')({
  beforeLoad: async ({ context }) => {
    const state = await context.queryClient.fetchQuery(authStateQuery);
    if (!state.setupRequired) throw redirect({ to: state.authenticated ? '/' : '/login' });
  },
  component: SetupPage,
});

/**
 * The token travels in the URL fragment (never sent to servers or logged).
 * Subscribing to hash changes matters: opening the link while already on
 * /setup only changes the fragment, without a page load.
 */
function readToken(): string {
  return new URLSearchParams(window.location.hash.slice(1)).get('t') ?? '';
}

function subscribeHash(cb: () => void) {
  window.addEventListener('hashchange', cb);
  return () => window.removeEventListener('hashchange', cb);
}

interface Enrollment {
  totpSecret: string;
  otpauthUri: string;
  qrSvg: string;
}

const STEPS = ['Password', 'Authenticator', 'Recovery codes', 'Passkey'] as const;

function SetupPage() {
  const hashToken = useSyncExternalStore(subscribeHash, readToken);
  // Keep the token after it's dropped from the URL at the end of setup.
  const [token, setToken] = useState(hashToken);
  if (hashToken && hashToken !== token) setToken(hashToken);
  const [step, setStep] = useState(0);
  const [password, setPassword] = useState('');
  const [recoveryCodes, setRecoveryCodes] = useState<string[]>([]);

  // Validate the link right away and get the authenticator secret.
  const enrollment = useQuery({
    queryKey: ['setup', token],
    queryFn: () => api<Enrollment>('/auth/setup/begin', { method: 'POST', body: { token } }),
    enabled: !!token,
    retry: false,
    staleTime: Infinity,
  });

  if (!token || enrollment.isError) {
    return (
      <AuthLayout
        title="This setup link doesn’t work"
        description={
          token
            ? errorMessage(enrollment.error)
            : 'Open the setup link printed in Helm’s server logs.'
        }
        footer={
          <>
            For a new link, run <code className="font-mono text-fog">helm setup</code> on the
            server, e.g.{' '}
            <code className="font-mono text-fog">docker compose exec helm helm setup</code>.
          </>
        }
      >
        {null}
      </AuthLayout>
    );
  }

  return (
    <AuthLayout
      title={
        ['Set your password', 'Add an authenticator', 'Save your recovery codes', 'Add a passkey'][
          step
        ]!
      }
      description={<Stepper current={step} />}
    >
      {step === 0 && (
        <PasswordStep
          onNext={(pw) => {
            setPassword(pw);
            setStep(1);
          }}
        />
      )}
      {step === 1 && (
        <AuthenticatorStep
          enrollment={enrollment.data}
          onSubmit={async (code) => {
            const res = await api<{ recoveryCodes: string[] }>('/auth/setup/complete', {
              method: 'POST',
              body: { token, password, totpSecret: enrollment.data!.totpSecret, totpCode: code },
            });
            history.replaceState(null, '', window.location.pathname); // drop the used token
            setRecoveryCodes(res.recoveryCodes);
            setStep(2);
          }}
          onBack={() => setStep(0)}
        />
      )}
      {step === 2 && <RecoveryStep codes={recoveryCodes} onNext={() => setStep(3)} />}
      {step === 3 && <PasskeyStep />}
    </AuthLayout>
  );
}

function Stepper({ current }: { current: number }) {
  return (
    <span className="flex items-center gap-2 text-sm">
      <span className="text-fog">
        Step {current + 1} of {STEPS.length}
      </span>
      <span className="flex gap-1" aria-hidden="true">
        {STEPS.map((s, i) => (
          <span
            key={s}
            className={`h-1 w-5 rounded-full ${i <= current ? 'bg-brass' : 'bg-rigging-strong'}`}
          />
        ))}
      </span>
    </span>
  );
}

function PasswordStep({ onNext }: { onNext: (password: string) => void }) {
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);

  function submit(e: FormEvent) {
    e.preventDefault();
    if (password.length < PASSWORD_MIN) return setError(`Use at least ${PASSWORD_MIN} characters.`);
    if (password !== confirm) return setError('The passwords don’t match.');
    onNext(password);
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-4">
      <p className="text-sm text-fog">
        You’ll use this with a code from your authenticator app. A long passphrase works well.
      </p>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="new-password">Password</Label>
        <Input
          id="new-password"
          type="password"
          autoComplete="new-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          autoFocus
        />
        <p className="text-xs text-mist">At least {PASSWORD_MIN} characters.</p>
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="confirm-password">Confirm password</Label>
        <Input
          id="confirm-password"
          type="password"
          autoComplete="new-password"
          value={confirm}
          onChange={(e) => setConfirm(e.target.value)}
        />
      </div>
      <Button type="submit" disabled={!password || !confirm}>
        Continue
      </Button>
      <FormError message={error} />
    </form>
  );
}

function AuthenticatorStep({
  enrollment,
  onSubmit,
  onBack,
}: {
  enrollment: Enrollment | undefined;
  onSubmit: (code: string) => Promise<void>;
  onBack: () => void;
}) {
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [copied, setCopied] = useState(false);

  async function submit(value = code) {
    if (pending || value.length !== 6) return;
    setPending(true);
    setError(null);
    try {
      await onSubmit(value);
    } catch (err) {
      setError(errorMessage(err));
      setCode('');
      setPending(false);
    }
  }

  if (!enrollment) return <p className="text-fog">Preparing…</p>;
  const grouped = enrollment.totpSecret.match(/.{1,4}/g)!.join(' ');

  return (
    <div className="flex flex-col gap-5">
      <p className="text-sm text-fog">
        Scan this with an authenticator app such as 1Password, Authy, or Google Authenticator.
      </p>
      <div className="flex items-start gap-4">
        {/* QR codes scan most reliably as dark-on-light, whatever the theme. */}
        <img
          src={`data:image/svg+xml;utf8,${encodeURIComponent(enrollment.qrSvg)}`}
          alt="QR code for your authenticator app"
          className="size-36 shrink-0 rounded-lg bg-white p-2.5"
        />
        <div className="min-w-0 text-sm">
          <p className="text-fog">Can’t scan? Enter this key:</p>
          <p className="mt-1.5 font-mono text-xs leading-relaxed text-chart select-all">
            {grouped}
          </p>
          <button
            type="button"
            className="mt-2 inline-flex items-center gap-1 text-xs text-fog hover:text-chart"
            onClick={async () => {
              await navigator.clipboard.writeText(enrollment.totpSecret).catch(() => {});
              setCopied(true);
              setTimeout(() => setCopied(false), 2000);
            }}
          >
            {copied ? <Check size={12} /> : <Copy size={12} />}
            {copied ? 'Copied' : 'Copy key'}
          </button>
        </div>
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="setup-code">Enter the 6-digit code it shows</Label>
        <CodeInput
          id="setup-code"
          value={code}
          onChange={setCode}
          onComplete={(v) => void submit(v)}
          autoFocus
          disabled={pending}
        />
      </div>
      <div className="flex gap-2">
        <Button variant="ghost" onClick={onBack} disabled={pending}>
          Back
        </Button>
        <Button className="flex-1" onClick={() => submit()} disabled={pending || code.length !== 6}>
          {pending ? 'Creating your account…' : 'Verify and continue'}
        </Button>
      </div>
      <FormError message={error} />
    </div>
  );
}

function RecoveryStep({ codes, onNext }: { codes: string[]; onNext: () => void }) {
  const [saved, setSaved] = useState(false);
  return (
    <div className="flex flex-col gap-5">
      <p className="text-sm text-fog">
        If you lose your authenticator, each of these codes signs you in once. They won’t be shown
        again, so store them in your password manager.
      </p>
      <RecoveryCodes codes={codes} />
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={saved}
          onChange={(e) => setSaved(e.target.checked)}
          className="size-4 accent-[var(--brass)]"
        />
        I’ve saved these codes
      </label>
      <Button onClick={onNext} disabled={!saved}>
        Continue
      </Button>
    </div>
  );
}

function PasskeyStep() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const supported = passkeysSupported();

  async function finish() {
    await queryClient.invalidateQueries({ queryKey: ['auth'] });
    await navigate({ to: '/' });
  }

  async function add() {
    setBusy(true);
    setError(null);
    try {
      await addPasskey();
      await finish();
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-fog">
        {supported
          ? 'Sign in with Touch ID, Face ID, or a security key instead of typing your password and code. You can add more devices later in Settings.'
          : 'This browser doesn’t support passkeys. You can add one later from another device in Settings.'}
      </p>
      {supported && (
        <Button onClick={add} disabled={busy} autoFocus>
          <KeyRound />
          {busy ? 'Waiting for passkey…' : 'Add a passkey for this device'}
        </Button>
      )}
      <Button variant="ghost" onClick={finish} disabled={busy}>
        {supported ? 'Skip for now' : 'Go to Helm'}
      </Button>
      <FormError message={error} />
    </div>
  );
}
