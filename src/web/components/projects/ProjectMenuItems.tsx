import { Archive, ArchiveRestore, LayoutDashboard, Pencil, Plus } from 'lucide-react';
import { DropdownMenuItem, DropdownMenuSeparator } from '@/components/ui/dropdown-menu';
import { goTo } from '@/lib/nav';
import { setProjectArchived } from '@/lib/ops';
import { setUi } from '@/lib/ui-store';
import type { Project } from '@shared/types';

/** A project's menu entries, shared by the sidebar and the project's Overview. */
export function ProjectMenuItems({
  project,
  showOverview,
}: {
  project: Pick<Project, 'key' | 'archivedAt'>;
  showOverview?: boolean;
}) {
  const archived = Boolean(project.archivedAt);
  return (
    <>
      {showOverview && (
        <DropdownMenuItem onSelect={() => goTo('/p/$key/overview', { key: project.key })}>
          <LayoutDashboard /> Overview and epics
        </DropdownMenuItem>
      )}
      {!archived && (
        <DropdownMenuItem
          onSelect={() => setUi({ epicDialog: { open: true, projectKey: project.key } })}
        >
          <Plus /> New epic
        </DropdownMenuItem>
      )}
      <DropdownMenuItem onSelect={() => setUi({ editProject: project.key })}>
        <Pencil /> Edit project…
      </DropdownMenuItem>
      <DropdownMenuSeparator />
      {archived ? (
        <DropdownMenuItem onSelect={() => void setProjectArchived(project.key, false)}>
          <ArchiveRestore /> Unarchive project
        </DropdownMenuItem>
      ) : (
        <DropdownMenuItem onSelect={() => void setProjectArchived(project.key, true)}>
          <Archive /> Archive project
        </DropdownMenuItem>
      )}
    </>
  );
}
