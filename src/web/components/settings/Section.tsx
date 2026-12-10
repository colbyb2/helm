import type { ReactNode } from 'react';
import { toast } from 'sonner';
import { ReauthCancelled } from '@/components/auth/ReauthProvider';
import { errorMessage } from '@/lib/api';

/** Report errors, but stay quiet when the user just closed the confirm dialog. */
export function reportError(err: unknown) {
  if (!(err instanceof ReauthCancelled)) toast.error(errorMessage(err));
}

export function Section({
  id,
  title,
  description,
  action,
  children,
}: {
  id?: string;
  title: string;
  description?: ReactNode;
  action?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <section id={id} className="scroll-mt-16">
      <div className="flex items-end justify-between gap-4 border-b border-rigging pb-3">
        <div>
          <h2 className="font-medium">{title}</h2>
          {description && <p className="mt-0.5 text-sm text-fog">{description}</p>}
        </div>
        {action}
      </div>
      {children && <div className="pt-3">{children}</div>}
    </section>
  );
}

export function Row({ children }: { children: ReactNode }) {
  return <div className="flex min-h-11 items-center gap-3 py-1.5">{children}</div>;
}
