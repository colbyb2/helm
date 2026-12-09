import type { AnyRouter } from '@tanstack/react-router';

/**
 * Navigation helpers usable outside components (commands, toasts).
 * main.tsx registers the router once it exists.
 */
let router: AnyRouter | null = null;

export function setRouter(r: AnyRouter) {
  router = r;
}

type Search = Record<string, unknown>;

/** Opens a ticket in the peek panel on top of the current page. */
export function peekTicket(key: string | null) {
  void router?.navigate({
    to: '.',
    search: (prev: Search) => ({ ...prev, t: key ?? undefined }),
    replace: key === null,
  } as never);
}

export function openTicketPage(key: string) {
  void router?.navigate({ to: '/t/$key', params: { key } } as never);
}

export function goTo(to: string, params?: Record<string, string>) {
  void router?.navigate({ to, params } as never);
}

/** The currently peeked ticket key, if any. */
export function currentPeek(): string | null {
  const s = router?.state.location.search as Search | undefined;
  return typeof s?.t === 'string' ? s.t : null;
}

/** Where the user is: route params and search of the deepest match. */
export function routeContext(): {
  routeId: string;
  params: Record<string, string>;
  search: Search;
} {
  const match = router?.state.matches.at(-1);
  return {
    routeId: match?.routeId ?? '',
    params: (match?.params ?? {}) as Record<string, string>,
    search: (router?.state.location.search ?? {}) as Search,
  };
}

/** Merges into the current URL's search params. */
export function updateSearch(patch: Search) {
  void router?.navigate({ to: '.', search: (prev: Search) => ({ ...prev, ...patch }) } as never);
}
