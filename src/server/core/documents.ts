import { readFileSync, rmSync } from 'node:fs';
import { and, asc, eq, inArray, isNull } from 'drizzle-orm';
import type {
  Attachment,
  DocumentDetail,
  DocumentSearchHit,
  DocumentSummary,
} from '../../shared/types.ts';
import type { CreateDocInput, EditDocInput, UpdateDocInput } from '../../shared/schemas/domain.ts';
import { attachments, documents, projects } from '../db/schema.ts';
import { newId } from '../lib/crypto.ts';
import { recordActivity, type Changes } from './activity.ts';
import { storeAttachment, type UploadedFile } from './attachments.ts';
import { CoreError, invalid, notFound, type Ctx } from './context.ts';
import { assertActiveProject, projectRowByKey } from './projects.ts';
import { markSnippet, toFtsQuery } from './search.ts';

/**
 * A project's Docs space: Markdown docs written in Helm, and uploaded files
 * (PDFs, images, anything). Uploaded Markdown becomes an editable doc.
 */

/** Same cap as ticket descriptions. */
export const DOC_BODY_MAX = 200_000;
const TITLE_MAX = 300;

type DocRow = typeof documents.$inferSelect;
type FileInfo = NonNullable<DocumentSummary['file']>;

const docHints = ['list_docs shows a project’s docs and their ids.'];

/** A document the caller may see; deleted ones only on request. */
function docRow(
  ctx: Ctx,
  id: string,
  opts: { includeDeleted?: boolean } = {},
): DocRow & { projectKey: string } {
  const row = ctx.db
    .select({ d: documents, projectKey: projects.key })
    .from(documents)
    .innerJoin(projects, eq(projects.id, documents.projectId))
    .where(eq(documents.id, id))
    .get();
  if (!row || (row.d.deletedAt && !opts.includeDeleted) || !ctx.canSeeProject(row.d.projectId))
    throw notFound(`No doc with id "${id}".`, docHints);
  return { ...row.d, projectKey: row.projectKey };
}

/** The stored file behind each File-kind document. */
function filesOf(ctx: Ctx, docIds: string[]): Map<string, FileInfo> {
  const out = new Map<string, FileInfo>();
  if (!docIds.length) return out;
  const rows = ctx.db
    .select({
      documentId: attachments.documentId,
      id: attachments.id,
      mime: attachments.mime,
      size: attachments.size,
    })
    .from(attachments)
    .where(and(inArray(attachments.documentId, docIds), isNull(attachments.deletedAt)))
    .orderBy(asc(attachments.createdAt))
    .all();
  for (const r of rows) {
    if (!out.has(r.documentId!))
      out.set(r.documentId!, { attachmentId: r.id, mime: r.mime, size: r.size });
  }
  return out;
}

function toSummary(row: DocRow, projectKey: string, file: FileInfo | undefined): DocumentSummary {
  return {
    id: row.id,
    projectId: row.projectId,
    projectKey,
    kind: row.kind,
    title: row.title,
    version: row.version,
    pinnedAt: row.pinnedAt,
    createdAt: row.createdAt,
    createdBy: row.createdBy,
    updatedAt: row.updatedAt,
    updatedBy: row.updatedBy,
    file: row.kind === 'file' ? (file ?? null) : null,
  };
}

function toDetail(ctx: Ctx, row: DocRow & { projectKey: string }): DocumentDetail {
  const file = row.kind === 'file' ? filesOf(ctx, [row.id]).get(row.id) : undefined;
  return { ...toSummary(row, row.projectKey, file), bodyMd: row.kind === 'doc' ? row.bodyMd : '' };
}

/** Pinned first (most recently pinned on top), then most recently updated. */
const byPinThenUpdated = (a: DocumentSummary, b: DocumentSummary) =>
  (b.pinnedAt ?? 0) - (a.pinnedAt ?? 0) || b.updatedAt - a.updatedAt;

// ── Search index ──────────────────────────────────────────────────────────

/** Rebuilds a document's search row. Deleted documents leave the index. */
export function indexDocument(ctx: Ctx, id: string) {
  const { sqlite } = ctx;
  sqlite.prepare('DELETE FROM documents_fts WHERE document_id = ?').run(id);
  const d = ctx.db.select().from(documents).where(eq(documents.id, id)).get();
  if (!d || d.deletedAt !== null) return;
  sqlite
    .prepare('INSERT INTO documents_fts (document_id, project_id, title, body) VALUES (?, ?, ?, ?)')
    .run(d.id, d.projectId, d.title, d.kind === 'doc' ? d.bodyMd : '');
}

