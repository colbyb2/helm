/** Calendar dates ("YYYY-MM-DD") in the viewer's local time zone. */

const pad = (n: number) => String(n).padStart(2, '0');

export function toDateString(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function localToday(): string {
  return toDateString(new Date());
}

export function addDays(date: string, days: number): string {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  return toDateString(new Date(y, m - 1, d + days));
}

/** Whole days from today to `date` (negative when past). */
export function daysUntil(date: string, today = localToday()): number {
  const ms = (s: string) => {
    const [y, m, d] = s.split('-').map(Number) as [number, number, number];
    return Date.UTC(y, m - 1, d);
  };
  return Math.round((ms(date) - ms(today)) / 86_400_000);
}

export type DueState = 'overdue' | 'soon' | 'later';

export function dueState(date: string, today = localToday()): DueState {
  const n = daysUntil(date, today);
  return n < 0 ? 'overdue' : n <= 3 ? 'soon' : 'later';
}

/** "Today", "Tomorrow", "Fri", "Dec 20", "Jan 3, 2028". */
export function formatDue(date: string, today = localToday()): string {
  const n = daysUntil(date, today);
  if (n === 0) return 'Today';
  if (n === 1) return 'Tomorrow';
  if (n === -1) return 'Yesterday';
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  const value = new Date(y, m - 1, d);
  if (n > 1 && n < 7) return value.toLocaleDateString(undefined, { weekday: 'short' });
  return value.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: y === new Date().getFullYear() ? undefined : 'numeric',
  });
}

const WEEKDAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

/**
 * Understands what people type in a date picker: "today", "tomorrow",
 * "fri", "next week", "3d", "2w", "2027-01-15". Returns null otherwise.
 */
export function parseDueInput(raw: string, today = localToday()): string | null {
  const s = raw.trim().toLowerCase();
  if (!s) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    const [y, m, d] = s.split('-').map(Number) as [number, number, number];
    const date = new Date(y, m - 1, d);
    return date.getMonth() === m - 1 ? s : null;
  }
  if (s === 'today' || s === 'tod') return today;
  if (s === 'tomorrow' || s === 'tom' || s === 'tmr') return addDays(today, 1);
  if (s === 'next week') return nextWeekday(today, 1);
  const rel = /^\+?(\d{1,3})\s*(d|day|days|w|wk|week|weeks)$/.exec(s);
  if (rel) return addDays(today, Number(rel[1]) * (rel[2]!.startsWith('w') ? 7 : 1));
  const wd = WEEKDAYS.findIndex((w) => s.startsWith(w) && w.startsWith(s.slice(0, 3)));
  if (wd >= 0 && s.length >= 3) return nextWeekday(today, wd);
  return null;
}

/** The first given weekday (0 = Sunday) strictly after today. */
function nextWeekday(today: string, weekday: number): string {
  const [y, m, d] = today.split('-').map(Number) as [number, number, number];
  const now = new Date(y, m - 1, d).getDay();
  return addDays(today, (weekday - now + 7) % 7 || 7);
}

export const DUE_PRESETS = (today = localToday()) => [
  { label: 'Today', value: today },
  { label: 'Tomorrow', value: addDays(today, 1) },
  { label: 'Friday', value: nextWeekday(today, 5) },
  { label: 'Next Monday', value: nextWeekday(today, 1) },
  { label: 'In 2 weeks', value: addDays(today, 14) },
];
