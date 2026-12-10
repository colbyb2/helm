import { mergeAttributes, type AnyExtension, type Editor, type Range } from '@tiptap/core';
import CodeBlockLowlight from '@tiptap/extension-code-block-lowlight';
import Image from '@tiptap/extension-image';
import { TaskItem, TaskList } from '@tiptap/extension-list';
import { TableKit } from '@tiptap/extension-table';
import { Placeholder } from '@tiptap/extensions';
import { Markdown } from '@tiptap/markdown';
import StarterKit from '@tiptap/starter-kit';
import {
  CheckSquare,
  Code,
  Heading1,
  Heading2,
  Heading3,
  ImageIcon,
  List,
  ListOrdered,
  Minus,
  Pilcrow,
  Quote,
  Table,
  type LucideIcon,
} from 'lucide-react';
import { STATUS_LABELS, type TicketStatus } from '@shared/constants';
import { url } from '@/lib/config';
import { StatusIcon } from '@/components/tickets/atoms';
import { lowlight } from './lowlight';
import { createSuggest } from './suggest';
import { TicketRefs, type TicketRefsOptions } from './ticket-refs';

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
        src: src.startsWith('attachment:') ? url(`/files/${src.slice('attachment:'.length)}`) : src,
        loading: 'lazy',
      }),
    ];
  },
});

/**
 * The document schema: what Markdown can express. Shared by the editor and
 * the round-trip test (tests/editor), so they can't drift apart.
 */
export function schemaExtensions(opts: { editable?: boolean } = {}): AnyExtension[] {
  return [
    StarterKit.configure({
      codeBlock: false,
      link: {
        openOnClick: !opts.editable,
        autolink: true,
        HTMLAttributes: { rel: 'noopener noreferrer nofollow', target: '_blank' },
      },
    }),
    CodeBlockLowlight.configure({ lowlight, defaultLanguage: null }),
    TaskList,
    TaskItem.configure({ nested: true }),
    TableKit,
    HelmImage,
    Markdown,
  ];
}

// ── "/" block menu ──────────────────────────────────────────────────────────

interface Block {
  title: string;
  hint: string;
  icon: LucideIcon;
  /** Extra words that find it ("h1", "todo", "hr"…). */
  aliases: string;
  run: (editor: Editor, range: Range) => void;
}

const chain = (editor: Editor, range: Range) => editor.chain().focus().deleteRange(range);

function blocks(pickImage?: () => void): Block[] {
  const list: Block[] = [
    {
      title: 'Text',
      hint: 'Plain paragraph',
      icon: Pilcrow,
      aliases: 'paragraph p',
      run: (e, r) => chain(e, r).setParagraph().run(),
    },
    {
      title: 'Heading 1',
      hint: '#',
      icon: Heading1,
      aliases: 'h1 title',
      run: (e, r) => chain(e, r).setHeading({ level: 1 }).run(),
    },
    {
      title: 'Heading 2',
      hint: '##',
      icon: Heading2,
      aliases: 'h2 subtitle',
      run: (e, r) => chain(e, r).setHeading({ level: 2 }).run(),
    },
    {
      title: 'Heading 3',
      hint: '###',
      icon: Heading3,
      aliases: 'h3',
      run: (e, r) => chain(e, r).setHeading({ level: 3 }).run(),
    },
    {
      title: 'Bulleted list',
      hint: '-',
      icon: List,
      aliases: 'ul bullets unordered',
      run: (e, r) => chain(e, r).toggleBulletList().run(),
    },
    {
      title: 'Numbered list',
      hint: '1.',
      icon: ListOrdered,
      aliases: 'ol ordered numbers',
      run: (e, r) => chain(e, r).toggleOrderedList().run(),
    },
    {
      title: 'To-do list',
      hint: '[ ]',
      icon: CheckSquare,
      aliases: 'task todo checklist checkbox',
      run: (e, r) => chain(e, r).toggleTaskList().run(),
    },
    {
      title: 'Code block',
      hint: '```',
      icon: Code,
      aliases: 'code snippet pre',
      run: (e, r) => chain(e, r).setCodeBlock().run(),
    },
    {
      title: 'Quote',
      hint: '>',
      icon: Quote,
      aliases: 'blockquote citation',
      run: (e, r) => chain(e, r).setBlockquote().run(),
    },
    {
      title: 'Table',
      hint: '3 × 3',
      icon: Table,
      aliases: 'grid',
      run: (e, r) => chain(e, r).insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run(),
    },
    {
      title: 'Divider',
      hint: '---',
      icon: Minus,
      aliases: 'hr rule line separator',
      run: (e, r) => chain(e, r).setHorizontalRule().run(),
    },
  ];
  if (pickImage)
    list.push({
      title: 'Image or file',
      hint: 'Upload',
      icon: ImageIcon,
      aliases: 'image picture photo upload attachment file',
      run: (e, r) => {
        chain(e, r).run();
        pickImage();
      },
    });
  return list;
}

const SlashMenu = (pickImage?: () => void) =>
  createSuggest<Block>({
    name: 'blocks',
    char: '/',
    label: 'Insert block',
    items: (query) => {
      const q = query.toLowerCase();
      return blocks(pickImage).filter((b) => `${b.title} ${b.aliases}`.toLowerCase().includes(q));
    },
    pick: (editor, range, block) => block.run(editor, range),
    itemKey: (b) => b.title,
    render: (b) => (
      <>
        <b.icon size={15} className="shrink-0 text-mist" />
        <span className="flex-1">{b.title}</span>
        <span className="font-mono text-xs text-mist">{b.hint}</span>
      </>
    ),
    empty: () => null,
  });

// ── "@" ticket mentions ─────────────────────────────────────────────────────

export interface TicketHit {
  key: string;
  title: string;
  status: TicketStatus;
}

const TicketMention = (search: (q: string) => Promise<TicketHit[]>) =>
  createSuggest<TicketHit>({
    name: 'tickets',
    char: '@',
    label: 'Link a ticket',
    items: (query) => (query.trim() ? search(query) : []),
    // Stored as the plain key, which renders as a chip.
    pick: (editor, range, t) => editor.chain().focus().insertContentAt(range, `${t.key} `).run(),
    itemKey: (t) => t.key,
    render: (t) => (
      <>
        <StatusIcon status={t.status} />
        <span className="font-mono text-xs text-mist">{t.key}</span>
        <span className="min-w-0 flex-1 truncate" title={STATUS_LABELS[t.status]}>
          {t.title}
        </span>
      </>
    ),
    empty: (q) => (q.trim() ? `No tickets match “${q}”` : 'Type to find a ticket…'),
  });

// ── Everything the interactive editor uses ──────────────────────────────────

export function editorExtensions(opts: {
  editable: boolean;
  placeholder?: string;
  tickets: TicketRefsOptions;
  searchTickets: (q: string) => Promise<TicketHit[]>;
  pickImage?: () => void;
}): AnyExtension[] {
  const list = [
    ...schemaExtensions({ editable: opts.editable }),
    Placeholder.configure({ placeholder: opts.placeholder ?? '' }),
    TicketRefs.configure(opts.tickets),
  ];
  if (opts.editable) list.push(SlashMenu(opts.pickImage), TicketMention(opts.searchTickets));
  return list;
}
