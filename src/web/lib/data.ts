import { infiniteQueryOptions, queryOptions, useQuery } from '@tanstack/react-query';
import type { Actor } from '@shared/constants';
import type {
  ActivityItem,
  Epic,
  Focus,
  Project,
  SearchResult,
  TicketDetail,
  TicketSummary,
  TrashItem,
} from '@shared/types';
import { api } from './api.ts';
import { localToday } from './dates.ts';

export interface Bootstrap {
  projects: Project[];
  epics: Epic[];
  /** "token:<id>" → token name, for activity and claims. */
  actors: Record<string, string>;
}

/** Board/list data refreshes every 30s while visible (live push comes in v1.1). */
const LIVE = { refetchInterval: 30_000 } as const;

export const bootstrapQuery = queryOptions({
  queryKey: ['bootstrap'],
  queryFn: () => api<Bootstrap>('/api/bootstrap'),
  ...LIVE,
});

/**
 * Every ticket in a project, list fields only. The server sends an ETag and
 * `no-cache`, so the browser revalidates and usually gets a 304.
 */
export const ticketsQuery = (projectKey: string) =>
  queryOptions({
    queryKey: ['tickets', projectKey],
    queryFn: () => api<TicketSummary[]>(`/api/projects/${projectKey}/tickets`),
    ...LIVE,
  });

export const ticketQuery = (key: string) =>
  queryOptions({
    queryKey: ['ticket', key.toUpperCase()],
    queryFn: () => api<TicketDetail>(`/api/tickets/${encodeURIComponent(key)}`),
  });

export const focusQuery = () =>
  queryOptions({
    queryKey: ['focus'],
    queryFn: () => api<Focus>(`/api/focus?today=${localToday()}`),
    ...LIVE,
  });

export const searchQuery = (q: string) =>
  queryOptions({
    queryKey: ['search', q],
    queryFn: () => api<SearchResult[]>(`/api/search?q=${encodeURIComponent(q)}`),
    enabled: q.trim().length > 0,
    staleTime: 10_000,
    placeholderData: (prev) => prev,
  });

export const activityQuery = (filter: {
  ticket?: string;
  project?: string;
  agentsOnly?: boolean;
  actor?: string;
}) =>
  infiniteQueryOptions({
    queryKey: ['activity', filter],
    queryFn: ({ pageParam }) => {
      const p = new URLSearchParams();
      if (filter.ticket) p.set('ticket', filter.ticket);
      if (filter.project) p.set('project', filter.project);
      if (filter.agentsOnly) p.set('agentsOnly', '1');
      if (filter.actor) p.set('actor', filter.actor);
      if (pageParam) p.set('cursor', pageParam);
      return api<{ items: ActivityItem[]; nextCursor: string | null }>(`/api/activity?${p}`);
    },
    initialPageParam: '',
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });

export const trashQuery = queryOptions({
  queryKey: ['trash'],
  queryFn: () => api<TrashItem[]>('/api/trash'),
});

// ── Lookups over the bootstrap data ───────────────────────────────────────

export function useBootstrap() {
  return useQuery(bootstrapQuery).data;
}

export function useProjects() {
  const b = useBootstrap();
  return b?.projects.filter((p) => !p.archivedAt) ?? [];
}

export function useProject(key: string | undefined) {
  const b = useBootstrap();
  return key ? b?.projects.find((p) => p.key === key.toUpperCase()) : undefined;
}

export function useProjectById(id: string | undefined) {
  const b = useBootstrap();
  return id ? b?.projects.find((p) => p.id === id) : undefined;
}

/** Active and completed epics of a project, in order (archived hidden). */
export function useEpics(projectId: string | undefined) {
  const b = useBootstrap();
  return b?.epics.filter((e) => e.projectId === projectId && e.state !== 'archived') ?? [];
}

export function useEpic(id: string | null | undefined) {
  const b = useBootstrap();
  return id ? b?.epics.find((e) => e.id === id) : undefined;
}

/** "You" for the owner, the token's name for agents. */
export function useActorName() {
  const b = useBootstrap();
  return (actor: Actor) => (actor === 'owner' ? 'You' : (b?.actors[actor] ?? 'Deleted token'));
}

export const isAgent = (actor: Actor) => actor.startsWith('token:');
