import { cn } from 'cn';
import { CLOSED_STATUSES } from '@shared/constants';
import type { TicketSummary } from '@shared/types';
import { useBootstrap } from '@/lib/data';
import { peekTicket } from '@/lib/nav';
import { setUi, useUi } from '@/lib/ui-store';
import { AgentBadge, ColorDot, DueChip, PriorityIcon, StatusIcon, TicketKey } from './atoms';
import { prefetchTicket } from './prefetch';

/** A compact cross-project ticket row (Focus). */
export function TicketLine({ ticket: t }: { ticket: TicketSummary }) {
  const b = useBootstrap();
  const project = b?.projects.find((p) => p.id === t.projectId);
  const agent = t.claimedByTokenId ? (b?.actors[`token:${t.claimedByTokenId}`] ?? 'Agent') : null;
  const focused = useUi((s) => s.focusedKey === t.key);
  return (
    <button
      type="button"
      data-ticket={t.key}
      onClick={() => peekTicket(t.key)}
      onMouseEnter={() => {
        setUi({ focusedKey: t.key });
        prefetchTicket(t.key);
      }}
      className={cn(
        'flex h-10 w-full items-center gap-2.5 rounded-md px-2 text-left text-sm hover:bg-deck/70',
        focused && 'bg-deck/70',
      )}
    >
      <span className="grid w-3.5 place-items-center">
        {t.priority > 0 && <PriorityIcon priority={t.priority} />}
      </span>
      <StatusIcon status={t.status} />
      <TicketKey k={t.key} className="w-16" />
      <span className="min-w-0 flex-1 truncate">{t.title}</span>
      {agent && <AgentBadge name={agent} />}
      {t.dueDate && <DueChip date={t.dueDate} closed={CLOSED_STATUSES.includes(t.status)} />}
      {project && (
        <span className="hidden w-28 items-center gap-1.5 truncate text-xs text-mist sm:flex">
          <ColorDot color={project.color} className="size-1.5" />
          <span className="truncate">{project.name}</span>
        </span>
      )}
    </button>
  );
}
