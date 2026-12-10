import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { DocumentDetail } from '../../../shared/types.ts';
import * as core from '../../core/index.ts';
import { attachmentContent, receiveToolUpload, uploadInput } from '../files.ts';
import { docLine, time, type Names } from '../format.ts';
import { p, tool, type Kit } from '../kit.ts';

const docId = z.string().describe('Doc id, from list_docs');

/** A Doc as the agent reads it: header line, version, then the Markdown. */
export function docText(d: DocumentDetail, names: Names): string {
  return [
    `# ${d.title}`,
    `${d.projectKey} doc · version ${d.version} · updated ${time(d.updatedAt)} by ${names.actor(d.updatedBy)} (id ${d.id})`,
    '',
    d.bodyMd.trim() || '(empty)',
  ].join('\n');
}

export function registerDocTools(server: McpServer, kit: Kit) {
  const { ctx, names, deps } = kit;

  tool(
    server,
    kit,
    'list_docs',
    {
      title: 'List docs',
      description:
        'A project’s Docs space: Markdown docs (planning notes, specs, research) and uploaded files (PDFs, images, …), pinned first. Pass query to search titles and doc text.',
      input: {
        projectKey: p.projectKey,
        query: z.string().max(200).optional().describe('Words to search for'),
      },
      annotations: { readOnlyHint: true },
    },
    ({ projectKey, query }) => {
      if (query?.trim()) {
        const hits = core.searchDocuments(ctx, query, { projectKey });
        return {
          text: hits.length
            ? hits
                .map(
                  (h) =>
                    `- ${docLine(h.document, names)}\n  ${h.snippet.replace(/<\/?mark>/g, '**')}`,
                )
                .join('\n')
            : `No docs in ${projectKey.toUpperCase()} match "${query}".`,
          data: hits,
        };
      }
      const docs = core.listDocuments(ctx, projectKey);
      return {
        text: docs.length
          ? docs.map((d) => `- ${docLine(d, names)}`).join('\n')
          : `${projectKey.toUpperCase()} has no docs yet. Add one with create_doc or upload_file.`,
        data: docs,
      };
    },
  );

  tool(
    server,
    kit,
    'get_doc',
    {
      title: 'Get doc',
      description:
        'Reads a doc’s Markdown (with its version, for update_doc), or a file’s contents: text inline, images as images, anything else (e.g. PDFs) as a 15-minute download link.',
      input: { id: docId },
      annotations: { readOnlyHint: true },
    },
    ({ id }) => {
      const d = core.getDocument(ctx, id);
      if (d.kind === 'doc') return { text: docText(d, names), data: d };
      const out = attachmentContent(kit, core.attachmentForDownload(ctx, d.file!.attachmentId));
      return { ...out, text: `${d.projectKey} file "${d.title}" (doc id ${d.id})\n${out.text}` };
    },
  );

  tool(
    server,
    kit,
    'create_doc',
    {
      title: 'Create doc',
      description:
        'Adds a Markdown doc to a project’s Docs space, e.g. a plan, spec or research notes. Mention tickets by key (WEB-42); link other docs as [Title](doc:<id>).',
      input: {
        projectKey: p.projectKey,
        title: z.string().trim().min(1).max(300),
        bodyMd: p.markdown('Doc body').optional(),
      },
    },
    ({ projectKey, title, bodyMd }) => {
      const d = core.createDoc(ctx, projectKey, { title, bodyMd });
      return { text: `Created doc: ${docLine(d, names)}`, data: d };
    },
  );

  tool(
    server,
    kit,
    'update_doc',
    {
      title: 'Update doc',
      description:
        'Rewrites a doc’s title and/or whole body, or pins/unpins it (files too). Pass expectedVersion (from get_doc) so you never overwrite someone’s newer edit. For a small change, edit_doc is safer.',
      input: {
        id: docId,
        title: z.string().trim().min(1).max(300).optional(),
        bodyMd: p.markdown('New body, replacing the old one').optional(),
        pinned: z.boolean().optional(),
        expectedVersion: z
          .number()
          .int()
          .positive()
          .optional()
          .describe('Fail instead of saving if the doc has changed since this version'),
      },
      annotations: { idempotentHint: true },
    },
    ({ id, title, bodyMd, pinned, expectedVersion }) => {
      const d = core.updateDoc(ctx, id, { title, bodyMd, pinned, baseVersion: expectedVersion });
      return { text: `Saved: ${docLine(d, names)} (now version ${d.version})`, data: d };
    },
  );

  tool(
    server,
    kit,
    'edit_doc',
    {
      title: 'Edit doc',
      description:
        'Replaces one exact passage of a doc: oldText must appear exactly once (copy it from get_doc, including whitespace and Markdown). Leaves the rest of the doc, and anyone else’s edits elsewhere, untouched.',
      input: {
        id: docId,
        oldText: z.string().min(1).max(200_000),
        newText: z.string().max(200_000).describe('Replacement text; empty to delete the passage'),
      },
    },
    ({ id, oldText, newText }) => {
      const d = core.editDoc(ctx, id, { oldText, newText });
      return { text: `Edited: ${docLine(d, names)} (now version ${d.version})`, data: d };
    },
  );

  tool(
    server,
    kit,
    'upload_file',
    {
      title: 'Upload file',
      description:
        'Adds a file to a project’s Docs space from base64 content (up to 10 MB) or a public https URL. Markdown (.md) becomes an editable doc; anything else is stored as a file.',
      input: { projectKey: p.projectKey, ...uploadInput },
    },
    async ({ projectKey, ...input }) => {
      core.projectRowByKey(ctx, projectKey); // fail fast on a bad key or missing access
      ctx.require('write');
      const file = await receiveToolUpload(kit, input);
      const d = core.addDocumentFile(ctx, projectKey, file, deps.attachmentsDir);
      return {
        text: `${d.kind === 'doc' ? 'Imported as a doc' : 'Uploaded'}: ${docLine(d, names)}`,
        data: d,
      };
    },
  );

  tool(
    server,
    kit,
    'delete_doc',
    {
      title: 'Delete doc',
      description:
        'Moves a doc or file to the Trash. It can be restored for 30 days (restore_doc).',
      input: { id: docId },
      annotations: { destructiveHint: true },
    },
    ({ id }) => {
      const r = core.deleteDocument(ctx, id);
      return { text: `"${r.title}" is in the Trash; restore_doc brings it back.`, data: r };
    },
  );

  tool(
    server,
    kit,
    'restore_doc',
    {
      title: 'Restore doc',
      description: 'Brings a deleted doc or file back from the Trash.',
      input: { id: docId },
      annotations: { idempotentHint: true },
    },
    ({ id }) => {
      const d = core.restoreDocument(ctx, id);
      return { text: `Restored: ${docLine(d, names)}`, data: d };
    },
  );
}
