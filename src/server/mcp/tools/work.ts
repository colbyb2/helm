import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { AddLinkInput } from '../../../shared/schemas/domain.ts';
import * as core from '../../core/index.ts';
import { attachmentContent, receiveToolUpload, uploadInput } from '../files.ts';
import { attachmentLine, status, ticketDetail, ticketLine } from '../format.ts';
import { p, tool, type Kit } from '../kit.ts';

export function registerWorkTools(server: McpServer, kit: Kit) {
  const { ctx, names, deps } = kit;

  // ── Work loop ────────────────────────────────────────────────────────

  tool(
    server,
    kit,
    'start_work',
    {
      title: 'Start work',
      description:
        'Claims a ticket for you and moves it to In Progress, so the owner and other agents know you’re on it. Fails if another agent holds it (unless force). Then use post_progress for updates and complete_work when done.',
      input: {
        key: p.ticketKey,
        force: z.boolean().optional().describe('Take over a ticket another agent has claimed'),
      },
    },
    ({ key, force }) => {
      const t = core.startWork(ctx, key, { force });
      const blockers = t.relations.filter(
        (r) => r.type === 'blocked_by' && !['done', 'canceled'].includes(r.ticket.status),
      );
      const warning = blockers.length
        ? `\n\nNote: blocked by ${blockers
            .map((b) => `${b.ticket.key} (${status(b.ticket.status)})`)
            .join(', ')}.`
        : '';
      return {
        text: `You’re working on ${t.key}.${warning}\n\n${ticketDetail(t, names, false)}`,
        data: t,
      };
    },
  );

  tool(
    server,
    kit,
    'post_progress',
    {
      title: 'Post progress',
      description:
        'Posts a progress update on a ticket (shown distinctly from ordinary comments). Also keeps your claim fresh.',
      input: { key: p.ticketKey, bodyMd: p.markdown('What happened, what’s next') },
    },
    ({ key, bodyMd }) => {
      const c = core.postProgress(ctx, key, bodyMd);
      return { text: `Progress posted on ${key.toUpperCase()}.`, data: c };
    },
  );

  tool(
    server,
    kit,
    'complete_work',
    {
      title: 'Complete work',
      description:
        'Finishes a ticket: posts your summary, attaches links (PRs, commits), releases your claim and moves it to In Review for the owner to check (or Done if asked).',
      input: {
        key: p.ticketKey,
        summaryMd: p.markdown('What was done, and anything the reviewer should know'),
        status: z.enum(['in_review', 'done']).optional().describe('Default: in_review'),
        links: z
          .array(
            z.object({ url: AddLinkInput.shape.url, title: z.string().trim().max(200).optional() }),
          )
          .max(20)
          .optional(),
        force: z.boolean().optional().describe('Complete it even if another agent claimed it'),
      },
    },
    ({ key, ...input }) => {
      const t = core.completeWork(ctx, key, input);
      return { text: `Completed: ${ticketLine(t, names)}`, data: t };
    },
  );

  tool(
    server,
    kit,
    'release_work',
    {
      title: 'Release work',
      description:
        'Stops working on a ticket without finishing it (blocked, needs a decision, out of scope). Posts your reason and releases the claim; the ticket returns to Todo unless you pick another status.',
      input: {
        key: p.ticketKey,
        reason: p.markdown('Why you stopped, and what’s needed to continue'),
        status: z.enum(['backlog', 'todo', 'in_progress']).optional(),
        force: z.boolean().optional(),
      },
    },
    ({ key, ...input }) => {
      const t = core.releaseWork(ctx, key, input);
      return { text: `Released: ${ticketLine(t, names)}`, data: t };
    },
  );

  // ── Attachments ──────────────────────────────────────────────────────

  tool(
    server,
    kit,
    'list_attachments',
    {
      title: 'List attachments',
      description: 'Files attached to a ticket.',
      input: { key: p.ticketKey },
      annotations: { readOnlyHint: true },
    },
    ({ key }) => {
      const t = core.getTicket(ctx, key);
      return {
        text: t.attachments.length
          ? t.attachments.map((a) => `- ${attachmentLine(a, names)}`).join('\n')
          : `No attachments on ${t.key}.`,
        data: t.attachments,
      };
    },
  );

  tool(
    server,
    kit,
    'upload_attachment',
    {
      title: 'Upload attachment',
      description: `Attaches a file to a ticket, from base64 content (up to 10 MB) or a public https URL that Helm downloads. Reference an uploaded image in Markdown as ![name](attachment:<id>).`,
      input: { key: p.ticketKey, ...uploadInput },
    },
    async ({ key, filename, mimeType, contentBase64, url }) => {
      core.getTicket(ctx, key); // fail fast on a bad key or missing access
      ctx.require('write');
      const file = await receiveToolUpload(kit, { filename, mimeType, contentBase64, url });
      const a = core.addAttachment(ctx, key, file, deps.attachmentsDir);
      return {
        text: `Attached ${attachmentLine(a, names)} to ${key.toUpperCase()}.\nEmbed it in Markdown as ![${a.filename}](attachment:${a.id}).`,
        data: a,
      };
    },
  );

  tool(
    server,
    kit,
    'get_attachment',
    {
      title: 'Get attachment',
      description:
        'Reads an attachment: text files (up to 256 KB) are returned as text and images (up to 5 MB) as images; anything else comes back as a download link valid for 15 minutes.',
      input: { attachmentId: z.string() },
      annotations: { readOnlyHint: true },
    },
    ({ attachmentId }) => attachmentContent(kit, core.attachmentForDownload(ctx, attachmentId)),
  );
}
