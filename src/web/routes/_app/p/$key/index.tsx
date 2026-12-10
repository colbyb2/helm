import { useCallback } from 'react';
import { createFileRoute } from '@tanstack/react-router';
import { ProjectTabs } from '@/components/docs/ProjectTabs';
import { PageHeader } from '@/components/PageHeader';
import { ArchivedBanner } from '@/components/tickets/ArchivedBanner';
import { MissingProject } from '@/components/tickets/MissingProject';
import { ColorDot } from '@/components/tickets/atoms';
import { TicketsView } from '@/components/tickets/TicketsView';
import { ViewActions } from '@/components/tickets/ViewToggle';
import { ticketsQuery, useProject } from '@/lib/data';
import { parseViewSearch, type ViewSearch } from '@/lib/filters';

export const Route = createFileRoute('/_app/p/$key/')({
  validateSearch: (raw: Record<string, unknown>): ViewSearch => parseViewSearch(raw),
  // Start fetching tickets alongside the route chunk.
  loader: ({ context, params }) => {
    void context.queryClient.prefetchQuery(ticketsQuery(params.key.toUpperCase()));
  },
  component: ProjectPage,
});

function ProjectPage() {
  const { key: rawKey } = Route.useParams();
  const key = rawKey.toUpperCase();
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const project = useProject(key);
  const update = useCallback(
    (patch: Partial<ViewSearch>) =>
      void navigate({ search: (prev) => ({ ...prev, ...patch }), replace: true }),
    [navigate],
  );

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
        nav={<ProjectTabs projectKey={key} active="tickets" />}
        actions={
          <ViewActions
            view={search.view ?? 'board'}
            onView={(v) => update({ view: v === 'board' ? undefined : v })}
            projectKey={key}
          />
        }
      />
      {project.archivedAt && <ArchivedBanner projectKey={key} />}
      <div className="min-h-0 flex-1">
        <TicketsView projectKey={key} search={search} update={update} />
      </div>
    </div>
  );
}
