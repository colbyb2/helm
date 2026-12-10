import { createFileRoute, Link, redirect } from '@tanstack/react-router';
import { docQuery } from '@/lib/docs';

/**
 * Doc links in Markdown (`doc:<id>`) point here; the doc's project is looked
 * up and the browser lands on /p/<key>/docs/<id>.
 */
export const Route = createFileRoute('/_app/d/$docId')({
  loader: async ({ context, params }) => {
    const doc = await context.queryClient.ensureQueryData(docQuery(params.docId));
    throw redirect({
      to: '/p/$key/docs/$docId',
      params: { key: doc.projectKey, docId: doc.id },
      replace: true,
    });
  },
  errorComponent: () => (
    <div className="mx-auto max-w-md px-6 py-24">
      <h1 className="text-xl font-medium">This doc doesn’t exist</h1>
      <p className="mt-2 text-fog">
        It may have been deleted. Deleted docs stay in the Trash (Settings) for 30 days.
      </p>
      <Link to="/" className="mt-6 inline-block text-brass hover:text-brass-strong">
        Go to Focus
      </Link>
    </div>
  ),
});