/** Title matches weigh most. Optionally limited to one project. */
export function searchDocuments(
  ctx: Ctx,
  text: string,
  opts: { projectKey?: string; limit?: number } = {},
): DocumentSearchHit[] {
  ctx.require('read');
  const query = toFtsQuery(text);
  if (!query) return [];
  const project = opts.projectKey ? projectRowByKey(ctx, opts.projectKey) : null;
  const limit = Math.min(opts.limit ?? 20, 100);
  const hits = ctx.sqlite
    .prepare(
      `SELECT document_id AS id,
              snippet(documents_fts, -1, '\u0001', '\u0002', '…', 12) AS snippet
         FROM documents_fts
        WHERE documents_fts MATCH ? ${project ? 'AND project_id = ?' : ''}
        ORDER BY bm25(documents_fts, 0, 0, 8, 1)
        LIMIT ?`,
    )
    .all(...(project ? [query, project.id, limit * 2] : [query, limit * 2])) as {
    id: string;
    snippet: string;
  }[];
  if (!hits.length) return [];

  const rows = ctx.db
    .select({ d: documents, projectKey: projects.key })
    .from(documents)
    .innerJoin(projects, eq(projects.id, documents.projectId))
    .where(
      and(
        inArray(
          documents.id,
          hits.map((h) => h.id),
        ),
        isNull(documents.deletedAt),
      ),
    )
    .all()
    .filter((r) => ctx.canSeeProject(r.d.projectId));
  const files = filesOf(
    ctx,
    rows.filter((r) => r.d.kind === 'file').map((r) => r.d.id),
  );
  const byId = new Map(rows.map((r) => [r.d.id, toSummary(r.d, r.projectKey, files.get(r.d.id))]));
  return hits
    .filter((h) => byId.has(h.id))
    .slice(0, limit)
    .map((h) => ({ document: byId.get(h.id)!, snippet: markSnippet(h.snippet) }));
}

// ── Reads ─────────────────────────────────────────────────────────────────

export function listDocuments(ctx: Ctx, projectKey: string): DocumentSummary[] {
  ctx.require('read');
  const project = projectRowByKey(ctx, projectKey);
  const rows = ctx.db
    .select()
    .from(documents)
    .where(and(eq(documents.projectId, project.id), isNull(documents.deletedAt)))
    .all();
  const files = filesOf(
    ctx,
    rows.filter((r) => r.kind === 'file').map((r) => r.id),
  );
  return rows.map((r) => toSummary(r, project.key, files.get(r.id))).sort(byPinThenUpdated);
}

export function getDocument(ctx: Ctx, id: string): DocumentDetail {
  ctx.require('read');
  return toDetail(ctx, docRow(ctx, id));
}

// ── Writes ────────────────────────────────────────────────────────────────

function checkBody(bodyMd: string) {
  if (bodyMd.length > DOC_BODY_MAX)
    throw invalid(`Docs can be up to ${DOC_BODY_MAX.toLocaleString('en')} characters.`, [
      'Split it into several docs, or upload it as a file.',
    ]);
}

function cleanTitle(raw: string) {
  const title = raw.replace(/\s+/g, ' ').trim().slice(0, TITLE_MAX);
  if (!title) throw invalid('Title is required.');
  return title;
}

export function createDoc(ctx: Ctx, projectKey: string, input: CreateDocInput): DocumentDetail {
  ctx.require('write');
  const title = cleanTitle(input.title ?? 'Untitled');
  const bodyMd = input.bodyMd ?? '';
  checkBody(bodyMd);
  return ctx.tx(() => {
    const project = projectRowByKey(ctx, projectKey);
    assertActiveProject(project, 'adding docs');
    const now = ctx.now();
    const row: DocRow = {
      id: newId(),
      projectId: project.id,
      kind: 'doc',
      title,
      bodyMd,
      version: 1,
      pinnedAt: null,
      createdAt: now,
      createdBy: ctx.actor,
      updatedAt: now,
      updatedBy: ctx.actor,
      deletedAt: null,
    };
    ctx.db.insert(documents).values(row).run();
    indexDocument(ctx, row.id);
    recordActivity(ctx, {
      projectId: project.id,
      documentId: row.id,
      action: 'doc.created',
      changes: { title: [null, title] },
    });
    ctx.emit({ type: 'doc.created', projectId: project.id });
    return toDetail(ctx, { ...row, projectKey: project.key });
  });
}

