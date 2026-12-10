import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { cn } from 'cn';
import {
  Bot,
  CalendarDays,
  Copy,
  ExternalLink,
  FileText,
  FolderInput,
  GitCommitHorizontal,
  GitPullRequest,
  Link2,
  Maximize2,
  MoreHorizontal,
  Paperclip,
  Pencil,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { CLOSED_STATUSES, PRIORITY_LABELS } from '@shared/constants';
import type { ActivityItem, Comment, TicketDetail, TicketRelation } from '@shared/types';
import { MarkdownEditor, Markdown, preloadEditor } from '@/components/editor';
import { Button } from '@/components/ui/button';
import {
  Command,
  CommandEmpty,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/command';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { describeActivity } from '@/lib/activity';
import { isApiError } from '@/lib/api';
import { config } from '@/lib/config';
import {
  activityQuery,
  isAgent,
  searchQuery,
  ticketQuery,
  useActorName,
  useBootstrap,
  useEpic,
  useProjectById,
} from '@/lib/data';
import { shortDate, timeAgo } from '@/lib/format';
import { openTicketPage, peekTicket } from '@/lib/nav';
import * as ops from '@/lib/ops';
import { openPalette } from '@/lib/ui-store';
import {
  AgentBadge,
  ColorDot,
  DueChip,
  PriorityIcon,
  StatusIcon,
  TicketKey,
  statusLabel,
} from './atoms';
import { PickerPopover, type PickerKind } from './pickers';

/** A ticket, in the side peek panel or as a full page. */
export function TicketView({
  ticketKey,
  mode,
  onClose,
}: {
  ticketKey: string;
  mode: 'peek' | 'page';
  onClose?: () => void;
}) {
  const { data: t, error, isPending } = useQuery(ticketQuery(ticketKey));

  useEffect(preloadEditor, []);

  // A moved ticket answers to its old key; show the new one in the URL.
  useEffect(() => {
    if (t && t.key !== ticketKey.toUpperCase()) {
      if (mode === 'peek') peekTicket(t.key);
      else openTicketPage(t.key);
    }
  }, [t, ticketKey, mode]);

  if (error)
    return (
      <Shell mode={mode} onClose={onClose} header={<TicketKey k={ticketKey.toUpperCase()} />}>
        <div className="px-6 py-10">
          <p className="font-medium">
            {isApiError(error, 'not_found')
              ? 'This ticket doesn’t exist'
              : 'Couldn’t load this ticket'}
          </p>
          <p className="mt-1 text-fog">{error.message}</p>
        </div>
      </Shell>
    );
  if (isPending || !t)
    return (
      <Shell mode={mode} onClose={onClose} header={<TicketKey k={ticketKey.toUpperCase()} />} />
    );

  return (
    <Shell
      mode={mode}
      onClose={onClose}
      header={<Header t={t} mode={mode} onClose={onClose} />}
      onDropFiles={(files) => void uploadAll(t.key, files)}
    >
      <div
        className={cn(mode === 'page' && 'lg:grid lg:grid-cols-[minmax(0,1fr)_16rem] lg:gap-10')}
      >
        <div className="min-w-0">
          <TitleField t={t} />
          {mode === 'peek' && <PropertyRow t={t} />}
          <Description t={t} />
          <Attachments t={t} />
          <Relations t={t} />
          <Links t={t} />
          <Timeline t={t} />
        </div>
        {mode === 'page' && (
          <aside className="mt-6 hidden lg:block">
            <PropertySidebar t={t} />
          </aside>
        )}
      </div>
      {mode === 'page' && (
        <div className="lg:hidden">
          <PropertyRow t={t} />
        </div>
      )}
    </Shell>
  );
}

function Shell({
  mode,
  header,
  children,
  onClose,
  onDropFiles,
}: {
  mode: 'peek' | 'page';
  header: ReactNode;
  children?: ReactNode;
  onClose?: () => void;
  /** Files dropped anywhere on the ticket (outside an editor) become attachments. */
  onDropFiles?: (files: File[]) => void;
}) {
  const [dragging, setDragging] = useState(false);
  const hasFiles = (e: React.DragEvent) => e.dataTransfer.types.includes('Files');
  return (
    <div
      className="relative flex h-full min-h-0 flex-col"
      onDragOver={(e) => {
        if (!onDropFiles || !hasFiles(e)) return;
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) setDragging(false);
      }}
      onDrop={(e) => {
        setDragging(false);
        // Editors handle their own drops (images go inline there).
        if (!onDropFiles || e.defaultPrevented || !hasFiles(e)) return;
        e.preventDefault();
        onDropFiles(Array.from(e.dataTransfer.files));
      }}
    >
      {dragging && (
        <div className="pointer-events-none absolute inset-2 z-20 grid place-items-center rounded-lg border-2 border-dashed border-brass/60 bg-ink/70 text-sm text-brass">
          Drop to attach
        </div>
      )}
      <div className="flex h-12 shrink-0 items-center gap-2 border-b border-rigging px-4">
        {header}
        {mode === 'peek' && !children && onClose && <CloseButton onClose={onClose} />}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className={cn('px-5 pt-5 pb-16', mode === 'page' && 'mx-auto max-w-5xl md:px-8')}>
          {children}
        </div>
      </div>
    </div>
  );
}

function CloseButton({ onClose }: { onClose: () => void }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          variant="ghost"
          size="icon-sm"
          onClick={onClose}
          aria-label="Close"
          className="ml-1 text-fog"
        >
          <X />
        </Button>
      </TooltipTrigger>
      <TooltipContent>Close · Esc</TooltipContent>
    </Tooltip>
  );
}

