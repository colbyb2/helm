import { useState } from 'react';
import { COLORS, PROJECT_KEY_PATTERN, suggestProjectKey, type Color } from '@shared/constants';
import type { Project } from '@shared/types';
import { FormError } from '@/components/auth/AuthLayout';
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
import { ColorPicker } from './EntityDialogs';
import { api, errorMessage } from '@/lib/api';
import { goTo } from '@/lib/nav';
import { queryClient } from '@/lib/query';
import { setUi, useUi } from '@/lib/ui-store';

export function NewProjectDialog() {
  const open = useUi((s) => s.newProject);
  return (
    <Dialog open={open} onOpenChange={(o) => setUi({ newProject: o })}>
      <DialogContent className="sm:max-w-md" showCloseButton={false}>
        {open && <NewProjectForm onDone={() => setUi({ newProject: false })} />}
      </DialogContent>
    </Dialog>
  );
}

function NewProjectForm({ onDone }: { onDone: () => void }) {
  const [name, setName] = useState('');
  const [key, setKey] = useState('');
  const [keyEdited, setKeyEdited] = useState(false);
  const [color, setColor] = useState<Color>(COLORS[Math.floor(Math.random() * COLORS.length)]!);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const effectiveKey = keyEdited ? key : name.trim() ? suggestProjectKey(name) : '';
  const keyValid = PROJECT_KEY_PATTERN.test(effectiveKey);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim() || !keyValid) return;
    setBusy(true);
    setError(null);
    try {
      const p = await api<Project>('/api/projects', {
        method: 'POST',
        body: { name: name.trim(), key: effectiveKey, color },
      });
      await queryClient.invalidateQueries({ queryKey: ['bootstrap'] });
      onDone();
      goTo('/p/$key', { key: p.key });
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="grid gap-4">
      <DialogHeader>
        <DialogTitle>New project</DialogTitle>
        <DialogDescription>
          The key prefixes every ticket, like{' '}
          <span className="font-mono">{effectiveKey || 'WEB'}-1</span>.
        </DialogDescription>
      </DialogHeader>
      <div className="grid gap-1.5">
        <Label htmlFor="project-name">Name</Label>
        <Input
          id="project-name"
          autoFocus
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Website"
          maxLength={80}
        />
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor="project-key">Key</Label>
        <Input
          id="project-key"
          value={effectiveKey}
          onChange={(e) => {
            setKeyEdited(true);
            setKey(
              e.target.value
                .toUpperCase()
                .replace(/[^A-Z0-9]/g, '')
                .slice(0, 5),
            );
          }}
          className="w-28 font-mono uppercase"
          aria-invalid={effectiveKey !== '' && !keyValid}
          aria-describedby="project-key-hint"
        />
        <p id="project-key-hint" className="text-xs text-mist">
          2–5 letters or digits, starting with a letter. It can’t be changed later.
        </p>
      </div>
      <div className="grid gap-1.5">
        <Label>Color</Label>
        <ColorPicker value={color} onChange={setColor} />
      </div>
      <FormError message={error} />
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={!name.trim() || !keyValid || busy}>
          Create project
        </Button>
      </div>
    </form>
  );
}
