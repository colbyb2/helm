import { useEffect, useState, type ReactNode } from 'react';
import { Link, useRouterState } from '@tanstack/react-router';
import { Activity, Crosshair, Menu, Search, Settings, X } from 'lucide-react';
import { toast } from 'sonner';
import { HelmMark } from './HelmMark.tsx';

const NAV = [
  { to: '/', label: 'Focus', icon: Crosshair },
  { to: '/activity', label: 'Agent activity', icon: Activity },
] as const;

export function AppShell({ children }: { children: ReactNode }) {
  const [drawerOpen, setDrawerOpen] = useState(false);
  const pathname = useRouterState({ select: (s) => s.location.pathname });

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
      </header>

      {drawerOpen && (
        <div
          className="fixed inset-0 z-30 bg-black/50 md:hidden"
          onClick={() => setDrawerOpen(false)}
          aria-hidden="true"
        />
      )}

      <aside
        className={[
          'fixed inset-y-0 left-0 z-40 flex w-60 flex-col border-r border-rigging bg-hull',
          'transition-transform duration-200 ease-out',
          drawerOpen ? 'translate-x-0' : '-translate-x-full',
          'md:static md:translate-x-0',
        ].join(' ')}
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
            className="flex h-8 w-full items-center gap-2 rounded-md border border-rigging bg-ink/40 px-2.5 text-sm text-mist hover:border-rigging-strong hover:text-fog"
          >
            <Search size={14} />
            <span>Search or jump to…</span>
            <kbd className="ml-auto font-sans text-xs text-mist">⌘K</kbd>
          </button>
        </div>

        <nav className="flex flex-col gap-px px-2 py-1" aria-label="Main">
          {NAV.map(({ to, label, icon: Icon }) => (
            <NavItem key={to} to={to} label={label} icon={<Icon size={15} />} />
          ))}
        </nav>

        <div className="mt-4 flex items-center justify-between px-4 pb-1 text-xs font-medium text-mist">
          <span>Projects</span>
        </div>
        <p className="px-4 text-sm text-mist">No projects yet.</p>

        <div className="mt-auto border-t border-rigging p-2">
          <NavItem to="/settings" label="Settings" icon={<Settings size={15} />} />
        </div>
      </aside>

      <main className="min-w-0 flex-1 overflow-y-auto pt-12 md:pt-0">{children}</main>
    </div>
  );
}

function NavItem({ to, label, icon }: { to: string; label: string; icon: ReactNode }) {
  return (
    <Link
      to={to}
      className="group relative flex h-8 items-center gap-2.5 rounded-md px-2.5 text-sm text-fog hover:bg-deck hover:text-chart data-[status=active]:bg-deck data-[status=active]:text-chart"
      activeOptions={{ exact: true }}
    >
      {/* Brass marker on the active item: "you are here". */}
      <span className="absolute inset-y-1.5 left-0 w-0.5 rounded-full bg-brass opacity-0 group-data-[status=active]:opacity-100" />
      <span className="text-mist group-data-[status=active]:text-brass">{icon}</span>
      {label}
    </Link>
  );
}
