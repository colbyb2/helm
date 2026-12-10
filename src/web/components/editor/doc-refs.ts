import { Extension } from '@tiptap/core';
import { Plugin, PluginKey } from '@tiptap/pm/state';

export interface DocRefsOptions {
  /** Opens a doc when its chip is clicked (⌘/Ctrl-click while editing). */
  onOpen: (id: string) => void;
}

/**
 * Doc links (`[Title](doc:<id>)`, rendered as .helm-doc-ref chips) open
 * inside the app instead of reloading the page. Runs before the Link
 * extension's own click handling.
 */
export const DocRefs = Extension.create<DocRefsOptions>({
  name: 'docRefs',
  priority: 1000,
  addOptions() {
    return { onOpen: () => {} };
  },
  addProseMirrorPlugins() {
    const { onOpen } = this.options;
    return [
      new Plugin({
        key: new PluginKey('docRefs'),
        props: {
          handleDOMEvents: {
            // A plain click on a link in read-only text navigates; intercept it.
            click: (view, event) => {
              const el = (event.target as HTMLElement).closest<HTMLElement>('[data-doc-ref]');
              if (!el) return false;
              if (view.editable && !(event.metaKey || event.ctrlKey)) {
                event.preventDefault(); // keep editing; don't follow the href
                return false;
              }
              event.preventDefault();
              onOpen(el.dataset.docRef!);
              return true;
            },
          },
        },
      }),
    ];
  },
});
