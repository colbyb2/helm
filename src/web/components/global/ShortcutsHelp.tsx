import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { SHORTCUT_SHEET } from '@/lib/commands';
import { setUi, useUi } from '@/lib/ui-store';

export function ShortcutsHelp() {
  const open = useUi((s) => s.help);
  return (
    <Dialog open={open} onOpenChange={(o) => setUi({ help: o })}>
      <DialogContent className="sm:max-w-lg" aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>Keyboard shortcuts</DialogTitle>
        </DialogHeader>
        <div className="grid gap-5 sm:grid-cols-2">
          {SHORTCUT_SHEET.map((g) => (
            <section key={g.group} className={g.group === 'Anywhere' ? 'sm:col-span-2' : undefined}>
              <h3 className="mb-1.5 text-xs font-medium text-mist">{g.group}</h3>
              <dl className="grid gap-1">
                {g.items.map(([keys, label]) => (
                  <div key={label} className="flex items-center justify-between gap-3 text-sm">
                    <dt className="text-fog">{label}</dt>
                    <dd>
                      <kbd className="rounded border border-rigging bg-deck px-1.5 py-0.5 font-sans text-xs whitespace-nowrap">
                        {keys}
                      </kbd>
                    </dd>
                  </div>
                ))}
              </dl>
            </section>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  );
}
