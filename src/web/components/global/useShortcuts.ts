import { useEffect } from 'react';
import { prefetchTicket } from '@/components/tickets/prefetch';
import { runCommand } from '@/lib/commands';
import { currentPeek, goTo, peekTicket } from '@/lib/nav';
import { closePalette, getUi, openPalette, setUi } from '@/lib/ui-store';

const LEADER_MS = 1200;

function isTyping(el: EventTarget | null) {
  if (!(el instanceof HTMLElement)) return false;
  return el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName);
}

/**
 * A menu, popover or dialog is open: let it own the keyboard. Elements
 * animating out (data-state="closed") and tooltips don't count.
 */
function overlayOpen() {
  return !!document.querySelector(
    '[role="dialog"][data-state="open"], [role="menu"][data-state="open"], [data-radix-popper-content-wrapper] > [data-state="open"]',
  );
}

function moveFocus(delta: 1 | -1) {
  const { visible, focusedKey } = getUi();
  if (!visible.length) return;
  const peek = currentPeek();
  const from = visible.indexOf(peek ?? focusedKey ?? '');
  const next =
    visible[
      from === -1
        ? delta === 1
          ? 0
          : visible.length - 1
        : Math.min(Math.max(from + delta, 0), visible.length - 1)
    ]!;
  setUi({ focusedKey: next });
  prefetchTicket(next);
  document.querySelector(`[data-ticket="${next}"]`)?.scrollIntoView({ block: 'nearest' });
  // With the panel open, J/K step through tickets in it.
  if (peek) peekTicket(next);
}

/**
 * Single-key shortcuts (PRD §5.4). Ignored while typing, except ⌘K.
 * Bindings mirror the command registry so menus and the palette show the same keys.
 */
export function useGlobalShortcuts() {
  useEffect(() => {
    let leaderAt = 0;

    function onKey(e: KeyboardEvent) {
      const mod = e.metaKey || e.ctrlKey;
      const key = e.key;

      if (mod && key.toLowerCase() === 'k') {
        e.preventDefault();
        if (getUi().palette.open) closePalette();
        else openPalette('root');
        return;
      }
      // Radix marks Escape as handled even while a closed popover animates out,
      // so for Escape trust only whether an overlay is actually open.
      if ((e.defaultPrevented && key !== 'Escape') || isTyping(e.target) || overlayOpen()) return;

      if (mod && key.toLowerCase() === 'z' && !e.shiftKey) {
        const undo = getUi().undo;
        if (undo) {
          e.preventDefault();
          setUi({ undo: null });
          undo.run();
        }
        return;
      }
      if (mod && (key === 'Backspace' || key === 'Delete')) {
        e.preventDefault();
        runCommand('delete');
        return;
      }
      if (mod || e.altKey) return;

      if (leaderAt && Date.now() - leaderAt < LEADER_MS) {
        leaderAt = 0;
        const dest = { f: '/', a: '/activity', s: '/settings' }[key.toLowerCase()];
        if (dest) {
          e.preventDefault();
          goTo(dest);
        }
        return;
      }

      const handled = (() => {
        switch (key) {
          case 'g':
            leaderAt = Date.now();
            return true;
          case 'c':
            runCommand('new-ticket');
            return true;
          case 'n':
            return runCommand('new-doc');
          case '/':
            openPalette('root');
            return true;
          case '?':
            setUi({ help: true });
            return true;
          case 's':
            runCommand('status');
            return true;
          case 'p':
            runCommand('priority');
            return true;
          case 'e':
            runCommand('epic');
            return true;
          case 'd':
            runCommand('due');
            return true;
          case 'm':
            runCommand('move');
            return true;
          case 'v':
            runCommand('toggle-view');
            return true;
          case 'j':
            moveFocus(1);
            return true;
          case 'k':
            moveFocus(-1);
            return true;
          case 'Enter': {
            const k = getUi().focusedKey;
            if (!k || currentPeek() === k) return false;
            peekTicket(k);
            return true;
          }
          case 'x': {
            const k = getUi().focusedKey;
            if (!k) return false;
            setUi((s) => ({
              selected: s.selected.includes(k)
                ? s.selected.filter((x) => x !== k)
                : [...s.selected, k],
            }));
            return true;
          }
          case 'Escape':
            if (getUi().selected.length) {
              setUi({ selected: [] });
              return true;
            }
            if (currentPeek()) {
              peekTicket(null);
              return true;
            }
            return false;
          default:
            return false;
        }
      })();
      if (handled) e.preventDefault();
    }

    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}