function Header({
  t,
  mode,
  onClose,
}: {
  t: TicketDetail;
  mode: 'peek' | 'page';
  onClose?: () => void;
}) {
  const project = useProjectById(t.projectId);
  const link = `${location.origin}${config.basePath}/t/${t.key}`;
  return (
    <>
      <nav className="flex min-w-0 items-center gap-1.5 text-sm" aria-label="Breadcrumb">
        {project && (
          <Link
            to="/p/$key"
            params={{ key: project.key }}
            className="flex min-w-0 items-center gap-1.5 text-fog hover:text-chart"
          >
            <ColorDot color={project.color} />
            <span className="truncate">{project.name}</span>
          </Link>
        )}
        <span className="text-mist">/</span>
        <TicketKey k={t.key} className="text-sm text-fog" />
      </nav>
      <div className="ml-auto flex items-center gap-0.5">
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="ghost"
              size="icon-sm"
              className="text-fog"
              aria-label="Copy link"
              onClick={() =>
                void navigator.clipboard.writeText(link).then(() => toast('Link copied'))
              }
            >
              <Link2 />
            </Button>
          </TooltipTrigger>
          <TooltipContent>Copy link</TooltipContent>
        </Tooltip>
        {mode === 'peek' && (
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon-sm"
                className="text-fog"
                aria-label="Open full page"
                onClick={() => openTicketPage(t.key)}
              >
                <Maximize2 />
              </Button>
            </TooltipTrigger>
            <TooltipContent>Open full page</TooltipContent>
          </Tooltip>
        )}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon-sm" className="text-fog" aria-label="More actions">
              <MoreHorizontal />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem
              onSelect={() =>
                void navigator.clipboard.writeText(t.key).then(() => toast(`Copied ${t.key}`))
              }
            >
              <Copy /> Copy key
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => openPalette('move', [t.key])}>
              <FolderInput /> Move to project…
              <DropdownMenuShortcut>M</DropdownMenuShortcut>
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              variant="destructive"
              onSelect={() => {
                onClose?.();
                void ops.deleteTicket(t);
              }}
            >
              <Trash2 /> Delete
              <DropdownMenuShortcut>⌫</DropdownMenuShortcut>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        {mode === 'peek' && onClose && <CloseButton onClose={onClose} />}
      </div>
    </>
  );
}

