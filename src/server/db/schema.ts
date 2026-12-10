import { sql } from 'drizzle-orm';
import { index, integer, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';
import {
  COMMENT_KINDS,
  DOCUMENT_KINDS,
  EPIC_STATES,
  LINK_KINDS,
  RELATION_TYPES,
  TICKET_STATUSES,
  TOKEN_SCOPES,
  type Actor,
} from '../../shared/constants.ts';

// Conventions:
// - ids are UUIDv7 strings (time-sortable)
// - timestamps are integer milliseconds since epoch (UTC)
// - actor columns hold 'owner' or 'token:<api_token_id>'
// - soft-deletable rows carry deleted_at

const id = () => text('id').primaryKey();
const ts = (name: string) => integer(name);
const actor = (name: string) => text(name).$type<Actor>().notNull();
const createdAt = () => ts('created_at').notNull();
const updatedAt = () => ts('updated_at').notNull();

// ── Auth ────────────────────────────────────────────────────────────────

/** Exactly one row: the human owner. */
export const owner = sqliteTable('owner', {
  id: id(),
  passwordHash: text('password_hash').notNull(),
  /** AES-GCM encrypted with HELM_SECRET. Null until TOTP is enrolled. */
  totpSecretEnc: text('totp_secret_enc'),
  /** Last accepted TOTP time-step, to reject replays. */
  totpLastStep: integer('totp_last_step'),
  createdAt: createdAt(),
});

export const passkeys = sqliteTable('passkeys', {
  id: id(),
  credentialId: text('credential_id').notNull().unique(),
  publicKey: text('public_key').notNull(),
  counter: integer('counter').notNull().default(0),
  transports: text('transports', { mode: 'json' }).$type<string[]>(),
  name: text('name').notNull(),
  createdAt: createdAt(),
  lastUsedAt: ts('last_used_at'),
});

export const recoveryCodes = sqliteTable('recovery_codes', {
  id: id(),
  codeHash: text('code_hash').notNull(),
  usedAt: ts('used_at'),
});

export const sessions = sqliteTable(
  'sessions',
  {
    /** SHA-256 of the cookie value. The raw value is never stored. */
    idHash: text('id_hash').primaryKey(),
    userAgent: text('user_agent'),
    ip: text('ip'),
    createdAt: createdAt(),
    lastSeenAt: ts('last_seen_at').notNull(),
    expiresAt: ts('expires_at').notNull(),
    /** Last step-up re-authentication, for sensitive actions. */
    reauthAt: ts('reauth_at'),
  },
  (t) => [index('sessions_expires_idx').on(t.expiresAt)],
);

export const apiTokens = sqliteTable('api_tokens', {
  id: id(),
  name: text('name').notNull(),
  tokenHash: text('token_hash').notNull().unique(),
  /** First characters of the token, for display ("helm_a1b2…"). */
  prefix: text('prefix').notNull(),
  scope: text('scope', { enum: TOKEN_SCOPES }).notNull(),
  /** Null = all projects. */
  projectIds: text('project_ids', { mode: 'json' }).$type<string[] | null>(),
  expiresAt: ts('expires_at'),
  lastUsedAt: ts('last_used_at'),
  lastUsedIp: text('last_used_ip'),
  createdAt: createdAt(),
  revokedAt: ts('revoked_at'),
});

// ── Domain ──────────────────────────────────────────────────────────────

export const projects = sqliteTable('projects', {
  id: id(),
  key: text('key').notNull().unique(),
  name: text('name').notNull(),
  descriptionMd: text('description_md').notNull().default(''),
  icon: text('icon'),
  color: text('color').notNull(),
  nextTicketNumber: integer('next_ticket_number').notNull().default(1),
  sortKey: text('sort_key').notNull(),
  archivedAt: ts('archived_at'),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const epics = sqliteTable(
  'epics',
  {
    id: id(),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    descriptionMd: text('description_md').notNull().default(''),
    color: text('color').notNull(),
    state: text('state', { enum: EPIC_STATES }).notNull().default('active'),
    sortKey: text('sort_key').notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('epics_project_idx').on(t.projectId)],
);

export const tickets = sqliteTable(
  'tickets',
  {
    id: id(),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    number: integer('number').notNull(),
    /** Human key, e.g. "WEB-42". Denormalized for fast lookup. */
    key: text('key').notNull().unique(),
    epicId: text('epic_id').references(() => epics.id, { onDelete: 'set null' }),
    title: text('title').notNull(),
    descriptionMd: text('description_md').notNull().default(''),
    status: text('status', { enum: TICKET_STATUSES }).notNull().default('backlog'),
    priority: integer('priority').notNull().default(0),
    /** Calendar date 'YYYY-MM-DD'. No timezone involved on purpose. */
    dueDate: text('due_date'),
    /** Fractional index for manual ordering within a status. */
    sortKey: text('sort_key').notNull(),
    claimedByTokenId: text('claimed_by_token_id').references(() => apiTokens.id, {
      onDelete: 'set null',
    }),
    claimedAt: ts('claimed_at'),
    startedAt: ts('started_at'),
    completedAt: ts('completed_at'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    createdBy: actor('created_by'),
    deletedAt: ts('deleted_at'),
  },
  (t) => [
    uniqueIndex('tickets_project_number_uq').on(t.projectId, t.number),
    index('tickets_project_status_idx').on(t.projectId, t.status, t.sortKey),
    index('tickets_epic_idx').on(t.epicId),
    index('tickets_due_idx')
      .on(t.dueDate)
      .where(sql`${t.dueDate} IS NOT NULL`),
    index('tickets_deleted_idx')
      .on(t.deletedAt)
      .where(sql`${t.deletedAt} IS NOT NULL`),
  ],
);

/** Old keys keep resolving after a ticket moves to another project. */
export const ticketAliases = sqliteTable('ticket_aliases', {
  oldKey: text('old_key').primaryKey(),
  ticketId: text('ticket_id')
    .notNull()
    .references(() => tickets.id, { onDelete: 'cascade' }),
});

export const ticketRelations = sqliteTable(
  'ticket_relations',
  {
    id: id(),
    fromTicketId: text('from_ticket_id')
      .notNull()
      .references(() => tickets.id, { onDelete: 'cascade' }),
    toTicketId: text('to_ticket_id')
      .notNull()
      .references(() => tickets.id, { onDelete: 'cascade' }),
    type: text('type', { enum: RELATION_TYPES }).notNull(),
    createdAt: createdAt(),
    createdBy: actor('created_by'),
  },
  (t) => [
    uniqueIndex('relations_uq').on(t.fromTicketId, t.toTicketId, t.type),
    index('relations_to_idx').on(t.toTicketId),
  ],
);

export const ticketLinks = sqliteTable(
  'ticket_links',
  {
    id: id(),
    ticketId: text('ticket_id')
      .notNull()
      .references(() => tickets.id, { onDelete: 'cascade' }),
    url: text('url').notNull(),
    title: text('title'),
    kind: text('kind', { enum: LINK_KINDS }).notNull().default('url'),
    createdAt: createdAt(),
    createdBy: actor('created_by'),
  },
  (t) => [index('links_ticket_idx').on(t.ticketId)],
);

export const comments = sqliteTable(
  'comments',
  {
    id: id(),
    ticketId: text('ticket_id')
      .notNull()
      .references(() => tickets.id, { onDelete: 'cascade' }),
    bodyMd: text('body_md').notNull(),
    kind: text('kind', { enum: COMMENT_KINDS }).notNull().default('comment'),
    author: actor('author'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    deletedAt: ts('deleted_at'),
  },
  (t) => [index('comments_ticket_idx').on(t.ticketId, t.createdAt)],
);

/** A project's Docs space: Markdown docs edited in Helm, and uploaded files. */
export const documents = sqliteTable(
  'documents',
  {
    id: id(),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    kind: text('kind', { enum: DOCUMENT_KINDS }).notNull(),
    title: text('title').notNull(),
    /** Docs only. A File's bytes are the attachment whose document_id points here. */
    bodyMd: text('body_md').notNull().default(''),
    /** Bumped on every title/body change, for conflict detection. */
    version: integer('version').notNull().default(1),
    pinnedAt: ts('pinned_at'),
    createdAt: createdAt(),
    createdBy: actor('created_by'),
    updatedAt: updatedAt(),
    updatedBy: actor('updated_by'),
    deletedAt: ts('deleted_at'),
  },
  (t) => [index('documents_project_idx').on(t.projectId, t.updatedAt)],
);

/** Files stored on disk. Each belongs to a ticket or to a project document. */
export const attachments = sqliteTable(
  'attachments',
  {
    id: id(),
    ticketId: text('ticket_id').references(() => tickets.id, { onDelete: 'cascade' }),
    documentId: text('document_id').references(() => documents.id, { onDelete: 'cascade' }),
    commentId: text('comment_id').references(() => comments.id, { onDelete: 'set null' }),
    filename: text('filename').notNull(),
    mime: text('mime').notNull(),
    size: integer('size').notNull(),
    sha256: text('sha256').notNull(),
    /** Path relative to the attachments dir. */
    storagePath: text('storage_path').notNull(),
    createdAt: createdAt(),
    createdBy: actor('created_by'),
    deletedAt: ts('deleted_at'),
  },
  (t) => [
    index('attachments_ticket_idx').on(t.ticketId),
    index('attachments_document_idx').on(t.documentId),
  ],
);

/** Append-only audit log. */
export const activity = sqliteTable(
  'activity',
  {
    id: id(),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    epicId: text('epic_id'),
    ticketId: text('ticket_id'),
    documentId: text('document_id'),
    actor: actor('actor'),
    action: text('action').notNull(),
    changes: text('changes', { mode: 'json' }).$type<Record<string, unknown>>(),
    createdAt: createdAt(),
  },
  (t) => [
    index('activity_ticket_idx').on(t.ticketId, t.createdAt),
    index('activity_document_idx').on(t.documentId, t.createdAt),
    index('activity_project_idx').on(t.projectId, t.createdAt),
    index('activity_actor_idx').on(t.actor, t.createdAt),
  ],
);
