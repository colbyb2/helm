import { and, asc, eq, inArray, isNull, ne, sql } from 'drizzle-orm';
import { generateKeyBetween } from 'fractional-indexing';
import { COLORS } from '../../shared/constants.ts';
import type { CreateEpicInput, UpdateEpicInput } from '../../shared/schemas/domain.ts';
import type { Epic } from '../../shared/types.ts';
import { epics, tickets } from '../db/schema.ts';
import { newId } from '../lib/crypto.ts';
import { recordActivity, type Changes } from './activity.ts';
import { notFound, type Ctx } from './context.ts';
import { projectRowByKey } from './projects.ts';

type EpicRow = typeof epics.$inferSelect;

function withProgress(ctx: Ctx, rows: EpicRow[]): Epic[] {
  if (rows.length === 0) return [];
  const stats = ctx.db
    .select({
      epicId: tickets.epicId,
      total: sql<number>`count(*)`,
      done: sql<number>`sum(case when ${tickets.status} = 'done' then 1 else 0 end)`,
    })
    .from(tickets)
    .where(
      and(
        inArray(
          tickets.epicId,
          rows.map((r) => r.id),
        ),
        isNull(tickets.deletedAt),
        ne(tickets.status, 'canceled'),
      ),
    )
    .groupBy(tickets.epicId)
    .all();
  const byId = new Map(stats.map((s) => [s.epicId, s]));
  return rows.map((r) => {
    const s = byId.get(r.id);
    return { ...r, progress: { done: s?.done ?? 0, total: s?.total ?? 0 } };
  });
}

/** Epics of one project, or of every visible project when no key is given. */
export function listEpics(
  ctx: Ctx,
  opts: { projectKey?: string; includeArchived?: boolean } = {},
): Epic[] {
  ctx.require('read');
  const projectId = opts.projectKey ? projectRowByKey(ctx, opts.projectKey).id : undefined;
  const rows = ctx.db
    .select()
    .from(epics)
    .where(
      and(
        projectId ? eq(epics.projectId, projectId) : undefined,
        opts.includeArchived ? undefined : ne(epics.state, 'archived'),
      ),
    )
    .orderBy(asc(epics.sortKey))
    .all()
    .filter((e) => ctx.canSeeProject(e.projectId));
  return withProgress(ctx, rows);
}

export function epicRow(ctx: Ctx, id: string): EpicRow {
  const row = ctx.db.select().from(epics).where(eq(epics.id, id)).get();
  if (!row || !ctx.canSeeProject(row.projectId)) throw notFound(`No epic with id "${id}".`);
  return row;
}

export function getEpic(ctx: Ctx, id: string): Epic {
  ctx.require('read');
  return withProgress(ctx, [epicRow(ctx, id)])[0]!;
}

/**
 * Resolves an epic for a ticket in `projectId`: by id, or (for agents) by
 * exact title, case-insensitive. Errors list the project's epics.
 */
export function resolveEpic(ctx: Ctx, projectId: string, idOrTitle: string): EpicRow {
  const rows = ctx.db.select().from(epics).where(eq(epics.projectId, projectId)).all();
  const match =
    rows.find((e) => e.id === idOrTitle) ??
    rows.find((e) => e.title.toLowerCase() === idOrTitle.trim().toLowerCase());
  if (!match) {
    const names = rows.filter((e) => e.state !== 'archived').map((e) => `"${e.title}"`);
    throw notFound(
      `No epic "${idOrTitle}" in this project.`,
      names.length ? [`Available epics: ${names.join(', ')}`] : ['This project has no epics yet.'],
    );
  }
  return match;
}

export function createEpic(ctx: Ctx, projectKey: string, input: CreateEpicInput): Epic {
  ctx.require('write');
  return ctx.tx(() => {
    const project = projectRowByKey(ctx, projectKey);
    const last = ctx.db
      .select({ sortKey: epics.sortKey })
      .from(epics)
      .where(eq(epics.projectId, project.id))
      .orderBy(sql`${epics.sortKey} DESC`)
      .limit(1)
      .get();
    const count =
      ctx.db
        .select({ n: sql<number>`count(*)` })
        .from(epics)
        .where(eq(epics.projectId, project.id))
        .get()?.n ?? 0;
    const now = ctx.now();
    const row: EpicRow = {
      id: newId(),
      projectId: project.id,
      title: input.title,
      descriptionMd: input.descriptionMd ?? '',
      color: input.color ?? COLORS[(count + 3) % COLORS.length]!,
      state: 'active',
      sortKey: generateKeyBetween(last?.sortKey ?? null, null),
      createdAt: now,
      updatedAt: now,
    };
    ctx.db.insert(epics).values(row).run();
    recordActivity(ctx, {
      projectId: project.id,
      epicId: row.id,
      action: 'epic.created',
      changes: { title: [null, row.title] },
    });
    ctx.emit({ type: 'epic.created', projectId: project.id });
    return withProgress(ctx, [row])[0]!;
  });
}

export function updateEpic(ctx: Ctx, id: string, input: UpdateEpicInput): Epic {
  ctx.require('write');
  return ctx.tx(() => {
    const before = epicRow(ctx, id);
    const changes: Changes = {};
    for (const [k, v] of Object.entries(input) as [keyof EpicRow, unknown][]) {
      if (v === undefined || before[k] === v) continue;
      changes[k] = k === 'descriptionMd' ? true : [before[k], v];
    }
    if (Object.keys(changes).length > 0) {
      ctx.db
        .update(epics)
        .set({ ...input, updatedAt: ctx.now() })
        .where(eq(epics.id, id))
        .run();
      recordActivity(ctx, {
        projectId: before.projectId,
        epicId: id,
        action: 'epic.updated',
        changes,
      });
      ctx.emit({ type: 'epic.updated', projectId: before.projectId });
    }
    return getEpic(ctx, id);
  });
}

/** Deletes an epic. Its tickets stay in the project, just without an epic. */
export function deleteEpic(ctx: Ctx, id: string) {
  ctx.require('delete');
  return ctx.tx(() => {
    const row = epicRow(ctx, id);
    // Touch its tickets so cached ticket lists (ETag on updated_at) refresh.
    ctx.db.update(tickets).set({ updatedAt: ctx.now() }).where(eq(tickets.epicId, id)).run();
    ctx.db.delete(epics).where(eq(epics.id, id)).run(); // tickets.epic_id → NULL
    recordActivity(ctx, {
      projectId: row.projectId,
      action: 'epic.deleted',
      changes: { title: [row.title, null] },
    });
    ctx.emit({ type: 'epic.deleted', projectId: row.projectId });
    return { deleted: row.title };
  });
}
