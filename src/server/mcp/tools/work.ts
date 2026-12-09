import { readFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { AddLinkInput } from '../../../shared/schemas/domain.ts';
import * as core from '../../core/index.ts';
import { HttpError } from '../../http/context.ts';
import { receiveUpload, safeFilename, safeMime, signedFileUrl } from '../../http/files.ts';
import { fetchToTemp } from '../fetch-url.ts';
import { attachmentLine, status, ticketDetail, ticketLine } from '../format.ts';
import { p, tool, type Kit } from '../kit.ts';

/** Over MCP, base64 inflates uploads by a third; keep them modest. */
const MAX_BASE64_BYTES = 10 * 1024 * 1024;
const MAX_INLINE_TEXT = 256 * 1024;
const MAX_INLINE_IMAGE = 5 * 1024 * 1024;
const IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);

const MIME_BY_EXT: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.pdf': 'application/pdf',
  '.txt': 'text/plain',
  '.md': 'text/markdown',
  '.csv': 'text/csv',
  '.json': 'application/json',
  '.log': 'text/plain',
  '.html': 'text/html',
  '.svg': 'image/svg+xml',
  '.zip': 'application/zip',
};

/** Decodes bytes as UTF-8 text, or null if they look binary. */
function asText(buf: Buffer): string | null {
  if (buf.includes(0)) return null;
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buf);
  } catch {
    return null;
  }
}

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
      input: {
        key: p.ticketKey,
        filename: z.string().max(200).optional().describe('Required with contentBase64'),
        mimeType: z.string().max(100).optional().describe('Guessed from the filename if omitted'),
        contentBase64: z.string().optional(),
        url: z.string().max(2000).optional(),
      },
    },
    async ({ key, filename, mimeType, contentBase64, url }) => {
      if ((contentBase64 === undefined) === (url === undefined))
        throw new HttpError(400, 'bad_input', 'Pass either contentBase64 or url (not both).');
      core.getTicket(ctx, key); // fail fast on a bad key or missing access
      ctx.require('write');

      let file: Awaited<ReturnType<typeof fetchToTemp>>;
      if (contentBase64 !== undefined) {
        if (!filename)
          throw new HttpError(400, 'bad_input', 'filename is required with contentBase64.');
        const buf = Buffer.from(contentBase64, 'base64');
        const limit = Math.min(MAX_BASE64_BYTES, deps.maxUploadBytes);
        if (buf.length > limit)
          throw new HttpError(
            413,
            'too_large',
            `Base64 uploads can be up to ${Math.round(limit / 1024 / 1024)} MB; pass a url for larger files.`,
          );
        file = await receiveUpload(new Blob([buf]).stream(), deps.attachmentsDir, limit);
      } else {
        file = await fetchToTemp(url!, deps.attachmentsDir, deps.maxUploadBytes);
      }
      const name = safeFilename(filename || file.name || 'download');
      const mime = safeMime(mimeType ?? MIME_BY_EXT[extname(name).toLowerCase()] ?? file.mime);
      const a = core.addAttachment(
        ctx,
        key,
        { filename: name, mime, size: file.size, sha256: file.sha256, tempPath: file.tempPath },
        deps.attachmentsDir,
      );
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
    ({ attachmentId }) => {
      const row = core.attachmentForDownload(ctx, attachmentId);
      const meta = {
        id: row.id,
        filename: row.filename,
        mime: row.mime,
        size: row.size,
        createdAt: row.createdAt,
        createdBy: row.createdBy,
      };
      const read = () => {
        try {
          return readFileSync(join(deps.attachmentsDir, row.storagePath));
        } catch {
          throw new HttpError(404, 'not_found', 'The file for this attachment is missing.');
        }
      };
      const header = attachmentLine(meta, names);

      if (IMAGE_TYPES.has(row.mime) && row.size <= MAX_INLINE_IMAGE) {
        return {
          text: header,
          data: meta,
          content: [{ type: 'image', data: read().toString('base64'), mimeType: row.mime }],
        };
      }
      if (row.size <= MAX_INLINE_TEXT && !row.mime.startsWith('image/')) {
        const text = asText(read());
        if (text !== null) return { text: `${header}\n\n${text}`, data: { ...meta, text } };
      }
      const link = signedFileUrl({ secret: deps.secret, baseUrl: deps.baseUrl, id: row.id });
      return {
        text: `${header}\nDownload (valid 15 minutes, no auth header needed): ${link.url}`,
        data: { ...meta, downloadUrl: link.url, downloadUrlExpiresAt: link.expiresAt },
      };
    },
  );
}
