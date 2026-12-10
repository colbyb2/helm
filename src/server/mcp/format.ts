import {
  PRIORITY_LABELS,
  STATUS_LABELS,
  type Priority,
  type TicketStatus,
} from '../../shared/constants.ts';
import type {
  ActivityItem,
  Attachment,
  Comment,
  DocumentSummary,
  Epic,
  Project,
  TicketDetail,
  TicketSummary,
} from '../../shared/types.ts';
import { listEpics, tokenNames, type Ctx } from '../core/index.ts';

/**
 * Plain-text renderings for tool results. Agents read these, so they're
 * compact, consistent, and carry the keys and ids needed for the next call.
 * (Structured JSON goes alongside in structuredContent.)
 */

/** Lazily loaded names for ids that appear in results, cached per request. */
export class Names {
  private epics?: Map<string, string>;
  private tokens?: Map<string, string>;
  private ctx: Ctx;
  constructor(ctx: Ctx) {
    this.ctx = ctx;
  }

  epic(id: string | null): string | null {
    if (!id) return null;
    this.epics ??= new Map(
      listEpics(this.ctx, { includeArchived: true }).map((e) => [e.id, e.title]),
    );
    return this.epics.get(id) ?? null;
  }

  actor(actor: string): string {
    if (actor === 'owner') return 'Owner';
    const id = actor.replace(/^token:/, '');
    this.tokens ??= tokenNames(this.ctx);
    return this.tokens.get(id) ?? 'an agent';
  }

  token(id: string | null): string | null {
    return id ? this.actor(`token:${id}`) : null;
  }
}

export const status = (s: TicketStatus) => STATUS_LABELS[s];
export const priority = (p: number) => PRIORITY_LABELS[p as Priority];
export const time = (ms: number) => new Date(ms).toISOString().slice(0, 16).replace('T', ' ') + 'Z';

const bytes = (n: number) =>
  n < 1024
    ? `${n} B`
    : n < 1024 ** 2
      ? `${Math.round(n / 1024)} KB`
      : `${(n / 1024 ** 2).toFixed(1)} MB`;

/** One line per ticket: `WEB-12 · In Progress · High · "Title" · epic "Auth" · due … · claimed by …` */
export function ticketLine(t: TicketSummary, names: Names): string {
  const parts = [t.key, status(t.status)];
  if (t.priority) parts.push(priority(t.priority));
  parts.push(JSON.stringify(t.title));
  const epic = names.epic(t.epicId);
  if (epic) parts.push(`epic ${JSON.stringify(epic)}`);
  if (t.dueDate) parts.push(`due ${t.dueDate}`);
  const claim = names.token(t.claimedByTokenId);
  if (claim) parts.push(`claimed by ${claim}`);
  if (t.commentCount) parts.push(`${t.commentCount} comment${t.commentCount === 1 ? '' : 's'}`);
  return parts.join(' · ');
}

export function ticketList(items: TicketSummary[], names: Names, empty = 'No tickets.'): string {
  return items.length ? items.map((t) => `- ${ticketLine(t, names)}`).join('\n') : empty;
}

export function projectLine(p: Project): string {
  const open = p.counts.backlog + p.counts.todo + p.counts.in_progress + p.counts.in_review;
  const busy = (['in_progress', 'in_review', 'todo'] as const)
    .filter((s) => p.counts[s])
    .map((s) => `${p.counts[s]} ${status(s).toLowerCase()}`);
  return [
    `${p.key} · ${JSON.stringify(p.name)}`,
    `${open} open${busy.length ? ` (${busy.join(', ')})` : ''}`,
    `${p.counts.done} done`,
    p.archivedAt ? 'archived' : null,
  ]
    .filter(Boolean)
    .join(' · ');
}

export function epicLine(e: Epic): string {
  return [
    `${JSON.stringify(e.title)} (id ${e.id})`,
    e.state,
    `${e.progress.done}/${e.progress.total} done`,
  ].join(' · ');
}

export function commentBlock(c: Comment, names: Names): string {
  const kind = c.kind === 'comment' ? '' : ` · ${c.kind}`;
  const edited = c.updatedAt > c.createdAt + 1000 ? ' · edited' : '';
  return `**${names.actor(c.author)}**${kind} · ${time(c.createdAt)}${edited} (comment id ${c.id})\n${c.bodyMd}`;
}

