import { useCallback, useEffect, useRef, useState } from 'react';
import { createFileRoute, Link } from '@tanstack/react-router';
import { cn } from 'cn';
import { Archive, ArchiveRestore, ChevronRight, CircleCheck, RotateCcw } from 'lucide-react';
import { MarkdownEditor } from '@/components/editor';
import { PageHeader } from '@/components/PageHeader';
import { ColorDot, colorVar } from '@/components/tickets/atoms';
import { TicketsView } from '@/components/tickets/TicketsView';
import { ViewActions } from '@/components/tickets/ViewToggle';
import { EpicMenu, EpicStateBadge } from '@/components/epics/EpicActions';
import { Button } from '@/components/ui/button';
import { ticketsQuery, useEpic, useProject } from '@/lib/data';
import { parseViewSearch, type ViewSearch } from '@/lib/filters';
import { setEpicState, updateEpic } from '@/lib/ops';
import { MissingProject } from '@/components/tickets/MissingProject';
import type { Epic } from '@shared/types';

export const Route = createFileRoute('/_app/p/$key/e/$epicId')({
  validateSearch: (raw: Record<string, unknown>): ViewSearch => parseViewSearch(raw),
  loader: ({ context, params }) => {
    void context.queryClient.prefetchQuery(ticketsQuery(params.key.toUpperCase()));
  },
  component: EpicPage,
});

function EpicPage() {
  const { key: rawKey, epicId } = Route.useParams();
  const key = rawKey.toUpperCase();
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const project = useProject(key);
  const epic = useEpic(epicId);
  const [folded, setFolded] = useFolded(epicId, epic?.descriptionMd ?? '');
  const update = useCallback(
    (patch: Partial<ViewSearch>) =>
      void navigate({ search: (prev) => ({ ...prev, ...patch }), replace: true }),
    [navigate],
  );

  if (!project) return <MissingProject projectKey={key} />;
  if (!epic || epic.projectId !== project.id)
    return (
      <div className="mx-auto max-w-md px-6 py-24">
        <h1 className="text-xl font-medium">This epic doesn’t exist</h1>
        <p className="mt-2 text-fog">
          It may have been deleted. Its tickets are still in {project.name}.
        </p>
        <Link
          to="/p/$key"
          params={{ key }}
          className="mt-6 inline-block text-brass hover:text-brass-strong"
        >
          Go to {project.name}
        </Link>
      </div>
    );

  const pct = epic.progress.total
    ? Math.round((epic.progress.done / epic.progress.total) * 100)
    : 0;

  return (
    <div className="flex h-full flex-col">
      <PageHeader
        title={
          <>
            <Link
              to="/p/$key/overview"
              params={{ key }}
              className="flex min-w-0 items-center gap-2 font-normal text-fog hover:text-chart"
            >
              <ColorDot color={project.color} />
              <span className="truncate">{project.name}</span>
            </Link>
            <span className="text-mist">/</span>
            <ColorDot color={epic.color} />
            <span className="truncate">{epic.title}</span>
            <EpicStateBadge state={epic.state} />
          </>
        }
        actions={
          <>
            <EpicMenu epic={epic} projectKey={key} />
            <ViewActions
              view={search.view ?? 'list'}
              onView={(v) => update({ view: v === 'list' ? undefined : v })}
              projectKey={key}
              epicId={epic.id}
            />
          </>
        }
      />
      <EpicStateBanner epic={epic} />
      <div className="border-b border-rigging px-5 py-4">
        <div className="flex items-center gap-3">
          {epic.descriptionMd && (
            <button
              type="button"
              onClick={() => setFolded(!folded)}
              aria-expanded={!folded}
              aria-controls="epic-description"
              aria-label={folded ? 'Show description' : 'Hide description'}
              title={folded ? 'Show description' : 'Hide description'}
              className="-ml-1.5 grid size-6 shrink-0 place-items-center rounded text-mist hover:bg-deck hover:text-chart"
            >
              <ChevronRight
                size={15}
                className={cn('transition-transform', !folded && 'rotate-90')}
              />
            </button>
          )}
          <div
            className="h-1.5 max-w-64 flex-1 overflow-hidden rounded-full bg-deck"
            role="progressbar"
            aria-valuenow={pct}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-label="Progress"
          >
            <div
              className="h-full rounded-full transition-[width] duration-500"
              style={{ width: `${pct}%`, background: colorVar(epic.color) }}
            />
          </div>
          <span className="text-sm text-fog tabular-nums">
            {epic.progress.done} of {epic.progress.total} done
          </span>
          {epic.state === 'active' &&
            epic.progress.total > 0 &&
            epic.progress.done === epic.progress.total && (
              <Button
                variant="ghost"
                size="sm"
                className="text-brass"
                onClick={() => void setEpicState(epic, 'completed')}
              >
                <CircleCheck /> Mark epic complete
              </Button>
            )}
        </div>
        {epic.descriptionMd && folded ? (
          <button
            type="button"
            onClick={() => setFolded(false)}
            className="mt-2 block w-full max-w-3xl truncate text-left text-sm text-fog hover:text-chart"
          >
            {previewLine(epic.descriptionMd)}
          </button>
        ) : (
          <div id="epic-description">
            <EpicDescription epic={epic} />
          </div>
        )}
      </div>
      <div className="min-h-0 flex-1">
        {/* Epics default to the list: they're usually reviewed, not worked column by column. */}
        <TicketsView
          projectKey={key}
          search={{ ...search, view: search.view ?? 'list' }}
          update={update}
          epicId={epic.id}
        />
      </div>
    </div>
  );
}

