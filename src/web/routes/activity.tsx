import { createFileRoute } from '@tanstack/react-router';
import { PageHeader } from '../components/PageHeader.tsx';

export const Route = createFileRoute('/activity')({
  component: ActivityPage,
});

function ActivityPage() {
  return (
    <>
      <PageHeader title="Agent activity" />
      <p className="mx-auto max-w-md px-6 py-24 text-fog">
        Changes made by your agents show up here, newest first.
      </p>
    </>
  );
}