function TitleField({ t }: { t: TicketDetail }) {
  const [value, setValue] = useState(t.title);
  const ref = useRef<HTMLTextAreaElement>(null);
  const editing = useRef(false);
  useEffect(() => {
    if (!editing.current) setValue(t.title);
  }, [t.title]);
  // Auto-grow.
  useEffect(() => {
    const el = ref.current;
    if (el) {
      el.style.height = '0';
      el.style.height = `${el.scrollHeight}px`;
    }
  }, [value]);

  const save = () => {
    editing.current = false;
    const title = value.trim();
    if (!title) return setValue(t.title);
    if (title !== t.title) void ops.updateTicket(t, { title });
  };

  return (
    <textarea
      ref={ref}
      value={value}
      rows={1}
      aria-label="Title"
      onFocus={() => (editing.current = true)}
      onChange={(e) => setValue(e.target.value.replace(/\n/g, ' '))}
      onBlur={save}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          e.currentTarget.blur();
        } else if (e.key === 'Escape') {
          setValue(t.title);
          editing.current = false;
          requestAnimationFrame(() => ref.current?.blur());
        }
      }}
      className="w-full resize-none overflow-hidden bg-transparent text-xl leading-snug font-medium tracking-tight outline-none placeholder:text-mist"
    />
  );
}

// ── Properties ────────────────────────────────────────────────────────────

function PropertyButton({
  kind,
  t,
  children,
  shortcut,
  className,
}: {
  kind: PickerKind;
  t: TicketDetail;
  children: ReactNode;
  shortcut: string;
  className?: string;
}) {
  return (
    <PickerPopover kind={kind} targets={[t]}>
      <button
        type="button"
        title={`${kind[0]!.toUpperCase()}${kind.slice(1)} · ${shortcut}`}
        className={cn(
          'inline-flex h-7 max-w-full items-center gap-1.5 rounded-md border border-rigging px-2 text-sm hover:border-rigging-strong hover:bg-deck',
          className,
        )}
      >
        {children}
      </button>
    </PickerPopover>
  );
}

function useProps(t: TicketDetail) {
  const epic = useEpic(t.epicId);
  const actorName = useActorName();
  const agent = t.claimedByTokenId ? actorName(`token:${t.claimedByTokenId}`) : null;
  const closed = CLOSED_STATUSES.includes(t.status);
  return {
    status: (
      <>
        <StatusIcon status={t.status} /> {statusLabel(t.status)}
      </>
    ),
    priority: (
      <>
        <PriorityIcon priority={t.priority} />
        <span className={cn(t.priority === 0 && 'text-fog')}>{PRIORITY_LABELS[t.priority]}</span>
      </>
    ),
    epic: epic ? (
      <>
        <ColorDot color={epic.color} /> <span className="truncate">{epic.title}</span>
      </>
    ) : (
      <span className="text-fog">No epic</span>
    ),
    due: t.dueDate ? (
      <DueChip date={t.dueDate} closed={closed} className="-mx-1.5 bg-transparent" />
    ) : (
      <>
        <CalendarDays className="size-3.5 text-mist" /> <span className="text-fog">Due date</span>
      </>
    ),
    agent,
  };
}

function PropertyRow({ t }: { t: TicketDetail }) {
  const p = useProps(t);
  return (
    <div className="mt-3 flex flex-wrap items-center gap-1.5">
      <PropertyButton kind="status" t={t} shortcut="S">
        {p.status}
      </PropertyButton>
      <PropertyButton kind="priority" t={t} shortcut="P">
        {p.priority}
      </PropertyButton>
      <PropertyButton kind="epic" t={t} shortcut="E" className="max-w-48">
        {p.epic}
      </PropertyButton>
      <PropertyButton kind="due" t={t} shortcut="D">
        {p.due}
      </PropertyButton>
      {p.agent && <AgentBadge name={p.agent} />}
    </div>
  );
}

