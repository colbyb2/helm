import { MutationCache, QueryCache, QueryClient } from '@tanstack/react-query';
import { isApiError } from './api.ts';

let onUnauthenticated: () => void = () => {};

/** Called by main.tsx once the router exists: re-runs route guards on 401. */
export function setUnauthenticatedHandler(fn: () => void) {
  onUnauthenticated = fn;
}

/**
 * If the session ends mid-use (expired, or revoked from another device),
 * any API call returns 401. Mark the user signed out and re-run route
 * guards, which send them to the login page and back afterwards.
 */
function handleError(err: unknown) {
  if (!isApiError(err, 'unauthenticated')) return;
  queryClient.setQueryData(['auth', 'state'], (s: object | undefined) =>
    s ? { ...s, authenticated: false } : s,
  );
  onUnauthenticated();
}

/** One app-wide client, importable outside React (commands, ops). */
export const queryClient: QueryClient = new QueryClient({
  queryCache: new QueryCache({ onError: handleError }),
  mutationCache: new MutationCache({ onError: handleError }),
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      refetchOnWindowFocus: true,
      retry: (count, err) => !isApiError(err) && count < 1,
    },
  },
});
