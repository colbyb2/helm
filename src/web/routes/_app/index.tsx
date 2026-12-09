import { useEffect, useMemo, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { createFileRoute, Link } from '@tanstack/react-router';
import { Plus } from 'lucide-react';
import type { TicketSummary } from '@shared/types';
import { HelmMark } from '@/components/HelmMark';
import { PageHeader } from '@/components/PageHeader';
import { AgentFeed } from '@/components/tickets/AgentFeed';
import { TicketLine } from '@/components/tickets/TicketLine';
import { Button } from '@/components/ui/button';
import { focusQuery, useBootstrap, useProjects } from '@/lib/data';
import { openQuickCreate, setUi } from '@/lib/ui-store';

export const Route = createFileRoute('/_app/')({
  loader: ({ context }) => {
    void context.queryClient.prefetchQuery(focusQuery());
  },
  component: FocusPage,
});

function FocusPage() {
  const projects = useProjects();
  const b = useBootstrap();
  const { data: focus } = useQuery(focusQuery());

  const sections = useMemo(
    () =>
      focus
        ? ([
            ['In progress', focus.inProgress, 'Nothing in progress. Pick something from a board.'],
            ['Waiting for your review', focus.inReview, 'Nothing waiting on you.'],
            ['Due soon', focus.dueSoon, 'Nothing due in the next 3 days.'],
          ] as const)
        : [],
    [focus],
  );

  // J/K walk every ticket on the page.
  useEffect(() => {
    setUi({ visible: sections.flatMap(([, list]) => list.map((t) => t.key)) });
  }, [sections]);

  if (b && projects.length === 0) return <Welcome />;

  return (
    <>
      <PageHeader
        title="Focus"
        actions={
          <Button size="sm" onClick={() => openQuickCreate()}>
            <Plus /> <span className="hidden sm:inline">New ticket</span>
          </Button>
        }
      />
      <div className="mx-auto flex max-w-4xl flex-col gap-8 px-4 py-6 md:px-6">
        {sections.map(([title, list, empty]) => (
          <FocusSection key={title} title={title} count={list.length}>
            {list.length ? (
              list.map((t: TicketSummary) => <TicketLine key={t.key} ticket={t} />)
            ) : (
              <Empty>{empty}</Empty>
            )}
          </FocusSection>
        ))}
        {focus && (
          <FocusSection
            title="Recent agent activity"
            count={focus.agentActivity.length}
            action={
              <Link to="/activity" className="text-xs text-mist hover:text-fog">
                View all
              </Link>
            }
          >
            {focus.agentActivity.length ? (
              <AgentFeed items={focus.agentActivity.slice(0, 12)} />
            ) : (
              <Empty>
                No agent activity in the last 48 hours. Agents connect over MCP with an API token.
              </Empty>
            )}
          </FocusSection>
        )}
      </div>
    </>
  );
}

function FocusSection({
  title,
  count,
  action,
  children,
}: {
  title: string;
  count: number;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section>
      <header className="mb-1 flex h-8 items-center gap-2 px-2">
        <h2 className="text-sm font-medium">{title}</h2>
        {count > 0 && <span className="text-sm text-mist tabular-nums">{count}</span>}
        <div className="ml-auto">{action}</div>
      </header>
      {children}
    </section>
  );
}

function Empty({ children }: { children: ReactNode }) {
  return <p className="px-2 py-2 text-sm text-mist">{children}</p>;
}

function Welcome() {
  return (
    <>
      <PageHeader title="Focus" />
      <section className="mx-auto flex max-w-md flex-col items-start px-6 py-24">
        <HelmMark size={28} />
        <h2 className="mt-5 text-xl font-medium tracking-tight">Nothing on deck yet</h2>
        <p className="mt-2 text-fog">
          This page gathers what matters across every project: tickets in progress, work waiting for
          your review, and anything due soon. Start by creating a project.
        </p>
        <Button className="mt-6" onClick={() => setUi({ newProject: true })}>
          <Plus /> New project
        </Button>
        <p className="mt-4 text-sm text-mist">
          Tip: press <kbd className="rounded border border-rigging bg-deck px-1 text-xs">⌘K</kbd>{' '}
          anywhere to search or run any command.
        </p>
      </section>
    </>
  );
}