function PropertySidebar({ t }: { t: TicketDetail }) {
  const p = useProps(t);
  const actorName = useActorName();
  const rows: [string, ReactNode][] = [
    [
      'Status',
      <PropertyButton key="s" kind="status" t={t} shortcut="S" className="border-transparent">
        {p.status}
      </PropertyButton>,
    ],
    [
      'Priority',
      <PropertyButton key="p" kind="priority" t={t} shortcut="P" className="border-transparent">
        {p.priority}
      </PropertyButton>,
    ],
    [
      'Epic',
      <PropertyButton key="e" kind="epic" t={t} shortcut="E" className="border-transparent">
        {p.epic}
      </PropertyButton>,
    ],
    [
      'Due',
      <PropertyButton key="d" kind="due" t={t} shortcut="D" className="border-transparent">
        {p.due}
      </PropertyButton>,
    ],
  ];
  return (
    <dl className="grid grid-cols-[5rem_minmax(0,1fr)] items-center gap-x-2 gap-y-1 text-sm">
      {rows.map(([label, value]) => (
        <div key={label} className="contents">
          <dt className="text-fog">{label}</dt>
          <dd className="-ml-2">{value}</dd>
        </div>
      ))}
      {p.agent && (
        <>
          <dt className="text-fog">Agent</dt>
          <dd>
            <AgentBadge name={p.agent} />
          </dd>
        </>
      )}
      <dt className="mt-3 text-fog">Created</dt>
      <dd className="mt-3 text-fog" title={new Date(t.createdAt).toLocaleString()}>
        {shortDate(t.createdAt)} by {actorName(t.createdBy)}
      </dd>
      {t.startedAt && (
        <>
          <dt className="text-fog">Started</dt>
          <dd className="text-fog">{shortDate(t.startedAt)}</dd>
        </>
      )}
      {t.completedAt && (
        <>
          <dt className="text-fog">Completed</dt>
          <dd className="text-fog">{shortDate(t.completedAt)}</dd>
        </>
      )}
      <dt className="text-fog">Updated</dt>
      <dd className="text-fog">{timeAgo(t.updatedAt)}</dd>
    </dl>
  );
}

// ── Description ───────────────────────────────────────────────────────────

/** Autosaves ~800ms after typing stops, and on blur. */
function Description({ t }: { t: TicketDetail }) {
  const pending = useRef<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const ref = useRef(t);
  ref.current = t;

  const flush = () => {
    clearTimeout(timer.current);
    const md = pending.current;
    pending.current = null;
    if (md !== null && md !== ref.current.descriptionMd)
      void ops.updateTicket(ref.current, { descriptionMd: md }, { quiet: true });
  };
  // Save on unmount (closing the panel mid-sentence).
  useEffect(() => flush, []);

  return (
    <div className="mt-4 min-h-24">
      <MarkdownEditor
        key={t.id}
        value={t.descriptionMd}
        label="Description"
        placeholder="Add a description… Type / for blocks, @ to link a ticket. Markdown works too."
        onUploadFiles={(files) => uploadAll(t.key, files)}
        onChange={(md) => {
          pending.current = md;
          clearTimeout(timer.current);
          timer.current = setTimeout(flush, 800);
        }}
        onBlur={flush}
      />
    </div>
  );
}

// ── Attachments ───────────────────────────────────────────────────────────

async function uploadAll(key: string, files: File[]) {
  const results = await Promise.all(files.map((f) => ops.uploadAttachment(key, f)));
  return results.filter((a) => a !== undefined);
}

function formatSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function Attachments({ t }: { t: TicketDetail }) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const pick = async (files: FileList | null) => {
    if (!files?.length) return;
    setBusy(true);
    await uploadAll(t.key, Array.from(files));
    setBusy(false);
    if (input.current) input.current.value = '';
  };
  return (
    <Section
      title="Attachments"
      action={
        <>
          <input
            ref={input}
            type="file"
            multiple
            hidden
            onChange={(e) => void pick(e.target.files)}
          />
          <Button
            variant="ghost"
            size="xs"
            className="text-mist"
            disabled={busy}
            onClick={() => input.current?.click()}
          >
            <Paperclip /> {busy ? 'Uploading…' : 'Upload'}
          </Button>
        </>
      }
    >
      {t.attachments.length > 0 && (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(9.5rem,1fr))] gap-2">
          {t.attachments.map((a) => {
            const href = ops.attachmentUrl(a.id);
            const image = /^image\/(png|jpeg|gif|webp)$/.test(a.mime);
            return (
              <div
                key={a.id}
                className="group relative overflow-hidden rounded-md border border-rigging bg-hull/60 hover:border-rigging-strong"
              >
                <a href={href} target="_blank" rel="noopener noreferrer" className="block">
                  {image ? (
                    <img
                      src={href}
                      alt={a.filename}
                      loading="lazy"
                      className="h-20 w-full object-cover"
                    />
                  ) : (
                    <div className="grid h-20 place-items-center text-mist">
                      <FileText size={22} />
                    </div>
                  )}
                  <div className="border-t border-rigging px-2 py-1.5">
                    <p className="truncate text-xs" title={a.filename}>
                      {a.filename}
                    </p>
                    <p className="text-[11px] text-mist">{formatSize(a.size)}</p>
                  </div>
                </a>
                <button
                  type="button"
                  aria-label={`Remove ${a.filename}`}
                  onClick={() => void ops.deleteAttachment(t.key, a.id)}
                  className="absolute top-1 right-1 grid size-6 place-items-center rounded bg-ink/80 text-mist opacity-0 group-hover:opacity-100 hover:text-chart focus-visible:opacity-100"
                >
                  <X size={13} />
                </button>
              </div>
            );
          })}
        </div>
      )}
    </Section>
  );
}

// ── Relations & links ─────────────────────────────────────────────────────

const RELATION_LABELS: Record<TicketRelation['type'], string> = {
  blocks: 'Blocks',
  blocked_by: 'Blocked by',
  relates: 'Related',
  duplicate_of: 'Duplicate of',
  duplicated_by: 'Duplicated by',
};

function Section({
  title,
  action,
  children,
}: {
  title: string;
  action?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <section className="mt-7">
      <header className="flex h-7 items-center gap-2">
        <h3 className="text-xs font-medium text-fog">{title}</h3>
        <div className="ml-auto">{action}</div>
      </header>
      {children}
    </section>
  );
}

function Relations({ t }: { t: TicketDetail }) {
  const groups = useMemo(() => {
    const g = new Map<TicketRelation['type'], TicketRelation[]>();
    for (const r of t.relations) g.set(r.type, [...(g.get(r.type) ?? []), r]);
    return [...g];
  }, [t.relations]);
  if (!t.relations.length) return <Section title="Relations" action={<AddRelation t={t} />} />;
  return (
    <Section title="Relations" action={<AddRelation t={t} />}>
      <div className="flex flex-col gap-2">
        {groups.map(([type, rels]) => (
          <div key={type}>
            <p
              className={cn('mb-0.5 text-xs', type === 'blocked_by' ? 'text-danger' : 'text-mist')}
            >
              {RELATION_LABELS[type]}
            </p>
            {rels.map((r) => (
              <div
                key={r.id}
                className="group flex h-8 items-center gap-2 rounded-md px-1 hover:bg-deck"
              >
                <StatusIcon status={r.ticket.status} />
                <button
                  type="button"
                  onClick={() => peekTicket(r.ticket.key)}
                  className="flex min-w-0 flex-1 items-center gap-2 text-left"
                >
                  <TicketKey k={r.ticket.key} />
                  <span
                    className={cn(
                      'truncate text-sm',
                      CLOSED_STATUSES.includes(r.ticket.status) &&
                        'text-fog line-through decoration-mist',
                    )}
                  >
                    {r.ticket.title}
                  </span>
                </button>
                <button
                  type="button"
                  aria-label={`Remove relation to ${r.ticket.key}`}
                  onClick={() => void ops.removeRelation(t.key, r.id, r.ticket.key)}
                  className="grid size-6 place-items-center rounded text-mist opacity-0 group-hover:opacity-100 hover:text-chart focus-visible:opacity-100"
                >
                  <X size={13} />
                </button>
              </div>
            ))}
          </div>
        ))}
      </div>
    </Section>
  );
}

