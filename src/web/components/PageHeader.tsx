import type { ReactNode } from 'react';

export function PageHeader({ title, actions }: { title: string; actions?: ReactNode }) {
  return (
    <div className="sticky top-0 z-10 flex h-12 items-center gap-3 border-b border-rigging bg-ink/85 px-5 backdrop-blur">
      <h1 className="text-base font-medium">{title}</h1>
      <div className="ml-auto flex items-center gap-2">{actions}</div>
    </div>
  );
}