/**
 * Changes a document's title, body (Docs only) or pin. With `baseVersion`,
 * a save that started from an older version is refused rather than
 * overwriting someone else's edit; the error carries the current document.
 */
export function updateDoc(ctx: Ctx, id: string, input: UpdateDocInput): DocumentDetail {
  ctx.require('write');
  if (input.bodyMd !== undefined) checkBody(input.bodyMd);
  return ctx.tx(() => {
    const row = docRow(ctx, id);
    if (input.baseVersion !== undefined && input.baseVersion !== row.version) {
      throw new CoreError(
        'conflict',
        `This doc changed since you loaded it (you have version ${input.baseVersion}, it's now version ${row.version}).`,
        [
          'Fetch it again with get_doc and reapply your change, or use edit_doc for a targeted edit.',
        ],
        { current: toDetail(ctx, row) },
      );
    }
    if (input.bodyMd !== undefined && row.kind === 'file')
      throw invalid('Files have no text to edit.', ['Rename it with a new title instead.']);

    const changes: Changes = {};
    const set: Partial<DocRow> = {};
    if (input.title !== undefined) {
      const title = cleanTitle(input.title);
      if (title !== row.title) {
        set.title = title;
        changes.title = [row.title, title];
      }
    }
    if (input.bodyMd !== undefined && input.bodyMd !== row.bodyMd) {
      set.bodyMd = input.bodyMd;
      changes.bodyMd = true;
    }
    const contentChanged = Object.keys(changes).length > 0;
    const now = ctx.now();
    if (contentChanged) {
      Object.assign(set, { version: row.version + 1, updatedAt: now, updatedBy: ctx.actor });
    }
    const pinChanged = input.pinned !== undefined && input.pinned !== (row.pinnedAt !== null);
    if (pinChanged) set.pinnedAt = input.pinned ? now : null;
    if (!contentChanged && !pinChanged) return toDetail(ctx, row);

    ctx.db.update(documents).set(set).where(eq(documents.id, id)).run();
    if (contentChanged) {
      indexDocument(ctx, id);
      recordActivity(ctx, {
        projectId: row.projectId,
        documentId: id,
        action: 'doc.updated',
        changes,
      });
    }
    if (pinChanged) {
      recordActivity(ctx, {
        projectId: row.projectId,
        documentId: id,
        action: input.pinned ? 'doc.pinned' : 'doc.unpinned',
      });
    }
    ctx.emit({ type: 'doc.updated', projectId: row.projectId });
    return toDetail(ctx, { ...row, ...set });
  });
}

/** Replaces one exact passage of a Doc's body. Safe without knowing the version. */
export function editDoc(ctx: Ctx, id: string, input: EditDocInput): DocumentDetail {
  ctx.require('write');
  return ctx.tx(() => {
    const row = docRow(ctx, id);
    if (row.kind !== 'doc') throw invalid('Files have no text to edit.');
    const count = row.bodyMd.split(input.oldText).length - 1;
    if (count === 0)
      throw invalid('oldText wasn’t found in the doc.', [
        'get_doc shows the current text; copy the passage exactly, including whitespace and Markdown.',
      ]);
    if (count > 1)
      throw invalid(`oldText appears ${count} times in the doc.`, [
        'Include more surrounding text so it matches exactly one place.',
      ]);
    return updateDoc(ctx, id, { bodyMd: row.bodyMd.replace(input.oldText, () => input.newText) });
  });
}

const MARKDOWN_NAME = /\.(md|markdown)$/i;
const MARKDOWN_TYPES = new Set(['text/markdown', 'text/x-markdown']);

export const isMarkdownUpload = (filename: string, mime: string) =>
  MARKDOWN_NAME.test(filename) || MARKDOWN_TYPES.has(mime);

/**
 * Splits imported Markdown into a title and body: a leading "# Heading"
 * becomes the title, otherwise the filename (without extension) does.
 */
