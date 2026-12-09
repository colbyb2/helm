import { cn } from 'cn';
import { Columns3, List, Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { openQuickCreate } from '@/lib/ui-store';

/** Board/list switch plus "New ticket", for project and epic headers. */
export function ViewActions({
  view,
  onView,
  projectKey,
  epicId,
}: {
  view: 'board' | 'list';
  onView: (v: 'board' | 'list') => void;
  projectKey: string;
  epicId?: string;
}) {
  return (
    <>
      <div
        role="radiogroup"
        aria-label="View"
        className="inline-flex rounded-md border border-rigging p-0.5"
      >
        {(
          [
            ['board', 'Board', Columns3],
            ['list', 'List', List],
          ] as const
        ).map(([v, label, Icon]) => (
          <Tooltip key={v}>
            <TooltipTrigger asChild>
              <button
                type="button"
                role="radio"
                aria-checked={view === v}
                aria-label={label}
                onClick={() => onView(v)}
                className={cn(
                  'inline-flex h-6 items-center gap-1.5 rounded px-2 text-xs text-fog',
                  view === v && 'bg-deck text-chart',
                )}
              >
                <Icon size={13} />
                <span className="hidden sm:inline">{label}</span>
              </button>
            </TooltipTrigger>
            <TooltipContent>{label} · V</TooltipContent>
          </Tooltip>
        ))}
      </div>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button size="sm" onClick={() => openQuickCreate({ projectKey, epicId })}>
            <Plus /> <span className="hidden sm:inline">New ticket</span>
          </Button>
        </TooltipTrigger>
        <TooltipContent>New ticket · C</TooltipContent>
      </Tooltip>
    </>
  );
}
