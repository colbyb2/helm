import { lazy, Suspense } from 'react';
import type { MarkdownEditorProps } from './MarkdownEditor';

const Impl = lazy(() => import('./MarkdownEditor'));

/** Lazy wrapper: Tiptap loads on first use, not with the app shell. */
export function MarkdownEditor(props: MarkdownEditorProps) {
  return (
    <Suspense fallback={<MarkdownFallback value={props.value} placeholder={props.placeholder} />}>
      <Impl {...props} />
    </Suspense>
  );
}

/** Shown for the moment the editor chunk loads: the raw text, same spacing. */
function MarkdownFallback({ value, placeholder }: { value: string; placeholder?: string }) {
  return (
    <div className="helm-prose whitespace-pre-wrap text-fog">{value || placeholder || ' '}</div>
  );
}

/** Read-only Markdown rendering (comments, descriptions in lists). */
export function Markdown({ value, className }: { value: string; className?: string }) {
  return (
    <div className={className}>
      <MarkdownEditor value={value} editable={false} />
    </div>
  );
}

export function preloadEditor() {
  void import('./MarkdownEditor');
}
