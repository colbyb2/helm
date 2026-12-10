import { queryOptions } from '@tanstack/react-query';
import { toast } from 'sonner';
import type { UpdateDocInput } from '@shared/schemas/domain';
import type { Attachment, DocumentDetail, DocumentSearchHit, DocumentSummary } from '@shared/types';
import { ApiError, api, errorMessage } from './api.ts';
import { url } from './config.ts';
import { goTo } from './nav.ts';
import { queryClient as qc } from './query.ts';
import { setUi } from './ui-store.ts';

// ── Queries ───────────────────────────────────────────────────────────────

export const docsQuery = (projectKey: string) =>
  queryOptions({
    queryKey: ['docs', projectKey.toUpperCase()],
    queryFn: () => api<DocumentSummary[]>(`/api/projects/${projectKey}/docs`),
    refetchInterval: 30_000,
  });

export const docQuery = (id: string) =>
  queryOptions({
    queryKey: ['doc', id],
    queryFn: () => api<DocumentDetail>(`/api/docs/${encodeURIComponent(id)}`),
  });

export const docSearchQuery = (q: string, projectKey?: string) =>
  queryOptions({
    queryKey: ['doc-search', q, projectKey ?? null],
    queryFn: () => {
      const p = new URLSearchParams({ q });
      if (projectKey) p.set('project', projectKey);
      return api<DocumentSearchHit[]>(`/api/docs/search?${p}`);
    },
    enabled: q.trim().length > 0,
    staleTime: 10_000,
    placeholderData: (prev) => prev,
  });

/** A doc's summary from any cached project list, for chips and links. */
export function cachedDoc(id: string): DocumentSummary | undefined {
  const detail = qc.getQueryData<DocumentDetail>(['doc', id]);
  if (detail) return detail;
  for (const [, list] of qc.getQueriesData<DocumentSummary[]>({ queryKey: ['docs'] })) {
    const d = list?.find((x) => x.id === id);
    if (d) return d;
  }
  return undefined;
}

// ── Helpers ───────────────────────────────────────────────────────────────

export const isImageMime = (mime: string) => /^image\/(png|jpeg|gif|webp)$/.test(mime);

export function formatSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/** "PDF", "Image", "Doc", or the file's extension. */
export function docTypeLabel(d: DocumentSummary): string {
  if (!d.file) return 'Doc';
  if (d.file.mime === 'application/pdf') return 'PDF';
  if (d.file.mime.startsWith('image/')) return 'Image';
  const ext = /\.([a-z0-9]{1,8})$/i.exec(d.title)?.[1];
  return ext ? ext.toUpperCase() : 'File';
}

export const docPath = (d: Pick<DocumentSummary, 'id' | 'projectKey'>) =>
  ['/p/$key/docs/$docId', { key: d.projectKey, docId: d.id }] as const;

export const openDoc = (d: Pick<DocumentSummary, 'id' | 'projectKey'>) => goTo(...docPath(d));

function refreshDocs(projectKey?: string) {
  void qc.invalidateQueries({ queryKey: projectKey ? ['docs', projectKey] : ['docs'] });
  void qc.invalidateQueries({ queryKey: ['doc-search'] });
  void qc.invalidateQueries({ queryKey: ['activity'] });
  void qc.invalidateQueries({ queryKey: ['trash'] });
}

/** Puts a saved doc into every cache that shows it. */
function storeDoc(d: DocumentDetail) {
  qc.setQueryData(['doc', d.id], d);
  qc.setQueryData<DocumentSummary[]>(['docs', d.projectKey], (list) =>
    list?.map((x) => (x.id === d.id ? { ...x, ...d } : x)),
  );
}

/** Sends raw bytes, like ticket attachments; the server streams them to disk. */
async function sendFile<T>(path: string, file: File): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url(`${path}?filename=${encodeURIComponent(file.name)}`), {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': file.type || 'application/octet-stream' },
      body: file,
    });
  } catch {
    throw new ApiError(0, 'network_error', "Can't reach Helm. Check your connection.");
  }
  const data = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  if (!res.ok)
    throw new ApiError(
      res.status,
      String(data?.error ?? 'http_error'),
      String(data?.message ?? `Upload failed (${res.status}).`),
    );
  return data as T;
}

// ── Operations ────────────────────────────────────────────────────────────

/** Creates an untitled doc and opens it. */
export async function createDoc(projectKey: string, opts: { open?: boolean } = {}) {
  try {
    const d = await api<DocumentDetail>(`/api/projects/${projectKey}/docs`, {
      method: 'POST',
      body: {},
    });
    qc.setQueryData(['doc', d.id], d);
    refreshDocs(d.projectKey);
    if (opts.open !== false) goTo('/p/$key/docs/$docId', { key: d.projectKey, docId: d.id });
    return d;
  } catch (err) {
    toast.error(errorMessage(err));
    return undefined;
  }
}

