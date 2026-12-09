import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { createFileRoute, useNavigate } from '@tanstack/react-router';
import { KeyRound, LogOut, Monitor, Moon, Smartphone, Sun, Trash2 } from 'lucide-react';
import { useState, type FormEvent, type ReactNode } from 'react';
import { toast } from 'sonner';
import { ReauthCancelled, useReauth } from '@/components/auth/ReauthProvider';
import { RecoveryCodes } from '@/components/auth/RecoveryCodes';
import { PageHeader } from '@/components/PageHeader';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { api, errorMessage } from '@/lib/api';
import { addPasskey, describeUserAgent, passkeysSupported } from '@/lib/auth';
import { shortDate, timeAgo } from '@/lib/format';
import { setTheme, useTheme } from '@/lib/theme';
import type { SecurityOverview } from '../../../shared/schemas/auth.ts';

export const Route = createFileRoute('/_app/settings')({
  component: SettingsPage,
});

const securityQuery = {
  queryKey: ['security'],
  queryFn: () => api<SecurityOverview>('/api/security'),
};

/** Report errors, but stay quiet when the user just closed the confirm dialog. */
function reportError(err: unknown) {
  if (!(err instanceof ReauthCancelled)) toast.error(errorMessage(err));
}

function SettingsPage() {
  return (
    <>
      <PageHeader title="Settings" />
      <div className="mx-auto flex max-w-2xl flex-col gap-10 px-5 py-8">
        <AppearanceSection />
        <PasskeysSection />
        <SessionsSection />
        <RecoverySection />
        <PasswordSection />
        <SignOutSection />
      </div>
    </>
  );
}

function Section({
  title,
  description,
  action,
  children,
}: {
  title: string;
  description?: string;
  action?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <section>
      <div className="flex items-end justify-between gap-4 border-b border-rigging pb-3">
        <div>
          <h2 className="font-medium">{title}</h2>
          {description && <p className="mt-0.5 text-sm text-fog">{description}</p>}
        </div>
        {action}
      </div>
      {children && <div className="pt-3">{children}</div>}
    </section>
  );
}

function Row({ children }: { children: ReactNode }) {
  return <div className="flex min-h-11 items-center gap-3 py-1.5">{children}</div>;
}

function AppearanceSection() {
  const theme = useTheme();
  const options = [
    { value: 'dark', label: 'Dark', icon: Moon },
    { value: 'light', label: 'Light', icon: Sun },
  ] as const;
  return (
    <Section title="Appearance">
      <div
        role="radiogroup"
        aria-label="Theme"
        className="inline-flex rounded-md border border-rigging p-0.5"
      >
        {options.map(({ value, label, icon: Icon }) => (
          <button
            key={value}
            role="radio"
            aria-checked={theme === value}
            onClick={() => setTheme(value)}
            className="inline-flex h-7 items-center gap-1.5 rounded px-3 text-sm text-fog aria-checked:bg-deck aria-checked:text-chart"
          >
            <Icon size={14} />
            {label}
          </button>
        ))}
      </div>
    </Section>
  );
}

function PasskeysSection() {
  const queryClient = useQueryClient();
  const reauth = useReauth();
  const { data } = useQuery(securityQuery);
  const [adding, setAdding] = useState(false);

  async function add() {
    setAdding(true);
    try {
      const pk = await reauth(() => addPasskey());
      await queryClient.invalidateQueries({ queryKey: ['security'] });
      await queryClient.invalidateQueries({ queryKey: ['auth'] });
      toast.success(`Passkey added: ${pk?.name}`);
    } catch (err) {
      reportError(err);
    } finally {
      setAdding(false);
    }
  }

  const remove = useMutation({
    mutationFn: (id: string) =>
      reauth(() => api(`/api/security/passkeys/${id}`, { method: 'DELETE' })),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['security'] });
      await queryClient.invalidateQueries({ queryKey: ['auth'] });
      toast.success('Passkey removed');
    },
    onError: reportError,
  });

  return (
    <Section
      title="Passkeys"
      description="Sign in with Touch ID, Face ID, or a security key."
      action={
        passkeysSupported() && (
          <Button size="sm" variant="outline" onClick={add} disabled={adding}>
            <KeyRound />
            {adding ? 'Waiting…' : 'Add passkey'}
          </Button>
        )
      }
    >
      {data && data.passkeys.length === 0 && (
        <p className="py-2 text-sm text-fog">
          No passkeys yet. You’re signing in with your password and authenticator code.
        </p>
      )}
      {data?.passkeys.map((p) => (
        <Row key={p.id}>
          <KeyRound size={16} className="text-mist" />
          <div className="min-w-0 flex-1">
            <p className="truncate">{p.name}</p>
            <p className="text-xs text-mist">
              Added {shortDate(p.createdAt)}
              {p.lastUsedAt ? `, last used ${timeAgo(p.lastUsedAt)}` : ', not used yet'}
            </p>
          </div>
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label={`Remove ${p.name}`}
            onClick={() => remove.mutate(p.id)}
            disabled={remove.isPending}
          >
            <Trash2 />
          </Button>
        </Row>
      ))}
    </Section>
  );
}

