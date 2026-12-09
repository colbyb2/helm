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
export const CLAIM_EXPIRY_HOURS = 24;
