import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createFileRoute, Link } from '@tanstack/react-router';
import { cn } from 'cn';
import { ArchiveRestore, ChevronRight, MoreHorizontal, Plus, RotateCcw } from 'lucide-react';
import { CLOSED_STATUSES, STATUS_LABELS, TICKET_STATUSES } from '@shared/constants';
import type { Epic, Project } from '@shared/types';
import { ProjectTabs } from '@/components/docs/ProjectTabs';
import { MarkdownEditor } from '@/components/editor';
import { EpicMenu } from '@/components/epics/EpicActions';
import { PageHeader } from '@/components/PageHeader';
import { ProjectMenuItems } from '@/components/projects/ProjectMenuItems';
import { ArchivedBanner } from '@/components/tickets/ArchivedBanner';
import { ColorDot, colorVar, StatusIcon } from '@/components/tickets/atoms';
import { MissingProject } from '@/components/tickets/MissingProject';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { useBootstrap, useProject } from '@/lib/data';
import { setEpicState, updateProject } from '@/lib/ops';
import { setUi } from '@/lib/ui-store';

export const Route = createFileRoute('/_app/p/$key/overview')({
  validateSearch: (raw: Record<string, unknown>): { archived?: '1' } => ({
    archived: raw.archived === '1' || raw.archived === 1 ? '1' : undefined,
  }),
  component: OverviewPage,
});

/** A project's home for planning: description, ticket counts, and every epic in every state. */
function OverviewPage() {
  const { key: rawKey } = Route.useParams();
  const key = rawKey.toUpperCase();
  const project = useProject(key);
  if (!project) return <MissingProject projectKey={key} />;

  return (
    <div className="flex h-full flex-col">
      <PageHeader
        title={
          <>
            <ColorDot color={project.color} />
            <span className="truncate">{project.name}</span>
            <span className="font-mono text-xs font-normal text-mist">{project.key}</span>
          </>
        }
        nav={<ProjectTabs projectKey={key} active="overview" />}
        actions={
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="sm" className="text-fog" aria-label="Project options">
                <MoreHorizontal />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <ProjectMenuItems project={project} />
            </DropdownMenuContent>
          </DropdownMenu>
        }
      />
      {project.archivedAt && <ArchivedBanner projectKey={key} />}
      <div className="mx-auto w-full max-w-4xl space-y-10 px-4 py-6 md:px-6">
        <ProjectDescription project={project} />
        <StatusCounts project={project} />
        <EpicsSection project={project} />
      </div>
    </div>
  );
}

function ProjectDescription({ project }: { project: Project }) {
  const archived = Boolean(project.archivedAt);
  const [open, setOpen] = useState(Boolean(project.descriptionMd));
  const pending = useRef<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const flush = () => {
    clearTimeout(timer.current);
    if (pending.current !== null && pending.current !== project.descriptionMd)
      void updateProject(project.key, { descriptionMd: pending.current });
    pending.current = null;
  };
  useEffect(() => flush, []);

  if (!open) {
    if (archived) return null;
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="text-sm text-mist hover:text-fog"
      >
        + Add a project description
      </button>
    );
  }
  return (
    <MarkdownEditor
      key={project.id}
      value={project.descriptionMd}
      editable={!archived}
      label="Project description"
      autoFocus={!project.descriptionMd}
      placeholder="What is this project? Who is it for, and what are you working toward?"
      onChange={(md) => {
        pending.current = md;
        clearTimeout(timer.current);
        timer.current = setTimeout(flush, 800);
      }}
      onBlur={flush}
    />
  );
}

function StatusCounts({ project }: { project: Project }) {
  return (
    <section aria-label="Tickets by status">
      <h2 className="mb-3 text-sm font-medium text-fog">Tickets</h2>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
        {TICKET_STATUSES.map((s) => (
          <Link
            key={s}
            to="/p/$key"
            params={{ key: project.key }}
            search={{
              view: 'list',
              status: s,
              closed: CLOSED_STATUSES.includes(s) ? '1' : undefined,
            }}
            className="rounded-md border border-rigging bg-hull px-3 py-2.5 hover:border-rigging-strong"
          >
            <span className="flex items-center gap-1.5 text-xs text-fog">
              <StatusIcon status={s} size={12} />
              {STATUS_LABELS[s]}
            </span>
            <span className="mt-1 block text-lg font-medium tabular-nums">{project.counts[s]}</span>
          </Link>
        ))}
      </div>
    </section>
  );
}

