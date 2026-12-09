import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { COLORS, EPIC_STATES, RELATION_TYPES } from '../../../shared/constants.ts';
import {
  AddLinkInput,
  CreateProjectInput,
  DateString,
  Priority,
  ProjectKey,
  Status,
} from '../../../shared/schemas/domain.ts';
import * as core from '../../core/index.ts';
import { epicLine, projectLine, ticketDetail, ticketLine } from '../format.ts';
import { p, tool, type Kit } from '../kit.ts';

const title = z.string().trim().min(1).max(300);
const priority = Priority.describe('0 = none, 1 = low, 2 = medium, 3 = high, 4 = urgent');
const status = Status.describe('Default: backlog');

/** Fields a new ticket can have, shared by create_ticket and create_tickets. */
const newTicket = {
  title,
  descriptionMd: p.markdown('Description').optional(),
  status: status.optional(),
  priority: priority.optional(),
  epic: p.epic.optional(),
  dueDate: DateString.optional().describe('YYYY-MM-DD'),
};

export function registerWriteTools(server: McpServer, kit: Kit) {
  const { ctx, names } = kit;
  const detail = (t: ReturnType<typeof core.getTicket>) => ticketDetail(t, names, false);

  // ── Projects & epics ─────────────────────────────────────────────────

  tool(
    server,
    kit,
    'create_project',
    {
      title: 'Create project',
      description:
        'Creates a project. Its key (2–5 letters/digits, e.g. "WEB") prefixes every ticket key and can’t change later.',
      input: {
        name: CreateProjectInput.shape.name,
        key: ProjectKey.describe('2–5 letters or digits, starting with a letter'),
        descriptionMd: p.markdown('Description').optional(),
        color: z.enum(COLORS).optional(),
      },
    },
    (args) => {
      const project = core.createProject(ctx, args);
      return { text: `Created project ${projectLine(project)}`, data: project };
    },
  );

  tool(
    server,
    kit,
    'update_project',
    {
      title: 'Update project',
      description: 'Renames a project or changes its description or color.',
      input: {
        projectKey: p.projectKey,
        name: CreateProjectInput.shape.name.optional(),
        descriptionMd: p.markdown('Description').optional(),
        color: z.enum(COLORS).optional(),
      },
      annotations: { idempotentHint: true },
    },
    ({ projectKey, ...changes }) => {
      const project = core.updateProject(ctx, projectKey, changes);
      return { text: `Updated ${projectLine(project)}`, data: project };
    },
  );

  tool(
    server,
    kit,
    'archive_project',
    {
      title: 'Archive project',
      description:
        'Archives a project (hidden from views; tickets kept, no new tickets), or unarchives it with archived: false.',
      input: {
        projectKey: p.projectKey,
        archived: z.boolean().optional().describe('Default true; false unarchives'),
      },
      annotations: { idempotentHint: true },
    },
    ({ projectKey, archived }) => {
      const project = core.updateProject(ctx, projectKey, { archived: archived ?? true });
      return {
        text: `${project.key} is ${project.archivedAt ? 'archived' : 'active'}.`,
        data: project,
      };
    },
  );

  tool(
    server,
    kit,
    'create_epic',
    {
      title: 'Create epic',
      description: 'Creates an epic (a larger piece of work that groups tickets) in a project.',
      input: {
        projectKey: p.projectKey,
        title,
        descriptionMd: p.markdown('Description').optional(),
        color: z.enum(COLORS).optional(),
      },
    },
    ({ projectKey, ...input }) => {
      const epic = core.createEpic(ctx, projectKey, input);
      return { text: `Created epic ${epicLine(epic)}`, data: epic };
    },
  );

  tool(
    server,
    kit,
    'update_epic',
    {
      title: 'Update epic',
      description:
        'Changes an epic’s title, description, color or state (active, completed, archived).',
      input: {
        projectKey: p.projectKey,
        epic: p.epic,
        title: title.optional(),
        descriptionMd: p.markdown('Description').optional(),
        color: z.enum(COLORS).optional(),
        state: z.enum(EPIC_STATES).optional(),
      },
      annotations: { idempotentHint: true },
    },
    ({ projectKey, epic, ...changes }) => {
      const project = core.projectRowByKey(ctx, projectKey);
      const row = core.resolveEpic(ctx, project.id, epic);
      const updated = core.updateEpic(ctx, row.id, changes);
      return { text: `Updated epic ${epicLine(updated)}`, data: updated };
    },
  );

  // ── Tickets ──────────────────────────────────────────────────────────

  tool(
    server,
    kit,
    'create_ticket',
    {
      title: 'Create ticket',
      description:
        'Creates one ticket. To create several at once (e.g. breaking down an epic), use create_tickets.',
      input: { projectKey: p.projectKey, ...newTicket },
    },
    ({ projectKey, epic, ...input }) => {
      const t = core.createTicket(ctx, projectKey, { ...input, epicId: epic });
      return { text: `Created ${ticketLine(t, names)}`, data: t };
    },
  );

  tool(
    server,
    kit,
    'create_tickets',
    {
      title: 'Create tickets',
      description:
        'Creates up to 50 tickets in one project in one step (all or nothing), numbered and ordered as given. Ideal for breaking an epic into tasks.',
      input: {
        projectKey: p.projectKey,
        epic: p.epic.optional().describe('Epic for every ticket that doesn’t name its own'),
        tickets: z.array(z.object(newTicket)).min(1).max(50),
      },
    },
    ({ projectKey, epic, tickets }) => {
      const created = core.createTickets(
        ctx,
        projectKey,
        tickets.map(({ epic: own, ...t }) => ({ ...t, epicId: own ?? epic })),
      );
      return {
        text: `Created ${created.length} ticket${created.length === 1 ? '' : 's'}:\n${created
          .map((t) => `- ${ticketLine(t, names)}`)
          .join('\n')}`,
        data: created,
      };
    },
  );

  tool(
    server,
    kit,
    'update_ticket',
    {
      title: 'Update ticket',
      description:
        'Changes any ticket fields. Pass null to clear epic or dueDate. For agent work, prefer start_work / complete_work, which also handle claims and comments.',
      input: {
        key: p.ticketKey,
        title: title.optional(),
        descriptionMd: p.markdown('Description; replaces the whole text').optional(),
        status: Status.optional(),
        priority: priority.optional(),
        epic: p.epic.nullable().optional(),
        dueDate: DateString.nullable().optional(),
      },
      annotations: { idempotentHint: true },
    },
    ({ key, epic, ...changes }) => {
      const t = core.updateTicket(ctx, key, { ...changes, epicId: epic });
      return { text: `Updated ${ticketLine(t, names)}`, data: t };
    },
  );

  tool(
    server,
    kit,
    'move_ticket',
    {
      title: 'Move ticket',
      description:
        'Moves a ticket to another project. It gets a new key there; the old key keeps working.',
      input: { key: p.ticketKey, projectKey: p.projectKey, epic: p.epic.optional() },
    },
    ({ key, projectKey, epic }) => {
      const t = core.moveTicket(ctx, key, { projectKey, epicId: epic });
      return { text: `Moved ${key.toUpperCase()} → ${ticketLine(t, names)}`, data: t };
    },
  );

  tool(
    server,
    kit,
    'delete_ticket',
    {
      title: 'Delete ticket',
      description: 'Moves a ticket to the Trash. It can be restored for 30 days (restore_ticket).',
      input: { key: p.ticketKey },
      annotations: { destructiveHint: true },
    },
    ({ key }) => {
      const r = core.deleteTicket(ctx, key);
      return { text: `${r.deleted} is in the Trash; restore_ticket brings it back.`, data: r };
    },
  );

  tool(
    server,
    kit,
    'restore_ticket',
    {
      title: 'Restore ticket',
      description: 'Brings a deleted ticket back from the Trash.',
      input: { key: p.ticketKey },
      annotations: { idempotentHint: true },
    },
    ({ key }) => {
      const t = core.restoreTicket(ctx, key);
      return { text: `Restored ${ticketLine(t, names)}`, data: t };
    },
  );

  // ── Relations & links ────────────────────────────────────────────────

  tool(
    server,
    kit,
    'add_relation',
    {
      title: 'Add relation',
      description:
        'Relates two tickets: "blocks" (this ticket blocks the other), "blocked_by", "relates", or "duplicate" (this ticket duplicates the other).',
      input: {
        key: p.ticketKey,
        type: z.enum([...RELATION_TYPES, 'blocked_by']),
        otherKey: p.ticketKey.describe('The other ticket, like "WEB-7"'),
      },
      annotations: { idempotentHint: true },
    },
    ({ key, type, otherKey }) => {
      const t = core.addRelation(ctx, key, { type, key: otherKey });
      return { text: detail(t), data: t };
    },
  );

  tool(
    server,
    kit,
    'remove_relation',
    {
      title: 'Remove relation',
      description: 'Removes the relation(s) between two tickets, optionally only of one type.',
      input: {
        key: p.ticketKey,
        otherKey: p.ticketKey.describe('The other ticket'),
        type: z
          .enum(['blocks', 'blocked_by', 'relates', 'duplicate_of', 'duplicated_by'])
          .optional()
          .describe('As shown in get_ticket, from this ticket’s side'),
      },
      annotations: { idempotentHint: true },
    },
    ({ key, otherKey, type }) => {
      const before = core.getTicket(ctx, key);
      const other = otherKey.trim().toUpperCase();
      const matches = before.relations.filter(
        (r) => r.ticket.key === other && (!type || r.type === type),
      );
      if (!matches.length)
        return { text: `${before.key} has no ${type ? `"${type}" ` : ''}relation to ${other}.` };
      for (const r of matches) core.removeRelation(ctx, r.id);
      const t = core.getTicket(ctx, before.key);
      return { text: detail(t), data: t };
    },
  );

  tool(
    server,
    kit,
    'add_link',
    {
      title: 'Add link',
      description:
        'Attaches a URL to a ticket (pull request, commit, doc). GitHub PRs and commits are recognized automatically.',
      input: {
        key: p.ticketKey,
        url: AddLinkInput.shape.url.describe('http(s) URL'),
        title: z.string().trim().max(200).optional(),
      },
      annotations: { idempotentHint: true },
    },
    ({ key, url, title: linkTitle }) => {
      const t = core.addLink(ctx, key, { url, title: linkTitle });
      return { text: detail(t), data: t };
    },
  );

  tool(
    server,
    kit,
    'remove_link',
    {
      title: 'Remove link',
      description: 'Removes a link from a ticket, by its URL or link id.',
      input: {
        key: p.ticketKey,
        url: z.string().optional(),
        linkId: z.string().optional(),
      },
      annotations: { idempotentHint: true },
    },
    ({ key, url, linkId }) => {
      const before = core.getTicket(ctx, key);
      const link = before.links.find((l) => l.id === linkId || (url && l.url === url));
      if (!link) return { text: `${before.key} has no such link.` };
      core.removeLink(ctx, link.id);
      const t = core.getTicket(ctx, before.key);
      return { text: detail(t), data: t };
    },
  );

  // ── Comments ─────────────────────────────────────────────────────────

  tool(
    server,
    kit,
    'add_comment',
    {
      title: 'Add comment',
      description:
        'Comments on a ticket. While working a ticket, post_progress is better for status updates.',
      input: { key: p.ticketKey, bodyMd: p.markdown('Comment') },
    },
    ({ key, bodyMd }) => {
      const c = core.addComment(ctx, key, { bodyMd });
      return { text: `Commented on ${key.toUpperCase()} (comment id ${c.id}).`, data: c };
    },
  );

  tool(
    server,
    kit,
    'update_comment',
    {
      title: 'Update comment',
      description: 'Rewrites one of your own comments.',
      input: { commentId: z.string(), bodyMd: p.markdown('New text') },
      annotations: { idempotentHint: true },
    },
    ({ commentId, bodyMd }) => {
      const c = core.updateComment(ctx, commentId, bodyMd);
      return { text: 'Comment updated.', data: c };
    },
  );
}