const RELATION_CHOICES = [
  { type: 'blocked_by', label: 'Blocked by' },
  { type: 'blocks', label: 'Blocks' },
  { type: 'relates', label: 'Related to' },
  { type: 'duplicate', label: 'Duplicate of' },
] as const;

function AddRelation({ t }: { t: TicketDetail }) {
  const [open, setOpen] = useState(false);
  const [type, setType] = useState<(typeof RELATION_CHOICES)[number]['type']>('blocked_by');
  const [q, setQ] = useState('');
  const { data: results = [] } = useQuery(searchQuery(q));
  const candidates = results.filter(
    (r) => r.key !== t.key && !t.relations.some((x) => x.ticket.key === r.key),
  );

  return (
    <Popover
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (!o) setQ('');
      }}
    >
      <PopoverTrigger asChild>
        <Button variant="ghost" size="xs" className="text-mist">
          <Plus /> Add
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 p-0">
        <div className="flex gap-1 border-b border-rigging p-1.5">
          {RELATION_CHOICES.map((c) => (
            <button
              key={c.type}
              type="button"
              onClick={() => setType(c.type)}
              className={cn(
                'h-6 flex-1 rounded px-1 text-xs whitespace-nowrap',
                type === c.type ? 'bg-brass-wash text-brass' : 'text-fog hover:bg-deck',
              )}
            >
              {c.label}
            </button>
          ))}
        </div>
        <Command shouldFilter={false}>
          <CommandInput
            autoFocus
            value={q}
            onValueChange={setQ}
            placeholder="Search tickets by key or text…"
          />
          <CommandList>
            {q && <CommandEmpty>No tickets found.</CommandEmpty>}
            {candidates.map((r) => (
              <CommandItem
                key={r.key}
                value={r.key}
                onSelect={() => {
                  void ops.addRelation(t.key, { type, key: r.key });
                  setOpen(false);
                  setQ('');
                }}
              >
                <StatusIcon status={r.status} />
                <TicketKey k={r.key} />
                <span className="truncate">{r.title}</span>
              </CommandItem>
            ))}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

function Links({ t }: { t: TicketDetail }) {
  const [adding, setAdding] = useState(false);
  const [url, setUrl] = useState('');
  const submit = async () => {
    const value = url.trim();
    if (!value) return setAdding(false);
    const withScheme = /^https?:\/\//i.test(value) ? value : `https://${value}`;
    const ok = await ops.addLink(t.key, { url: withScheme });
    if (ok) {
      setUrl('');
      setAdding(false);
    }
  };
  return (
    <Section
      title="Links"
      action={
        <Button variant="ghost" size="xs" className="text-mist" onClick={() => setAdding(true)}>
          <Plus /> Add
        </Button>
      }
    >
      {t.links.map((l) => {
        const Icon =
          l.kind === 'github_pr'
            ? GitPullRequest
            : l.kind === 'github_commit'
              ? GitCommitHorizontal
              : ExternalLink;
        return (
          <div
            key={l.id}
            className="group flex h-8 items-center gap-2 rounded-md px-1 hover:bg-deck"
          >
            <Icon size={14} className="shrink-0 text-mist" />
            <a
              href={l.url}
              target="_blank"
              rel="noopener noreferrer nofollow"
              className="min-w-0 flex-1 truncate text-sm hover:text-brass"
            >
              {l.title || prettyUrl(l.url)}
            </a>
            {isAgent(l.createdBy) && (
              <Bot size={13} className="text-mist" aria-label="Added by an agent" />
            )}
            <button
              type="button"
              aria-label="Remove link"
              onClick={() => void ops.removeLink(t.key, l.id)}
              className="grid size-6 place-items-center rounded text-mist opacity-0 group-hover:opacity-100 hover:text-chart focus-visible:opacity-100"
            >
              <X size={13} />
            </button>
          </div>
        );
      })}
      {adding && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
          className="mt-1"
        >
          <input
            autoFocus
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            onBlur={() => !url && setAdding(false)}
            onKeyDown={(e) => e.key === 'Escape' && (setUrl(''), setAdding(false))}
            placeholder="Paste a URL (PRs and commits are recognized) and press Enter"
            className="h-8 w-full rounded-md border border-rigging-strong bg-deck px-2.5 text-[16px] outline-none placeholder:text-mist focus:border-brass/60 sm:text-sm"
          />
        </form>
      )}
    </Section>
  );
}