function SessionsSection() {
  const queryClient = useQueryClient();
  const { data } = useQuery(securityQuery);
  const others = data?.sessions.filter((s) => !s.current) ?? [];

  const revoke = useMutation({
    mutationFn: (id: string) => api(`/api/security/sessions/${id}`, { method: 'DELETE' }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['security'] }),
    onError: reportError,
  });
  const revokeOthers = useMutation({
    mutationFn: () => api('/api/security/sessions/revoke-others', { method: 'POST' }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['security'] });
      toast.success('Signed out of all other devices');
    },
    onError: reportError,
  });

  return (
    <Section
      title="Signed-in devices"
      description="Sessions stay signed in for 30 days after last use."
      action={
        others.length > 0 && (
          <Button size="sm" variant="outline" onClick={() => revokeOthers.mutate()}>
            Sign out other devices
          </Button>
        )
      }
    >
      {data?.sessions.map((s) => {
        const { os, browser } = describeUserAgent(s.userAgent);
        const Icon = /iPhone|Android/.test(os) ? Smartphone : Monitor;
        return (
          <Row key={s.id}>
            <Icon size={16} className="text-mist" />
            <div className="min-w-0 flex-1">
              <p className="truncate">
                {[browser, os].filter(Boolean).join(' on ') || 'Unknown device'}
                {s.current && <span className="ml-2 text-xs text-brass">This device</span>}
              </p>
              <p className="text-xs text-mist">
                {s.current ? 'Active now' : `Last active ${timeAgo(s.lastSeenAt)}`}
                {s.ip ? `, ${s.ip}` : ''}
              </p>
            </div>
            {!s.current && (
              <Button size="sm" variant="ghost" onClick={() => revoke.mutate(s.id)}>
                Sign out
              </Button>
            )}
          </Row>
        );
      })}
    </Section>
  );
}

function RecoverySection() {
  const queryClient = useQueryClient();
  const reauth = useReauth();
  const { data } = useQuery(securityQuery);
  const [codes, setCodes] = useState<string[] | null>(null);

  const regenerate = useMutation({
    mutationFn: () =>
      reauth(() =>
        api<{ recoveryCodes: string[] }>('/api/security/recovery-codes', { method: 'POST' }),
      ),
    onSuccess: async (res) => {
      setCodes(res.recoveryCodes);
      await queryClient.invalidateQueries({ queryKey: ['security'] });
    },
    onError: reportError,
  });

  const remaining = data?.recoveryCodesRemaining;
  return (
    <Section
      title="Recovery codes"
      description={
        remaining === undefined
          ? undefined
          : `${remaining} of 10 unused. Each one signs you in once if you lose your authenticator.`
      }
      action={
        <Button size="sm" variant="outline" onClick={() => regenerate.mutate()}>
          Generate new codes
        </Button>
      }
    >
      {remaining !== undefined && remaining <= 3 && !codes && (
        <p className="py-2 text-sm text-brass">
          You’re running low. Generate a new set to stay covered.
        </p>
      )}
      <Dialog open={!!codes} onOpenChange={(o) => !o && setCodes(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>New recovery codes</DialogTitle>
            <DialogDescription>
              Your old codes no longer work. Save these now; they won’t be shown again.
            </DialogDescription>
          </DialogHeader>
          {codes && <RecoveryCodes codes={codes} />}
          <DialogFooter>
            <Button onClick={() => setCodes(null)}>I’ve saved them</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Section>
  );
}

function PasswordSection() {
  const reauth = useReauth();
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);

  const change = useMutation({
    mutationFn: (pw: string) =>
      reauth(() => api('/api/security/password', { method: 'POST', body: { password: pw } })),
    onSuccess: () => {
      setPassword('');
      setConfirm('');
      toast.success('Password changed');
    },
    onError: (err) => {
      if (!(err instanceof ReauthCancelled)) setError(errorMessage(err));
    },
  });

  function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (password.length < 12) return setError('Use at least 12 characters.');
    if (password !== confirm) return setError('The passwords don’t match.');
    change.mutate(password);
  }

  return (
    <Section title="Password" description="Used together with your authenticator code.">
      <form onSubmit={submit} className="flex max-w-sm flex-col gap-3 pt-1">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="settings-new-password">New password</Label>
          <Input
            id="settings-new-password"
            type="password"
            autoComplete="new-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="settings-confirm-password">Confirm new password</Label>
          <Input
            id="settings-confirm-password"
            type="password"
            autoComplete="new-password"
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
          />
        </div>
        <div>
          <Button type="submit" size="sm" disabled={!password || !confirm || change.isPending}>
            Change password
          </Button>
        </div>
        {error && (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        )}
      </form>
    </Section>
  );
}

function SignOutSection() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [confirming, setConfirming] = useState(false);

  async function signOut() {
    await api('/auth/logout', { method: 'POST' }).catch(() => {});
    queryClient.clear();
    await navigate({ to: '/login', search: {} });
  }

  return (
    <Section
      title="Sign out"
      description="Sign out of Helm on this device."
      action={
        <Button size="sm" variant="outline" onClick={() => setConfirming(true)}>
          <LogOut />
          Sign out
        </Button>
      }
    >
      <Dialog open={confirming} onOpenChange={setConfirming}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Sign out of Helm?</DialogTitle>
            <DialogDescription>
              You’ll need your passkey or password to sign back in.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setConfirming(false)}>
              Cancel
            </Button>
            <Button onClick={signOut}>Sign out</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Section>
  );
}