export function markdownToDoc(text: string, filename: string): { title: string; bodyMd: string } {
  const src = text.replace(/^﻿/, '').replace(/\r\n?/g, '\n');
  const m = /^\s*#[ \t]+(.+?)[ \t#]*(?:\n|$)/.exec(src);
  if (m && m[1]!.trim()) {
    return { title: m[1]!.trim(), bodyMd: src.slice(m[0].length).replace(/^\n+/, '') };
  }
  return { title: filename.replace(MARKDOWN_NAME, '') || 'Untitled', bodyMd: src };
}

/** UTF-8 text, or null if the bytes aren't valid UTF-8. */
function decodeUtf8(buf: Buffer): string | null {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buf);
  } catch {
    return null;
  }
}

/**
 * Adds an uploaded file to a project's Docs. Markdown (valid UTF-8, within
 * the doc size limit) becomes an editable doc; anything else is stored as a
 * File.
 */
export function addDocumentFile(
  ctx: Ctx,
  projectKey: string,
  file: UploadedFile,
  dir: string,
): DocumentDetail {
  ctx.require('write');
  const project = projectRowByKey(ctx, projectKey);
  assertActiveProject(project, 'adding docs');

  if (isMarkdownUpload(file.filename, file.mime) && file.size <= DOC_BODY_MAX * 4) {
    const text = decodeUtf8(readFileSync(file.tempPath));
    if (text !== null && text.length <= DOC_BODY_MAX) {
      rmSync(file.tempPath, { force: true });
      const { title, bodyMd } = markdownToDoc(text, file.filename);
      return createDoc(ctx, project.key, { title: title.slice(0, TITLE_MAX), bodyMd });
    }
  }

  const docId = newId();
  storeAttachment(ctx, file, dir, () => {
    const now = ctx.now();
    ctx.db
      .insert(documents)
      .values({
        id: docId,
        projectId: project.id,
        kind: 'file',
        title: cleanTitle(file.filename),
        bodyMd: '',
        version: 1,
        pinnedAt: null,
        createdAt: now,
        createdBy: ctx.actor,
        updatedAt: now,
        updatedBy: ctx.actor,
        deletedAt: null,
      })
      .run();
    indexDocument(ctx, docId);
    recordActivity(ctx, {
      projectId: project.id,
      documentId: docId,
      action: 'doc.uploaded',
      changes: { title: [null, file.filename] },
    });
    ctx.emit({ type: 'doc.created', projectId: project.id });
    return { documentId: docId };
  });
  return getDocument(ctx, docId);
}

/** An image (or other file) pasted into a Doc's text. */
export function addDocAttachment(
  ctx: Ctx,
  docId: string,
  file: UploadedFile,
  dir: string,
): Attachment {
  ctx.require('write');
  return storeAttachment(ctx, file, dir, () => {
    const row = docRow(ctx, docId);
    if (row.kind !== 'doc') throw invalid('Files can’t hold attachments.');
    return { documentId: row.id };
  });
}

/** Moves a document to the Trash. */
export function deleteDocument(ctx: Ctx, id: string) {
  ctx.require('delete');
  return ctx.tx(() => {
    const row = docRow(ctx, id);
    ctx.db.update(documents).set({ deletedAt: ctx.now() }).where(eq(documents.id, id)).run();
    indexDocument(ctx, id);
    recordActivity(ctx, {
      projectId: row.projectId,
      documentId: id,
      action: 'doc.deleted',
      changes: { title: [row.title, null] },
    });
    ctx.emit({ type: 'doc.deleted', projectId: row.projectId });
    return { deleted: id, title: row.title };
  });
}

export function restoreDocument(ctx: Ctx, id: string): DocumentDetail {
  ctx.require('write');
  return ctx.tx(() => {
    const row = docRow(ctx, id, { includeDeleted: true });
    if (!row.deletedAt) return toDetail(ctx, row);
    ctx.db.update(documents).set({ deletedAt: null }).where(eq(documents.id, id)).run();
    indexDocument(ctx, id);
    recordActivity(ctx, {
      projectId: row.projectId,
      documentId: id,
      action: 'doc.restored',
      changes: { title: [null, row.title] },
    });
    ctx.emit({ type: 'doc.restored', projectId: row.projectId });
    return toDetail(ctx, { ...row, deletedAt: null });
  });
}