export function attachmentLine(a: Attachment, names: Names): string {
  return `${a.filename} · ${a.mime} · ${bytes(a.size)} · by ${names.actor(a.createdBy)} (id ${a.id})`;
}

export function docLine(d: DocumentSummary, names: Names): string {
  const kind = d.file ? `file · ${d.file.mime} · ${bytes(d.file.size)}` : 'doc';
  const pin = d.pinnedAt ? ' · pinned' : '';
  return `${d.title} · ${kind}${pin} · updated ${time(d.updatedAt)} by ${names.actor(d.updatedBy)} (id ${d.id})`;
}

const RECENT_COMMENTS = 5;

export function ticketDetail(t: TicketDetail, names: Names, full: boolean): string {
  const meta = [
    `Status: ${status(t.status)}`,
    `Priority: ${priority(t.priority)}`,
    `Epic: ${names.epic(t.epicId) ?? 'none'}`,
    `Due: ${t.dueDate ?? 'none'}`,
  ];
  const claim = names.token(t.claimedByTokenId);
  if (claim) meta.push(`Claimed by: ${claim}`);

  const out = [
    `# ${t.key}: ${t.title}`,
    meta.join(' · '),
    `Created by ${names.actor(t.createdBy)} at ${time(t.createdAt)} · updated ${time(t.updatedAt)}`,
    '',
    '## Description',
    t.descriptionMd.trim() || '(empty)',
  ];

  if (t.relations.length) {
    out.push('', '## Relations');
    for (const r of t.relations)
      out.push(
        `- ${r.type.replace('_', ' ')} ${r.ticket.key} ${JSON.stringify(r.ticket.title)} (${status(r.ticket.status)})`,
      );
  }
  if (t.links.length) {
    out.push('', '## Links');
    for (const l of t.links) out.push(`- [${l.title ?? l.url}](${l.url}) (link id ${l.id})`);
  }
  if (t.attachments.length) {
    out.push('', '## Attachments');
    for (const a of t.attachments) out.push(`- ${attachmentLine(a, names)}`);
  }

  const shown = full ? t.comments : t.comments.slice(-RECENT_COMMENTS);
  if (t.comments.length) {
    const note =
      shown.length < t.comments.length
        ? ` (latest ${shown.length} of ${t.comments.length}; use detail: "full" for all)`
        : '';
    out.push('', `## Comments${note}`);
    for (const c of shown) out.push('', commentBlock(c, names));
  }
  return out.join('\n');
}

/** Activity in words, e.g. "Claude Code completed work on WEB-12". */
export function activityLine(a: ActivityItem, names: Names): string {
  const who = names.actor(a.actor);
  const what = a.ticketKey
    ? `${a.ticketKey} ${JSON.stringify(a.ticketTitle ?? '')}`
    : a.documentId
      ? `doc ${JSON.stringify(a.documentTitle ?? '')} (id ${a.documentId})`
      : 'the project';
  const verb =
    {
      'ticket.created': 'created',
      'ticket.updated': 'updated',
      'ticket.deleted': 'deleted',
      'ticket.restored': 'restored',
      'ticket.moved': 'moved',
      'comment.added': 'commented on',
      'comment.deleted': 'deleted a comment on',
      'attachment.added': 'attached a file to',
      'attachment.removed': 'removed a file from',
      'relation.added': 'linked',
      'relation.removed': 'unlinked',
      'link.added': 'added a link to',
      'link.removed': 'removed a link from',
      'work.started': 'started working on',
      'work.completed': 'completed work on',
      'work.released': 'stopped working on',
      'work.expired': 'had a stale claim released on',
      'doc.created': 'created',
      'doc.uploaded': 'uploaded',
      'doc.updated': 'edited',
      'doc.pinned': 'pinned',
      'doc.unpinned': 'unpinned',
      'doc.deleted': 'deleted',
      'doc.restored': 'restored',
    }[a.action] ?? a.action;
  const changes =
    a.action === 'ticket.updated' && a.changes
      ? ` (${Object.entries(a.changes)
          .map(([k, v]) =>
            v === true
              ? k
              : k === 'status'
                ? `status → ${status(v[1] as TicketStatus)}`
                : k === 'priority'
                  ? `priority → ${priority(v[1] as number)}`
                  : k,
          )
          .join(', ')})`
      : '';
  return `${time(a.createdAt)} · ${who} ${verb} ${what}${changes}`;
}
