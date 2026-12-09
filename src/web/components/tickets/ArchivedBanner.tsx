import { Archive } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { updateProject } from '@/lib/ops';

export function ArchivedBanner({ projectKey }: { projectKey: string }) {
  return (
    <div className="flex items-center gap-2 border-b border-rigging bg-brass-wash px-5 py-2 text-sm">
      <Archive size={14} className="text-brass" />
      <span>This project is archived. It’s read-only until you unarchive it.</span>
      <Button
        variant="ghost"
        size="sm"
        className="ml-auto"
        onClick={() => void updateProject(projectKey, { archived: false })}
      >
        Unarchive
      </Button>
    </div>
  );
}
