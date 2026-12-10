import { Extension, ReactRenderer, type Editor, type Range } from '@tiptap/react';
import { PluginKey } from '@tiptap/pm/state';
import Suggestion, { type SuggestionProps } from '@tiptap/suggestion';
import { cn } from 'cn';
import { forwardRef, useEffect, useImperativeHandle, useState, type ReactNode } from 'react';

/**
 * A typeahead menu in the editor, opened by a trigger character: "/" for
 * blocks, "@" for tickets. Arrow keys move, Enter/Tab pick, Esc closes.
 */

export interface SuggestOptions<T> {
  name: string;
  char: string;
  items: (query: string) => T[] | Promise<T[]>;
  /** Replace the trigger text (`range`) with whatever the item inserts. */
  pick: (editor: Editor, range: Range, item: T) => void;
  render: (item: T) => ReactNode;
  itemKey: (item: T) => string;
  /** Shown when nothing matches (null hides the menu). */
  empty?: (query: string) => string | null;
  label: string;
}

interface MenuHandle {
  onKeyDown: (event: KeyboardEvent) => boolean;
}

interface MenuProps<T> {
  items: T[];
  query: string;
  select: (item: T) => void;
  options: SuggestOptions<T>;
}

const Menu = forwardRef<MenuHandle, MenuProps<unknown>>(function Menu(
  { items, query, select, options },
  ref,
) {
  const [active, setActive] = useState(0);
  useEffect(() => setActive(0), [items]);

  useImperativeHandle(ref, () => ({
    onKeyDown(event) {
      if (!items.length) return false;
      if (event.key === 'ArrowDown') setActive((i) => (i + 1) % items.length);
      else if (event.key === 'ArrowUp') setActive((i) => (i - 1 + items.length) % items.length);
      else if (event.key === 'Enter' || event.key === 'Tab') select(items[active]!);
      else return false;
      return true;
    },
  }));

  const empty = options.empty?.(query);
  if (!items.length && !empty) return null;
  return (
    <div
      role="listbox"
      aria-label={options.label}
      className="max-h-72 w-72 overflow-y-auto rounded-lg border border-rigging bg-deck p-1 shadow-xl"
    >
      {items.length === 0 ? (
        <p className="px-2.5 py-2 text-sm text-mist">{empty}</p>
      ) : (
        items.map((item, i) => (
          <button
            key={options.itemKey(item)}
            type="button"
            role="option"
            aria-selected={i === active}
            onMouseEnter={() => setActive(i)}
            // Keep focus in the editor.
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => select(item)}
            className={cn(
              'flex w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left text-sm text-fog',
              i === active && 'bg-hull text-chart',
            )}
          >
            {options.render(item)}
          </button>
        ))
      )}
    </div>
  );
});

/** Places the menu under the cursor, flipping above it near the bottom of the screen. */
function place(el: HTMLElement, rect: DOMRect | null | undefined) {
  if (!rect) return;
  const height = el.offsetHeight || 200;
  const below = rect.bottom + 6;
  const top = below + height > window.innerHeight - 8 ? rect.top - height - 6 : below;
  const left = Math.min(rect.left, window.innerWidth - el.offsetWidth - 8);
  el.style.top = `${Math.max(8, top)}px`;
  el.style.left = `${Math.max(8, left)}px`;
}

export function createSuggest<T>(options: SuggestOptions<T>) {
  const pluginKey = new PluginKey(`suggest-${options.name}`);
  return Extension.create({
    name: `suggest-${options.name}`,
    addProseMirrorPlugins() {
      return [
        Suggestion<T, T>({
          editor: this.editor,
          pluginKey,
          char: options.char,
          items: ({ query }) => options.items(query),
          command: ({ editor, range, props }) => options.pick(editor, range, props),
          render: () => {
            let renderer: ReactRenderer<MenuHandle, MenuProps<unknown>> | null = null;
            let host: HTMLDivElement | null = null;
            const propsFor = (p: SuggestionProps<T, T>): MenuProps<unknown> => ({
              items: p.items,
              query: p.query,
              select: (item) => p.command(item as T),
              options: options as SuggestOptions<unknown>,
            });
            return {
              onStart: (p) => {
                renderer = new ReactRenderer(Menu, { props: propsFor(p), editor: p.editor });
                host = document.createElement('div');
                host.style.position = 'fixed';
                host.style.zIndex = '60';
                host.appendChild(renderer.element);
                document.body.appendChild(host);
                requestAnimationFrame(() => host && place(host, p.clientRect?.()));
              },
              onUpdate: (p) => {
                renderer?.updateProps(propsFor(p));
                requestAnimationFrame(() => host && place(host, p.clientRect?.()));
              },
              onKeyDown: ({ event }) => {
                if (event.key === 'Escape') {
                  host?.remove();
                  return true;
                }
                return renderer?.ref?.onKeyDown(event) ?? false;
              },
              onExit: () => {
                host?.remove();
                renderer?.destroy();
                host = null;
                renderer = null;
              },
            };
          },
        }),
      ];
    },
  });
}
