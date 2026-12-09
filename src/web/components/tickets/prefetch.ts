import { ticketQuery } from '@/lib/data';
import { queryClient } from '@/lib/query';

/** Warm the full ticket on hover/keyboard focus so opening it is instant. */
export function prefetchTicket(key: string) {
  void queryClient.prefetchQuery({ ...ticketQuery(key), staleTime: 15_000 });
}
