import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { createFileRoute, Link } from '@tanstack/react-router';
import {
  ArrowDownUp,
  Check,
  Download,
  ExternalLink,
  FilePlus,
  FileUp,
  MoreHorizontal,
  Pencil,
  Pin,
  PinOff,
  Search,
  Trash2,
} from 'lucide-react';
import type { DocumentSummary } from '@shared/types';
import { DocIcon } from '@/components/docs/DocIcon';
import { ProjectTabs } from '@/components/docs/ProjectTabs';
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
import { useActorName, useProject } from '@/lib/data';
import {
  createDoc,
  deleteDoc,
  docSearchQuery,
  docsQuery,
  docTypeLabel,
  formatSize,
  renameDoc,
  setPinned,
  uploadDocFiles,
} from '@/lib/docs';
import { timeAgo } from '@/lib/format';
import { attachmentUrl } from '@/lib/ops';

type Sort = 'updated' | 'name' | 'type';
const SORT_LABELS: Record<Sort, string> = { updated: 'Last updated', name: 'Name', type: 'Type' };

export const Route = createFileRoute('/_app/p/$key/docs/')({
  validateSearch: (raw: Record<string, unknown>): { sort?: Sort } => ({
    sort: raw.sort === 'name' || raw.sort === 'type' ? raw.sort : undefined,
  }),
  loader: ({ context, params }) => {
    void context.queryClient.prefetchQuery(docsQuery(params.key.toUpperCase()));
  },
  component: DocsPage,
});

