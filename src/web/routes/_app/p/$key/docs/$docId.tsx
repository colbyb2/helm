import { useCallback, useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { createFileRoute, Link } from '@tanstack/react-router';
import {
  AlertTriangle,
  Download,
  ExternalLink,
  MoreHorizontal,
  Pencil,
  Pin,
  PinOff,
  Trash2,
} from 'lucide-react';
import type { DocumentDetail } from '@shared/types';
import { DocIcon } from '@/components/docs/DocIcon';
import { ProjectTabs } from '@/components/docs/ProjectTabs';
import { MarkdownEditor } from '@/components/editor';
import { PageHeader } from '@/components/PageHeader';
import { ColorDot } from '@/components/tickets/atoms';
import { MissingProject } from '@/components/tickets/MissingProject';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { isApiError } from '@/lib/api';
import { url } from '@/lib/config';
import { useActorName, useProject } from '@/lib/data';
import {
  deleteDoc,
  docQuery,
  docTypeLabel,
  downloadMarkdown,
  formatSize,
  isImageMime,
  renameDoc,
  saveDoc,
  setPinned,
  uploadDocAttachment,
} from '@/lib/docs';
import { timeAgo } from '@/lib/format';
import { goTo } from '@/lib/nav';
import { attachmentUrl } from '@/lib/ops';

export const Route = createFileRoute('/_app/p/$key/docs/$docId')({
  loader: ({ context, params }) => {
    void context.queryClient.prefetchQuery(docQuery(params.docId));
  },
  component: DocPage,
});

function DocPage() {
  const { key: rawKey, docId } = Route.useParams();
  const key = rawKey.toUpperCase();
  const project = useProject(key);
  const q = useQuery(docQuery(docId));
  const [renaming, setRenaming] = useState(false);

  if (!project) return <MissingProject projectKey={key} />;
  const doc = q.data;
  const missing = q.isError && isApiError(q.error, 'not_found');

  return (
    <div className="flex h-full flex-col">
      <PageHeader
        title={
          <>
            <Link
              to="/p/$key/docs"
              params={{ key }}
              className="flex min-w-0 items-center gap-2 font-normal text-fog hover:text-chart"
            >
              <ColorDot color={project.color} />
              <span className="hidden truncate sm:inline">{project.name}</span>
              <span className="sm:hidden">Docs</span>
            </Link>
            {doc && (
              <>
                <span className="text-mist">/</span>
                {renaming ? (
                  <RenameField doc={doc} onDone={() => setRenaming(false)} />
                ) : (
                  <span className="truncate">{doc.title}</span>
                )}
              </>
            )}
          </>
        }
        nav={<ProjectTabs projectKey={key} active="docs" />}
        actions={doc && <DocMenu doc={doc} onRename={() => setRenaming(true)} />}
      />
      <div className="min-h-0 flex-1 overflow-y-auto">
        {missing ? (
          <div className="mx-auto max-w-md px-6 py-24">
            <h2 className="text-xl font-medium">This doc doesn’t exist</h2>
            <p className="mt-2 text-fog">
              It may have been deleted. Deleted docs stay in the Trash (Settings) for 30 days.
            </p>
            <Link
              to="/p/$key/docs"
              params={{ key }}
              className="mt-6 inline-block text-brass hover:text-brass-strong"
            >
              Back to {project.name} docs
            </Link>
          </div>
        ) : !doc ? null : doc.kind === 'doc' ? (
          <DocEditor key={doc.id} doc={doc} />
        ) : (
          <FileView key={doc.id} doc={doc} />
        )}
      </div>
    </div>
  );
}

// ── Doc editor with autosave ──────────────────────────────────────────────

type Status = 'saved' | 'unsaved' | 'saving' | 'conflict' | 'error';
const SAVE_DELAY_MS = 1000;

function DocEditor({ doc }: { doc: DocumentDetail }) {
  const actorName = useActorName();
  const archived = Boolean(useProject(doc.projectKey)?.archivedAt);
  // The version our edits are based on, and what hasn't been sent yet.
  const base = useRef(doc.version);
  const pending = useRef<{ title?: string; bodyMd?: string }>({});
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const saving = useRef(false);
  const [status, setStatus] = useState<Status>('saved');
  const [conflict, setConflictState] = useState<DocumentDetail | null>(null);
  // Mirrors `conflict` for callbacks (blur, unmount) that would see a stale value.
  const conflictRef = useRef<DocumentDetail | null>(null);
  const setConflict = (c: DocumentDetail | null) => {
    conflictRef.current = c;
    setConflictState(c);
  };
  // Bumped when the user resolves a conflict, so a save already in flight is ignored.
  const epoch = useRef(0);
  const [title, setTitle] = useState(doc.title);
  const [body, setBody] = useState(doc.bodyMd);
  // Remounts the editor when we replace its content (Reload after a conflict).
  const [editorKey, setEditorKey] = useState(0);

  const hasPending = () => Object.keys(pending.current).length > 0;

  // A brand-new doc opens with its title selected, ready to type over.
  const titleRef = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (doc.version === 1 && !doc.bodyMd && !archived) titleRef.current?.select();
  }, []); // first mount only

  const flush = useCallback(async () => {
    clearTimeout(timer.current);
    // While the conflict banner is up, nothing saves until the user chooses.
    if (saving.current || conflictRef.current || !hasPending()) return;
    const patch = pending.current;
    pending.current = {};
    saving.current = true;
    setStatus('saving');
    const started = epoch.current;
    const r = await saveDoc(doc.id, { ...patch, baseVersion: base.current });
    saving.current = false;
    if (started !== epoch.current) return; // resolved meanwhile; the result is stale
    if (r.ok) {
      base.current = r.doc.version;
      if (hasPending()) void flush();
      else setStatus('saved');
    } else if (r.conflict) {
      // Keep our text; ask whether to take theirs or overwrite.
      pending.current = { ...patch, ...pending.current };
      setConflict(r.conflict);
      setStatus('conflict');
    } else {
      pending.current = { ...patch, ...pending.current };
      setStatus('error');
    }
  }, [doc.id]);

  const queue = (patch: { title?: string; bodyMd?: string }) => {
    pending.current = { ...pending.current, ...patch };
    if (conflictRef.current) return; // wait for the user's choice
    setStatus('unsaved');
    clearTimeout(timer.current);
    timer.current = setTimeout(() => void flush(), SAVE_DELAY_MS);
  };

  // Someone else saved while we have nothing unsent: show their version.
  useEffect(() => {
    if (doc.version > base.current && !hasPending() && !saving.current) {
      base.current = doc.version;
      setTitle(doc.title);
      setBody(doc.bodyMd);
    }
  }, [doc.version, doc.title, doc.bodyMd]);

  // Save on the way out: route changes flush normally, closing the tab uses keepalive.
  useEffect(() => {
    const onHide = () => {
      if (!hasPending()) return;
      void fetch(url(`/api/docs/${doc.id}`), {
        method: 'PATCH',
        keepalive: true,
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ ...pending.current, baseVersion: base.current }),
      });
      pending.current = {};
    };
    window.addEventListener('pagehide', onHide);
    return () => {
      window.removeEventListener('pagehide', onHide);
      void flush();
    };
  }, [doc.id, flush]);

  const takeTheirs = () => {
    if (!conflict) return;
    epoch.current++;
    clearTimeout(timer.current);
    pending.current = {};
    base.current = conflict.version;
    setTitle(conflict.title);
    setBody(conflict.bodyMd);
    setEditorKey((k) => k + 1);
    setConflict(null);
    setStatus('saved');
  };
  const keepMine = () => {
    if (!conflict) return;
    epoch.current++;
    saving.current = false; // a stale in-flight save must not block this one
    base.current = conflict.version;
    setConflict(null);
    void flush();
  };

  const editedBy = conflict ? actorName(conflict.updatedBy) : '';

  return (
    <div className="mx-auto max-w-3xl px-4 pt-6 pb-24 md:px-8 md:pt-10">
      {conflict && (
        <div
          role="alert"
          className="mb-5 flex flex-wrap items-center gap-3 rounded-lg border border-brass/40 bg-brass-wash px-3 py-2.5 text-sm"
        >
          <AlertTriangle size={16} className="shrink-0 text-brass" />
          <p className="min-w-0 flex-1">
            {editedBy === 'You'
              ? 'This doc was changed in another tab'
              : `${editedBy} changed this doc`}{' '}
            while you were editing. Your changes aren’t saved yet.
          </p>
          <div className="flex gap-2">
            <Button size="sm" variant="ghost" onClick={takeTheirs}>
              Reload theirs
            </Button>
            <Button size="sm" onClick={keepMine}>
              Keep mine
            </Button>
          </div>
        </div>
      )}
      <textarea
        ref={titleRef}
        value={title}
        rows={1}
        readOnly={archived}
        aria-label="Title"
        placeholder="Untitled"
        onChange={(e) => {
          const v = e.target.value.replace(/\n/g, '');
          setTitle(v);
          if (v.trim()) queue({ title: v });
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            focusBodyWhenReady();
          }
        }}
        onBlur={() => {
          if (!title.trim()) setTitle(doc.title);
          void flush();
        }}
        className="field-sizing-content w-full resize-none bg-transparent text-2xl font-semibold tracking-tight outline-none placeholder:text-mist md:text-3xl"
      />
      <p className="mt-1 mb-6 text-xs text-mist" aria-live="polite">
        <SaveStatus status={status} />
        {status === 'saved' && (
          <>
            Edited by {actorName(doc.updatedBy)} · {timeAgo(doc.updatedAt)}
          </>
        )}
      </p>
      <div className="helm-doc-body">
        <MarkdownEditor
          key={editorKey}
          value={body}
          editable={!archived}
          label="Doc"
          placeholder="Write anything… Type / for blocks, @ to link a ticket or doc"
          onChange={(md) => {
            setBody(md);
            queue({ bodyMd: md });
          }}
          onBlur={() => void flush()}
          onUploadFiles={async (files) => {
            const done = await Promise.all(files.map((f) => uploadDocAttachment(doc.id, f)));
            return done.filter((a) => a !== undefined);
          }}
          className="min-h-[50vh]"
        />
      </div>
    </div>
  );
}

