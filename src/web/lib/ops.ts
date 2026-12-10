import type { QueryKey } from '@tanstack/react-query';
import { generateKeyBetween, generateNKeysBetween } from 'fractional-indexing';
import { toast } from 'sonner';
import { PRIORITY_LABELS, STATUS_LABELS, type EpicState, type Priority } from '@shared/constants';
import type {
  AddCommentInput,
  AddLinkInput,
  AddRelationInput,
  CreateEpicInput,
  CreateProjectInput,
  CreateTicketInput,
  UpdateEpicInput,
  UpdateProjectInput,
  UpdateTicketInput,
} from '@shared/schemas/domain';
import type {
  Attachment,
  Comment,
  Epic,
  Project,
  TicketDetail,
  TicketSummary,
} from '@shared/types';
import { ApiError, api, errorMessage } from './api.ts';
import { url } from './config.ts';
import { ticketsQuery, type Bootstrap } from './data.ts';
import { formatDue } from './dates.ts';
import { peekTicket } from './nav.ts';
import { queryClient as qc } from './query.ts';
import { setUi } from './ui-store.ts';

/**
 * Every change the UI makes goes through here. Changes are applied to the
 * cache first (so the UI responds instantly), then sent; failures roll back
 * with a toast. Reversible changes offer Undo (toast button or ⌘Z).
 */

type TicketRef = Pick<TicketSummary, 'key' | 'projectId'>;

const bootstrap = () => qc.getQueryData<Bootstrap>(['bootstrap']);
const projectKeyOf = (projectId: string) =>
  bootstrap()?.projects.find((p) => p.id === projectId)?.key;

/** Finds a ticket's list fields in whatever cache has them. */
export function cachedTicket(key: string): TicketSummary | undefined {
  const upper = key.toUpperCase();
  const detail = qc.getQueryData<TicketDetail>(['ticket', upper]);
  if (detail) return detail;
  for (const [, list] of qc.getQueriesData<TicketSummary[]>({ queryKey: ['tickets'] })) {
    const t = list?.find((x) => x.key === upper);
    if (t) return t;
  }
  return undefined;
}

/** Snapshot → mutate cache → request → rollback on failure → refetch. */
async function optimistic<T>(opts: {
  touch: QueryKey[];
  apply: () => void;
  request: () => Promise<T>;
  refresh: QueryKey[];
}): Promise<T | undefined> {
  await Promise.all(opts.touch.map((k) => qc.cancelQueries({ queryKey: k })));
  const saved = opts.touch.flatMap((k) => qc.getQueriesData({ queryKey: k }));
  opts.apply();
  try {
    return await opts.request();
  } catch (err) {
    for (const [k, v] of saved) qc.setQueryData(k, v);
    toast.error(errorMessage(err));
    return undefined;
  } finally {
    for (const k of opts.refresh) void qc.invalidateQueries({ queryKey: k });
  }
}

/** Queries that show ticket summaries anywhere. */
const TICKET_VIEWS: QueryKey[] = [['tickets'], ['focus'], ['bootstrap'], ['activity']];

function patchCaches(key: string, patch: Partial<TicketSummary>) {
  const upper = key.toUpperCase();
  qc.setQueriesData<TicketSummary[]>({ queryKey: ['tickets'] }, (list) =>
    list?.map((t) => (t.key === upper ? { ...t, ...patch } : t)),
  );
  qc.setQueryData<TicketDetail>(['ticket', upper], (t) => (t ? { ...t, ...patch } : t));
}

/**
 * A sort key above every ticket in `status` (new and moved tickets go on
 * top). Undefined when the project isn't loaded: the server then decides.
 */
function topSortKey(projectId: string, status: string, except?: string): string | undefined {
  const pk = projectKeyOf(projectId);
  const list = pk ? qc.getQueryData<TicketSummary[]>(['tickets', pk]) : undefined;
  if (!list) return undefined;
  const first = list
    .filter((t) => t.status === status && t.key !== except)
    .map((t) => t.sortKey)
    .sort()[0];
  return generateKeyBetween(null, first ?? null);
}

