/** Fixed ticket workflow. Order matters: it's the board column order. */
export const TICKET_STATUSES = [
  'backlog',
  'todo',
  'in_progress',
  'in_review',
  'done',
  'canceled',
] as const;
export type TicketStatus = (typeof TICKET_STATUSES)[number];

export const STATUS_LABELS: Record<TicketStatus, string> = {
  backlog: 'Backlog',
  todo: 'Todo',
  in_progress: 'In Progress',
  in_review: 'In Review',
  done: 'Done',
  canceled: 'Canceled',
};

/** Statuses that count as "finished" (set completed_at, excluded from active views). */
export const CLOSED_STATUSES: readonly TicketStatus[] = ['done', 'canceled'];

/** 0 = none … 4 = urgent. Stored as an integer so it sorts naturally. */
export const PRIORITIES = [0, 1, 2, 3, 4] as const;
export type Priority = (typeof PRIORITIES)[number];
export const PRIORITY_LABELS: Record<Priority, string> = {
  0: 'No priority',
  1: 'Low',
  2: 'Medium',
  3: 'High',
  4: 'Urgent',
};

/** "blocked by" is not stored; it's the inverse view of "blocks". */
export const RELATION_TYPES = ['blocks', 'relates', 'duplicate'] as const;
export type RelationType = (typeof RELATION_TYPES)[number];

export const EPIC_STATES = ['active', 'completed', 'archived'] as const;
export type EpicState = (typeof EPIC_STATES)[number];

export const COMMENT_KINDS = ['comment', 'progress', 'completion'] as const;
export type CommentKind = (typeof COMMENT_KINDS)[number];

export const LINK_KINDS = ['github_pr', 'github_commit', 'url'] as const;
export type LinkKind = (typeof LINK_KINDS)[number];

export const TOKEN_SCOPES = ['read', 'read-write', 'read-write-delete'] as const;
export type TokenScope = (typeof TOKEN_SCOPES)[number];

/** Who performed an action: the human owner, or a named API token. */
export type Actor = 'owner' | `token:${string}`;

export const PROJECT_KEY_PATTERN = /^[A-Z][A-Z0-9]{1,4}$/;
export const TICKET_KEY_PATTERN = /^([A-Z][A-Z0-9]{1,4})-(\d+)$/;

export const TRASH_RETENTION_DAYS = 30;

/** A project's Docs space holds Markdown docs (edited in Helm) and uploaded files. */
export const DOCUMENT_KINDS = ['doc', 'file'] as const;
export type DocumentKind = (typeof DOCUMENT_KINDS)[number];
export const CLAIM_EXPIRY_HOURS = 24;

/** Preset colors for projects and epics. The UI maps each to a theme-aware token. */
export const COLORS = [
  'slate',
  'blue',
  'indigo',
  'violet',
  'pink',
  'red',
  'orange',
  'amber',
  'green',
  'teal',
] as const;
export type Color = (typeof COLORS)[number];

/** Suggests a project key from its name: "Website Redesign" → "WR", "Infra" → "INF". */
export function suggestProjectKey(name: string): string {
  const words = name
    .normalize('NFKD')
    .replace(/[^A-Za-z0-9 ]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
  const raw =
    words.length >= 2
      ? words
          .slice(0, 4)
          .map((w) => w[0])
          .join('')
      : (words[0] ?? '').slice(0, 3);
  const key = raw.toUpperCase().replace(/^[0-9]+/, '');
  return key.length >= 2 ? key : (key + 'PRJ').slice(0, 3);
}
