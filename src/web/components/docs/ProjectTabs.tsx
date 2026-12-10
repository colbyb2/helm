import { Link } from '@tanstack/react-router';
import { cn } from 'cn';
import { FileText, SquareKanban } from 'lucide-react';

/** Tickets | Docs, beside a project's name in its header. */
export function ProjectTabs({
  projectKey,
  active,
}: {
  projectKey: string;
  active: 'tickets' | 'docs';
}) {
  const tab = (on: boolean) =>
    cn(
      'inline-flex h-6 items-center gap-1.5 rounded px-2 text-xs text-fog hover:text-chart',
      on && 'bg-deck text-chart',
    );
  return (
    <nav
      aria-label="Project sections"
      className="inline-flex shrink-0 rounded-md border border-rigging p-0.5"
    >
      <Link
        to="/p/$key"
        params={{ key: projectKey }}
        aria-label="Tickets"
        aria-current={active === 'tickets' ? 'page' : undefined}
        className={tab(active === 'tickets')}
      >
        <SquareKanban size={13} />
        <span className="hidden @2xl:inline">Tickets</span>
      </Link>
      <Link
        to="/p/$key/docs"
        params={{ key: projectKey }}
        aria-label="Docs"
        aria-current={active === 'docs' ? 'page' : undefined}
        className={tab(active === 'docs')}
      >
        <FileText size={13} />
        <span className="hidden @2xl:inline">Docs</span>
      </Link>
    </nav>
  );
}
