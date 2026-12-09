import { useSyncExternalStore } from 'react';

export type Theme = 'dark' | 'light';
const KEY = 'helm:theme';

/** The active theme. */
export function getTheme(): Theme {
  return document.documentElement.dataset.theme === 'light' ? 'light' : 'dark';
}

const listeners = new Set<() => void>();

/** Apply the saved theme before first paint (called from main.tsx). */
export function initTheme() {
  let saved: string | null = null;
  try {
    saved = localStorage.getItem(KEY);
  } catch {
    // storage unavailable (private mode); keep the default
  }
  if (saved === 'light' || saved === 'dark') document.documentElement.dataset.theme = saved;
}

export function setTheme(theme: Theme) {
  document.documentElement.dataset.theme = theme;
  try {
    localStorage.setItem(KEY, theme);
  } catch {
    // non-fatal
  }
  listeners.forEach((l) => l());
}

export function useTheme(): Theme {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    getTheme,
    () => 'dark',
  );
}
