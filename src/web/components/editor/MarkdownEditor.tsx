import { useEffect, useRef } from 'react';
import { EditorContent, useEditor } from '@tiptap/react';
import type { Editor } from '@tiptap/core';
import { cn } from 'cn';
import { toast } from 'sonner';
import type { TicketSummary } from '@shared/types';
import { bootstrapQuery, searchQuery, ticketsQuery } from '@/lib/data';
import { cachedDoc, docSearchQuery, openDoc } from '@/lib/docs';
import { goTo, peekTicket } from '@/lib/nav';
import { queryClient } from '@/lib/query';
import { editorExtensions, type MentionHit } from './extensions';
import { refreshTicketRefs, type TicketRefInfo } from './ticket-refs';

/** Ticket keys in text become chips when their project exists; details come from cache. */
function resolveTicket(key: string): TicketRefInfo | null {
  const projectKey = key.slice(0, key.indexOf('-'));
  const projects = queryClient.getQueryData(bootstrapQuery.queryKey)?.projects ?? [];
  if (!projects.some((p) => p.key === projectKey)) return null;
  const t = queryClient
    .getQueryData<TicketSummary[]>(ticketsQuery(projectKey).queryKey)
    ?.find((x) => x.key === key);
  return t ? { title: t.title, status: t.status } : {};
}

/** "@" suggestions: matching tickets, then docs. */
async function searchMentions(q: string): Promise<MentionHit[]> {
  const text = q.trim();
  const [tickets, docs] = await Promise.all([
    queryClient.fetchQuery(searchQuery(text)),
    queryClient.fetchQuery(docSearchQuery(text)).catch(() => []),
  ]);
  return [
    ...tickets.slice(0, 6).map((t) => ({ kind: 'ticket' as const, ...t })),
    ...docs.slice(0, 4).map(({ document: d }) => ({
      kind: 'doc' as const,
      id: d.id,
      title: d.title,
      projectKey: d.projectKey,
      file: d.file,
    })),
  ];
}

/** Opens a linked doc, finding its project from cache or the server. */
function openLinkedDoc(id: string) {
  const known = cachedDoc(id);
  if (known) openDoc(known);
  else goTo('/d/$docId', { docId: id });
}

export type UploadFiles = (
  files: File[],
) => Promise<{ id: string; filename: string; mime: string }[]>;

export interface MarkdownEditorProps {
  value: string;
  onChange?: (markdown: string) => void;
  /** ⌘/Ctrl+Enter. */
  onSubmit?: () => void;
  onBlur?: () => void;
  editable?: boolean;
  placeholder?: string;
  autoFocus?: boolean;
  className?: string;
  /** Enables pasting/dropping files: images go inline, others just attach. */
  onUploadFiles?: UploadFiles;
  /** Accessible name for an editable editor, e.g. "Description". */
  label?: string;
}

/**
 * Rich editing over Markdown, which is what's stored and what agents read
 * and write. The same extension set is round-trip tested in
 * tests/editor/markdown-roundtrip.test.ts; keep them in sync.
 */
export default function MarkdownEditor({
  value,
  onChange,
  onSubmit,
  onBlur,
  editable = true,
  placeholder,
  autoFocus,
  className,
  onUploadFiles,
  label,
}: MarkdownEditorProps) {
  // The last Markdown this editor produced or loaded, to tell our own
  // updates apart from outside ones (an agent editing the same ticket).
  const last = useRef(value);
  const handlers = useRef({ onChange, onSubmit, onBlur, onUploadFiles });
  handlers.current = { onChange, onSubmit, onBlur, onUploadFiles };
  const editorRef = useRef<Editor | null>(null);

  /** Uploads files and inserts the images at `pos` (or the cursor). */
  function insertFiles(files: File[], pos?: number) {
    const upload = handlers.current.onUploadFiles;
    if (!upload) return false;
    void upload(files).then((done) => {
      const images = done.filter((f) => f.mime.startsWith('image/'));
      const others = done.length - images.length;
      if (others) toast(`Attached ${others} file${others > 1 ? 's' : ''}`);
      const editor = editorRef.current;
      if (!editor || !images.length) return;
      const content = images.map((f) => ({
        type: 'image',
        attrs: { src: `attachment:${f.id}`, alt: f.filename },
      }));
      if (pos === undefined) editor.chain().focus().insertContent(content).run();
      else editor.chain().insertContentAt(pos, content).run();
    });
    return true;
  }

  /** "/" → Image or file: a file picker, then the same path as paste. */
  function pickFiles() {
    const input = document.createElement('input');
    input.type = 'file';
    input.multiple = true;
    input.onchange = () => {
      const files = Array.from(input.files ?? []);
      if (files.length) insertFiles(files);
    };
    input.click();
  }

  const editor = useEditor({
    extensions: editorExtensions({
      editable,
      placeholder,
      tickets: { resolve: resolveTicket, onOpen: (key) => peekTicket(key) },
      onOpenDoc: openLinkedDoc,
      search: searchMentions,
      pickImage: onUploadFiles ? pickFiles : undefined,
    }),
    content: value,
    contentType: 'markdown',
    editable,
    autofocus: autoFocus ? 'end' : false,
    immediatelyRender: true,
    shouldRerenderOnTransaction: false,
    editorProps: {
      attributes: {
        class: 'helm-prose outline-none',
        ...(editable && label
          ? { role: 'textbox', 'aria-multiline': 'true', 'aria-label': label }
          : {}),
      },
      handlePaste: (_view, event) => {
        const files = Array.from(event.clipboardData?.files ?? []);
        return files.length > 0 && insertFiles(files);
      },
      handleDrop: (view, event, _slice, moved) => {
        if (moved) return false;
        const files = Array.from(event.dataTransfer?.files ?? []);
        if (!files.length) return false;
        const pos = view.posAtCoords({ left: event.clientX, top: event.clientY })?.pos;
        if (!insertFiles(files, pos)) return false;
        event.preventDefault();
        return true;
      },
      handleKeyDown: (_view, event) => {
        if (
          event.key === 'Enter' &&
          (event.metaKey || event.ctrlKey) &&
          handlers.current.onSubmit
        ) {
          handlers.current.onSubmit();
          return true;
        }
        return false;
      },
    },
    onUpdate: ({ editor }) => {
      const md = editor.getMarkdown();
      last.current = md;
      handlers.current.onChange?.(md);
    },
    onBlur: () => handlers.current.onBlur?.(),
  });
  editorRef.current = editor;

  // Take outside changes, but never while the user is typing.
  useEffect(() => {
    if (!editor || value === last.current) return;
    if (editable && editor.isFocused) return;
    last.current = value;
    editor.commands.setContent(value, { contentType: 'markdown', emitUpdate: false });
  }, [editor, value, editable]);

  useEffect(() => {
    editor?.setEditable(editable);
  }, [editor, editable]);

  // Chips show titles and status from cached ticket lists; refresh as those load.
  useEffect(() => {
    if (!editor) return;
    return queryClient.getQueryCache().subscribe((e) => {
      if (e.type === 'updated' && e.query.queryKey[0] === 'tickets' && !editor.isDestroyed)
        refreshTicketRefs(editor.view);
    });
  }, [editor]);

  return <EditorContent editor={editor} className={cn('min-w-0', className)} />;
}