function prettyUrl(u: string) {
  try {
    const url = new URL(u);
    const gh = /^\/([^/]+\/[^/]+)\/(pull|commit)\/([^/]+)/.exec(url.pathname);
    if (url.hostname === 'github.com' && gh)
      return gh[2] === 'pull' ? `${gh[1]}#${gh[3]}` : `${gh[1]}@${gh[3]!.slice(0, 7)}`;
    return `${url.hostname}${url.pathname === '/' ? '' : url.pathname}`;
  } catch {
    return u;
  }
}

// ── Timeline: comments + activity ─────────────────────────────────────────

type Entry =
  | { kind: 'comment'; at: number; comment: Comment }
  | { kind: 'activity'; at: number; items: ActivityItem[] };

function Timeline({ t }: { t: TicketDetail }) {
  const { data } = useInfiniteQuery(activityQuery({ ticket: t.key }));
  const [showChanges, setShowChanges] = useState(false);
  const b = useBootstrap();
  const epicTitle = (id: string) => b?.epics.find((e) => e.id === id)?.title;

  const entries = useMemo(() => {
    const activity = (data?.pages.flatMap((p) => p.items) ?? []).filter(
      (a) => !a.action.startsWith('comment.') && a.ticketId === t.id,
    );
    const all: Entry[] = [
      ...t.comments.map((c) => ({ kind: 'comment' as const, at: c.createdAt, comment: c })),
      ...activity.map((a) => ({ kind: 'activity' as const, at: a.createdAt, items: [a] })),
    ].sort((a, b) => a.at - b.at);
    // Merge consecutive activity entries into one collapsible run.
    const merged: Entry[] = [];
    for (const e of all) {
      const prev = merged.at(-1);
      if (e.kind === 'activity' && prev?.kind === 'activity') prev.items.push(...e.items);
      else merged.push(e.kind === 'activity' ? { ...e, items: [...e.items] } : e);
    }
    return merged;
  }, [data, t.comments, t.id]);

  return (
    <Section
      title="Activity"
      action={
        <button
          type="button"
          onClick={() => setShowChanges((s) => !s)}
          className="text-xs text-mist hover:text-fog"
        >
          {showChanges ? 'Hide changes' : 'Show all changes'}
        </button>
      }
    >
      <ol className="mt-1 flex flex-col gap-3">
        {entries.map((e) =>
          e.kind === 'comment' ? (
            <li key={e.comment.id}>
              <CommentItem t={t} c={e.comment} />
            </li>
          ) : (
            <li key={e.items[0]!.id}>
              <ActivityRun items={e.items} expanded={showChanges} epicTitle={epicTitle} />
            </li>
          ),
        )}
      </ol>
      <CommentComposer t={t} />
    </Section>
  );
}

function ActivityRun({
  items,
  expanded,
  epicTitle,
}: {
  items: ActivityItem[];
  expanded: boolean;
  epicTitle: (id: string) => string | undefined;
}) {
  const [open, setOpen] = useState(false);
  const actorName = useActorName();
  const show = expanded || open || items.length <= 2 ? items : items.slice(-1);
  return (
    <div className="flex flex-col gap-1 pl-1">
      {show.length < items.length && (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="w-fit text-xs text-mist hover:text-fog"
        >
          {items.length - show.length} earlier changes
        </button>
      )}
      {show.map((a) => (
        <p key={a.id} className="flex items-start gap-2 text-xs leading-5 text-fog">
          <span className="mt-2 size-1 shrink-0 rounded-full bg-rigging-strong" />
          <span>
            <span className={cn('text-chart', isAgent(a.actor) && 'text-brass')}>
              {actorName(a.actor)}
            </span>{' '}
            {describeActivity(a, epicTitle).join(', ')}
            <span className="text-mist" title={new Date(a.createdAt).toLocaleString()}>
              {' '}
              · {timeAgo(a.createdAt)}
            </span>
          </span>
        </p>
      ))}
    </div>
  );
}

