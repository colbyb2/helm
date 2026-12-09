import { useEffect, useRef, useState } from 'react';
import { Dialog as DialogPrimitive } from 'radix-ui';
import { CalendarDays, ChevronDown, Layers } from 'lucide-react';
import { toast } from 'sonner';
import { PRIORITY_LABELS, type Priority, type TicketStatus } from '@shared/constants';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  ColorDot,
  DueChip,
  PriorityIcon,
  StatusIcon,
  statusLabel,
} from '@/components/tickets/atoms';
import { PickerPopover } from '@/components/tickets/pickers';
import { useBootstrap, useProjects } from '@/lib/data';
import { peekTicket } from '@/lib/nav';
import { createTicket, topSortKeys } from '@/lib/ops';
import { setUi, useUi } from '@/lib/ui-store';

/**
 * C: type a title, press Enter, done. Optional fields sit right there.
 * Pasting several lines offers to create one ticket per line.
 */
export function QuickCreate() {
  const qc = useUi((s) => s.quickCreate);
  const close = () => setUi({ quickCreate: { open: false } });
  return (
    <DialogPrimitive.Root open={qc.open} onOpenChange={(o) => !o && close()}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/40 data-[state=open]:animate-in data-[state=open]:fade-in-0" />
        <DialogPrimitive.Content
          aria-describedby={undefined}
          className="fixed top-[14vh] left-1/2 z-50 w-[calc(100%-1.5rem)] max-w-xl -translate-x-1/2 rounded-xl bg-popover shadow-[var(--shadow-pop)] outline-none data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-[0.98]"
        >
          {qc.open && <Composer initial={qc} onClose={close} />}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

function Composer({
  initial,
  onClose,
}: {
  initial: { projectKey?: string; status?: TicketStatus; epicId?: string | null };
  onClose: () => void;
}) {
  const projects = useProjects();
  const b = useBootstrap();
  const [projectKey, setProjectKey] = useState(
    () => projects.find((p) => p.key === initial.projectKey)?.key ?? projects[0]?.key,
  );
  const project = projects.find((p) => p.key === projectKey);
  const [text, setText] = useState('');
  const [status, setStatus] = useState<TicketStatus>(initial.status ?? 'todo');
  const [priority, setPriority] = useState<Priority>(0);
  const [epicId, setEpicId] = useState<string | null>(initial.epicId ?? null);
  const [dueDate, setDueDate] = useState<string | null>(null);
  const [more, setMore] = useState(false);
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLTextAreaElement>(null);

  const epic = b?.epics.find((e) => e.id === epicId && e.projectId === project?.id);
  const lines = text
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  const many = lines.length > 1;

  // Epics belong to one project.
  useEffect(() => {
    if (epicId && !epic) setEpicId(null);
  }, [epicId, epic]);

  useEffect(() => {
    const el = input.current;
    if (el) {
      el.style.height = '0';
      el.style.height = `${Math.min(el.scrollHeight, 240)}px`;
    }
  }, [text]);

  if (!project)
    return (
      <div className="p-5">
        <DialogPrimitive.Title className="font-medium">
          Create a project first
        </DialogPrimitive.Title>
        <p className="mt-1 text-fog">Tickets live in projects.</p>
        <Button
          className="mt-4"
          onClick={() => {
            onClose();
            setUi({ newProject: true });
          }}
        >
          New project
        </Button>
      </div>
    );

  const target = {
    key: '',
    projectId: project.id,
    status,
    priority,
    epicId,
    dueDate,
  };

  async function submit() {
    if (!lines.length || busy || !project) return;
    setBusy(true);
    // Several lines: number them in order, and keep that order at the top of the column.
    const sortKeys = lines.length > 1 ? await topSortKeys(project.key, status, lines.length) : [];
    const created = [];
    for (const [i, title] of lines.entries()) {
      const t = await createTicket(project.key, {
        title,
        status,
        priority,
        epicId,
        dueDate,
        sortKey: sortKeys[i],
      });
      if (!t) break;
      created.push(t);
    }
    setBusy(false);
    if (!created.length) return;
    const first = created[0]!;
    toast(created.length === 1 ? `Created ${first.key}` : `Created ${created.length} tickets`, {
      description: created.length === 1 ? first.title : created.map((t) => t.key).join(', '),
      action:
        created.length === 1 ? { label: 'Open', onClick: () => peekTicket(first.key) } : undefined,
    });
    if (more) {
      setText('');
      input.current?.focus();
    } else onClose();
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <div className="flex items-center gap-2 px-4 pt-3">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              className="inline-flex h-6 items-center gap-1.5 rounded-md bg-deck px-2 text-xs text-fog hover:text-chart"
            >
              <ColorDot color={project.color} />
              {project.key}
              <ChevronDown size={12} />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent>
            {projects.map((p) => (
              <DropdownMenuItem key={p.id} onSelect={() => setProjectKey(p.key)}>
                <ColorDot color={p.color} /> {p.name}
                <span className="ml-auto font-mono text-xs text-mist">{p.key}</span>
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
        <DialogPrimitive.Title className="text-xs text-mist">New ticket</DialogPrimitive.Title>
      </div>
      <textarea
        ref={input}
        autoFocus
        rows={1}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            void submit();
          }
        }}
        placeholder="Ticket title"
        aria-label="Ticket title"
        className="block w-full resize-none bg-transparent px-4 pt-2 pb-1 text-lg font-medium outline-none placeholder:text-mist"
      />
      {many && (
        <p className="px-4 text-xs text-brass">
          {lines.length} lines: one ticket will be created per line.
        </p>
      )}
      <div className="flex flex-wrap items-center gap-1.5 px-4 pt-2 pb-3">
        <PickerPopover
          kind="status"
          targets={[target]}
          onPick={(v) => setStatus(v as TicketStatus)}
        >
          <Pill>
            <StatusIcon status={status} /> {statusLabel(status)}
          </Pill>
        </PickerPopover>
        <PickerPopover
          kind="priority"
          targets={[target]}
          onPick={(v) => setPriority(Number(v) as Priority)}
        >
          <Pill>
            <PriorityIcon priority={priority} /> {priority ? PRIORITY_LABELS[priority] : 'Priority'}
          </Pill>
        </PickerPopover>
        <PickerPopover kind="epic" targets={[target]} onPick={(v) => setEpicId(v || null)}>
          <Pill>
            {epic ? <ColorDot color={epic.color} /> : <Layers className="size-3.5 text-mist" />}
            <span className="max-w-36 truncate">{epic ? epic.title : 'Epic'}</span>
          </Pill>
        </PickerPopover>
        <PickerPopover kind="due" targets={[target]} onPick={(v) => setDueDate(v || null)}>
          <Pill>
            {dueDate ? (
              <DueChip date={dueDate} className="-mx-1.5 bg-transparent" />
            ) : (
              <>
                <CalendarDays className="size-3.5 text-mist" /> Due
              </>
            )}
          </Pill>
        </PickerPopover>
      </div>
      <footer className="flex items-center gap-3 border-t border-rigging px-4 py-2.5">
        <label className="flex items-center gap-2 text-xs text-fog select-none">
          <input
            type="checkbox"
            checked={more}
            onChange={(e) => setMore(e.target.checked)}
            className="size-3.5 accent-[var(--brass)]"
          />
          Create more
        </label>
        <span className="ml-auto hidden text-xs text-mist sm:inline">↵ create · ⇧↵ new line</span>
        <Button type="submit" size="sm" disabled={!lines.length || busy}>
          {many ? `Create ${lines.length} tickets` : 'Create ticket'}
        </Button>
      </footer>
    </form>
  );
}

function Pill({ children, ...props }: React.ComponentProps<'button'>) {
  return (
    <button
      type="button"
      {...props}
      className="inline-flex h-7 items-center gap-1.5 rounded-md border border-rigging px-2 text-xs text-fog hover:border-rigging-strong hover:text-chart"
    >
      {children}
    </button>
  );
}
