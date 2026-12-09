import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider, createRouter } from '@tanstack/react-router';
import { config } from './lib/config.ts';
import { setRouter } from './lib/nav.ts';
import { queryClient, setUnauthenticatedHandler } from './lib/query.ts';
import { initTheme } from './lib/theme.ts';
import { routeTree } from './routeTree.gen.ts';
import './styles.css';

initTheme();

const router = createRouter({
  routeTree,
  basepath: config.basePath || '/',
  context: { queryClient },
  defaultPreload: 'intent',
  defaultPreloadStaleTime: 0,
  scrollRestoration: true,
});

setRouter(router);
setUnauthenticatedHandler(() => void router.invalidate());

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