/** N ascending sort keys above a column's current top, for creating several tickets in order. */
export async function topSortKeys(
  projectKey: string,
  status: string,
  n: number,
): Promise<string[]> {
  const list = await qc.ensureQueryData(ticketsQuery(projectKey));
  const first = list
    ?.filter((t) => t.status === status)
    .map((t) => t.sortKey)
    .sort()[0];
  return generateNKeysBetween(null, first ?? null, n);
}

function describe(patch: UpdateTicketInput): string {
  if (patch.status) return STATUS_LABELS[patch.status];
  if (patch.priority !== undefined) return PRIORITY_LABELS[patch.priority as Priority];
  if (patch.dueDate !== undefined)
    return patch.dueDate ? `due ${formatDue(patch.dueDate)}` : 'no due date';
  if (patch.epicId !== undefined) {
    const epic = bootstrap()?.epics.find((e) => e.id === patch.epicId);
    return epic ? epic.title : 'no epic';
  }
  if (patch.title) return 'renamed';
  return 'updated';
}

function offerUndo(label: string, run: () => void) {
  setUi({ undo: { label, run } });
  toast(label, { action: { label: 'Undo', onClick: run }, duration: 5000 });
}

const UNDOABLE = ['status', 'priority', 'epicId', 'dueDate'] as const;

export async function updateTicket(
  ref: TicketRef,
  patch: UpdateTicketInput,
  opts: { quiet?: boolean } = {},
) {
  const before = cachedTicket(ref.key);
  const body = { ...patch };
  // Status changes from a menu put the ticket on top of its new column.
  if (body.status && !body.sortKey && before?.status !== body.status)
    body.sortKey = topSortKey(ref.projectId, body.status, ref.key);

  const result = await optimistic({
    touch: [['tickets'], ['ticket', ref.key.toUpperCase()]],
    apply: () => patchCaches(ref.key, body as Partial<TicketSummary>),
    request: () => api<TicketDetail>(`/api/tickets/${ref.key}`, { method: 'PATCH', body }),
    refresh: [...TICKET_VIEWS, ['ticket', ref.key.toUpperCase()]],
  });

  const undoFields = UNDOABLE.filter((f) => f in patch);
  if (result && before && undoFields.length && !opts.quiet) {
    const prev = Object.fromEntries(undoFields.map((f) => [f, before[f]])) as UpdateTicketInput;
    if (patch.status) prev.sortKey = before.sortKey;
    offerUndo(
      `${ref.key} → ${describe(patch)}`,
      () => void updateTicket(ref, prev, { quiet: true }),
    );
  }
  return result;
}

export async function bulkUpdate(keys: string[], changes: UpdateTicketInput) {
  const before = keys.map((k) => cachedTicket(k)).filter((t) => t !== undefined);
  const result = await optimistic({
    touch: [['tickets']],
    apply: () => keys.forEach((k) => patchCaches(k, changes as Partial<TicketSummary>)),
    request: () => api('/api/tickets/bulk', { method: 'POST', body: { keys, changes } }),
    refresh: TICKET_VIEWS,
  });
  if (result !== undefined) {
    const fields = UNDOABLE.filter((f) => f in changes);
    offerUndo(`${keys.length} tickets → ${describe(changes)}`, () => {
      for (const t of before) {
        const prev = Object.fromEntries(fields.map((f) => [f, t[f]])) as UpdateTicketInput;
        void updateTicket(t, prev, { quiet: true });
      }
    });
  }
}

export async function createTicket(projectKey: string, input: CreateTicketInput) {
  try {
    const t = await api<TicketDetail>(`/api/projects/${projectKey}/tickets`, {
      method: 'POST',
      body: input,
    });
    qc.setQueryData<TicketSummary[]>(['tickets', projectKey], (list) =>
      list ? [t, ...list] : list,
    );
    qc.setQueryData(['ticket', t.key], t);
    TICKET_VIEWS.forEach((k) => void qc.invalidateQueries({ queryKey: k }));
    return t;
  } catch (err) {
    toast.error(errorMessage(err));
    return undefined;
  }
}

