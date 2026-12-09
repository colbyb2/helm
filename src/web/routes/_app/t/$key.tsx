import { createFileRoute, useRouter } from '@tanstack/react-router';
import { TicketView } from '@/components/tickets/TicketView';
import { ticketQuery } from '@/lib/data';

export const Route = createFileRoute('/_app/t/$key')({
  loader: ({ context, params }) => {
    void context.queryClient.prefetchQuery(ticketQuery(params.key));
  },
  component: TicketPage,
});

function TicketPage() {
  const { key } = Route.useParams();
  const router = useRouter();
  return <TicketView ticketKey={key} mode="page" onClose={() => router.history.back()} />;
}
