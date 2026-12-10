import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bot, Check, Copy, Plus } from 'lucide-react';
import { useState, type FormEvent, type ReactNode } from 'react';
import { toast } from 'sonner';
import { useReauth } from '@/components/auth/ReauthProvider';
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
import { api } from '@/lib/api';
import { url } from '@/lib/config';
import { useBootstrap } from '@/lib/data';
import { shortDate, timeAgo } from '@/lib/format';
import type { TokenScope } from '@shared/constants';
import type { CreateTokenInput } from '@shared/schemas/domain';
import type { ApiToken } from '@shared/types';
import { reportError, Row, Section } from './Section';

const tokensQuery = { queryKey: ['tokens'], queryFn: () => api<ApiToken[]>('/api/tokens') };

const SCOPES: { value: TokenScope; label: string; help: string }[] = [
  { value: 'read', label: 'Read only', help: 'Can look at everything, change nothing.' },
  {
    value: 'read-write',
    label: 'Read & write',
    help: 'Create and update tickets, comment, and work tickets. Can’t delete.',
  },
  {
    value: 'read-write-delete',
    label: 'Full access',
    help: 'Also delete tickets and attachments (to the Trash, restorable for 30 days).',
  },
];
const scopeLabel = (s: TokenScope) => SCOPES.find((x) => x.value === s)!.label;

const EXPIRY = [
  { value: null, label: 'Never' },
  { value: 30, label: '30 days' },
  { value: 90, label: '90 days' },
  { value: 365, label: '1 year' },
] as const;

/** The MCP endpoint as agents reach it. */
const mcpUrl = () => `${location.origin}${url('/mcp')}`;