export async function deleteTicket(ref: TicketRef) {
  const result = await optimistic({
    touch: [['tickets']],
    apply: () =>
      qc.setQueriesData<TicketSummary[]>({ queryKey: ['tickets'] }, (list) =>
        list?.filter((t) => t.key !== ref.key),
      ),
    request: () => api(`/api/tickets/${ref.key}`, { method: 'DELETE' }),
    refresh: TICKET_VIEWS,
  });
  if (result !== undefined) {
    qc.removeQueries({ queryKey: ['ticket', ref.key] });
    offerUndo(`Deleted ${ref.key}`, () => void restoreTicket(ref.key));
  }
}

export async function restoreTicket(key: string) {
  try {
    await api(`/api/tickets/${key}/restore`, { method: 'POST' });
    [...TICKET_VIEWS, ['trash']].forEach((k) => void qc.invalidateQueries({ queryKey: k }));
    toast(`Restored ${key}`);
  } catch (err) {
    toast.error(errorMessage(err));
  }
}

export async function moveTicket(ref: TicketRef, projectKey: string) {
  try {
    const t = await api<TicketDetail>(`/api/tickets/${ref.key}/move`, {
      method: 'POST',
      body: { projectKey },
    });
    qc.removeQueries({ queryKey: ['ticket', ref.key] });
    qc.setQueryData(['ticket', t.key], t);
    TICKET_VIEWS.forEach((k) => void qc.invalidateQueries({ queryKey: k }));
    toast(`Moved ${ref.key} → ${t.key}`, {
      description: `The old key ${ref.key} still finds it.`,
      action: { label: 'Open', onClick: () => peekTicket(t.key) },
    });
    return t;
  } catch (err) {
    toast.error(errorMessage(err));
    return undefined;
  }
}

// ── Comments, relations, links ────────────────────────────────────────────

function refreshTicket(key: string) {
  void qc.invalidateQueries({ queryKey: ['ticket', key.toUpperCase()] });
  void qc.invalidateQueries({ queryKey: ['tickets'] });
  void qc.invalidateQueries({ queryKey: ['activity'] });
}

async function call<T>(fn: () => Promise<T>, after: () => void): Promise<T | undefined> {
  try {
    const result = await fn();
    after();
    return result;
  } catch (err) {
    toast.error(errorMessage(err));
    return undefined;
  }
}

export const addComment = (key: string, input: AddCommentInput) =>
  call(
    () => api<Comment>(`/api/tickets/${key}/comments`, { method: 'POST', body: input }),
    () => refreshTicket(key),
  );

export const updateComment = (key: string, id: string, bodyMd: string) =>
  call(
    () => api<Comment>(`/api/comments/${id}`, { method: 'PATCH', body: { bodyMd } }),
    () => refreshTicket(key),
  );

export async function deleteComment(key: string, id: string) {
  const ok = await call(
    () => api(`/api/comments/${id}`, { method: 'DELETE' }),
    () => refreshTicket(key),
  );
  if (ok !== undefined)
    offerUndo(
      'Comment deleted',
      () =>
        void call(
          () => api(`/api/trash/comment/${id}/restore`, { method: 'POST' }),
          () => refreshTicket(key),
        ),
    );
}

export const addRelation = (key: string, input: AddRelationInput) =>
  call(
    () => api<TicketDetail>(`/api/tickets/${key}/relations`, { method: 'POST', body: input }),
    () => {
      refreshTicket(key);
      refreshTicket(input.key);
    },
  );

export const removeRelation = (key: string, id: string, otherKey: string) =>
  call(
    () => api(`/api/relations/${id}`, { method: 'DELETE' }),
    () => {
      refreshTicket(key);
      refreshTicket(otherKey);
    },
  );

export const addLink = (key: string, input: AddLinkInput) =>
  call(
    () => api<TicketDetail>(`/api/tickets/${key}/links`, { method: 'POST', body: input }),
    () => refreshTicket(key),
  );