function DocsPage() {
  const { key: rawKey } = Route.useParams();
  const key = rawKey.toUpperCase();
  const { sort = 'updated' } = Route.useSearch();
  const navigate = Route.useNavigate();
  const project = useProject(key);
  const docs = useQuery(docsQuery(key));
  const [filter, setFilter] = useState('');
  const search = useQuery(docSearchQuery(filter.trim(), key));
  const fileInput = useRef<HTMLInputElement>(null);
  const dragDepth = useRef(0);
  const [dragging, setDragging] = useState(false);

  const archived = Boolean(project?.archivedAt);
  const upload = (files: File[]) => {
    if (files.length && !archived) void uploadDocFiles(key, files);
  };

  const sorted = useMemo(() => sortDocs(docs.data ?? [], sort), [docs.data, sort]);
  const pinned = sorted.filter((d) => d.pinnedAt);
  const rest = sorted.filter((d) => !d.pinnedAt);
  const searching = filter.trim().length > 0;

  if (!project) return <MissingProject projectKey={key} />;

  return (
    <div
      className="relative flex h-full flex-col"
      onDragEnter={(e) => {
        if (!hasFiles(e.dataTransfer) || archived) return;
        dragDepth.current++;
        setDragging(true);
      }}
      onDragLeave={() => {
        if (--dragDepth.current <= 0) {
          dragDepth.current = 0;
          setDragging(false);
        }
      }}
      onDragOver={(e) => {
        if (hasFiles(e.dataTransfer) && !archived) e.preventDefault();
      }}
      onDrop={(e) => {
        if (!hasFiles(e.dataTransfer)) return;
        e.preventDefault();
        dragDepth.current = 0;
        setDragging(false);
        upload(Array.from(e.dataTransfer.files));
      }}
    >
      <PageHeader
        title={
          <>
            <ColorDot color={project.color} />
            <span className="truncate">{project.name}</span>
            <span className="font-mono text-xs font-normal text-mist">{project.key}</span>
          </>
        }
        nav={<ProjectTabs projectKey={key} active="docs" />}
        actions={
          !archived && (
            <>
              <input
                ref={fileInput}
                type="file"
                multiple
                hidden
                aria-label="Upload files"
                onChange={(e) => {
                  upload(Array.from(e.target.files ?? []));
                  e.target.value = '';
                }}
              />
              <Button
                variant="ghost"
                size="sm"
                className="text-fog"
                onClick={() => fileInput.current?.click()}
              >
                <FileUp /> <span className="hidden sm:inline">Upload</span>
              </Button>
              <Button size="sm" onClick={() => void createDoc(key)}>
                <FilePlus /> <span className="hidden sm:inline">New doc</span>
              </Button>
            </>
          )
        }
      />

      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto max-w-4xl px-4 py-5 md:px-6">
          {docs.data && docs.data.length === 0 ? (
            <EmptyState
              archived={archived}
              onNew={() => void createDoc(key)}
              onUpload={() => fileInput.current?.click()}
            />
          ) : (
            <>
              <div className="mb-4 flex items-center gap-2">
                <div className="relative flex-1">
                  <Search
                    size={14}
                    className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-mist"
                  />
                  <Input
                    value={filter}
                    onChange={(e) => setFilter(e.target.value)}
                    onKeyDown={(e) => e.key === 'Escape' && setFilter('')}
                    placeholder="Filter docs by title or text"
                    aria-label="Filter docs"
                    className="pl-8"
                  />
                </div>
                {!searching && (
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button variant="ghost" size="sm" className="text-fog">
                        <ArrowDownUp />{' '}
                        <span className="hidden sm:inline">{SORT_LABELS[sort]}</span>
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      {(Object.keys(SORT_LABELS) as Sort[]).map((s) => (
                        <DropdownMenuItem
                          key={s}
                          onSelect={() =>
                            void navigate({
                              search: { sort: s === 'updated' ? undefined : s },
                              replace: true,
                            })
                          }
                        >
                          {SORT_LABELS[s]}
                          {sort === s && <Check className="ml-auto text-brass" />}
                        </DropdownMenuItem>
                      ))}
                    </DropdownMenuContent>
                  </DropdownMenu>
                )}
              </div>

              {searching ? (
                search.data && search.data.length === 0 ? (
                  <p className="px-2 py-6 text-sm text-fog">No docs match “{filter.trim()}”.</p>
                ) : (
                  <DocList>
                    {search.data?.map((h) => (
                      <DocRow key={h.document.id} doc={h.document} snippet={h.snippet} />
                    ))}
                  </DocList>
                )
              ) : (
                <>
                  {pinned.length > 0 && (
                    <section className="mb-5">
                      <h2 className="mb-1 px-2 text-xs font-medium text-mist">Pinned</h2>
                      <DocList>
                        {pinned.map((d) => (
                          <DocRow key={d.id} doc={d} />
                        ))}
                      </DocList>
                    </section>
                  )}
                  {rest.length > 0 && (
                    <section>
                      {pinned.length > 0 && (
                        <h2 className="mb-1 px-2 text-xs font-medium text-mist">All docs</h2>
                      )}
                      <DocList>
                        {rest.map((d) => (
                          <DocRow key={d.id} doc={d} />
                        ))}
                      </DocList>
                    </section>
                  )}
                </>
              )}
              {!archived && (
                <p className="mt-6 hidden px-2 text-xs text-mist md:block">
                  Drop files anywhere on this page to upload them. Markdown files become editable
                  docs.
                </p>
              )}
            </>
          )}
        </div>
      </div>

      {dragging && (
        <div className="pointer-events-none absolute inset-2 z-20 grid place-items-center rounded-xl border-2 border-dashed border-brass bg-ink/80">
          <div className="text-center">
            <FileUp className="mx-auto text-brass" size={28} />
            <p className="mt-2 font-medium">Drop to upload to {project.name}</p>
            <p className="mt-1 text-sm text-fog">Markdown files become editable docs</p>
          </div>
        </div>
      )}
    </div>
  );
}

function sortDocs(list: DocumentSummary[], sort: Sort) {
  const copy = [...list];
  if (sort === 'name')
    copy.sort((a, b) => a.title.localeCompare(b.title, undefined, { numeric: true }));
  else if (sort === 'type')
    copy.sort(
      (a, b) =>
        docTypeLabel(a).localeCompare(docTypeLabel(b)) ||
        a.title.localeCompare(b.title, undefined, { numeric: true }),
    );
  else copy.sort((a, b) => b.updatedAt - a.updatedAt);
  return copy;
}

const hasFiles = (dt: DataTransfer | null) => Boolean(dt?.types.includes('Files'));

