import { cn } from 'cn';
import { File as FileIcon, FileText, Image as ImageIcon } from 'lucide-react';
import type { DocumentSummary } from '@shared/types';

/** Docs get a brass page icon; files a muted one by type. */
export function DocIcon({
  doc,
  size = 16,
  className,
}: {
  doc: Pick<DocumentSummary, 'file'>;
  size?: number;
  className?: string;
}) {
  const mime = doc.file?.mime;
  const Icon = !doc.file
    ? FileText
    : mime?.startsWith('image/')
      ? ImageIcon
      : mime === 'application/pdf'
        ? FileText
        : FileIcon;
  return (
    <Icon
      size={size}
      className={cn('shrink-0', doc.file ? 'text-mist' : 'text-brass', className)}
      aria-hidden
    />
  );
}
