import { readFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import { z } from 'zod';
import type { UploadedFile } from '../core/index.ts';
import type { attachments } from '../db/schema.ts';
import { HttpError } from '../http/context.ts';
import { receiveUpload, safeFilename, safeMime, signedFileUrl } from '../http/files.ts';
import { fetchToTemp } from './fetch-url.ts';
import { attachmentLine } from './format.ts';
import type { Kit, ToolOutput } from './kit.ts';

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
  '.markdown': 'text/markdown',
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

/** Tool parameters for sending a file: base64 content or a URL to fetch. */
export const uploadInput = {
  filename: z.string().max(200).optional().describe('Required with contentBase64'),
  mimeType: z.string().max(100).optional().describe('Guessed from the filename if omitted'),
  contentBase64: z.string().optional(),
  url: z.string().max(2000).optional(),
};

/** Streams a tool's upload (base64 or fetched URL) to a temp file, ready for the core to record. */
export async function receiveToolUpload(
  kit: Kit,
  input: { filename?: string; mimeType?: string; contentBase64?: string; url?: string },
): Promise<UploadedFile> {
  const { deps } = kit;
  const { filename, mimeType, contentBase64, url } = input;
  if ((contentBase64 === undefined) === (url === undefined))
    throw new HttpError(400, 'bad_input', 'Pass either contentBase64 or url (not both).');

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
  return { filename: name, mime, size: file.size, sha256: file.sha256, tempPath: file.tempPath };
}

/**
 * A stored file as tool output: text inline, images as image content, and
 * anything else as a short-lived download link.
 */
export function attachmentContent(kit: Kit, row: typeof attachments.$inferSelect): ToolOutput {
  const { deps, names } = kit;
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
  // PDFs are text-like bytes but never readable as text; agents get the file.
  if (
    row.size <= MAX_INLINE_TEXT &&
    !row.mime.startsWith('image/') &&
    row.mime !== 'application/pdf'
  ) {
    const text = asText(read());
    if (text !== null) return { text: `${header}\n\n${text}`, data: { ...meta, text } };
  }
  const link = signedFileUrl({ secret: deps.secret, baseUrl: deps.baseUrl, id: row.id });
  return {
    text: `${header}\nDownload (valid 15 minutes, no auth header needed): ${link.url}`,
    data: { ...meta, downloadUrl: link.url, downloadUrlExpiresAt: link.expiresAt },
  };
}
