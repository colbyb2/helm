import type { ReactNode } from 'react';

export function PageHeader({ title, actions }: { title: ReactNode; actions?: ReactNode }) {
  return (
    <div className="sticky top-0 z-10 flex h-12 shrink-0 items-center gap-3 border-b border-rigging bg-ink/85 px-4 backdrop-blur md:px-5">
      <h1 className="flex min-w-0 items-center gap-2 text-base font-medium">{title}</h1>
      <div className="ml-auto flex shrink-0 items-center gap-1.5">{actions}</div>
    </div>
  );
}
