import { Extension } from '@tiptap/core';
import type { Node as PmNode } from '@tiptap/pm/model';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view';

export interface TicketRefInfo {
  title?: string;
  status?: string;
}

export interface TicketRefsOptions {
  /**
   * Looks up a key like "WEB-42". Return null for things that only look
   * like keys (e.g. "UTF-8" when there's no UTF project) to leave them as text.
   */
  resolve: (key: string) => TicketRefInfo | null;
  /** Opens a ticket when its chip is clicked (⌘/Ctrl-click while editing). */
  onOpen: (key: string) => void;
}

const KEY = /\b[A-Z][A-Z0-9]{1,4}-\d+\b/g;
const pluginKey = new PluginKey('ticketRefs');

function decorate(doc: PmNode, resolve: TicketRefsOptions['resolve']) {
  const decorations: Decoration[] = [];
  doc.descendants((node, pos, parent) => {
    if (node.type.name === 'codeBlock') return false;
    if (!node.isText || !node.text) return;
    if (node.marks.some((m) => m.type.name === 'code' || m.type.name === 'link')) return;
    if (parent?.type.name === 'codeBlock') return;
    for (const m of node.text.matchAll(KEY)) {
      const info = resolve(m[0]);
      if (!info) continue;
      const from = pos + m.index;
      decorations.push(
        Decoration.inline(from, from + m[0].length, {
          class: 'helm-ticket-ref',
          'data-ticket-ref': m[0],
          'data-status': info.status ?? '',
          title: info.title ? `${m[0]} · ${info.title}` : m[0],
        }),
      );
    }
  });
  return DecorationSet.create(doc, decorations);
}

/**
 * Renders ticket keys in text ("blocked on WEB-42") as chips that open the
 * ticket. The Markdown keeps the plain key, so agents read and write it
 * as-is; only the display changes.
 */
export const TicketRefs = Extension.create<TicketRefsOptions>({
  name: 'ticketRefs',
  addOptions() {
    return { resolve: () => null, onOpen: () => {} };
  },
  addProseMirrorPlugins() {
    const { resolve, onOpen } = this.options;
    return [
      new Plugin({
        key: pluginKey,
        state: {
          init: (_, { doc }) => decorate(doc, resolve),
          apply: (tr, old) =>
            tr.docChanged || tr.getMeta(pluginKey) ? decorate(tr.doc, resolve) : old,
        },
        props: {
          decorations: (state) => pluginKey.getState(state),
          handleClick: (view, _pos, event) => {
            const el = (event.target as HTMLElement).closest<HTMLElement>('[data-ticket-ref]');
            if (!el) return false;
            if (view.editable && !(event.metaKey || event.ctrlKey)) return false;
            event.preventDefault();
            onOpen(el.dataset.ticketRef!);
            return true;
          },
        },
      }),
    ];
  },
});

/** Re-runs ticket lookups (e.g. after the ticket cache loads). */
export function refreshTicketRefs(view: EditorView) {
  view.dispatch(view.state.tr.setMeta(pluginKey, true));
}
