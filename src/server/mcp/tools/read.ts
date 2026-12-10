import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { PRIORITY_LABELS, TICKET_STATUSES } from '../../../shared/constants.ts';
import { DateString, Priority, Status } from '../../../shared/schemas/domain.ts';
import * as core from '../../core/index.ts';
import {
  activityLine,
  commentBlock,
  docLine,
  epicLine,
  projectLine,
  status,
  ticketDetail,
  ticketLine,
  ticketList,
} from '../format.ts';
import { p, tool, utcToday, type Kit } from '../kit.ts';

const READ = { readOnlyHint: true } as const;
/** Pinned docs, plus up to this many of the most recently updated, in get_project. */
const MAX_PROJECT_DOCS = 20;

export function registerReadTools(server: McpServer, kit: Kit) {
  const { ctx, names } = kit;

  tool(
    server,
    kit,
    'list_projects',
    {
      title: 'List projects',
      description:
        'All projects you can access, with their keys and ticket counts by status. Start here to find project keys.',
      input: { includeArchived: z.boolean().optional().describe('Include archived projects') },
      annotations: READ,
    },
    ({ includeArchived }) => {
      const projects = core.listProjects(ctx, { includeArchived });
      return {
        text: projects.length
          ? projects.map((pr) => `- ${projectLine(pr)}`).join('\n')
          : 'No projects yet. Create one with create_project.',
        data: projects,
      };
    },
  );

  tool(
    server,
    kit,
    'get_project',
    {
      title: 'Get project',
      description:
        'A project’s description, epics (with progress), ticket counts by status, and its docs (pinned and recent).',
      input: { projectKey: p.projectKey },
      annotations: READ,
    },
    ({ projectKey }) => {
      const project = core.getProject(ctx, projectKey);
      const epics = core.listEpics(ctx, { projectKey: project.key });
      const docs = core.listDocuments(ctx, project.key);
      const shownDocs = docs.filter((d, i) => d.pinnedAt || i < MAX_PROJECT_DOCS);
      const counts = TICKET_STATUSES.map((s) => `${status(s)} ${project.counts[s]}`).join(' · ');
      return {
        text: [
          `# ${project.key}: ${project.name}${project.archivedAt ? ' (archived)' : ''}`,
          counts,
          '',
          '## Description',
          project.descriptionMd.trim() || '(empty)',
          '',
          '## Epics',
          epics.length ? epics.map((e) => `- ${epicLine(e)}`).join('\n') : 'None.',
          '',
          `## Docs${docs.length > shownDocs.length ? ` (${shownDocs.length} of ${docs.length}; list_docs for all)` : ''}`,
          shownDocs.length
            ? shownDocs.map((d) => `- ${docLine(d, names)}`).join('\n')
            : 'None. (create_doc or upload_file adds one.)',
        ].join('\n'),
        data: { project, epics, docs: shownDocs },
      };
    },
  );

  tool(
    server,
    kit,
    'search_tickets',
    {
      title: 'Search tickets',
      description:
        'Find tickets by project, epic, status, priority, due date, claim, or text. Closed tickets (Done/Canceled) are excluded unless you ask for those statuses or set includeClosed. Results are summaries; use get_ticket for details.',
      input: {
        projectKeys: z.array(z.string()).optional().describe('Limit to these projects'),
        epic: p.epic.optional().describe('Epic id, or exact title when one projectKey is given'),
        statuses: z.array(Status).optional(),
        priorities: z
          .array(Priority)
          .optional()
          .describe(
            `Priority numbers: ${Object.entries(PRIORITY_LABELS)
              .map(([n, l]) => `${n} = ${l}`)
              .join(', ')}`,
          ),
        text: z
          .string()
          .max(200)
          .optional()
          .describe('Full-text search in titles, descriptions and comments'),
        dueBefore: DateString.optional().describe('Due on or before this date'),
        dueAfter: DateString.optional().describe('Due on or after this date'),
        overdue: z.boolean().optional().describe('Only open tickets past their due date'),
        today: p.today,
        claimed: z.boolean().optional().describe('true: claimed by an agent; false: unclaimed'),
        includeClosed: z.boolean().optional(),
        limit: z.number().int().min(1).max(100).optional().describe('Default 25'),
        cursor: z.string().optional().describe('From a previous result, for the next page'),
      },
      annotations: READ,
    },
    (args) => {
      let epicId: string | undefined;
      if (args.epic) {
        const keys = args.projectKeys ?? [];
        epicId =
          keys.length === 1
            ? core.resolveEpic(ctx, core.projectRowByKey(ctx, keys[0]!).id, args.epic).id
            : core.epicRow(ctx, args.epic).id;
      }
      const result = core.searchTickets(ctx, {
        projectKeys: args.projectKeys,
        epicId,
        statuses: args.statuses,
        priorities: args.priorities,
        text: args.text,
        dueBefore: args.dueBefore,
        dueAfter: args.dueAfter,
        overdueAsOf: args.overdue ? (args.today ?? utcToday()) : undefined,
        claimed: args.claimed,
        includeClosed: args.includeClosed,
        limit: args.limit,
        cursor: args.cursor,
      });
      const lines = result.items.map(
        (t) => `- ${ticketLine(t, names)}${t.snippet ? `\n  …${t.snippet}…` : ''}`,
      );
      return {
        text:
          (lines.length ? lines.join('\n') : 'No matching tickets.') +
          (result.nextCursor ? `\n\nMore results: pass cursor "${result.nextCursor}".` : ''),
        data: result,
      };
    },
  );

  tool(
    server,
    kit,
    'get_ticket',
    {
      title: 'Get ticket',
      description:
        'Everything about one ticket: fields, description, relations, links, attachments and recent comments.',
      input: {
        key: p.ticketKey,
        detail: z
          .enum(['compact', 'full'])
          .optional()
          .describe('"full" includes every comment (default: the latest 5)'),
      },
      annotations: READ,
    },
    ({ key, detail }) => {
      const t = core.getTicket(ctx, key);
      return { text: ticketDetail(t, names, detail === 'full'), data: t };
    },
  );

  tool(
    server,
    kit,
    'get_focus',
    {
      title: 'Get focus',
      description:
        'What needs attention now, across projects: tickets in progress, waiting for review, and due within 3 days or overdue, plus recent agent activity.',
      input: { today: p.today },
      annotations: READ,
    },
    ({ today }) => {
      const f = core.getFocus(ctx, today ?? utcToday());
      return {
        text: [
          '## In progress',
          ticketList(f.inProgress, names, 'Nothing.'),
          '',
          '## In review',
          ticketList(f.inReview, names, 'Nothing.'),
          '',
          '## Due soon or overdue',
          ticketList(f.dueSoon, names, 'Nothing.'),
          '',
          '## Recent agent activity',
          f.agentActivity.length
            ? f.agentActivity.map((a) => `- ${activityLine(a, names)}`).join('\n')
            : 'None in the last 48 hours.',
        ].join('\n'),
        data: f,
      };
    },
  );

  tool(
    server,
    kit,
    'summarize',
    {
      title: 'Summarize project or epic',
      description:
        'The facts for a status report on a project, or one of its epics: counts, progress, work in progress, blocked and overdue tickets, and recent activity.',
      input: { projectKey: p.projectKey, epic: p.epic.optional(), today: p.today },
      annotations: READ,
    },
    ({ projectKey, epic, today }) => {
      const s = core.summarize(ctx, { projectKey, epic, today: today ?? utcToday() });
      const scope = s.epic
        ? `epic ${JSON.stringify(s.epic.title)} in ${s.project.key}`
        : s.project.key;
      const pct = s.progress.total ? Math.round((s.progress.done / s.progress.total) * 100) : 0;
      return {
        text: [
          `# Summary of ${scope}`,
          `Progress: ${s.progress.done}/${s.progress.total} done (${pct}%), canceled excluded`,
          TICKET_STATUSES.map((st) => `${status(st)} ${s.counts[st]}`).join(' · '),
          '',
          '## In progress',
          ticketList(s.inProgress, names, 'Nothing.'),
          '',
          '## Blocked',
          s.blocked.length
            ? s.blocked
                .map(
                  (b) => `- ${ticketLine(b.ticket, names)} — blocked by ${b.blockedBy.join(', ')}`,
                )
                .join('\n')
            : 'Nothing.',
          '',
          '## Overdue',
          ticketList(s.overdue, names, 'Nothing.'),
          '',
          '## Recent activity',
          s.recentActivity.length
            ? s.recentActivity.map((a) => `- ${activityLine(a, names)}`).join('\n')
            : 'None.',
        ].join('\n'),
        data: s,
      };
    },
  );

  tool(
    server,
    kit,
    'list_epics',
    {
      title: 'List epics',
      description: 'A project’s epics with ids, state and progress.',
      input: {
        projectKey: p.projectKey,
        includeArchived: z.boolean().optional(),
      },
      annotations: READ,
    },
    ({ projectKey, includeArchived }) => {
      const epics = core.listEpics(ctx, { projectKey, includeArchived });
      return {
        text: epics.length
          ? epics.map((e) => `- ${epicLine(e)}`).join('\n')
          : `No epics in ${projectKey.toUpperCase()}. Create one with create_epic.`,
        data: epics,
      };
    },
  );

  tool(
    server,
    kit,
    'list_comments',
    {
      title: 'List comments',
      description: 'Every comment on a ticket, oldest first.',
      input: { key: p.ticketKey },
      annotations: READ,
    },
    ({ key }) => {
      const comments = core.listComments(ctx, key);
      return {
        text: comments.length
          ? comments.map((c) => commentBlock(c, names)).join('\n\n')
          : `No comments on ${key.toUpperCase()}.`,
        data: comments,
      };
    },
  );
}