export const removeLink = (key: string, id: string) =>
  call(
    () => api(`/api/links/${id}`, { method: 'DELETE' }),
    () => refreshTicket(key),
  );

// ── Projects & epics ──────────────────────────────────────────────────────

const refreshBootstrap = () => void qc.invalidateQueries({ queryKey: ['bootstrap'] });

export const createProject = (input: CreateProjectInput) =>
  call(() => api<Project>('/api/projects', { method: 'POST', body: input }), refreshBootstrap);

export const updateProject = (key: string, input: UpdateProjectInput) =>
  call(
    () => api<Project>(`/api/projects/${key}`, { method: 'PATCH', body: input }),
    () => {
      refreshBootstrap();
      void qc.invalidateQueries({ queryKey: ['focus'] });
    },
  );

/** Throws (so the caller's re-auth wrapper can retry); does not toast. */
export async function deleteProject(key: string, confirmKey: string) {
  await api(`/api/projects/${key}`, { method: 'DELETE', body: { confirmKey } });
  qc.removeQueries({ queryKey: ['tickets', key] });
  refreshBootstrap();
  void qc.invalidateQueries({ queryKey: ['focus'] });
}

export const createEpic = (projectKey: string, input: CreateEpicInput) =>
  call(
    () => api<Epic>(`/api/projects/${projectKey}/epics`, { method: 'POST', body: input }),
    refreshBootstrap,
  );

export const updateEpic = (id: string, input: UpdateEpicInput) =>
  call(() => api<Epic>(`/api/epics/${id}`, { method: 'PATCH', body: input }), refreshBootstrap);

/** Changes an epic's state (complete, archive, restore) and offers Undo. */
export async function setEpicState(epic: Pick<Epic, 'id' | 'title' | 'state'>, state: EpicState) {
  const prev = epic.state;
  if (prev === state) return;
  const ok = await updateEpic(epic.id, { state });
  if (ok === undefined) return;
  const verb =
    state === 'completed'
      ? 'Completed'
      : state === 'archived'
        ? 'Archived'
        : prev === 'archived'
          ? 'Restored'
          : 'Reopened';
  offerUndo(`${verb} “${epic.title}”`, () => void updateEpic(epic.id, { state: prev }));
}

/** Archives or unarchives a project and offers Undo. */
export async function setProjectArchived(key: string, archived: boolean) {
  const ok = await updateProject(key, { archived });
  if (ok === undefined) return false;
  offerUndo(
    archived ? `Archived ${key}` : `Unarchived ${key}`,
    () => void updateProject(key, { archived: !archived }),
  );
  return true;
}

export const deleteEpic = (id: string) =>
  call(
    () => api(`/api/epics/${id}`, { method: 'DELETE' }),
    () => {
      refreshBootstrap();
      void qc.invalidateQueries({ queryKey: ['tickets'] });
    },
  );

// ── Attachments ───────────────────────────────────────────────────────────

/** Sends the raw bytes (no multipart): the server streams them straight to disk. */
export async function uploadAttachment(key: string, file: File): Promise<Attachment | undefined> {
  try {
    const res = await fetch(
      url(`/api/tickets/${key}/attachments?filename=${encodeURIComponent(file.name)}`),
      {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': file.type || 'application/octet-stream' },
        body: file,
      },
    );
    const data = (await res.json().catch(() => null)) as Record<string, unknown> | null;
    if (!res.ok)
      throw new ApiError(
        res.status,
        String(data?.error ?? 'http_error'),
        String(data?.message ?? `Upload failed (${res.status}).`),
      );
    refreshTicket(key);
    return data as unknown as Attachment;
  } catch (err) {
    toast.error(`${file.name}: ${errorMessage(err)}`);
    return undefined;
  }
}

export const deleteAttachment = (key: string, id: string) =>
  call(
    () => api(`/api/attachments/${id}`, { method: 'DELETE' }),
    () => refreshTicket(key),
  );

/** Where the browser loads an attachment from. */
export const attachmentUrl = (id: string) => url(`/files/${id}`);
