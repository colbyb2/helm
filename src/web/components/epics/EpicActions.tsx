import {
  Archive,
  ArchiveRestore,
  CircleCheck,
  MoreHorizontal,
  Pencil,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import { toast } from 'sonner';
import { cn } from 'cn';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { goTo } from '@/lib/nav';
import { deleteEpic, setEpicState } from '@/lib/ops';
import { setUi } from '@/lib/ui-store';
import type { Epic } from '@shared/types';

export const EPIC_STATE_LABELS: Record<Epic['state'], string> = {
  active: 'Active',
  completed: 'Completed',
  archived: 'Archived',
};

/** "Completed" / "Archived" pill; nothing for active epics. */
export function EpicStateBadge({ state, className }: { state: Epic['state']; className?: string }) {
  if (state === 'active') return null;
  return (
    <span
      className={cn(
        'shrink-0 rounded px-1.5 py-0.5 text-xs font-normal',
        state === 'completed' ? 'bg-deck text-fog' : 'bg-brass-wash text-brass',
        className,
      )}
    >
      {EPIC_STATE_LABELS[state]}
    </span>
  );
}

/**
 * Everything you can do to an epic, as explicit verbs: edit, complete or
 * reopen, archive or restore, delete. State changes offer Undo.
 */
export function EpicMenu({
  epic,
  projectKey,
  className,
}: {
  epic: Epic;
  projectKey: string;
  className?: string;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          className={cn('text-fog', className)}
          aria-label={`Epic options: ${epic.title}`}
        >
          <MoreHorizontal />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onSelect={() => setUi({ epicDialog: { open: true, epicId: epic.id } })}>
          <Pencil /> Edit…
        </DropdownMenuItem>
        {epic.state === 'active' && (
          <DropdownMenuItem onSelect={() => void setEpicState(epic, 'completed')}>
            <CircleCheck /> Mark as complete
          </DropdownMenuItem>
        )}
        {epic.state === 'completed' && (
          <DropdownMenuItem onSelect={() => void setEpicState(epic, 'active')}>
            <RotateCcw /> Reopen
          </DropdownMenuItem>
        )}
        {epic.state === 'archived' ? (
          <DropdownMenuItem onSelect={() => void setEpicState(epic, 'active')}>
            <ArchiveRestore /> Restore
          </DropdownMenuItem>
        ) : (
          <DropdownMenuItem onSelect={() => void setEpicState(epic, 'archived')}>
            <Archive /> Archive
          </DropdownMenuItem>
        )}
        <DropdownMenuSeparator />
        <DropdownMenuItem
          variant="destructive"
          onSelect={async () => {
            if (
              !confirm(
                `Delete the epic “${epic.title}”? Its tickets stay in the project, without an epic.`,
              )
            )
              return;
            const ok = await deleteEpic(epic.id);
            if (ok !== undefined) {
              toast(`Deleted epic “${epic.title}”`);
              goTo('/p/$key/overview', { key: projectKey });
            }
          }}
        >
          <Trash2 /> Delete epic
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