/**
 * Uploads files to a project's Docs one after another, with progress in a
 * single toast. Markdown files come back as docs, everything else as files.
 */
export async function uploadDocFiles(projectKey: string, files: File[]) {
  if (!files.length) return [];
  const id = toast.loading(
    files.length === 1 ? `Uploading ${files[0]!.name}…` : `Uploading 1 of ${files.length}…`,
  );
  const done: DocumentDetail[] = [];
  const failed: string[] = [];
  for (const [i, file] of files.entries()) {
    if (files.length > 1) toast.loading(`Uploading ${i + 1} of ${files.length}…`, { id });
    try {
      done.push(await sendFile<DocumentDetail>(`/api/projects/${projectKey}/docs/upload`, file));
    } catch (err) {
      failed.push(`${file.name}: ${errorMessage(err)}`);
    }
  }
  refreshDocs(projectKey.toUpperCase());
  if (failed.length) toast.error(failed.join('\n'), { id });
  else if (done.length === 1)
    toast.success(
      done[0]!.kind === 'doc'
        ? `Imported “${done[0]!.title}” as a doc`
        : `Uploaded ${done[0]!.title}`,
      { id },
    );
  else toast.success(`Uploaded ${done.length} files`, { id });
  return done;
}

/** Images pasted or dropped into a doc. */
export async function uploadDocAttachment(docId: string, file: File) {
  try {
    return await sendFile<Attachment>(`/api/docs/${docId}/attachments`, file);
  } catch (err) {
    toast.error(`${file.name}: ${errorMessage(err)}`);
    return undefined;
  }
}

export type SaveResult =
  | { ok: true; doc: DocumentDetail }
  | { ok: false; conflict: DocumentDetail }
  | { ok: false; conflict?: undefined };

/**
 * Saves a doc. A save based on an outdated version comes back as a conflict
 * carrying the current doc, so the editor can ask what to do.
 */
export async function saveDoc(id: string, patch: UpdateDocInput): Promise<SaveResult> {
  try {
    const doc = await api<DocumentDetail>(`/api/docs/${id}`, { method: 'PATCH', body: patch });
    storeDoc(doc);
    void qc.invalidateQueries({ queryKey: ['docs', doc.projectKey] });
    void qc.invalidateQueries({ queryKey: ['activity'] });
    return { ok: true, doc };
  } catch (err) {
    if (err instanceof ApiError && err.code === 'conflict' && err.data?.current)
      return { ok: false, conflict: err.data.current as DocumentDetail };
    toast.error(errorMessage(err));
    return { ok: false };
  }
}

export async function setPinned(d: DocumentSummary, pinned: boolean) {
  qc.setQueryData<DocumentSummary[]>(['docs', d.projectKey], (list) =>
    list?.map((x) => (x.id === d.id ? { ...x, pinnedAt: pinned ? Date.now() : null } : x)),
  );
  const r = await saveDoc(d.id, { pinned });
  if (!r.ok) refreshDocs(d.projectKey);
}

export async function renameDoc(d: DocumentSummary, title: string) {
  const clean = title.replace(/\s+/g, ' ').trim();
  if (!clean || clean === d.title) return;
  await saveDoc(d.id, { title: clean });
}

async function restoreDoc(d: DocumentSummary) {
  try {
    await api(`/api/trash/document/${d.id}/restore`, { method: 'POST' });
    refreshDocs(d.projectKey);
    void qc.invalidateQueries({ queryKey: ['doc', d.id] });
  } catch (err) {
    toast.error(errorMessage(err));
  }
}

/** Moves a doc to the Trash, with Undo. */
export async function deleteDoc(d: DocumentSummary) {
  qc.setQueryData<DocumentSummary[]>(['docs', d.projectKey], (list) =>
    list?.filter((x) => x.id !== d.id),
  );
  try {
    await api(`/api/docs/${d.id}`, { method: 'DELETE' });
  } catch (err) {
    toast.error(errorMessage(err));
    refreshDocs(d.projectKey);
    return false;
  }
  qc.removeQueries({ queryKey: ['doc', d.id] });
  refreshDocs(d.projectKey);
  const undo = () => void restoreDoc(d);
  setUi({ undo: { label: `Deleted “${d.title}”`, run: undo } });
  toast(`Moved “${d.title}” to the Trash`, {
    action: { label: 'Undo', onClick: undo },
    duration: 5000,
  });
  return true;
}

/** Download a doc's Markdown as a .md file (title as a heading, like an import). */
export function downloadMarkdown(d: DocumentDetail) {
  const blob = new Blob([`# ${d.title}\n\n${d.bodyMd}`], { type: 'text/markdown' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `${d.title.replace(/[\\/:*?"<>|]+/g, '-').slice(0, 120) || 'doc'}.md`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