function EpicDescription({ epic }: { epic: Epic }) {
  const [open, setOpen] = useState(Boolean(epic.descriptionMd));
  const pending = useRef<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const flush = () => {
    clearTimeout(timer.current);
    if (pending.current !== null && pending.current !== epic.descriptionMd)
      void updateEpic(epic.id, { descriptionMd: pending.current });
    pending.current = null;
  };
  useEffect(() => flush, []);
  if (!open)
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="mt-2 text-sm text-mist hover:text-fog"
      >
        + Add a description
      </button>
    );
  return (
    <div className="mt-3 max-w-3xl">
      <MarkdownEditor
        key={epic.id}
        value={epic.descriptionMd}
        autoFocus={!epic.descriptionMd}
        placeholder="What is this epic about? What does done look like?"
        onChange={(md) => {
          pending.current = md;
          clearTimeout(timer.current);
          timer.current = setTimeout(flush, 800);
        }}
        onBlur={flush}
      />
    </div>
  );
}

/** Says what a completed or archived epic means, with the way back. */
function EpicStateBanner({ epic }: { epic: Epic }) {
  if (epic.state === 'active') return null;
  const archived = epic.state === 'archived';
  return (
    <div
      className={cn(
        'flex items-center gap-2 border-b border-rigging px-5 py-2 text-sm',
        archived ? 'bg-brass-wash' : 'bg-hull',
      )}
    >
      {archived ? (
        <Archive size={14} className="shrink-0 text-brass" />
      ) : (
        <CircleCheck size={14} className="shrink-0 text-fog" />
      )}
      <span>
        {archived
          ? 'This epic is archived. It’s hidden from the sidebar and epic pickers.'
          : 'This epic is complete. It’s hidden from the sidebar.'}
      </span>
      <Button
        variant="ghost"
        size="sm"
        className="ml-auto"
        onClick={() => void setEpicState(epic, 'active')}
      >
        {archived ? (
          <>
            <ArchiveRestore /> Restore
          </>
        ) : (
          <>
            <RotateCcw /> Reopen
          </>
        )}
      </Button>
    </div>
  );
}

/** Long descriptions start folded; an explicit choice is remembered per epic. */
function useFolded(epicId: string, description: string): [boolean, (v: boolean) => void] {
  const storageKey = `helm:epic-folded:${epicId}`;
  const readChoice = () => {
    try {
      const v = localStorage.getItem(storageKey);
      return v === null ? null : v === '1';
    } catch {
      return null; // Storage unavailable: use the default.
    }
  };
  const [choice, setChoice] = useState<boolean | null>(readChoice);
  useEffect(() => setChoice(readChoice()), [epicId]);
  const set = (v: boolean) => {
    setChoice(v);
    try {
      localStorage.setItem(storageKey, v ? '1' : '0');
    } catch {
      // Not remembered; fine.
    }
  };
  const long = description.length > 400 || description.split('\n').length > 8;
  return [choice ?? long, set];
}

/** The description's first meaningful line, without Markdown punctuation. */
function previewLine(md: string): string {
  const line = md
    .split('\n')
    .map((l) => l.trim())
    .find((l) => l && !/^(```|---|\|)/.test(l));
  return (line ?? '')
    .replace(/^(#{1,6}\s+|[-*+]\s+|>\s*|\d+\.\s+)/, '')
    .replace(/[*_`~]+/g, '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1');
}
