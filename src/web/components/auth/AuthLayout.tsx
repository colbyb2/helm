import type { ReactNode } from 'react';
import { HelmMark } from '@/components/HelmMark';

/** Centered single-column frame for sign-in and setup screens. */
export function AuthLayout({
  title,
  description,
  children,
  footer,
}: {
  title: string;
  description?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
}) {
  return (
    <div className="flex min-h-full flex-col items-center justify-center px-4 py-12">
      <div className="w-full max-w-[22rem]">
        <div className="mb-8 flex items-center gap-2">
          <HelmMark size={22} />
          <span className="text-lg font-medium tracking-tight">Helm</span>
        </div>
        <h1 className="text-xl font-medium tracking-tight">{title}</h1>
        {description && <p className="mt-1.5 text-fog">{description}</p>}
        <div className="mt-6">{children}</div>
        {footer && <div className="mt-6 text-sm text-mist">{footer}</div>}
      </div>
    </div>
  );
}

/** Inline error under a form, announced to screen readers. */
export function FormError({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <p role="alert" className="mt-3 text-sm text-danger">
      {message}
    </p>
  );
}