function EpicsSection({ project }: { project: Project }) {
  const b = useBootstrap();
  const { archived: archivedParam } = Route.useSearch();
  const [showArchived, setShowArchived] = useState(archivedParam === '1');
  const epics = (b?.epics ?? []).filter((e) => e.projectId === project.id);
  const active = epics.filter((e) => e.state === 'active');
  const completed = epics.filter((e) => e.state === 'completed');
  const archived = epics.filter((e) => e.state === 'archived');

  return (
    <section aria-labelledby="epics-heading">
      <div className="mb-3 flex items-center justify-between">
        <h2 id="epics-heading" className="text-sm font-medium text-fog">
          Epics
        </h2>
        {!project.archivedAt && (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setUi({ epicDialog: { open: true, projectKey: project.key } })}
          >
            <Plus /> New epic
          </Button>
        )}
      </div>

      {epics.length === 0 && (
        <p className="rounded-md border border-dashed border-rigging px-4 py-6 text-center text-sm text-mist">
          No epics yet. Epics group related tickets into a larger piece of work, like a release or a
          phase.
        </p>
      )}

      {active.length > 0 && (
        <EpicGroup label="Active" count={active.length}>
          {active.map((e) => (
            <EpicRow key={e.id} epic={e} projectKey={project.key} />
          ))}
        </EpicGroup>
      )}
      {completed.length > 0 && (
        <EpicGroup label="Completed" count={completed.length}>
          {completed.map((e) => (
            <EpicRow key={e.id} epic={e} projectKey={project.key} />
          ))}
        </EpicGroup>
      )}
      {archived.length > 0 && (
        <div className="mt-6">
          <button
            type="button"
            aria-expanded={showArchived}
            onClick={() => setShowArchived((v) => !v)}
            className="flex items-center gap-1 text-xs font-medium text-mist hover:text-fog"
          >
            <ChevronRight
              size={13}
              className={cn('transition-transform', showArchived && 'rotate-90')}
            />
            Archived · {archived.length}
          </button>
          {showArchived && (
            <div className="mt-2 divide-y divide-rigging rounded-md border border-rigging">
              {archived.map((e) => (
                <EpicRow key={e.id} epic={e} projectKey={project.key} />
              ))}
            </div>
          )}
        </div>
      )}
    </section>
  );
}

function EpicGroup({
  label,
  count,
  children,
}: {
  label: string;
  count: number;
  children: ReactNode;
}) {
  return (
    <div className="mt-6 first:mt-0">
      <h3 className="mb-2 text-xs font-medium text-mist">
        {label} · {count}
      </h3>
      <div className="divide-y divide-rigging rounded-md border border-rigging">{children}</div>
    </div>
  );
}

function EpicRow({ epic, projectKey }: { epic: Epic; projectKey: string }) {
  const { done, total } = epic.progress;
  const pct = total ? Math.round((done / total) * 100) : 0;
  const dim = epic.state !== 'active';
  return (
    <div className="flex min-h-12 items-center gap-3 px-3 py-1.5" data-testid="epic-row">
      <ColorDot color={epic.color} />
      <Link
        to="/p/$key/e/$epicId"
        params={{ key: projectKey, epicId: epic.id }}
        className={cn('min-w-0 flex-1 truncate text-sm hover:text-brass', dim && 'text-fog')}
      >
        {epic.title}
      </Link>
      <div
        className="hidden h-1.5 w-24 overflow-hidden rounded-full bg-deck sm:block"
        role="progressbar"
        aria-valuenow={pct}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label={`${epic.title} progress`}
      >
        <div
          className="h-full rounded-full"
          style={{ width: `${pct}%`, background: colorVar(epic.color) }}
        />
      </div>
      <span className="w-12 shrink-0 text-right text-xs text-mist tabular-nums">
        {total ? `${done}/${total}` : '—'}
      </span>
      {epic.state === 'archived' && (
        <Button variant="ghost" size="sm" onClick={() => void setEpicState(epic, 'active')}>
          <ArchiveRestore /> Restore
        </Button>
      )}
      {epic.state === 'completed' && (
        <Button variant="ghost" size="sm" onClick={() => void setEpicState(epic, 'active')}>
          <RotateCcw /> Reopen
        </Button>
      )}
      <EpicMenu epic={epic} projectKey={projectKey} />
    </div>
  );
}
