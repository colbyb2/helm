import { mergeAttributes, type AnyExtension, type Editor, type Range } from '@tiptap/core';
import CodeBlockLowlight from '@tiptap/extension-code-block-lowlight';
import Image from '@tiptap/extension-image';
import Link from '@tiptap/extension-link';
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
import { DocIcon } from '@/components/docs/DocIcon';
import { StatusIcon } from '@/components/tickets/atoms';
import { lowlight } from './lowlight';
import { createSuggest } from './suggest';
import { DocRefs } from './doc-refs';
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
 * Links to Helm docs are stored as `doc:<id>` (stable across renames, and
 * agents pass the id to get_doc). They render as chips pointing at /d/<id>,
 * which redirects to the doc wherever it lives.
 */
export const DOC_LINK = /^doc:([0-9a-f-]{36})$/i;

const HelmLink = Link.extend({
  renderHTML(props) {
    const { HTMLAttributes } = props;
    const m = DOC_LINK.exec(String(HTMLAttributes.href ?? ''));
    if (!m) return this.parent!(props);
    return [
      'a',
      mergeAttributes(HTMLAttributes, {
        href: url(`/d/${m[1]}`),
        target: null,
        rel: null,
        class: 'helm-doc-ref',
        'data-doc-ref': m[1],
      }),
      0,
    ];
  },
});

/**
 * The document schema: what Markdown can express. Shared by the editor and
 * the round-trip test (tests/editor), so they can't drift apart.
 */
export function schemaExtensions(opts: { editable?: boolean } = {}): AnyExtension[] {
  return [
    StarterKit.configure({ codeBlock: false, link: false }),
    HelmLink.configure({
      openOnClick: !opts.editable,
      autolink: true,
      HTMLAttributes: { rel: 'noopener noreferrer nofollow', target: '_blank' },
      isAllowedUri: (uri, ctx) => DOC_LINK.test(uri) || ctx.defaultValidate(uri),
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

// ── "@" mentions: tickets and docs ──────────────────────────────────────────

export interface TicketHit {
  key: string;
  title: string;
  status: TicketStatus;
}

export interface DocHit {
  id: string;
  title: string;
  projectKey: string;
  file: { mime: string } | null;
}

export type MentionHit = ({ kind: 'ticket' } & TicketHit) | ({ kind: 'doc' } & DocHit);

const Mention = (search: (q: string) => Promise<MentionHit[]>) =>
  createSuggest<MentionHit>({
    name: 'mentions',
    char: '@',
    label: 'Link a ticket or doc',
    items: (query) => (query.trim() ? search(query) : []),
    pick: (editor, range, hit) => {
      if (hit.kind === 'ticket') {
        // Stored as the plain key, which renders as a chip.
        editor.chain().focus().insertContentAt(range, `${hit.key} `).run();
        return;
      }
      editor
        .chain()
        .focus()
        .insertContentAt(range, [
          {
            type: 'text',
            text: hit.title,
            marks: [{ type: 'link', attrs: { href: `doc:${hit.id}` } }],
          },
          { type: 'text', text: ' ' },
        ])
        .run();
    },
    itemKey: (hit) => (hit.kind === 'ticket' ? hit.key : hit.id),
    render: (hit) =>
      hit.kind === 'ticket' ? (
        <>
          <StatusIcon status={hit.status} />
          <span className="font-mono text-xs text-mist">{hit.key}</span>
          <span className="min-w-0 flex-1 truncate" title={STATUS_LABELS[hit.status]}>
            {hit.title}
          </span>
        </>
      ) : (
        <>
          <DocIcon
            doc={{ file: hit.file ? { attachmentId: '', size: 0, ...hit.file } : null }}
            size={14}
          />
          <span className="min-w-0 flex-1 truncate">{hit.title}</span>
          <span className="font-mono text-xs text-mist">{hit.projectKey}</span>
        </>
      ),
    empty: (q) => (q.trim() ? `Nothing matches “${q}”` : 'Type to find a ticket or doc…'),
  });

// ── Everything the interactive editor uses ──────────────────────────────────

export function editorExtensions(opts: {
  editable: boolean;
  placeholder?: string;
  tickets: TicketRefsOptions;
  onOpenDoc: (id: string) => void;
  search: (q: string) => Promise<MentionHit[]>;
  pickImage?: () => void;
}): AnyExtension[] {
  const list = [
    ...schemaExtensions({ editable: opts.editable }),
    Placeholder.configure({ placeholder: opts.placeholder ?? '' }),
    TicketRefs.configure(opts.tickets),
    DocRefs.configure({ onOpen: opts.onOpenDoc }),
  ];
  if (opts.editable) list.push(SlashMenu(opts.pickImage), Mention(opts.search));
  return list;
}
