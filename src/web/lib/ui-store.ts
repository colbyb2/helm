import { useSyncExternalStore } from 'react';
import type { TicketStatus } from '@shared/constants';

/** Which picker the command palette shows. */
export type PaletteMode = 'root' | 'status' | 'priority' | 'epic' | 'due' | 'move';

export interface UiState {
  palette: { open: boolean; mode: PaletteMode; /** Tickets a picker acts on. */ keys: string[] };
  quickCreate: {
    open: boolean;
    projectKey?: string;
    status?: TicketStatus;
    epicId?: string | null;
  };
  help: boolean;
  newProject: boolean;
  /** Create (projectKey) or edit (epicId) an epic. */
  epicDialog: { open: boolean; projectKey?: string; epicId?: string };
  /** Key of the project being edited. */
  editProject: string | null;
  /** The ticket under the keyboard cursor (or pointer) in a list/board. */
  focusedKey: string | null;
  /** Multi-selected tickets in the list view. */
  selected: string[];
  /** Ticket keys in on-screen order, for J/K. */
  visible: string[];
  /** The most recent undoable change, for ⌘Z. */
  undo: { label: string; run: () => void } | null;
}

let state: UiState = {
  palette: { open: false, mode: 'root', keys: [] },
  quickCreate: { open: false },
  help: false,
  newProject: false,
  epicDialog: { open: false },
  editProject: null,
  focusedKey: null,
  selected: [],
  visible: [],
  undo: null,
};
const listeners = new Set<() => void>();

export function getUi(): UiState {
  return state;
}

export function setUi(patch: Partial<UiState> | ((s: UiState) => Partial<UiState>)) {
  const next = typeof patch === 'function' ? patch(state) : patch;
  state = { ...state, ...next };
  listeners.forEach((l) => l());
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}

/** Subscribe to one slice of UI state. Selectors must return stable values. */
export function useUi<T>(select: (s: UiState) => T): T {
  return useSyncExternalStore(subscribe, () => select(state));
}

export function openPalette(mode: PaletteMode = 'root', keys: string[] = []) {
  setUi({ palette: { open: true, mode, keys } });
}

export function closePalette() {
  setUi({ palette: { open: false, mode: 'root', keys: [] } });
}

export function openQuickCreate(opts: Omit<UiState['quickCreate'], 'open'> = {}) {
  setUi({ quickCreate: { open: true, ...opts } });
}
