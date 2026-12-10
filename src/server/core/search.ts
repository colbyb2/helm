import type { Ctx } from './context.ts';

/**
 * Rebuilds a ticket's search row from its current title, description, and
 * (non-deleted) comments. Deleted tickets are removed from the index.
 */
export function indexTicket(ctx: Ctx, ticketId: string) {
  const { sqlite } = ctx;
  sqlite.prepare('DELETE FROM tickets_fts WHERE ticket_id = ?').run(ticketId);
  const t = sqlite
    .prepare('SELECT key, title, description_md, deleted_at FROM tickets WHERE id = ?')
    .get(ticketId) as
    { key: string; title: string; description_md: string; deleted_at: number | null } | undefined;
  if (!t || t.deleted_at !== null) return;
  const comments = sqlite
    .prepare(
      "SELECT group_concat(body_md, '\n') AS text FROM comments WHERE ticket_id = ? AND deleted_at IS NULL",
    )
    .get(ticketId) as { text: string | null };
  sqlite
    .prepare(
      'INSERT INTO tickets_fts (ticket_id, key, title, description, comments) VALUES (?, ?, ?, ?, ?)',
    )
    .run(ticketId, t.key, t.title, t.description_md, comments.text ?? '');
}

/**
 * Turns free text into a safe FTS5 query: each word is quoted (so FTS
 * operators in user input are inert) and the last word is a prefix match,
 * so results update as you type.
 */
export function toFtsQuery(text: string): string | null {
  const words = text
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
    .slice(0, 12);
  if (words.length === 0) return null;
  return words.map((w, i) => `"${w}"${i === words.length - 1 ? '*' : ''}`).join(' ');
}

export interface SearchHit {
  ticketId: string;
  /** Matched text with <mark> around hits; HTML-escaped apart from the marks. */
  snippet: string;
  rank: number;
}

/** Ranked ticket ids matching text. Title matches weigh most, then key, description, comments. */
export function searchTicketIds(ctx: Ctx, text: string, limit = 20): SearchHit[] {
  const query = toFtsQuery(text);
  if (!query) return [];
  const rows = ctx.sqlite
    .prepare(
      `SELECT ticket_id AS ticketId,
              snippet(tickets_fts, -1, '\u0001', '\u0002', '…', 12) AS snippet,
              bm25(tickets_fts, 0, 6, 10, 2, 1) AS rank
         FROM tickets_fts
        WHERE tickets_fts MATCH ?
        ORDER BY rank
        LIMIT ?`,
    )
    .all(query, limit) as SearchHit[];
  return rows.map((r) => ({ ...r, snippet: markSnippet(r.snippet) }));
}

export function markSnippet(raw: string) {
  const escaped = raw.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return escaped.replace(/\u0001/g, '<mark>').replace(/\u0002/g, '</mark>');
}
