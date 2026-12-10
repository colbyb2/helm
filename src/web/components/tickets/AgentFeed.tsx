import { Bot, FileText } from 'lucide-react';
import type { ActivityItem } from '@shared/types';
import { describeActivity } from '@/lib/activity';
import { useActorName, useBootstrap } from '@/lib/data';
import { timeAgo } from '@/lib/format';
import { goTo, peekTicket } from '@/lib/nav';

/** Agent actions, one line each; clicking opens the ticket or doc. */
export function AgentFeed({ items }: { items: ActivityItem[] }) {
  const actorName = useActorName();
  const b = useBootstrap();
  const epicTitle = (id: string) => b?.epics.find((e) => e.id === id)?.title;
  /** Where a doc entry leads (not for deleted docs, which would 404). */
  const docTarget = (a: ActivityItem) => {
    const key = b?.projects.find((p) => p.id === a.projectId)?.key;
    return a.documentId && key && a.action !== 'doc.deleted'
      ? { key, docId: a.documentId }
      : undefined;
  };
  return (
    <ol>
      {items.map((a) => (
        <li key={a.id}>
          <button
            type="button"
            disabled={!a.ticketKey && !docTarget(a)}
            onClick={() => {
              const doc = docTarget(a);
              if (a.ticketKey) peekTicket(a.ticketKey);
              else if (doc) goTo('/p/$key/docs/$docId', doc);
            }}
            className="flex min-h-9 w-full items-center gap-2.5 rounded-md px-2 py-1.5 text-left text-sm hover:bg-deck/70 disabled:hover:bg-transparent"
          >
            <Bot size={14} className="shrink-0 text-brass" />
            <span className="min-w-0 flex-1 truncate">
              <span className="text-brass">{actorName(a.actor)}</span>{' '}
              <span className="text-fog">{describeActivity(a, epicTitle).join(', ')}</span>
              {a.ticketKey ? (
                <>
                  {' '}
                  <span className="font-mono text-xs text-mist">{a.ticketKey}</span>{' '}
                  <span>{a.ticketTitle}</span>
                </>
              ) : (
                a.documentTitle && (
                  <>
                    {' '}
                    <FileText size={13} className="inline align-[-2px] text-mist" />{' '}
                    <span>{a.documentTitle}</span>
                  </>
                )
              )}
            </span>
            <span className="shrink-0 text-xs text-mist">{timeAgo(a.createdAt)}</span>
          </button>
        </li>
      ))}
    </ol>
  );
}
