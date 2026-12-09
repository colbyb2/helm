import { Link, Outlet, createRootRouteWithContext } from '@tanstack/react-router';
import type { QueryClient } from '@tanstack/react-query';
import { Toaster } from '@/components/ui/sonner';
import { TooltipProvider } from '@/components/ui/tooltip';

export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  component: () => (
    <TooltipProvider delayDuration={400}>
      <Outlet />
      <Toaster />
    </TooltipProvider>
  ),
  notFoundComponent: () => (
    <div className="mx-auto max-w-md px-6 py-24">
      <h1 className="text-xl font-medium">This page doesn't exist</h1>
      <p className="mt-2 text-fog">The link may be old, or the item was moved or deleted.</p>
      <Link to="/" className="mt-6 inline-block text-brass hover:text-brass-strong">
        Go to Focus
      </Link>
    </div>
  ),
});
