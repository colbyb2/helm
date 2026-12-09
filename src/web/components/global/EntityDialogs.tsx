import { useState } from 'react';
import { cn } from 'cn';
import { COLORS, type Color } from '@shared/constants';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { colorVar } from '@/components/tickets/atoms';
import { useBootstrap } from '@/lib/data';
import { goTo } from '@/lib/nav';
import { createEpic, updateEpic, updateProject } from '@/lib/ops';
import { setUi, useUi } from '@/lib/ui-store';

export function ColorPicker({ value, onChange }: { value: string; onChange: (c: Color) => void }) {
  return (
    <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Color">
      {COLORS.map((c) => (
        <button
          key={c}
          type="button"
          role="radio"
          aria-checked={c === value}
          aria-label={c}
          onClick={() => onChange(c)}
          className={cn(
            'grid size-7 place-items-center rounded-md border border-transparent hover:border-rigging-strong',
            c === value && 'border-rigging-strong bg-deck',
          )}
        >
          <span className="size-3 rounded-full" style={{ background: colorVar(c) }} />
        </button>
      ))}
    </div>
  );
}

/** Create or edit an epic: a title and a color. */
export function EpicDialog() {
  const state = useUi((s) => s.epicDialog);
  return (
    <Dialog open={state.open} onOpenChange={(o) => !o && setUi({ epicDialog: { open: false } })}>
      <DialogContent className="sm:max-w-md" showCloseButton={false}>
        {state.open && <EpicForm projectKey={state.projectKey} epicId={state.epicId} />}
      </DialogContent>
    </Dialog>
  );
}

function EpicForm({ projectKey, epicId }: { projectKey?: string; epicId?: string }) {
  const b = useBootstrap();
  const epic = epicId ? b?.epics.find((e) => e.id === epicId) : undefined;
  const [title, setTitle] = useState(epic?.title ?? '');
  const [color, setColor] = useState<string>(epic?.color ?? 'blue');
  const [busy, setBusy] = useState(false);
  const close = () => setUi({ epicDialog: { open: false } });

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!title.trim()) return;
    setBusy(true);
    if (epic) {
      const ok = await updateEpic(epic.id, { title: title.trim(), color: color as Color });
      setBusy(false);
      if (ok) close();
    } else if (projectKey) {
      const created = await createEpic(projectKey, { title: title.trim(), color: color as Color });
      setBusy(false);
      if (created) {
        close();
        goTo('/p/$key/e/$epicId', { key: projectKey, epicId: created.id });
      }
    }
  }

  return (
    <form onSubmit={submit} className="grid gap-4">
      <DialogHeader>
        <DialogTitle>{epic ? 'Edit epic' : 'New epic'}</DialogTitle>
        <DialogDescription>Epics group related tickets and track their progress.</DialogDescription>
      </DialogHeader>
      <div className="grid gap-1.5">
        <Label htmlFor="epic-title">Title</Label>
        <Input
          id="epic-title"
          autoFocus
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="Onboarding revamp"
          maxLength={300}
        />
      </div>
      <div className="grid gap-1.5">
        <Label>Color</Label>
        <ColorPicker value={color} onChange={setColor} />
      </div>
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" onClick={close}>
          Cancel
        </Button>
        <Button type="submit" disabled={!title.trim() || busy}>
          {epic ? 'Save' : 'Create epic'}
        </Button>
      </div>
    </form>
  );
}

/** Rename a project or change its color (keys are permanent). */
export function EditProjectDialog() {
  const key = useUi((s) => s.editProject);
  return (
    <Dialog open={key !== null} onOpenChange={(o) => !o && setUi({ editProject: null })}>
      <DialogContent className="sm:max-w-md" showCloseButton={false}>
        {key && <EditProjectForm projectKey={key} />}
      </DialogContent>
    </Dialog>
  );
}

function EditProjectForm({ projectKey }: { projectKey: string }) {
  const b = useBootstrap();
  const project = b?.projects.find((p) => p.key === projectKey);
  const [name, setName] = useState(project?.name ?? '');
  const [color, setColor] = useState<string>(project?.color ?? 'slate');
  const [busy, setBusy] = useState(false);
  const close = () => setUi({ editProject: null });
  if (!project) return null;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    setBusy(true);
    const ok = await updateProject(projectKey, { name: name.trim(), color: color as Color });
    setBusy(false);
    if (ok) close();
  }

  return (
    <form onSubmit={submit} className="grid gap-4">
      <DialogHeader>
        <DialogTitle>Edit project</DialogTitle>
        <DialogDescription>
          The key <span className="font-mono">{project.key}</span> stays the same, so ticket links
          keep working.
        </DialogDescription>
      </DialogHeader>
      <div className="grid gap-1.5">
        <Label htmlFor="edit-project-name">Name</Label>
        <Input
          id="edit-project-name"
          autoFocus
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={80}
        />
      </div>
      <div className="grid gap-1.5">
        <Label>Color</Label>
        <ColorPicker value={color} onChange={setColor} />
      </div>
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" onClick={close}>
          Cancel
        </Button>
        <Button type="submit" disabled={!name.trim() || busy}>
          Save
        </Button>
      </div>
    </form>
  );
}
