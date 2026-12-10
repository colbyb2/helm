import type { ReactNode } from 'react';
import {
  Activity,
  CalendarDays,
  Columns3,
  Copy,
  Crosshair,
  FilePlus,
  FileText,
  FileUp,
  FolderInput,
  FolderPlus,
  Keyboard,
  Link2,
  List as ListIcon,
  Maximize2,
  Plus,
  Settings,
  SunMoon,
  Trash2,
} from 'lucide-react';
import { toast } from 'sonner';
import type { TicketSummary } from '@shared/types';
import { PriorityIcon, StatusIcon } from '@/components/tickets/atoms';
import type { PickerKind } from '@/components/tickets/pickers';
import { config } from './config.ts';
import { createDoc, uploadDocFiles } from './docs.ts';
import { currentPeek, goTo, openTicketPage, routeContext, updateSearch } from './nav.ts';
import { cachedTicket, deleteTicket } from './ops.ts';
import { getTheme, setTheme } from './theme.ts';
import { getUi, openPalette, openQuickCreate, setUi } from './ui-store.ts';

/** What a command can act on, resolved when it runs. */
export interface CommandContext {
  /** The ticket in the peek panel, on its page, or under the cursor. */
  ticket?: TicketSummary;
  /** Every selected ticket in the list, else just `ticket`. */
  tickets: TicketSummary[];
  projectKey?: string;
  epicId?: string;
  view?: 'board' | 'list';
  /** On a project's (or epic's) board or list. */
  onProjectView: boolean;
  /** On a project's Docs list or one of its docs. */
  onDocs: boolean;
}

export interface CommandDef {
  id: string;
  title: string | ((ctx: CommandContext) => string);
  group: 'Ticket' | 'Create' | 'Go to' | 'View' | 'Preferences';
  icon?: ReactNode;
  /** Displayed key hint; the binding itself is in SHORTCUTS. */
  shortcut?: string;
  keywords?: string;
  when?: (ctx: CommandContext) => boolean;
  run: (ctx: CommandContext) => void;
}

export function commandContext(): CommandContext {
  const { routeId, params, search } = routeContext();
  const ui = getUi();
  const peekKey = currentPeek();
  const pageKey = routeId.includes('/t/') ? params.key : undefined;
  const key = peekKey ?? pageKey ?? ui.focusedKey ?? undefined;
  const ticket = key ? cachedTicket(key) : undefined;
  const selected = ui.selected.map((k) => cachedTicket(k)).filter((t) => t !== undefined);
  const inProject = routeId.includes('/p/');
  const onDocs = inProject && routeId.includes('/docs');
  return {
    ticket,
    tickets: selected.length ? selected : ticket ? [ticket] : [],
    projectKey: params.key && inProject ? params.key.toUpperCase() : undefined,
    epicId: params.epicId,
    view: search.view === 'list' ? 'list' : 'board',
    onProjectView: inProject && !onDocs,
    onDocs,
  };
}

const hasTicket = (c: CommandContext) => c.tickets.length > 0;
const plural = (c: CommandContext, what: string) =>
  c.tickets.length > 1 ? `${what} (${c.tickets.length} tickets)` : what;

function picker(kind: PickerKind) {
  return (c: CommandContext) =>
    openPalette(
      kind,
      c.tickets.map((t) => t.key),
    );
}

