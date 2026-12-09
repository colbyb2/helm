import { Link } from '@tanstack/react-router';

export function MissingProject({ projectKey }: { projectKey: string }) {
  return (
    <div className="mx-auto max-w-md px-6 py-24">
      <h1 className="text-xl font-medium">No project “{projectKey}”</h1>
      <p className="mt-2 text-fog">It may have been deleted, or the link has a typo.</p>
      <Link to="/" className="mt-6 inline-block text-brass hover:text-brass-strong">
        Go to Focus
      </Link>
    </div>
  );
}
