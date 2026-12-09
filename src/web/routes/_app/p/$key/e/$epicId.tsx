import { useCallback, useEffect, useRef, useState } from 'react';
import { createFileRoute, Link } from '@tanstack/react-router';
import { Check, ChevronDown, Pencil, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { MarkdownEditor } from '@/components/editor';
import { PageHeader } from '@/components/PageHeader';
import { ColorDot, colorVar } from '@/components/tickets/atoms';
import { TicketsView } from '@/components/tickets/TicketsView';
import { ViewActions } from '@/components/tickets/ViewToggle';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { ticketsQuery, useEpic, useProject } from '@/lib/data';
import { parseViewSearch, type ViewSearch } from '@/lib/filters';
import { goTo } from '@/lib/nav';
import { deleteEpic, updateEpic } from '@/lib/ops';
import { setUi } from '@/lib/ui-store';
import { MissingProject } from '@/components/tickets/MissingProject';
import type { Epic } from '@shared/types';

export const Route = createFileRoute('/_app/p/$key/e/$epicId')({
  validateSearch: (raw: Record<string, unknown>): ViewSearch => parseViewSearch(raw),
  loader: ({ context, params }) => {
    void context.queryClient.prefetchQuery(ticketsQuery(params.key.toUpperCase()));
  },
  component: EpicPage,
});

const STATE_LABELS: Record<Epic['state'], string> = {
  active: 'Active',
  completed: 'Completed',
  archived: 'Archived',
};

function EpicPage() {
  const { key: rawKey, epicId } = Route.useParams();
  const key = rawKey.toUpperCase();
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const project = useProject(key);
  const epic = useEpic(epicId);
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
              to="/p/$key"
              params={{ key }}
              className="flex min-w-0 items-center gap-2 font-normal text-fog hover:text-chart"
            >
              <ColorDot color={project.color} />
              <span className="truncate">{project.name}</span>
            </Link>
            <span className="text-mist">/</span>
            <ColorDot color={epic.color} />
            <span className="truncate">{epic.title}</span>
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
      <div className="border-b border-rigging px-5 py-4">
        <div className="flex items-center gap-3">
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
          {epic.state !== 'active' && (
            <span className="rounded bg-deck px-1.5 py-0.5 text-xs text-fog">
              {STATE_LABELS[epic.state]}
            </span>
          )}
        </div>
        <EpicDescription epic={epic} />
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

function EpicMenu({ epic, projectKey }: { epic: Epic; projectKey: string }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="sm" className="text-fog">
          {STATE_LABELS[epic.state]} <ChevronDown />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {(['active', 'completed', 'archived'] as const).map((s) => (
          <DropdownMenuItem key={s} onSelect={() => void updateEpic(epic.id, { state: s })}>
            {STATE_LABELS[s]}
            {epic.state === s && <Check className="ml-auto text-brass" />}
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => setUi({ epicDialog: { open: true, epicId: epic.id } })}>
          <Pencil /> Edit…
        </DropdownMenuItem>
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
              goTo('/p/$key', { key: projectKey });
            }
          }}
        >
          <Trash2 /> Delete epic
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