export const COMMANDS: CommandDef[] = [
  // Ticket actions (current ticket or selection)
  {
    id: 'status',
    group: 'Ticket',
    title: (c) => plural(c, 'Change status…'),
    icon: <StatusIcon status="in_progress" />,
    shortcut: 'S',
    when: hasTicket,
    run: picker('status'),
  },
  {
    id: 'priority',
    group: 'Ticket',
    title: (c) => plural(c, 'Set priority…'),
    icon: <PriorityIcon priority={3} />,
    shortcut: 'P',
    when: hasTicket,
    run: picker('priority'),
  },
  {
    id: 'epic',
    group: 'Ticket',
    title: (c) => plural(c, 'Set epic…'),
    icon: <Columns3 />,
    shortcut: 'E',
    when: hasTicket,
    run: picker('epic'),
  },
  {
    id: 'due',
    group: 'Ticket',
    title: (c) => plural(c, 'Set due date…'),
    icon: <CalendarDays />,
    shortcut: 'D',
    when: hasTicket,
    run: picker('due'),
  },
  {
    id: 'move',
    group: 'Ticket',
    title: (c) => plural(c, 'Move to project…'),
    icon: <FolderInput />,
    shortcut: 'M',
    when: hasTicket,
    run: picker('move'),
  },
  {
    id: 'open-page',
    group: 'Ticket',
    title: 'Open full page',
    icon: <Maximize2 />,
    when: (c) => !!c.ticket && c.tickets.length === 1,
    run: (c) => openTicketPage(c.ticket!.key),
  },
  {
    id: 'copy-link',
    group: 'Ticket',
    title: 'Copy link',
    icon: <Link2 />,
    when: (c) => !!c.ticket && c.tickets.length === 1,
    run: (c) => {
      const url = `${location.origin}${config.basePath}/t/${c.ticket!.key}`;
      void navigator.clipboard.writeText(url).then(() => toast('Link copied'));
    },
  },
  {
    id: 'copy-key',
    group: 'Ticket',
    title: 'Copy key',
    icon: <Copy />,
    when: (c) => !!c.ticket && c.tickets.length === 1,
    run: (c) =>
      void navigator.clipboard
        .writeText(c.ticket!.key)
        .then(() => toast(`Copied ${c.ticket!.key}`)),
  },
  {
    id: 'delete',
    group: 'Ticket',
    title: (c) => plural(c, 'Delete'),
    icon: <Trash2 />,
    shortcut: '⌘⌫',
    when: hasTicket,
    run: (c) => {
      for (const t of c.tickets) void deleteTicket(t);
      setUi({ selected: [] });
    },
  },

  // Create
  {
    id: 'new-ticket',
    group: 'Create',
    title: 'New ticket',
    icon: <Plus />,
    shortcut: 'C',
    run: (c) =>
      openQuickCreate({
        projectKey: c.projectKey ?? c.ticket?.key.split('-')[0],
        epicId: c.epicId,
      }),
  },
  {
    id: 'new-doc',
    group: 'Create',
    title: (c) => `New doc in ${c.projectKey}`,
    icon: <FilePlus />,
    shortcut: 'N',
    keywords: 'document note page write',
    when: (c) => Boolean(c.projectKey),
    run: (c) => void createDoc(c.projectKey!),
  },
  {
    id: 'upload-doc',
    group: 'Create',
    title: (c) => `Upload to ${c.projectKey} docs`,
    icon: <FileUp />,
    keywords: 'file pdf image attach import markdown',
    when: (c) => Boolean(c.projectKey),
    run: (c) => {
      const input = document.createElement('input');
      input.type = 'file';
      input.multiple = true;
      input.onchange = () => {
        const files = Array.from(input.files ?? []);
        if (files.length)
          void uploadDocFiles(c.projectKey!, files).then((done) => {
            if (!c.onDocs) goTo('/p/$key/docs', { key: c.projectKey! });
            return done;
          });
      };
      input.click();
    },
  },
  {
    id: 'new-project',
    group: 'Create',
    title: 'New project',
    icon: <FolderPlus />,
    run: () => setUi({ newProject: true }),
  },

  // View
  {
    id: 'toggle-view',
    group: 'View',
    title: (c) => (c.view === 'list' ? 'Switch to board' : 'Switch to list'),
    icon: <ListIcon />,
    shortcut: 'V',
    when: (c) => c.onProjectView,
    run: (c) => updateSearch({ view: c.view === 'list' ? undefined : 'list' }),
  },

  // Go to
  {
    id: 'go-docs',
    group: 'Go to',
    title: (c) => `${c.projectKey} docs`,
    icon: <FileText />,
    keywords: 'documents files planning',
    when: (c) => Boolean(c.projectKey) && !c.onDocs,
    run: (c) => goTo('/p/$key/docs', { key: c.projectKey! }),
  },
  {
    id: 'go-focus',
    group: 'Go to',
    title: 'Focus',
    icon: <Crosshair />,
    shortcut: 'G F',
    run: () => goTo('/'),
  },
  {
    id: 'go-activity',
    group: 'Go to',
    title: 'Agent activity',
    icon: <Activity />,
    shortcut: 'G A',
    run: () => goTo('/activity'),
  },
  {
    id: 'go-settings',
    group: 'Go to',
    title: 'Settings',
    icon: <Settings />,
    shortcut: 'G S',
    run: () => goTo('/settings'),
  },

  // Preferences
  {
    id: 'theme',
    group: 'Preferences',
    title: () => (getTheme() === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'),
    icon: <SunMoon />,
    keywords: 'appearance dark light mode',
    run: () => setTheme(getTheme() === 'dark' ? 'light' : 'dark'),
  },
  {
    id: 'shortcuts',
    group: 'Preferences',
    title: 'Keyboard shortcuts',
    icon: <Keyboard />,
    shortcut: '?',
    run: () => setUi({ help: true }),
  },
];

export const commandTitle = (cmd: CommandDef, ctx: CommandContext) =>
  typeof cmd.title === 'function' ? cmd.title(ctx) : cmd.title;

/** Runs a command if it applies here; says whether it did. */
export function runCommand(id: string): boolean {
  const ctx = commandContext();
  const cmd = COMMANDS.find((c) => c.id === id);
  if (!cmd || (cmd.when && !cmd.when(ctx))) return false;
  cmd.run(ctx);
  return true;
}

/** For the help sheet: every binding, grouped. */
export const SHORTCUT_SHEET: { group: string; items: [string, string][] }[] = [
  {
    group: 'Anywhere',
    items: [
      ['⌘K', 'Command palette'],
      ['/', 'Search'],
      ['C', 'New ticket'],
      ['N', 'New doc (in a project)'],
      ['G then F / A / S', 'Go to Focus / Activity / Settings'],
      ['⌘Z', 'Undo last change'],
      ['?', 'This sheet'],
    ],
  },
  {
    group: 'Lists and boards',
    items: [
      ['J / K', 'Next / previous ticket'],
      ['Enter', 'Open ticket'],
      ['X', 'Select ticket (list)'],
      ['V', 'Switch board / list'],
      ['Esc', 'Close panel / clear selection'],
    ],
  },
  {
    group: 'On a ticket (or selection)',
    items: [
      ['S', 'Status'],
      ['P', 'Priority'],
      ['E', 'Epic'],
      ['D', 'Due date'],
      ['M', 'Move to project'],
      ['⌘⌫', 'Delete'],
      ['1–9', 'Pick an option in any menu'],
    ],
  },
];
