import { createFileRoute } from '@tanstack/react-router';
import { Plus } from 'lucide-react';
import { HelmMark } from '../components/HelmMark.tsx';
import { PageHeader } from '../components/PageHeader.tsx';

export const Route = createFileRoute('/')({
  component: FocusPage,
});

function FocusPage() {
  return (
    <>
      <PageHeader title="Focus" />
      <section className="mx-auto flex max-w-md flex-col items-start px-6 py-24">
        <HelmMark size={28} />
        <h2 className="mt-5 text-xl font-medium tracking-tight">Nothing on deck yet</h2>
        <p className="mt-2 text-fog">
          Tickets that are in progress, waiting for your review, or due soon appear here, across
          every project. Start by creating a project.
        </p>
        <button
          type="button"
          disabled
          title="Available once projects are built"
          className="mt-6 inline-flex h-8 items-center gap-1.5 rounded-md bg-brass px-3 text-sm font-medium text-brass-ink hover:bg-brass-strong disabled:cursor-not-allowed disabled:opacity-50"
        >
          <Plus size={15} />
          New project
        </button>
      </section>
    </>
  );
}
