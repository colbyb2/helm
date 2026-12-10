import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { generateKeyBetween } from 'fractional-indexing';
import { COLORS, TICKET_STATUSES, type TicketStatus } from '../../shared/constants.ts';
import type { CreateProjectInput, UpdateProjectInput } from '../../shared/schemas/domain.ts';
import type { Project } from '../../shared/types.ts';
import { projects, tickets } from '../db/schema.ts';
import { newId } from '../lib/crypto.ts';
import { recordActivity, type Changes } from './activity.ts';
import { conflict, invalid, notFound, type Ctx } from './context.ts';

type ProjectRow = typeof projects.$inferSelect;

function statusCounts(ctx: Ctx, projectIds: string[]) {
  const counts = new Map<string, Record<TicketStatus, number>>();
  for (const id of projectIds)
    counts.set(
      id,
      Object.fromEntries(TICKET_STATUSES.map((s) => [s, 0])) as Record<TicketStatus, number>,
    );
  if (projectIds.length === 0) return counts;
  const rows = ctx.db
    .select({ projectId: tickets.projectId, status: tickets.status, n: sql<number>`count(*)` })
    .from(tickets)
    .where(and(isNull(tickets.deletedAt), inArray(tickets.projectId, projectIds)))
    .groupBy(tickets.projectId, tickets.status)
    .all();
  for (const r of rows) {
    const c = counts.get(r.projectId);
    if (c) c[r.status] = r.n;
  }
  return counts;
}

function toProject(row: ProjectRow, counts: Record<TicketStatus, number>): Project {
  const { nextTicketNumber: _, ...rest } = row;
  return { ...rest, counts };
}

export function listProjects(ctx: Ctx, opts: { includeArchived?: boolean } = {}): Project[] {
  ctx.require('read');
  const rows = ctx.db
    .select()
    .from(projects)
    .where(opts.includeArchived ? undefined : isNull(projects.archivedAt))
    .orderBy(asc(projects.sortKey))
    .all()
    .filter((p) => ctx.canSeeProject(p.id));
  const counts = statusCounts(
    ctx,
    rows.map((r) => r.id),
  );
  return rows.map((r) => toProject(r, counts.get(r.id)!));
}

/** Internal: the raw row, by key, with access checks. */
export function projectRowByKey(ctx: Ctx, key: string): ProjectRow {
  const row = ctx.db.select().from(projects).where(eq(projects.key, key.toUpperCase())).get();
  if (!row || !ctx.canSeeProject(row.id)) {
    const keys = ctx.db
      .select({ key: projects.key, id: projects.id })
      .from(projects)
      .where(isNull(projects.archivedAt))
      .all()
      .filter((p) => ctx.canSeeProject(p.id))
      .map((p) => p.key);
    throw notFound(
      `No project with key "${key}".`,
      keys.length ? [`Existing projects: ${keys.join(', ')}`] : ['There are no projects yet.'],
    );
  }
  return row;
}

export function projectRowById(ctx: Ctx, id: string): ProjectRow {
  const row = ctx.db.select().from(projects).where(eq(projects.id, id)).get();
  if (!row || !ctx.canSeeProject(row.id)) throw notFound('Project not found.');
  return row;
}

export function getProject(ctx: Ctx, key: string): Project {
  ctx.require('read');
  const row = projectRowByKey(ctx, key);
  return toProject(row, statusCounts(ctx, [row.id]).get(row.id)!);
}

export function createProject(ctx: Ctx, input: CreateProjectInput): Project {
  ctx.require('write');
  if (ctx.projectIds !== null)
    throw invalid('This API token is limited to specific projects, so it can’t create new ones.');
  return ctx.tx(() => {
    const existing = ctx.db.select().from(projects).where(eq(projects.key, input.key)).get();
    if (existing)
      throw conflict(`The key "${input.key}" is already used by "${existing.name}".`, [
        'Pick a different key; it prefixes every ticket ID, like KEY-12.',
      ]);
    const last = ctx.db
      .select({ sortKey: projects.sortKey })
      .from(projects)
      .orderBy(sql`${projects.sortKey} DESC`)
      .limit(1)
      .get();
    const now = ctx.now();
    const row: ProjectRow = {
      id: newId(),
      key: input.key,
      name: input.name,
      descriptionMd: input.descriptionMd ?? '',
      icon: input.icon ?? null,
      color: input.color ?? COLORS[countProjects(ctx) % COLORS.length]!,
      nextTicketNumber: 1,
      sortKey: generateKeyBetween(last?.sortKey ?? null, null),
      archivedAt: null,
      createdAt: now,
      updatedAt: now,
    };
    ctx.db.insert(projects).values(row).run();
    recordActivity(ctx, {
      projectId: row.id,
      action: 'project.created',
      changes: { name: [null, row.name] },
    });
    ctx.emit({ type: 'project.created', projectId: row.id });
    return toProject(row, statusCounts(ctx, [row.id]).get(row.id)!);
  });
}

function countProjects(ctx: Ctx) {
  return (
    ctx.db
      .select({ n: sql<number>`count(*)` })
      .from(projects)
      .get()?.n ?? 0
  );
}

export function updateProject(ctx: Ctx, key: string, input: UpdateProjectInput): Project {
  ctx.require('write');
  return ctx.tx(() => {
    const before = projectRowByKey(ctx, key);
    const { archived, ...fields } = input;
    const next: Partial<ProjectRow> = { ...fields };
    if (archived !== undefined)
      next.archivedAt = archived ? (before.archivedAt ?? ctx.now()) : null;

    const changes: Changes = {};
    for (const [k, v] of Object.entries(next) as [keyof ProjectRow, unknown][]) {
      if (before[k] === v) continue;
      changes[k] = k === 'descriptionMd' ? true : [before[k], v];
    }
    if (Object.keys(changes).length === 0) return getProject(ctx, key);

    ctx.db
      .update(projects)
      .set({ ...next, updatedAt: ctx.now() })
      .where(eq(projects.id, before.id))
      .run();
    const action =
      archived === true && !before.archivedAt
        ? 'project.archived'
        : archived === false && before.archivedAt
          ? 'project.unarchived'
          : 'project.updated';
    recordActivity(ctx, { projectId: before.id, action, changes });
    ctx.emit({ type: action, projectId: before.id });
    return getProject(ctx, key);
  });
}

/** Permanently deletes a project and everything in it. The key must be typed to confirm. */
export function deleteProject(ctx: Ctx, key: string, confirmKey: string) {
  ctx.requireOwner('permanently delete projects');
  return ctx.tx(() => {
    const row = projectRowByKey(ctx, key);
    if (confirmKey.trim().toUpperCase() !== row.key)
      throw invalid(`Type the project key "${row.key}" to confirm permanent deletion.`);
    ctx.sqlite
      .prepare(
        'DELETE FROM tickets_fts WHERE ticket_id IN (SELECT id FROM tickets WHERE project_id = ?)',
      )
      .run(row.id);
    ctx.sqlite.prepare('DELETE FROM documents_fts WHERE project_id = ?').run(row.id);
    ctx.db.delete(projects).where(eq(projects.id, row.id)).run(); // cascades
    ctx.emit({ type: 'project.deleted', projectId: row.id });
    return { deleted: row.key };
  });
}

/** Nothing new (tickets, docs) can be added to archived projects. */
export function assertActiveProject(row: ProjectRow, what = 'adding tickets') {
  if (row.archivedAt)
    throw invalid(`Project ${row.key} is archived.`, [`Unarchive it before ${what}.`]);
}