export function ApiTokensSection() {
  const qc = useQueryClient();
  const { data: tokens = [] } = useQuery(tokensQuery);
  const [creating, setCreating] = useState(false);
  const [revoking, setRevoking] = useState<ApiToken | null>(null);
  const [showRevoked, setShowRevoked] = useState(false);

  const active = tokens.filter((t) => !t.revokedAt && !(t.expiresAt && t.expiresAt < Date.now()));
  const inactive = tokens.filter((t) => !active.includes(t));

  const revoke = useMutation({
    mutationFn: (id: string) => api(`/api/tokens/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['tokens'] });
      void qc.invalidateQueries({ queryKey: ['tickets'] }); // its claims were released
      toast(`Revoked “${revoking?.name}”`);
      setRevoking(null);
    },
    onError: reportError,
  });

  return (
    <Section
      id="api-tokens"
      title="API tokens"
      description={
        <>
          Let AI agents work in Helm over MCP at{' '}
          <code className="font-mono text-xs text-chart">{mcpUrl()}</code>. Each token acts under
          its own name.
        </>
      }
      action={
        <Button size="sm" variant="outline" onClick={() => setCreating(true)}>
          <Plus /> New token
        </Button>
      }
    >
      {active.length === 0 && (
        <p className="text-sm text-mist">No agents connected yet. Create a token to add one.</p>
      )}
      {active.map((t) => (
        <TokenRow key={t.id} token={t}>
          <Button
            variant="ghost"
            size="sm"
            className="text-danger hover:text-danger"
            onClick={() => setRevoking(t)}
          >
            Revoke
          </Button>
        </TokenRow>
      ))}
      {inactive.length > 0 && (
        <button
          type="button"
          onClick={() => setShowRevoked((v) => !v)}
          className="mt-2 text-xs text-mist hover:text-fog"
        >
          {showRevoked ? 'Hide' : 'Show'} {inactive.length} revoked or expired
        </button>
      )}
      {showRevoked && inactive.map((t) => <TokenRow key={t.id} token={t} />)}

      <CreateTokenDialog open={creating} onOpenChange={setCreating} />

      <Dialog open={!!revoking} onOpenChange={(o) => !o && setRevoking(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Revoke “{revoking?.name}”?</DialogTitle>
            <DialogDescription>
              It stops working immediately, and any tickets it’s working on are released. Its
              history stays.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setRevoking(null)}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              disabled={revoke.isPending}
              onClick={() => revoking && revoke.mutate(revoking.id)}
            >
              Revoke token
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Section>
  );
}

function TokenRow({ token: t, children }: { token: ApiToken; children?: ReactNode }) {
  const ended = t.revokedAt
    ? `revoked ${timeAgo(t.revokedAt)}`
    : t.expiresAt && t.expiresAt < Date.now()
      ? `expired ${shortDate(t.expiresAt)}`
      : null;
  const meta = [
    scopeLabel(t.scope),
    t.projectKeys ? t.projectKeys.join(', ') || 'no projects' : 'all projects',
    t.lastUsedAt
      ? `used ${timeAgo(t.lastUsedAt)}${t.lastUsedIp ? ` from ${t.lastUsedIp}` : ''}`
      : 'never used',
    ended ?? (t.expiresAt ? `expires ${shortDate(t.expiresAt)}` : null),
  ].filter(Boolean);
  return (
    <Row>
      <Bot size={16} className={ended ? 'shrink-0 text-mist' : 'shrink-0 text-brass'} />
      <div className="min-w-0 flex-1">
        <p className={ended ? 'truncate text-sm text-mist line-through' : 'truncate text-sm'}>
          {t.name} <span className="font-mono text-xs text-mist">{t.prefix}…</span>
        </p>
        <p className="truncate text-xs text-mist">{meta.join(' · ')}</p>
      </div>
      {children}
    </Row>
  );
}

function CreateTokenDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const qc = useQueryClient();
  const reauth = useReauth();
  const projects = useBootstrap()?.projects.filter((p) => !p.archivedAt) ?? [];
  const [name, setName] = useState('');
  const [scope, setScope] = useState<TokenScope>('read-write');
  const [limitTo, setLimitTo] = useState<string[] | null>(null);
  const [expiresInDays, setExpiresInDays] = useState<number | null>(null);
  const [created, setCreated] = useState<{ token: ApiToken; secret: string } | null>(null);

  const create = useMutation({
    mutationFn: (body: CreateTokenInput) =>
      reauth(() =>
        api<{ token: ApiToken; secret: string }>('/api/tokens', { method: 'POST', body }),
      ),
    onSuccess: (res) => {
      setCreated(res);
      void qc.invalidateQueries({ queryKey: ['tokens'] });
      void qc.invalidateQueries({ queryKey: ['bootstrap'] }); // its name labels activity
    },
    onError: reportError,
  });

  function close(next: boolean) {
    if (next) return;
    onOpenChange(false);
    // Reset after the close animation so the secret doesn't flash away.
    setTimeout(() => {
      setName('');
      setScope('read-write');
      setLimitTo(null);
      setExpiresInDays(null);
      setCreated(null);
    }, 200);
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    create.mutate({ name: name.trim(), scope, projectKeys: limitTo, expiresInDays });
  }

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="sm:max-w-lg">
        {created ? (
          <ConnectAgent
            name={created.token.name}
            secret={created.secret}
            onDone={() => close(false)}
          />
        ) : (
          <form onSubmit={submit} className="flex flex-col gap-5">
            <DialogHeader>
              <DialogTitle>New API token</DialogTitle>
              <DialogDescription>
                One token per agent, so you can see who did what and revoke one without the others.
              </DialogDescription>
            </DialogHeader>

            <div className="flex flex-col gap-1.5">
              <Label htmlFor="token-name">Name</Label>
              <Input
                id="token-name"
                autoFocus
                required
                maxLength={60}
                placeholder="Claude Code – laptop"
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
              <p className="text-xs text-mist">Shown on everything this agent does.</p>
            </div>

            <fieldset className="flex flex-col gap-1.5">
              <legend className="mb-1.5 text-sm font-medium">Access</legend>
              {SCOPES.map((s) => (
                <label
                  key={s.value}
                  className="flex cursor-pointer gap-2.5 rounded-md border border-rigging px-3 py-2 has-checked:border-brass has-checked:bg-brass-wash"
                >
                  <input
                    type="radio"
                    name="scope"
                    value={s.value}
                    checked={scope === s.value}
                    onChange={() => setScope(s.value)}
                    className="mt-0.5 accent-brass"
                  />
                  <span>
                    <span className="block text-sm">{s.label}</span>
                    <span className="block text-xs text-mist">{s.help}</span>
                  </span>
                </label>
              ))}
            </fieldset>

            <fieldset className="flex flex-col gap-1.5">
              <legend className="mb-1.5 text-sm font-medium">Projects</legend>
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  className="accent-brass"
                  checked={limitTo === null}
                  onChange={(e) => setLimitTo(e.target.checked ? null : [])}
                />
                All projects, including future ones
              </label>
              {limitTo !== null && (
                <div className="ml-6 grid grid-cols-2 gap-1.5">
                  {projects.map((p) => (
                    <label key={p.id} className="flex items-center gap-2 text-sm">
                      <input
                        type="checkbox"
                        className="accent-brass"
                        checked={limitTo.includes(p.key)}
                        onChange={(e) =>
                          setLimitTo(
                            e.target.checked
                              ? [...limitTo, p.key]
                              : limitTo.filter((k) => k !== p.key),
                          )
                        }
                      />
                      <span className="truncate">{p.name}</span>
                      <span className="font-mono text-xs text-mist">{p.key}</span>
                    </label>
                  ))}
                </div>
              )}
            </fieldset>

            <div className="flex flex-col gap-1.5">
              <Label htmlFor="token-expiry">Expires</Label>
              <div
                id="token-expiry"
                role="radiogroup"
                className="inline-flex w-fit rounded-md border border-rigging p-0.5"
              >
                {EXPIRY.map((x) => (
                  <button
                    key={x.label}
                    type="button"
                    role="radio"
                    aria-checked={expiresInDays === x.value}
                    onClick={() => setExpiresInDays(x.value)}
                    className="h-7 rounded px-3 text-sm text-fog aria-checked:bg-deck aria-checked:text-chart"
                  >
                    {x.label}
                  </button>
                ))}
              </div>
            </div>

            <DialogFooter>
              <Button type="button" variant="ghost" onClick={() => close(false)}>
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={!name.trim() || (limitTo !== null && !limitTo.length) || create.isPending}
              >
                Create token
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** Shown once after creating a token: the secret plus copy-paste setup per client. */
function ConnectAgent({
  name,
  secret,
  onDone,
}: {
  name: string;
  secret: string;
  onDone: () => void;
}) {
  const endpoint = mcpUrl();
  const clients = [
    {
      id: 'claude',
      label: 'Claude Code',
      hint: 'Run in a terminal. --scope user makes Helm available in every project.',
      text: `claude mcp add --scope user --transport http helm ${endpoint} \\\n  --header "Authorization: Bearer ${secret}"`,
    },
    {
      id: 'json',
      label: 'JSON config',
      hint: 'For T3 Code, Cursor and other MCP clients: add to their MCP servers config.',
      text: JSON.stringify(
        {
          mcpServers: {
            helm: { type: 'http', url: endpoint, headers: { Authorization: `Bearer ${secret}` } },
          },
        },
        null,
        2,
      ),
    },
    {
      id: 'raw',
      label: 'Token only',
      hint: `Endpoint: ${endpoint} (Streamable HTTP). Send the token as a Bearer header.`,
      text: secret,
    },
  ];
  const [tab, setTab] = useState(clients[0]!.id);
  const current = clients.find((c) => c.id === tab)!;

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <DialogHeader>
        <DialogTitle>Connect “{name}”</DialogTitle>
        <DialogDescription>
          Copy this now: the token won’t be shown again. If you lose it, revoke it and make a new
          one.
        </DialogDescription>
      </DialogHeader>
      <div role="tablist" className="inline-flex w-fit rounded-md border border-rigging p-0.5">
        {clients.map((c) => (
          <button
            key={c.id}
            type="button"
            role="tab"
            aria-selected={tab === c.id}
            onClick={() => setTab(c.id)}
            className="h-7 rounded px-3 text-sm text-fog aria-selected:bg-deck aria-selected:text-chart"
          >
            {c.label}
          </button>
        ))}
      </div>
      <div className="min-w-0">
        <pre
          aria-label={`${current.label} setup`}
          className="max-h-60 overflow-auto rounded-lg border border-rigging bg-hull px-3 py-2.5 font-mono text-xs leading-relaxed whitespace-pre-wrap break-all text-chart select-all"
        >
          {current.text}
        </pre>
        <div className="mt-2 flex items-start justify-between gap-3">
          <p className="text-xs text-mist">{current.hint}</p>
          <CopyButton text={current.text} />
        </div>
      </div>
      <DialogFooter>
        <Button onClick={onDone}>Done</Button>
      </DialogFooter>
    </div>
  );
}

function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setCopied(true);
          setTimeout(() => setCopied(false), 2000);
        } catch {
          toast.error('Couldn’t copy; select the text instead.');
        }
      }}
    >
      {copied ? <Check /> : <Copy />}
      {copied ? 'Copied' : 'Copy'}
    </Button>
  );
}
