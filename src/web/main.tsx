import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { MutationCache, QueryCache, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider, createRouter } from '@tanstack/react-router';
import { isApiError } from './lib/api.ts';
import { config } from './lib/config.ts';
import { initTheme } from './lib/theme.ts';
import { routeTree } from './routeTree.gen.ts';
import './styles.css';

initTheme();

/**
 * If the session ends mid-use (expired, or revoked from another device),
 * any API call returns 401. Mark the user signed out and re-run route guards,
 * which send them to the login page and back here afterwards.
 */
function onUnauthenticated(err: unknown) {
  if (!isApiError(err, 'unauthenticated')) return;
  queryClient.setQueryData(['auth', 'state'], (s: object | undefined) =>
    s ? { ...s, authenticated: false } : s,
  );
  void router.invalidate();
}

const queryClient: QueryClient = new QueryClient({
  queryCache: new QueryCache({ onError: onUnauthenticated }),
  mutationCache: new MutationCache({ onError: onUnauthenticated }),
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      refetchOnWindowFocus: true,
      retry: (count, err) => !isApiError(err) && count < 1,
    },
  },
});

const router = createRouter({
  routeTree,
  basepath: config.basePath || '/',
  context: { queryClient },
  defaultPreload: 'intent',
  defaultPreloadStaleTime: 0,
  scrollRestoration: true,
});

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  </StrictMode>,
);
