import { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Dialog as DialogPrimitive } from 'radix-ui';
import { cn } from 'cn';
import { ArrowRight } from 'lucide-react';
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandShortcut,
} from '@/components/ui/command';
import { DocIcon } from '@/components/docs/DocIcon';
import { ColorDot, StatusIcon, TicketKey } from '@/components/tickets/atoms';
import { OptionList, PICKER_TITLES, type PickerKind } from '@/components/tickets/pickers';
import { COMMANDS, commandContext, commandTitle, type CommandContext } from '@/lib/commands';
import { searchQuery, useBootstrap } from '@/lib/data';
import { docSearchQuery, openDoc } from '@/lib/docs';
import { goTo, peekTicket } from '@/lib/nav';
import { cachedTicket } from '@/lib/ops';
import { closePalette, openPalette, useUi } from '@/lib/ui-store';

const TICKET_KEY = /^[a-z][a-z0-9]{1,4}-\d+$/i;

function matches(text: string, query: string) {
  const hay = text.toLowerCase();
  return query
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every((w) => hay.includes(w));
}

/** ⌘K: jump anywhere, run any command, or pick a value for a ticket. */
export function CommandPalette() {
  const { open, mode, keys } = useUi((s) => s.palette);
  return (
    <DialogPrimitive.Root open={open} onOpenChange={(o) => !o && closePalette()}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/40 data-[state=open]:animate-in data-[state=open]:fade-in-0" />
        <DialogPrimitive.Content
          aria-describedby={undefined}
          className="fixed top-[12vh] left-1/2 z-50 w-[calc(100%-1.5rem)] max-w-xl -translate-x-1/2 overflow-hidden rounded-xl bg-popover shadow-[var(--shadow-pop)] outline-none data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-[0.98]"
        >
          <DialogPrimitive.Title className="sr-only">Command palette</DialogPrimitive.Title>
          {open && (mode === 'root' ? <RootPalette /> : <PickerPalette kind={mode} keys={keys} />)}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

function PickerPalette({ kind, keys }: { kind: PickerKind; keys: string[] }) {
  const targets = keys.map((k) => cachedTicket(k)).filter((t) => t !== undefined);
  return (
    <div
      onKeyDown={(e) => {
        // Backspace on an empty box goes back to all commands.
        if (e.key === 'Backspace' && (e.target as HTMLInputElement).value === '')
          openPalette('root');
      }}
    >
      <div className="flex h-9 items-center gap-2 border-b border-rigging px-3 text-xs text-fog">
        <span className="rounded bg-deck px-1.5 py-0.5 font-mono text-[11px]">
          {targets.length === 1 ? targets[0]!.key : `${targets.length} tickets`}
        </span>
        <ArrowRight size={12} className="text-mist" />
        <span>{PICKER_TITLES[kind].replace('…', '')}</span>
      </div>
      {targets.length ? (
        <OptionList kind={kind} targets={targets} onDone={closePalette} />
      ) : (
        <p className="px-4 py-6 text-center text-sm text-mist">That ticket isn’t loaded anymore.</p>
      )}
    </div>
  );
}

function RootPalette() {
  const [query, setQuery] = useState('');
  const [debounced, setDebounced] = useState('');
  useEffect(() => {
    const id = setTimeout(() => setDebounced(query.trim()), 120);
    return () => clearTimeout(id);
  }, [query]);
  const ctx = useMemo<CommandContext>(() => commandContext(), []);
  const b = useBootstrap();
  const { data: results = [], isFetching } = useQuery(searchQuery(debounced));
  const { data: docHits = [] } = useQuery(docSearchQuery(debounced));
  const q = query.trim();

  const commands = COMMANDS.filter((c) => !c.when || c.when(ctx)).filter(
    (c) => !q || matches(`${commandTitle(c, ctx)} ${c.group} ${c.keywords ?? ''}`, q),
  );
  const groups = ['Ticket', 'Create', 'View', 'Go to', 'Preferences'] as const;
  const projects = (b?.projects ?? []).filter(
    (p) => !p.archivedAt && (!q || matches(`${p.name} ${p.key}`, q)),
  );
  const epics = q
    ? (b?.epics ?? []).filter((e) => e.state !== 'archived' && matches(e.title, q)).slice(0, 6)
    : [];
  const projectKey = (id: string) => b?.projects.find((p) => p.id === id)?.key ?? '';
  const keyLike = TICKET_KEY.test(q);
  const tickets = q ? results.slice(0, keyLike ? 5 : 8) : [];
  const docs = q && !keyLike ? docHits.slice(0, 5) : [];

  const ticketGroup = tickets.length > 0 && (
    <CommandGroup heading="Tickets">
      {tickets.map((r) => (
        <CommandItem
          key={r.key}
          value={`ticket:${r.key}`}
          onSelect={() => {
            closePalette();
            peekTicket(r.key);
          }}
        >
          <StatusIcon status={r.status} />
          <TicketKey k={r.key} />
          <span className="min-w-0 flex-1 truncate">{r.title}</span>
        </CommandItem>
      ))}
    </CommandGroup>
  );

  return (
    <Command shouldFilter={false} loop>
      <CommandInput
        autoFocus
        value={query}
        onValueChange={setQuery}
        placeholder={
          ctx.ticket
            ? `Search, or act on ${ctx.ticket.key}…`
            : 'Search tickets and docs, jump to a project, or run a command…'
        }
      />
      <CommandList>
        <CommandEmpty>{isFetching ? 'Searching…' : 'Nothing found.'}</CommandEmpty>
        {keyLike && ticketGroup}
        {groups.map((g) => {
          const items = commands.filter((c) => c.group === g);
          const showProjects = g === 'Go to' && projects.length > 0;
          if (!items.length && !showProjects) return null;
          return (
            <CommandGroup
              key={g}
              heading={
                g === 'Ticket' && ctx.tickets.length === 1 ? `Ticket ${ctx.tickets[0]!.key}` : g
              }
            >
              {items.map((c) => (
                <CommandItem
                  key={c.id}
                  value={c.id}
                  onSelect={() => {
                    // Pickers replace the palette content; everything else closes it.
                    if (!['status', 'priority', 'epic', 'due', 'move'].includes(c.id))
                      closePalette();
                    c.run(ctx);
                  }}
                >
                  <span className="grid w-4 place-items-center text-mist">{c.icon}</span>
                  {commandTitle(c, ctx)}
                  {c.shortcut && <CommandShortcut>{c.shortcut}</CommandShortcut>}
                </CommandItem>
              ))}
              {showProjects &&
                projects.map((p) => (
                  <CommandItem
                    key={p.id}
                    value={`project:${p.key}`}
                    onSelect={() => {
                      closePalette();
                      goTo('/p/$key', { key: p.key });
                    }}
                  >
                    <span className="grid w-4 place-items-center">
                      <ColorDot color={p.color} />
                    </span>
                    {p.name}
                    <CommandShortcut className="font-mono">{p.key}</CommandShortcut>
                  </CommandItem>
                ))}
            </CommandGroup>
          );
        })}
        {epics.length > 0 && (
          <CommandGroup heading="Epics">
            {epics.map((e) => (
              <CommandItem
                key={e.id}
                value={`epic:${e.id}`}
                onSelect={() => {
                  closePalette();
                  goTo('/p/$key/e/$epicId', { key: projectKey(e.projectId), epicId: e.id });
                }}
              >
                <span className="grid w-4 place-items-center">
                  <ColorDot color={e.color} />
                </span>
                {e.title}
                <CommandShortcut className="font-mono">{projectKey(e.projectId)}</CommandShortcut>
              </CommandItem>
            ))}
          </CommandGroup>
        )}
        {!keyLike && ticketGroup}
        {docs.length > 0 && (
          <CommandGroup heading="Docs">
            {docs.map(({ document: d }) => (
              <CommandItem
                key={d.id}
                value={`doc:${d.id}`}
                onSelect={() => {
                  closePalette();
                  openDoc(d);
                }}
              >
                <span className="grid w-4 place-items-center">
                  <DocIcon doc={d} size={14} />
                </span>
                <span className="min-w-0 flex-1 truncate">{d.title}</span>
                <CommandShortcut className="font-mono">{d.projectKey}</CommandShortcut>
              </CommandItem>
            ))}
          </CommandGroup>
        )}
      </CommandList>
      <footer
        className={cn(
          'flex h-8 items-center gap-3 border-t border-rigging px-3 text-[11px] text-mist',
        )}
      >
        <span>↑↓ navigate</span>
        <span>↵ select</span>
        <span>esc close</span>
      </footer>
    </Command>
  );
}
