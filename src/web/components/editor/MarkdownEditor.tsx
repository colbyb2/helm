import { useEffect, useRef } from 'react';
import { EditorContent, useEditor } from '@tiptap/react';
import { Markdown } from '@tiptap/markdown';
import StarterKit from '@tiptap/starter-kit';
import { TaskItem, TaskList } from '@tiptap/extension-list';
import { TableKit } from '@tiptap/extension-table';
import Image from '@tiptap/extension-image';
import { Placeholder } from '@tiptap/extensions';
import { mergeAttributes, type Editor } from '@tiptap/core';
import { cn } from 'cn';
import { toast } from 'sonner';
import { attachmentUrl } from '@/lib/ops';

/**
 * Images are stored in Markdown as `attachment:<id>` (stable for agents);
 * only the rendered <img> points at the real URL.
 */
const HelmImage = Image.extend({
  renderHTML({ HTMLAttributes }) {
    const src = String(HTMLAttributes.src ?? '');
    return [
      'img',
      mergeAttributes(this.options.HTMLAttributes, HTMLAttributes, {
        src: src.startsWith('attachment:') ? attachmentUrl(src.slice('attachment:'.length)) : src,
        loading: 'lazy',
      }),
    ];
  },
});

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

  const editor = useEditor({
    extensions: [
      StarterKit.configure({
        link: {
          openOnClick: !editable,
          autolink: true,
          HTMLAttributes: { rel: 'noopener noreferrer nofollow', target: '_blank' },
        },
      }),
      TaskList,
      TaskItem.configure({ nested: true }),
      TableKit,
      HelmImage,
      Markdown,
      Placeholder.configure({ placeholder: placeholder ?? '' }),
    ],
    content: value,
    contentType: 'markdown',
    editable,
    autofocus: autoFocus ? 'end' : false,
    immediatelyRender: true,
    shouldRerenderOnTransaction: false,
    editorProps: {
      attributes: { class: 'helm-prose outline-none' },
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

  return <EditorContent editor={editor} className={cn('min-w-0', className)} />;
}