function EmptyState({
  archived,
  onNew,
  onUpload,
}: {
  archived: boolean;
  onNew: () => void;
  onUpload: () => void;
}) {
  return (
    <div className="max-w-md py-16">
      <p className="font-medium">No docs yet</p>
      <p className="mt-1.5 text-fog">
        Planning notes, specs, PDFs and screenshots for this project. Agents can read and write them
        too.
      </p>
      {archived ? (
        <p className="mt-4 text-sm text-mist">Unarchive the project to add docs.</p>
      ) : (
        <>
          <div className="mt-5 flex gap-2">
            <Button onClick={onNew}>
              <FilePlus /> New doc
            </Button>
            <Button variant="outline" onClick={onUpload}>
              <FileUp /> Upload
            </Button>
          </div>
          <p className="mt-4 text-sm text-mist">Or drop files anywhere on this page.</p>
        </>
      )}
    </div>
  );
}

function DocList({ children }: { children: ReactNode }) {
  return <ul className="divide-y divide-rigging/60">{children}</ul>;
}

function DocRow({ doc, snippet }: { doc: DocumentSummary; snippet?: string }) {
  const actorName = useActorName();
  const [renaming, setRenaming] = useState(false);
  const meta = [
    docTypeLabel(doc),
    doc.file ? formatSize(doc.file.size) : null,
    `${actorName(doc.updatedBy)} · ${timeAgo(doc.updatedAt)}`,
  ].filter(Boolean);

  return (
    <li className="group relative flex items-center gap-3 rounded-md px-2 py-2 hover:bg-deck/60">
      <DocIcon doc={doc} />
      <div className="min-w-0 flex-1">
        {renaming ? (
          <RenameInput doc={doc} onDone={() => setRenaming(false)} />
        ) : (
          <Link
            to="/p/$key/docs/$docId"
            params={{ key: doc.projectKey, docId: doc.id }}
            className="block truncate text-sm after:absolute after:inset-0"
          >
            {doc.title}
          </Link>
        )}
        {snippet ? (
          <p
            className="truncate text-xs text-fog [&_mark]:bg-brass-wash [&_mark]:text-chart"
            // Server-escaped; only <mark> is markup.
            dangerouslySetInnerHTML={{ __html: snippet }}
          />
        ) : (
          <p className="truncate text-xs text-mist">{meta.join(' · ')}</p>
        )}
      </div>
      {doc.pinnedAt && !snippet && (
        <Pin size={13} className="shrink-0 text-mist" aria-label="Pinned" />
      )}
      <DocMenu doc={doc} onRename={() => setRenaming(true)} />
    </li>
  );
}

function RenameInput({ doc, onDone }: { doc: DocumentSummary; onDone: () => void }) {
  const [value, setValue] = useState(doc.title);
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    ref.current?.focus();
    // Select the name but not a file's extension.
    const dot = doc.file ? doc.title.lastIndexOf('.') : -1;
    ref.current?.setSelectionRange(0, dot > 0 ? dot : doc.title.length);
  }, [doc]);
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
      className="relative z-10 h-7"
    />
  );
}

function DocMenu({ doc, onRename }: { doc: DocumentSummary; onRename: () => void }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={`Actions for ${doc.title}`}
          className="relative z-10 text-mist opacity-100 group-hover:opacity-100 data-[state=open]:opacity-100 md:opacity-0 md:focus-visible:opacity-100"
        >
          <MoreHorizontal />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem asChild>
          <Link to="/p/$key/docs/$docId" params={{ key: doc.projectKey, docId: doc.id }}>
            <ExternalLink /> Open
          </Link>
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={onRename}>
          <Pencil /> Rename
        </DropdownMenuItem>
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
        {doc.file && (
          <DropdownMenuItem asChild>
            <a href={`${attachmentUrl(doc.file.attachmentId)}`} download={doc.title}>
              <Download /> Download
            </a>
          </DropdownMenuItem>
        )}
        <DropdownMenuSeparator />
        <DropdownMenuItem variant="destructive" onSelect={() => void deleteDoc(doc)}>
          <Trash2 /> Delete
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
