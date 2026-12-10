import { mkdirSync, readdirSync, renameSync, rmSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { and, asc, eq, isNotNull, isNull, lt } from 'drizzle-orm';
import { TRASH_RETENTION_DAYS } from '../../shared/constants.ts';
import type { Attachment } from '../../shared/types.ts';
import { attachments, documents, tickets } from '../db/schema.ts';
import { newId } from '../lib/crypto.ts';
import { recordActivity } from './activity.ts';
import { invalid, notFound, type Ctx } from './context.ts';
import { ticketRowByKey, touchTicket } from './tickets.ts';

const DAY = 24 * 60 * 60_000;

/** Images and PDFs may display in the browser; everything else downloads. */
const INLINE_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
  'application/pdf',
]);

export const isInlineType = (mime: string) => INLINE_TYPES.has(mime);

/** Storage layout: <dir>/ab/cd/<id>, sharded by id so no folder gets huge. */
function storagePathFor(id: string) {
  const hex = id.replace(/-/g, '');
  return join(hex.slice(-4, -2), hex.slice(-2), id);
}

const toAttachment = (row: typeof attachments.$inferSelect): Attachment => ({
  id: row.id,
  filename: row.filename,
  mime: row.mime,
  size: row.size,
  createdAt: row.createdAt,
  createdBy: row.createdBy,
});

export function listAttachments(ctx: Ctx, ticketId: string): Attachment[] {
  return ctx.db
    .select()
    .from(attachments)
    .where(and(eq(attachments.ticketId, ticketId), isNull(attachments.deletedAt)))
    .orderBy(asc(attachments.createdAt))
    .all()
    .map(toAttachment);
}

export interface UploadedFile {
  filename: string;
  mime: string;
  size: number;
  sha256: string;
  /** Where the HTTP/MCP adapter streamed the bytes (inside the attachments dir). */
  tempPath: string;
}

/**
 * Records an uploaded file and moves it into place, in one transaction.
 * `owner` runs first inside that transaction (lookups, related writes) and
 * says what the file belongs to. If anything fails the file is removed, so
 * storage never holds unreferenced uploads.
 */
export function storeAttachment(
  ctx: Ctx,
  file: UploadedFile,
  dir: string,
  owner: () => { ticketId: string } | { documentId: string },
): Attachment {
  const id = newId();
  const storagePath = storagePathFor(id);
  const dest = join(dir, storagePath);
  try {
    return ctx.tx(() => {
      const belongsTo = owner();
      const row = {
        id,
        ticketId: 'ticketId' in belongsTo ? belongsTo.ticketId : null,
        documentId: 'documentId' in belongsTo ? belongsTo.documentId : null,
        commentId: null,
        filename: file.filename,
        mime: file.mime,
        size: file.size,
        sha256: file.sha256,
        storagePath,
        createdAt: ctx.now(),
        createdBy: ctx.actor,
        deletedAt: null,
      };
      ctx.db.insert(attachments).values(row).run();
      mkdirSync(dirname(dest), { recursive: true });
      renameSync(file.tempPath, dest);
      return toAttachment(row);
    });
  } catch (err) {
    rmSync(file.tempPath, { force: true });
    rmSync(dest, { force: true });
    throw err;
  }
}

/** Attaches an uploaded file to a ticket. */
export function addAttachment(
  ctx: Ctx,
  ticketKey: string,
  file: UploadedFile,
  dir: string,
): Attachment {
  ctx.require('write');
  return storeAttachment(ctx, file, dir, () => {
    const ticket = ticketRowByKey(ctx, ticketKey);
    touchTicket(ctx, ticket.id);
    recordActivity(ctx, {
      projectId: ticket.projectId,
      epicId: ticket.epicId,
      ticketId: ticket.id,
      action: 'attachment.added',
      changes: { filename: [null, file.filename] },
    });
    ctx.emit({ type: 'attachment.added', projectId: ticket.projectId, ticketKey: ticket.key });
    return { ticketId: ticket.id };
  });
}

/**
 * The row behind a download, if the caller may see what it belongs to
 * (a ticket or a document, neither of them in the Trash).
 */
export function attachmentForDownload(ctx: Ctx, id: string) {
  ctx.require('read');
  const row = ctx.db
    .select({
      a: attachments,
      ticketProject: tickets.projectId,
      ticketDeleted: tickets.deletedAt,
      docProject: documents.projectId,
      docDeleted: documents.deletedAt,
    })
    .from(attachments)
    .leftJoin(tickets, eq(tickets.id, attachments.ticketId))
    .leftJoin(documents, eq(documents.id, attachments.documentId))
    .where(eq(attachments.id, id))
    .get();
  const projectId = row?.ticketProject ?? row?.docProject;
  if (
    !row ||
    !projectId ||
    row.a.deletedAt ||
    row.ticketDeleted ||
    row.docDeleted ||
    !ctx.canSeeProject(projectId)
  )
    throw notFound('No such attachment.');
  return row.a;
}

/** Soft delete; the file stays until the trash retention passes. */
export function deleteAttachment(ctx: Ctx, id: string) {
  ctx.require('delete');
  ctx.tx(() => {
    const row = attachmentForDownload(ctx, id);
    if (!row.ticketId)
      throw invalid('That file belongs to a doc, not a ticket.', [
        'Delete the doc instead, or remove the image from the doc’s text.',
      ]);
    const ticket = ctx.db.select().from(tickets).where(eq(tickets.id, row.ticketId)).get()!;
    ctx.db.update(attachments).set({ deletedAt: ctx.now() }).where(eq(attachments.id, id)).run();
    touchTicket(ctx, ticket.id);
    recordActivity(ctx, {
      projectId: ticket.projectId,
      epicId: ticket.epicId,
      ticketId: ticket.id,
      action: 'attachment.removed',
      changes: { filename: [row.filename, null] },
    });
    ctx.emit({ type: 'attachment.removed', projectId: ticket.projectId, ticketKey: ticket.key });
  });
}

/**
 * Storage cleanup, run daily: forget attachments deleted more than 30 days
 * ago, then remove files no row points at (from purged tickets, deleted
 * projects, or interrupted uploads). Files younger than a day are left
 * alone so in-flight uploads are never touched.
 */
export function sweepAttachments(ctx: Ctx, dir: string): { rows: number; files: number } {
  const cutoff = ctx.now() - TRASH_RETENTION_DAYS * DAY;
  const rows = ctx.db
    .delete(attachments)
    .where(and(isNotNull(attachments.deletedAt), lt(attachments.deletedAt, cutoff)))
    .run().changes;

  const known = new Set(
    ctx.db
      .select({ p: attachments.storagePath })
      .from(attachments)
      .all()
      .map((r) => r.p),
  );
  let files = 0;
  const walk = (folder: string) => {
    let entries;
    try {
      entries = readdirSync(folder, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const full = join(folder, e.name);
      if (e.isDirectory()) walk(full);
      else if (!known.has(relative(dir, full)) && ctx.now() - statSync(full).mtimeMs > DAY) {
        rmSync(full, { force: true });
        files++;
      }
    }
  };
  walk(dir);
  return { rows, files };
}
