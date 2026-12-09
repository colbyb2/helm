import { createFileRoute } from '@tanstack/react-router';
import { PageHeader } from '../components/PageHeader.tsx';

export const Route = createFileRoute('/settings')({
  component: SettingsPage,
});

function SettingsPage() {
  return (
    <>
      <PageHeader title="Settings" />
      <p className="mx-auto max-w-md px-6 py-24 text-fog">
        Sign-in methods, sessions, API tokens for agents, and theme settings live here.
      </p>
    </>
  );
}