function SaveStatus({ status }: { status: Status }) {
  switch (status) {
    case 'saving':
      return <>Saving…</>;
    case 'unsaved':
      return <>Unsaved changes</>;
    case 'conflict':
      return <span className="text-brass">Not saved: changed elsewhere</span>;
    case 'error':
      return <span className="text-danger">Couldn’t save. Retrying when you edit again.</span>;
    default:
      return null;
  }
}

// ── File viewer ───────────────────────────────────────────────────────────

function useNarrow() {
  const [narrow, setNarrow] = useState(() => window.matchMedia('(max-width: 767px)').matches);
  useEffect(() => {
    const m = window.matchMedia('(max-width: 767px)');
    const on = () => setNarrow(m.matches);
    m.addEventListener('change', on);
    return () => m.removeEventListener('change', on);
  }, []);
  return narrow;
}

function FileView({ doc }: { doc: DocumentDetail }) {
  const actorName = useActorName();
  const narrow = useNarrow();
  const file = doc.file;
  if (!file) return <p className="px-6 py-16 text-fog">The file for this item is missing.</p>;
  const href = attachmentUrl(file.attachmentId);
  const pdf = file.mime === 'application/pdf';
  const meta = `${docTypeLabel(doc)} · ${formatSize(file.size)} · uploaded by ${actorName(doc.createdBy)} ${timeAgo(doc.createdAt)}`;

  // iOS Safari shows only a framed PDF's first page, so phones get a link instead.
  if (pdf && !narrow)
    return (
      <div className="flex h-full flex-col">
        <iframe src={href} title={doc.title} className="min-h-0 w-full flex-1 bg-hull" />
      </div>
    );

  if (isImageMime(file.mime))
    return (
      <div className="mx-auto flex max-w-5xl flex-col items-center px-4 py-6">
        <a href={href} target="_blank" rel="noopener noreferrer" title="Open full size">
          <img
            src={href}
            alt={doc.title}
            className="max-h-[75vh] max-w-full rounded-md border border-rigging object-contain"
          />
        </a>
        <p className="mt-3 text-xs text-mist">{meta}</p>
      </div>
    );

  return (
    <div className="mx-auto max-w-md px-6 py-16">
      <div className="rounded-lg border border-rigging bg-hull/60 p-5">
        <div className="flex items-center gap-3">
          <DocIcon doc={doc} size={24} />
          <div className="min-w-0">
            <p className="truncate font-medium">{doc.title}</p>
            <p className="text-xs text-mist">{meta}</p>
          </div>
        </div>
        <div className="mt-4 flex gap-2">
          {pdf && (
            <Button asChild>
              <a href={href} target="_blank" rel="noopener noreferrer">
                <ExternalLink /> Open
              </a>
            </Button>
          )}
          <Button asChild variant={pdf ? 'outline' : 'default'}>
            <a href={href} download={doc.title}>
              <Download /> Download
            </a>
          </Button>
        </div>
        {!pdf && (
          <p className="mt-4 text-xs text-mist">
            Helm can’t preview this type of file. Download it to open it.
          </p>
        )}
      </div>
    </div>
  );
}