function CommentItem({ t, c }: { t: TicketDetail; c: Comment }) {
  const actorName = useActorName();
  const [editing, setEditing] = useState(false);
  const draft = useRef(c.bodyMd);
  const agent = isAgent(c.author);
  const save = async () => {
    const body = draft.current.trim();
    if (body && body !== c.bodyMd) await ops.updateComment(t.key, c.id, body);
    setEditing(false);
  };
  return (
    <article
      className={cn(
        'group rounded-lg border border-rigging bg-hull/60 px-3.5 py-2.5',
        c.kind === 'progress' && agent && 'border-l-2 border-l-brass/60',
      )}
      style={
        c.kind === 'completion'
          ? { borderColor: 'color-mix(in srgb, var(--status-done) 45%, transparent)' }
          : undefined
      }
    >
      <header className="flex h-6 items-center gap-2 text-xs">
        {agent && <Bot size={13} className="text-brass" />}
        <span className={cn('font-medium', agent ? 'text-brass' : 'text-chart')}>
          {actorName(c.author)}
        </span>
        {c.kind !== 'comment' && (
          <span className="text-mist">
            {c.kind === 'completion' ? 'completion summary' : 'progress'}
          </span>
        )}
        <span className="text-mist" title={new Date(c.createdAt).toLocaleString()}>
          {timeAgo(c.createdAt)}
          {c.updatedAt - c.createdAt > 60_000 && ' · edited'}
        </span>
        <span className="ml-auto flex gap-0.5 opacity-0 group-hover:opacity-100 focus-within:opacity-100">
          <button
            type="button"
            aria-label="Edit comment"
            onClick={() => setEditing(true)}
            className="grid size-6 place-items-center rounded text-mist hover:bg-deck hover:text-chart"
          >
            <Pencil size={12} />
          </button>
          <button
            type="button"
            aria-label="Delete comment"
            onClick={() => void ops.deleteComment(t.key, c.id)}
            className="grid size-6 place-items-center rounded text-mist hover:bg-deck hover:text-danger"
          >
            <Trash2 size={12} />
          </button>
        </span>
      </header>
      {editing ? (
        <div className="mt-1">
          <MarkdownEditor
            value={c.bodyMd}
            autoFocus
            onChange={(md) => (draft.current = md)}
            onSubmit={() => void save()}
          />
          <div className="mt-2 flex justify-end gap-1.5">
            <Button variant="ghost" size="sm" onClick={() => setEditing(false)}>
              Cancel
            </Button>
            <Button size="sm" onClick={() => void save()}>
              Save
            </Button>
          </div>
        </div>
      ) : (
        <Markdown value={c.bodyMd} className="mt-0.5" />
      )}
    </article>
  );
}

function CommentComposer({ t }: { t: TicketDetail }) {
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  // Remount the editor to clear it after sending.
  const [round, setRound] = useState(0);
  const submit = async () => {
    const md = body.trim();
    if (!md || busy) return;
    setBusy(true);
    const ok = await ops.addComment(t.key, { bodyMd: md });
    setBusy(false);
    if (ok) {
      setBody('');
      setRound((r) => r + 1);
    }
  };
  return (
    <div className="mt-4 rounded-lg border border-rigging bg-hull/40 px-3.5 py-2.5 focus-within:border-rigging-strong">
      <MarkdownEditor
        key={round}
        value=""
        label="Comment"
        placeholder="Leave a comment… (@ links a ticket)"
        onChange={setBody}
        onSubmit={() => void submit()}
        onUploadFiles={(files) => uploadAll(t.key, files)}
      />
      <div className="mt-2 flex items-center justify-end gap-2">
        <span className="text-xs text-mist">⌘↵ to send</span>
        <Button size="sm" disabled={!body.trim() || busy} onClick={() => void submit()}>
          Comment
        </Button>
      </div>
    </div>
  );
}
