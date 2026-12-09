import { Outlet, createFileRoute, redirect } from '@tanstack/react-router';
import { AppShell } from '@/components/AppShell';
import { ReauthProvider } from '@/components/auth/ReauthProvider';
import { authStateQuery } from '@/lib/auth';
import { bootstrapQuery } from '@/lib/data';
import { config } from '@/lib/config';

/** Everything behind sign-in. Redirects to setup or login when needed. */
export const Route = createFileRoute('/_app')({
  beforeLoad: async ({ context, location }) => {
    const state = await context.queryClient.fetchQuery(authStateQuery);
    if (state.setupRequired) throw redirect({ to: '/setup' });
    if (!state.authenticated) {
      // `next` is a full server path, so it can also point at sibling apps (forward_auth).
      throw redirect({ to: '/login', search: { next: `${config.basePath}${location.href}` } });
    }
  },
  // Projects, epics and agent names: everything the shell needs, in one request.
  loader: ({ context }) => context.queryClient.ensureQueryData(bootstrapQuery),
  component: () => (
    <ReauthProvider>
      <AppShell>
        <Outlet />
      </AppShell>
    </ReauthProvider>
  ),
});
