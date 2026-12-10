import type {
  Actor,
  CommentKind,
  DocumentKind,
  EpicState,
  LinkKind,
  Priority,
  TicketStatus,
  TokenScope,
} from './constants.ts';

/** Shapes returned by the core layer (and therefore the API and MCP tools). */

export interface Project {
  id: string;
  key: string;
  name: string;
  descriptionMd: string;
  icon: string | null;
  color: string;
  sortKey: string;
  archivedAt: number | null;
  createdAt: number;
  updatedAt: number;
  /** Non-deleted tickets per status. */
  counts: Record<TicketStatus, number>;
}

export interface Epic {
  id: string;
  projectId: string;
  title: string;
  descriptionMd: string;
  color: string;
  state: EpicState;
  sortKey: string;
  createdAt: number;
  updatedAt: number;
  /** Canceled tickets are excluded from both numbers. */
  progress: { done: number; total: number };
}

/** The fields shown in lists and boards (no description). */
export interface TicketSummary {
  id: string;
  key: string;
  number: number;
  projectId: string;
  epicId: string | null;
  title: string;
  status: TicketStatus;
  priority: Priority;
  dueDate: string | null;
  sortKey: string;
  claimedByTokenId: string | null;
  startedAt: number | null;
  completedAt: number | null;
  createdAt: number;
  updatedAt: number;
  commentCount: number;
}

export type RelationView = 'blocks' | 'blocked_by' | 'relates' | 'duplicate_of' | 'duplicated_by';

export interface TicketRelation {
  id: string;
  type: RelationView;
  ticket: { key: string; title: string; status: TicketStatus };
}

export interface TicketLink {
  id: string;
  url: string;
  title: string | null;
  kind: LinkKind;
  createdAt: number;
  createdBy: Actor;
}

export interface Comment {
  id: string;
  ticketId: string;
  bodyMd: string;
  kind: CommentKind;
  author: Actor;
  createdAt: number;
  updatedAt: number;
}

export interface Attachment {
  id: string;
  filename: string;
  mime: string;
  size: number;
  createdAt: number;
  createdBy: Actor;
}

export interface TicketDetail extends TicketSummary {
  descriptionMd: string;
  createdBy: Actor;
  projectKey: string;
  relations: TicketRelation[];
  links: TicketLink[];
  comments: Comment[];
  attachments: Attachment[];
}

export interface ActivityItem {
  id: string;
  projectId: string;
  epicId: string | null;
  ticketId: string | null;
  ticketKey: string | null;
  ticketTitle: string | null;
  documentId: string | null;
  documentTitle: string | null;
  actor: Actor;
  action: string;
  changes: Record<string, [unknown, unknown] | true> | null;
  createdAt: number;
}

export interface SearchResult {
  key: string;
  title: string;
  status: TicketStatus;
  projectId: string;
  snippet: string;
}

export interface Focus {
  inProgress: TicketSummary[];
  inReview: TicketSummary[];
  /** Due within 3 days or overdue, not closed; soonest first. */
  dueSoon: TicketSummary[];
  agentActivity: ActivityItem[];
}

interface TicketTrashItem<K extends 'ticket' | 'comment'> {
  kind: K;
  id: string;
  /** The ticket's key (for comments: the ticket the comment belonged to). */
  ticketKey: string;
  title: string;
  deletedAt: number;
}

export type TrashItem =
  | TicketTrashItem<'ticket'>
  | TicketTrashItem<'comment'>
  | {
      kind: 'document';
      id: string;
      projectKey: string;
      documentKind: DocumentKind;
      title: string;
      deletedAt: number;
    };

/** One item in a project's Docs space, without a Doc's body. */
export interface DocumentSummary {
  id: string;
  projectId: string;
  projectKey: string;
  kind: DocumentKind;
  /** A Doc's title, or a File's display name. */
  title: string;
  /** Bumped on every title or body change; saves send it back to detect conflicts. */
  version: number;
  pinnedAt: number | null;
  createdAt: number;
  createdBy: Actor;
  updatedAt: number;
  updatedBy: Actor;
  /** Files only: the stored file (served at /files/<attachmentId>). */
  file: { attachmentId: string; mime: string; size: number } | null;
}

export interface DocumentDetail extends DocumentSummary {
  /** Docs only; '' for Files. */
  bodyMd: string;
}

export interface DocumentSearchHit {
  document: DocumentSummary;
  /** Matched text with <mark> around hits; HTML-escaped apart from the marks. */
  snippet: string;
}

/** An agent's API token, as listed in Settings. The secret itself is never stored. */
export interface ApiToken {
  id: string;
  name: string;
  /** First characters of the secret, to tell tokens apart ("helm_a1b2c3"). */
  prefix: string;
  scope: TokenScope;
  /** Project keys the token is limited to; null = all projects. */
  projectKeys: string[] | null;
  expiresAt: number | null;
  lastUsedAt: number | null;
  lastUsedIp: string | null;
  createdAt: number;
  revokedAt: number | null;
}
