import { EventEmitter } from 'node:events';
import type { Actor, TokenScope } from '../../shared/constants.ts';
import type { Db, Sqlite } from '../db/client.ts';

// ── Errors ────────────────────────────────────────────────────────────────

export type CoreErrorKind = 'not_found' | 'validation' | 'conflict' | 'forbidden';

/**
 * A domain error. Messages are written for both humans and agents: they say
 * what went wrong and, via hints, what would work instead.
 */
export class CoreError extends Error {
  kind: CoreErrorKind;
  hints: string[];
  /** Structured details for API clients (e.g. the current state on a conflict). */
  extra: Record<string, unknown> | undefined;
  constructor(
    kind: CoreErrorKind,
    message: string,
    hints: string[] = [],
    extra?: Record<string, unknown>,
  ) {
    super(message);
    this.kind = kind;
    this.hints = hints;
    this.extra = extra;
  }
}

export const notFound = (message: string, hints?: string[]) =>
  new CoreError('not_found', message, hints);
export const invalid = (message: string, hints?: string[]) =>
  new CoreError('validation', message, hints);
export const conflict = (message: string, hints?: string[]) =>
  new CoreError('conflict', message, hints);

// ── Events ────────────────────────────────────────────────────────────────

export interface DomainEvent {
  type: string;
  projectId: string;
  ticketKey?: string;
  actor: Actor;
}

/** In-process bus. Live updates (SSE) subscribe to it in v1.1. */
export const events = new EventEmitter<{ change: [DomainEvent] }>();
events.setMaxListeners(100);

// ── Context ───────────────────────────────────────────────────────────────

export interface CoreDeps {
  db: Db;
  sqlite: Sqlite;
  /** Injectable clock for tests. */
  now?: () => number;
}

type Need = 'read' | 'write' | 'delete';
const GRANTS: Record<TokenScope | 'owner', Need[]> = {
  owner: ['read', 'write', 'delete'],
  read: ['read'],
  'read-write': ['read', 'write'],
  'read-write-delete': ['read', 'write', 'delete'],
};

/**
 * Who is acting and what they may do. Every core function takes one.
 * The owner can do everything; API tokens are limited by scope and,
 * optionally, to specific projects.
 */
export class Ctx {
  readonly db: Db;
  readonly sqlite: Sqlite;
  readonly actor: Actor;
  readonly scope: TokenScope | 'owner';
  readonly projectIds: readonly string[] | null;
  readonly now: () => number;
  private pending: DomainEvent[] = [];
  private depth = 0;

  constructor(
    deps: CoreDeps,
    who: { actor: Actor; scope?: TokenScope | 'owner'; projectIds?: string[] | null },
  ) {
    this.db = deps.db;
    this.sqlite = deps.sqlite;
    this.now = deps.now ?? Date.now;
    this.actor = who.actor;
    this.scope = who.scope ?? (who.actor === 'owner' ? 'owner' : 'read');
    this.projectIds = who.projectIds ?? null;
  }

  static owner(deps: CoreDeps) {
    return new Ctx(deps, { actor: 'owner' });
  }

  require(need: Need) {
    if (!GRANTS[this.scope].includes(need)) {
      const verb = need === 'read' ? 'read' : need === 'write' ? 'make changes' : 'delete';
      throw new CoreError('forbidden', `This API token isn't allowed to ${verb}.`, [
        'Create a token with a broader scope in Helm → Settings → API tokens.',
      ]);
    }
  }

  /** Things only the human may do: manage tokens, permanently delete. */
  requireOwner(what: string) {
    if (this.actor !== 'owner')
      throw new CoreError('forbidden', `Only the owner can ${what}, in the Helm web app.`);
  }

  canSeeProject(projectId: string) {
    return this.projectIds === null || this.projectIds.includes(projectId);
  }

  requireProject(projectId: string, key?: string) {
    if (!this.canSeeProject(projectId)) {
      // Indistinguishable from "doesn't exist", so restricted tokens learn nothing.
      throw notFound(key ? `No project or ticket "${key}".` : 'Not found.');
    }
  }

  /**
   * Runs fn in a single SQLite transaction (nesting joins the outer one).
   * Events are emitted only after the outermost transaction commits.
   */
  tx<T>(fn: () => T): T {
    this.depth++;
    try {
      const result = this.depth === 1 ? this.sqlite.transaction(fn)() : fn();
      if (this.depth === 1) {
        const toEmit = this.pending;
        this.pending = [];
        for (const e of toEmit) events.emit('change', e);
      }
      return result;
    } catch (err) {
      if (this.depth === 1) this.pending = [];
      throw err;
    } finally {
      this.depth--;
    }
  }

  emit(event: Omit<DomainEvent, 'actor'>) {
    this.pending.push({ ...event, actor: this.actor });
  }
}
