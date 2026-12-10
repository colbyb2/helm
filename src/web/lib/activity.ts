import {
  PRIORITY_LABELS,
  STATUS_LABELS,
  type Priority,
  type TicketStatus,
} from '@shared/constants';
import type { ActivityItem } from '@shared/types';
import { formatDue } from './dates.ts';

const RELATION_WORDS: Record<string, string> = {
  blocks: 'blocks',
  blocked_by: 'is blocked by',
  relates: 'relates to',
  duplicate: 'duplicates',
};

/**
 * One line per activity entry, without the actor: "changed status from
 * Todo to In Progress". `epicTitle` resolves epic ids.
 */
export function describeActivity(
  item: ActivityItem,
  epicTitle: (id: string) => string | undefined,
): string[] {
  const c = item.changes ?? {};
  const pair = (k: string) => c[k] as [unknown, unknown] | undefined;
  switch (item.action) {
    case 'ticket.created':
      return ['created the ticket'];
    case 'ticket.deleted':
      return ['deleted the ticket'];
    case 'ticket.restored':
      return ['restored the ticket'];
    case 'ticket.moved': {
      const [from, to] = pair('key') ?? [];
      return [`moved ${String(from)} → ${String(to)}`];
    }
    case 'comment.added': {
      const kind = pair('kind')?.[1];
      return [
        kind === 'completion'
          ? 'posted a completion summary'
          : kind === 'progress'
            ? 'posted a progress update'
            : 'commented',
      ];
    }
    case 'work.started':
      return [pair('claimedBy') ? 'took over the work' : 'started working on it'];
    case 'work.completed': {
      const to = pair('status')?.[1] as TicketStatus | undefined;
      return [`finished work${to ? ` and moved it to ${STATUS_LABELS[to]}` : ''}`];
    }
    case 'work.released':
      return [
        item.actor === 'owner' && pair('claimedBy')
          ? 'released the agent’s claim (token revoked)'
          : 'stopped working on it',
      ];
    case 'work.expired':
      return ['released a stale claim (no agent activity for 24 hours)'];
    case 'comment.deleted':
      return ['deleted a comment'];
    case 'comment.restored':
      return ['restored a comment'];
    case 'attachment.added':
      return [`attached ${String(pair('filename')?.[1] ?? 'a file')}`];
    case 'attachment.removed':
      return [`removed ${String(pair('filename')?.[0] ?? 'a file')}`];
    case 'link.added':
      return [`added a link`];
    case 'link.removed':
      return [`removed a link`];
    case 'relation.added':
    case 'relation.removed': {
      const [type, value] = Object.entries(c)[0] ?? [];
      const [before, after] = (value as [unknown, unknown] | undefined) ?? [];
      const verb = item.action === 'relation.added' ? 'marked' : 'unmarked';
      return [
        `${verb} as ${RELATION_WORDS[type ?? ''] ?? 'related to'} ${String(after ?? before)}`,
      ];
    }
    case 'ticket.updated':
      return Object.entries(c).map(([field, value]) => describeField(field, value, epicTitle));
    case 'project.created':
      return ['created the project'];
    case 'project.archived':
      return ['archived the project'];
    case 'project.unarchived':
      return ['unarchived the project'];
    case 'project.updated':
      return ['updated the project'];
    case 'epic.created':
      return ['created an epic'];
    case 'epic.updated':
      return ['updated an epic'];
    case 'epic.deleted':
      return ['deleted an epic'];
    case 'doc.created':
      return ['created the doc'];
    case 'doc.uploaded':
      return ['uploaded'];
    case 'doc.updated': {
      const out: string[] = [];
      const title = pair('title');
      if (title) out.push(`renamed the doc to “${String(title[1])}”`);
      if (c.bodyMd) out.push('edited the doc');
      return out.length ? out : ['edited the doc'];
    }
    case 'doc.pinned':
      return ['pinned'];
    case 'doc.unpinned':
      return ['unpinned'];
    case 'doc.deleted':
      return ['deleted'];
    case 'doc.restored':
      return ['restored'];
    default:
      return [item.action.replace('.', ' ')];
  }
}

function describeField(
  field: string,
  value: [unknown, unknown] | true,
  epicTitle: (id: string) => string | undefined,
): string {
  if (value === true)
    return field === 'descriptionMd' ? 'edited the description' : `changed ${field}`;
  const [from, to] = value;
  switch (field) {
    case 'status':
      return `changed status from ${STATUS_LABELS[from as TicketStatus]} to ${STATUS_LABELS[to as TicketStatus]}`;
    case 'priority':
      return `set priority to ${PRIORITY_LABELS[to as Priority]}`;
    case 'title':
      return `renamed to “${String(to)}”`;
    case 'dueDate':
      return to ? `set due date to ${formatDue(String(to))}` : 'removed the due date';
    case 'epicId':
      return to ? `moved to epic ${epicTitle(String(to)) ?? '(deleted)'}` : 'removed from its epic';
    default:
      return `changed ${field}`;
  }
}
