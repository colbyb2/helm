import { useMemo } from 'react';
import { useInfiniteQuery } from '@tanstack/react-query';
import { createFileRoute, Link } from '@tanstack/react-router';
import { Bot, Check, ChevronDown } from 'lucide-react';
import type { ActivityItem } from '@shared/types';
import { PageHeader } from '@/components/PageHeader';
import { AgentFeed } from '@/components/tickets/AgentFeed';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { activityQuery, useBootstrap } from '@/lib/data';

interface ActivitySearch {
  /** "token:<id>" for one agent; absent for all agents. */
  agent?: string;
}

export const Route = createFileRoute('/_app/activity')({
  validateSearch: (raw: Record<string, unknown>): ActivitySearch => ({
    agent: typeof raw.agent === 'string' && raw.agent.startsWith('token:') ? raw.agent : undefined,
  }),
  component: ActivityPage,
});

function dayLabel(ms: number) {
  const d = new Date(ms);
  const today = new Date();
  const yesterday = new Date();
  yesterday.setDate(today.getDate() - 1);
  if (d.toDateString() === today.toDateString()) return 'Today';
  if (d.toDateString() === yesterday.toDateString()) return 'Yesterday';
  return d.toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' });
}

function ActivityPage() {
  const { agent } = Route.useSearch();
  const navigate = Route.useNavigate();
  const b = useBootstrap();
  const agents = Object.entries(b?.actors ?? {});
  const q = useInfiniteQuery(activityQuery({ agentsOnly: !agent, actor: agent }));

  const days = useMemo(() => {
    const groups: [string, ActivityItem[]][] = [];
    for (const item of q.data?.pages.flatMap((p) => p.items) ?? []) {
      const label = dayLabel(item.createdAt);
      const last = groups.at(-1);
      if (last?.[0] === label) last[1].push(item);
      else groups.push([label, [item]]);
    }
    return groups;
  }, [q.data]);

  return (
    <>
      <PageHeader
        title="Agent activity"
        actions={
          agents.length > 0 && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="sm" className="text-fog">
                  <Bot /> {agent ? (b?.actors[agent] ?? 'Agent') : 'All agents'} <ChevronDown />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onSelect={() => void navigate({ search: {} })}>
                  All agents {!agent && <Check className="ml-auto text-brass" />}
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                {agents.map(([id, name]) => (
                  <DropdownMenuItem
                    key={id}
                    onSelect={() => void navigate({ search: { agent: id } })}
                  >
                    {name} {agent === id && <Check className="ml-auto text-brass" />}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          )
        }
      />
      <div className="mx-auto max-w-4xl px-4 py-6 md:px-6">
        {q.isPending ? null : days.length === 0 ? (
          <div className="max-w-md py-16">
            <p className="font-medium">No agent activity yet</p>
            <p className="mt-1.5 text-fog">
              When Claude Code or another agent works on tickets through Helm’s MCP server, every
              change it makes shows up here, newest first.
            </p>
            <Button asChild className="mt-5">
              <Link to="/settings" hash="api-tokens">
                Connect an agent
              </Link>
            </Button>
          </div>
        ) : (
          days.map(([label, items]) => (
            <section key={label} className="mb-6">
              <h2 className="mb-1 px-2 text-xs font-medium text-mist">{label}</h2>
              <AgentFeed items={items} />
            </section>
          ))
        )}
        {q.hasNextPage && (
          <Button
            variant="ghost"
            size="sm"
            disabled={q.isFetchingNextPage}
            onClick={() => void q.fetchNextPage()}
          >
            Load older
          </Button>
        )}
      </div>
    </>
  );
}
