import { useEffect, useState, type ReactNode } from 'react';
import { Link, useRouterState } from '@tanstack/react-router';
import { cn } from 'cn';
import {
  Activity,
  Archive,
  Crosshair,
  Menu,
  MoreHorizontal,
  Plus,
  Search,
  Settings,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { CommandPalette } from '@/components/global/CommandPalette';
import { EditProjectDialog, EpicDialog } from '@/components/global/EntityDialogs';
import { NewProjectDialog } from '@/components/global/NewProjectDialog';
import { QuickCreate } from '@/components/global/QuickCreate';
import { ShortcutsHelp } from '@/components/global/ShortcutsHelp';
import { useGlobalShortcuts } from '@/components/global/useShortcuts';
import { ColorDot } from '@/components/tickets/atoms';
import { TicketView } from '@/components/tickets/TicketView';
import { ProjectMenuItems } from '@/components/projects/ProjectMenuItems';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { useBootstrap, useProjects } from '@/lib/data';
import { peekTicket } from '@/lib/nav';
import type { Project } from '@shared/types';
import { openPalette, setUi } from '@/lib/ui-store';
import { HelmMark } from './HelmMark.tsx';

const NAV = [
  { to: '/', label: 'Focus', icon: Crosshair },
  { to: '/activity', label: 'Agent activity', icon: Activity },
] as const;

export function AppShell({ children }: { children: ReactNode }) {
  const [drawerOpen, setDrawerOpen] = useState(false);
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const peek = useRouterState({
    select: (s) => {
      const t = (s.location.search as Record<string, unknown>).t;
      return typeof t === 'string' ? t : null;
    },
  });
  const onTicketPage = useRouterState({
    select: (s) => s.matches.some((m) => m.routeId === '/_app/t/$key'),
  });
  useGlobalShortcuts();

  // Close the mobile drawer after navigating.
  useEffect(() => setDrawerOpen(false), [pathname]);

  // After signing in with a recovery code, say how many are left.
  useEffect(() => {
    let left: string | null = null;
    try {
      left = sessionStorage.getItem('helm:recovery-used');
      sessionStorage.removeItem('helm:recovery-used');
    } catch {
      return;
    }
    if (left !== null) {
      toast.warning(`You signed in with a recovery code. ${left} left.`, {
        description: 'Generate a new set in Settings if you’re running low.',
        duration: 10_000,
      });
    }
  }, []);

  const showPeek = peek && !onTicketPage;

  return (
    <div className="flex h-full">
      {/* Mobile top bar */}
      <header className="fixed inset-x-0 top-0 z-20 flex h-12 items-center gap-2 border-b border-rigging bg-hull px-3 md:hidden">
        <button
          type="button"
          onClick={() => setDrawerOpen(true)}
          className="grid size-8 place-items-center rounded-md text-fog hover:bg-deck hover:text-chart"
          aria-label="Open navigation"
        >
          <Menu size={18} />
        </button>
        <HelmMark />
        <span className="font-medium">Helm</span>
        <button
          type="button"
          onClick={() => openPalette('root')}
          className="ml-auto grid size-8 place-items-center rounded-md text-fog hover:bg-deck"
          aria-label="Search"
        >
          <Search size={17} />
        </button>
      </header>

      {drawerOpen && (
        <div
          className="fixed inset-0 z-30 bg-black/50 md:hidden"
          onClick={() => setDrawerOpen(false)}
          aria-hidden="true"
        />
      )}

      <aside
        className={cn(
          'fixed inset-y-0 left-0 z-40 flex w-60 shrink-0 flex-col border-r border-rigging bg-hull',
          'transition-transform duration-200 ease-out',
          drawerOpen ? 'translate-x-0' : '-translate-x-full',
          'md:static md:translate-x-0',
        )}
      >
        <div className="flex h-12 items-center gap-2 px-4">
          <HelmMark />
          <span className="font-medium tracking-tight">Helm</span>
          <button
            type="button"
            onClick={() => setDrawerOpen(false)}
            className="ml-auto grid size-7 place-items-center rounded-md text-fog hover:bg-deck md:hidden"
            aria-label="Close navigation"
          >
            <X size={16} />
          </button>
        </div>

        <div className="px-3 pb-2">
          <button
            type="button"
            onClick={() => openPalette('root')}
            className="flex h-8 w-full items-center gap-2 rounded-md border border-rigging bg-ink/40 px-2.5 text-sm text-mist hover:border-rigging-strong hover:text-fog"
          >
            <Search size={14} />
            <span>Search or jump to…</span>
            <kbd className="ml-auto font-sans text-xs text-mist">⌘K</kbd>
          </button>
        </div>

        <nav className="flex flex-col gap-px px-2 py-1" aria-label="Main">
          {NAV.map(({ to, label, icon: Icon }) => (
            <NavItem key={to} to={to} label={label} icon={<Icon size={15} />} exact />
          ))}
        </nav>

        <ProjectNav pathname={pathname} />

        <div className="border-t border-rigging p-2">
          <NavItem to="/settings" label="Settings" icon={<Settings size={15} />} />
        </div>
      </aside>

      <main className="relative flex min-w-0 flex-1 flex-col overflow-hidden pt-12 md:pt-0">
        <div className="min-h-0 flex-1 overflow-y-auto">{children}</div>
      </main>

      {showPeek && (
        <aside
          className="fixed inset-0 z-40 flex flex-col bg-ink pb-[env(safe-area-inset-bottom)] md:static md:z-auto md:pb-0 md:w-[min(560px,45vw)] md:shrink-0 md:border-l md:border-rigging md:bg-hull/40 animate-in fade-in-0 md:slide-in-from-right-4"
          aria-label={`Ticket ${peek}`}
        >
          <TicketView key={peek} ticketKey={peek} mode="peek" onClose={() => peekTicket(null)} />
        </aside>
      )}

      <CommandPalette />
      <QuickCreate />
      <ShortcutsHelp />
      <NewProjectDialog />
      <EpicDialog />
      <EditProjectDialog />
    </div>
  );
}

function ProjectNav({ pathname }: { pathname: string }) {
  const projects = useProjects();
  const b = useBootstrap();
  const activeKey = /\/p\/([^/]+)/.exec(pathname)?.[1]?.toUpperCase();
  const archivedProjects = b?.projects.filter((p) => p.archivedAt).length ?? 0;

  return (
    <div className="mt-4 flex min-h-0 flex-1 flex-col">
      <div className="group flex h-7 items-center justify-between px-4 text-xs font-medium text-mist">
        <span>Projects</span>
        <button
          type="button"
          onClick={() => setUi({ newProject: true })}
          className="grid size-5 place-items-center rounded hover:bg-deck hover:text-chart"
          aria-label="New project"
          title="New project"
        >
          <Plus size={13} />
        </button>
      </div>
      <nav
        className="flex min-h-0 flex-1 flex-col gap-px overflow-y-auto px-2 pb-2"
        aria-label="Projects"
      >
        {b && projects.length === 0 && (
          <button
            type="button"
            onClick={() => setUi({ newProject: true })}
            className="mx-2 mt-1 rounded-md border border-dashed border-rigging px-3 py-2 text-left text-sm text-mist hover:border-rigging-strong hover:text-fog"
          >
            Create your first project
          </button>
        )}
        {projects.map((p) => {
          const open = p.counts.backlog + p.counts.todo + p.counts.in_progress + p.counts.in_review;
          const epics =
            activeKey === p.key
              ? (b?.epics ?? []).filter((e) => e.projectId === p.id && e.state === 'active')
              : [];
          return (
            <div key={p.id}>
              <div className="group/project relative">
                <Link
                  to="/p/$key"
                  params={{ key: p.key }}
                  activeOptions={{ exact: true, includeSearch: false }}
                  className="group relative flex h-8 items-center gap-2.5 rounded-md pr-8 pl-2.5 text-sm text-fog hover:bg-deck hover:text-chart data-[status=active]:bg-deck data-[status=active]:text-chart"
                >
                  <span className="absolute inset-y-1.5 left-0 w-0.5 rounded-full bg-brass opacity-0 group-data-[status=active]:opacity-100" />
                  <ColorDot color={p.color} />
                  <span className="truncate">{p.name}</span>
                  <span className="ml-auto text-xs text-mist tabular-nums group-hover/project:invisible">
                    {open || ''}
                  </span>
                </Link>
                <ProjectMenu project={p} />
              </div>
              {epics.map((e) => (
                <Link
                  key={e.id}
                  to="/p/$key/e/$epicId"
                  params={{ key: p.key, epicId: e.id }}
                  className="group relative ml-4 flex h-7 items-center gap-2 rounded-md pr-2 pl-2.5 text-[13px] text-fog hover:bg-deck hover:text-chart data-[status=active]:bg-deck data-[status=active]:text-chart"
                >
                  <span className="absolute inset-y-1.5 left-0 w-0.5 rounded-full bg-brass opacity-0 group-data-[status=active]:opacity-100" />
                  <ColorDot color={e.color} className="size-1.5" />
                  <span className="truncate">{e.title}</span>
                  <span className="ml-auto text-[11px] text-mist tabular-nums">
                    {e.progress.total ? `${e.progress.done}/${e.progress.total}` : ''}
                  </span>
                </Link>
              ))}
              {activeKey === p.key && hiddenEpics(b?.epics ?? [], p.id) > 0 && (
                <Link
                  to="/p/$key/overview"
                  params={{ key: p.key }}
                  search={{ archived: '1' }}
                  className="ml-4 flex h-7 items-center rounded-md pl-2.5 text-[12px] text-mist hover:bg-deck hover:text-fog"
                >
                  {hiddenEpics(b?.epics ?? [], p.id)} completed or archived…
                </Link>
              )}
            </div>
          );
        })}
        {archivedProjects > 0 && (
          <Link
            to="/settings"
            hash="archived-projects"
            className="mt-2 flex h-7 items-center gap-2 rounded-md px-2.5 text-[12px] text-mist hover:bg-deck hover:text-fog"
          >
            <Archive size={12} /> {archivedProjects} archived project
            {archivedProjects === 1 ? '' : 's'}
          </Link>
        )}
      </nav>
    </div>
  );
}

function ProjectMenu({ project }: { project: Project }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label={`${project.key} options`}
          className="absolute top-1 right-1 grid size-6 place-items-center rounded text-mist opacity-0 group-hover/project:opacity-100 hover:bg-rigging hover:text-chart focus-visible:opacity-100 data-[state=open]:opacity-100"
        >
          <MoreHorizontal size={14} />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" side="right">
        <ProjectMenuItems project={project} showOverview />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

const hiddenEpics = (epics: { projectId: string; state: string }[], projectId: string) =>
  epics.filter((e) => e.projectId === projectId && e.state !== 'active').length;

function NavItem({
  to,
  label,
  icon,
  exact,
}: {
  to: string;
  label: string;
  icon: ReactNode;
  exact?: boolean;
}) {
  return (
    <Link
      to={to}
      className="group relative flex h-8 items-center gap-2.5 rounded-md px-2.5 text-sm text-fog hover:bg-deck hover:text-chart data-[status=active]:bg-deck data-[status=active]:text-chart"
      activeOptions={{ exact, includeSearch: false }}
    >
      {/* Brass marker on the active item: "you are here". */}
      <span className="absolute inset-y-1.5 left-0 w-0.5 rounded-full bg-brass opacity-0 group-data-[status=active]:opacity-100" />
      <span className="text-mist group-data-[status=active]:text-brass">{icon}</span>
      {label}
    </Link>
  );
}