// ── Menu ──────────────────────────────────────────────────────────────────

/** Renames a File in place in the header (Docs edit their title in the page). */
function RenameField({ doc, onDone }: { doc: DocumentDetail; onDone: () => void }) {
  const [value, setValue] = useState(doc.title);
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const dot = doc.title.lastIndexOf('.');
    ref.current?.focus();
    ref.current?.setSelectionRange(0, dot > 0 ? dot : doc.title.length);
  }, [doc.title]);
  const commit = () => {
    void renameDoc(doc, value);
    onDone();
  };
  return (
    <Input
      ref={ref}
      value={value}
      aria-label="Name"
      onChange={(e) => setValue(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') commit();
        if (e.key === 'Escape') onDone();
      }}
      className="h-7 w-64 max-w-[50vw] font-normal"
    />
  );
}

function DocMenu({ doc, onRename }: { doc: DocumentDetail; onRename: () => void }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon-sm" aria-label="Doc actions" className="text-fog">
          <MoreHorizontal />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {doc.file && (
          <DropdownMenuItem onSelect={onRename}>
            <Pencil /> Rename
          </DropdownMenuItem>
        )}
        <DropdownMenuItem onSelect={() => void setPinned(doc, !doc.pinnedAt)}>
          {doc.pinnedAt ? (
            <>
              <PinOff /> Unpin
            </>
          ) : (
            <>
              <Pin /> Pin to top
            </>
          )}
        </DropdownMenuItem>
        {doc.file ? (
          <DropdownMenuItem asChild>
            <a href={attachmentUrl(doc.file.attachmentId)} download={doc.title}>
              <Download /> Download
            </a>
          </DropdownMenuItem>
        ) : (
          <DropdownMenuItem onSelect={() => downloadMarkdown(doc)}>
            <Download /> Download as .md
          </DropdownMenuItem>
        )}
        <DropdownMenuSeparator />
        <DropdownMenuItem
          variant="destructive"
          onSelect={async () => {
            if (await deleteDoc(doc)) goTo('/p/$key/docs', { key: doc.projectKey });
          }}
        >
          <Trash2 /> Delete
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * Moves focus from the title into the body. The editor is lazy-loaded, so on
 * a slow first load it may not exist yet: keep trying for a couple of seconds.
 */
function focusBodyWhenReady(deadline = performance.now() + 2000) {
  const body = document.querySelector<HTMLElement>('.helm-doc-body .ProseMirror');
  if (body) body.focus();
  else if (performance.now() < deadline) requestAnimationFrame(() => focusBodyWhenReady(deadline));
}
