import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { createFileRoute, useNavigate } from '@tanstack/react-router';
import {
  ArchiveRestore,
  FileText,
  KeyRound,
  LogOut,
  MessageSquare,
  Monitor,
  Moon,
  RotateCcw,
  Smartphone,
  Sun,
  Ticket,
  Trash2,
} from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { toast } from 'sonner';
import { ReauthCancelled, useReauth } from '@/components/auth/ReauthProvider';
import { ApiTokensSection } from '@/components/settings/ApiTokensSection';
import { reportError, Row, Section } from '@/components/settings/Section';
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
import type { SecurityOverview } from '@shared/schemas/auth';
import { TRASH_RETENTION_DAYS } from '@shared/constants';
import { ColorDot } from '@/components/tickets/atoms';
import { trashQuery, useBootstrap } from '@/lib/data';
import { goTo, peekTicket } from '@/lib/nav';
import { deleteProject, restoreTicket, updateProject } from '@/lib/ops';

export const Route = createFileRoute('/_app/settings')({
  component: SettingsPage,
});

const securityQuery = {
  queryKey: ['security'],
  queryFn: () => api<SecurityOverview>('/api/security'),
};

function SettingsPage() {
  return (
    <>
      <PageHeader title="Settings" />
      <div className="mx-auto flex max-w-2xl flex-col gap-10 px-5 py-8">
        <AppearanceSection />
        <ApiTokensSection />
        <ArchivedProjectsSection />
        <TrashSection />
        <PasskeysSection />
        <SessionsSection />
        <RecoverySection />
        <PasswordSection />
        <SignOutSection />
      </div>
    </>
  );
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

function ArchivedProjectsSection() {
  const b = useBootstrap();
  const archived = b?.projects.filter((p) => p.archivedAt) ?? [];
  const reauth = useReauth();
  const [deleting, setDeleting] = useState<string | null>(null);
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  if (!archived.length) return null;

  async function confirmDelete(e: FormEvent) {
    e.preventDefault();
    if (!deleting) return;
    setBusy(true);
    try {
      await reauth(() => deleteProject(deleting, typed));
      toast(`Deleted ${deleting} permanently`);
      setDeleting(null);
      setTyped('');
    } catch (err) {
      reportError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Section
      id="archived-projects"
      title="Archived projects"
      description="Hidden from the sidebar and Focus. Unarchive any time."
    >
      {archived.map((p) => (
        <Row key={p.id}>
          <ColorDot color={p.color} />
          <span className="min-w-0 flex-1 truncate">
            {p.name} <span className="font-mono text-xs text-mist">{p.key}</span>
          </span>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => void updateProject(p.key, { archived: false })}
          >
            <ArchiveRestore /> Unarchive
          </Button>
          <Button
            variant="ghost"
            size="sm"
            className="text-danger hover:text-danger"
            onClick={() => setDeleting(p.key)}
          >
            Delete…
          </Button>
        </Row>
      ))}
      <Dialog
        open={deleting !== null}
        onOpenChange={(o) => !o && (setDeleting(null), setTyped(''))}
      >
        <DialogContent className="sm:max-w-md">
          <form onSubmit={confirmDelete} className="grid gap-4">
            <DialogHeader>
              <DialogTitle>Delete {deleting} permanently?</DialogTitle>
              <DialogDescription>
                Every ticket, comment, epic and attachment in this project is removed for good. This
                can’t be undone and skips the Trash.
              </DialogDescription>
            </DialogHeader>
            <div className="grid gap-1.5">
              <Label htmlFor="confirm-key">
                Type <span className="font-mono">{deleting}</span> to confirm
              </Label>
              <Input
                id="confirm-key"
                autoFocus
                value={typed}
                onChange={(e) => setTyped(e.target.value)}
                className="font-mono uppercase"
                autoComplete="off"
              />
            </div>
            <DialogFooter>
              <Button type="button" variant="ghost" onClick={() => setDeleting(null)}>
                Cancel
              </Button>
              <Button
                type="submit"
                variant="destructive"
                disabled={busy || typed.trim().toUpperCase() !== deleting}
              >
                Delete project
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </Section>
  );
}

function TrashSection() {
  const qc = useQueryClient();
  const { data: items = [] } = useQuery(trashQuery);
  const reauth = useReauth();
  const restoreComment = useMutation({
    mutationFn: (id: string) => api(`/api/trash/comment/${id}/restore`, { method: 'POST' }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['trash'] });
      void qc.invalidateQueries({ queryKey: ['ticket'] });
      toast('Comment restored');
    },
    onError: reportError,
  });
  const restoreDocument = useMutation({
    mutationFn: (item: { id: string; projectKey: string }) =>
      api(`/api/trash/document/${item.id}/restore`, { method: 'POST' }).then(() => item),
    onSuccess: (item) => {
      void qc.invalidateQueries({ queryKey: ['trash'] });
      void qc.invalidateQueries({ queryKey: ['docs'] });
      toast('Doc restored', {
        action: {
          label: 'Open',
          onClick: () => goTo('/p/$key/docs/$docId', { key: item.projectKey, docId: item.id }),
        },
      });
    },
    onError: reportError,
  });
  const empty = useMutation({
    mutationFn: () => reauth(() => api('/api/trash', { method: 'DELETE' })),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['trash'] });
      toast('Trash emptied');
    },
    onError: reportError,
  });

  return (
    <Section
      title="Trash"
      description={`Deleted tickets, comments and docs are kept for ${TRASH_RETENTION_DAYS} days, then removed.`}
      action={
        items.length > 0 && (
          <Button
            variant="ghost"
            size="sm"
            className="text-danger hover:text-danger"
            disabled={empty.isPending}
            onClick={() => empty.mutate()}
          >
            Empty trash
          </Button>
        )
      }
    >
      {items.length === 0 ? (
        <p className="text-sm text-mist">Nothing in the trash.</p>
      ) : (
        items.map((item) => (
          <Row key={`${item.kind}:${item.id}`}>
            {item.kind === 'ticket' ? (
              <Ticket size={15} className="shrink-0 text-mist" />
            ) : item.kind === 'comment' ? (
              <MessageSquare size={15} className="shrink-0 text-mist" />
            ) : (
              <FileText size={15} className="shrink-0 text-mist" />
            )}
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm">
                <span className="font-mono text-xs text-mist">
                  {item.kind === 'document' ? item.projectKey : item.ticketKey}
                </span>{' '}
                {item.title}
              </p>
              <p className="text-xs text-mist">
                {item.kind === 'comment'
                  ? 'Comment · '
                  : item.kind === 'document'
                    ? `${item.documentKind === 'doc' ? 'Doc' : 'File'} · `
                    : ''}
                deleted {timeAgo(item.deletedAt)}
              </p>
            </div>
            <Button
              variant="ghost"
              size="sm"
              onClick={async () => {
                if (item.kind === 'ticket') {
                  await restoreTicket(item.ticketKey);
                  peekTicket(item.ticketKey);
                } else if (item.kind === 'comment') restoreComment.mutate(item.id);
                else restoreDocument.mutate({ id: item.id, projectKey: item.projectKey });
              }}
            >
              <RotateCcw /> Restore
            </Button>
          </Row>
        ))
      )}
    </Section>
  );
}
