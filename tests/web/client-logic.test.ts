import { describe, expect, it } from 'vitest';
import type { TicketSummary } from '../../src/shared/types.ts';
import { addDays, daysUntil, dueState, parseDueInput } from '../../src/web/lib/dates.ts';
import { applyFilters, parseViewSearch } from '../../src/web/lib/filters.ts';

// 2026-12-09 is a Wednesday.
const TODAY = '2026-12-09';

describe('due date input', () => {
  it.each([
    ['today', '2026-12-09'],
    ['tomorrow', '2026-12-10'],
    ['fri', '2026-12-11'],
    ['friday', '2026-12-11'],
    ['wed', '2026-12-16'], // the next Wednesday, not today
    ['mon', '2026-12-14'],
    ['next week', '2026-12-14'],
    ['3d', '2026-12-12'],
    ['2w', '2026-12-23'],
    ['+10 days', '2026-12-19'],
    ['2027-01-15', '2027-01-15'],
  ])('understands %s', (input, expected) => {
    expect(parseDueInput(input, TODAY)).toBe(expected);
  });

  it.each(['', 'soon', '2027-02-30', 'fr', '13/01/2027'])('rejects %s', (input) => {
    expect(parseDueInput(input, TODAY)).toBeNull();
  });

  it('crosses month and year boundaries', () => {
    expect(addDays('2026-12-30', 3)).toBe('2027-01-02');
    expect(daysUntil('2027-01-02', '2026-12-30')).toBe(3);
  });

  it('classifies due dates', () => {
    expect(dueState('2026-12-08', TODAY)).toBe('overdue');
    expect(dueState('2026-12-12', TODAY)).toBe('soon');
    expect(dueState('2026-12-13', TODAY)).toBe('later');
  });
});

function ticket(over: Partial<TicketSummary>): TicketSummary {
  return {
    id: over.key ?? 'x',
    key: 'WEB-1',
    number: 1,
    projectId: 'p',
    epicId: null,
    title: 'A ticket',
    status: 'todo',
    priority: 0,
    dueDate: null,
    sortKey: 'a0',
    claimedByTokenId: null,
    startedAt: null,
    completedAt: null,
    createdAt: 0,
    updatedAt: 0,
    commentCount: 0,
    ...over,
  };
}

describe('view filters', () => {
  const tickets = [
    ticket({ key: 'WEB-1', title: 'Fix login', status: 'todo', priority: 4, epicId: 'e1' }),
    ticket({ key: 'WEB-2', title: 'Write docs', status: 'in_progress', claimedByTokenId: 't1' }),
    ticket({ key: 'WEB-3', title: 'Old bug', status: 'done', dueDate: '2000-01-01' }),
    ticket({ key: 'WEB-4', title: 'Overdue thing', dueDate: '2000-01-01' }),
  ];
  const keys = (search: Record<string, unknown>, fixedEpicId?: string) =>
    applyFilters(tickets, parseViewSearch(search), { fixedEpicId }).map((t) => t.key);

  it('filters by status, priority, epic, agent and text', () => {
    expect(keys({})).toEqual(['WEB-1', 'WEB-2', 'WEB-3', 'WEB-4']);
    expect(keys({ status: 'todo,in_progress' })).toEqual(['WEB-1', 'WEB-2', 'WEB-4']);
    expect(keys({ priority: '4' })).toEqual(['WEB-1']);
    expect(keys({ epic: 'e1' })).toEqual(['WEB-1']);
    expect(keys({ epic: 'none' })).toEqual(['WEB-2', 'WEB-3', 'WEB-4']);
    expect(keys({ agent: '1' })).toEqual(['WEB-2']);
    expect(keys({ q: 'web-2' })).toEqual(['WEB-2']);
    expect(keys({ q: 'fix LOG' })).toEqual(['WEB-1']);
  });

  it('treats closed tickets as never overdue', () => {
    expect(keys({ due: 'overdue' })).toEqual(['WEB-4']);
  });

  it('pins an epic page to its epic regardless of the URL', () => {
    expect(keys({ epic: 'none' }, 'e1')).toEqual(['WEB-1']);
  });

  it('ignores junk in the URL', () => {
    expect(parseViewSearch({ view: 'table', status: 'nope', due: 'later' })).toMatchObject({
      view: undefined,
      due: undefined,
    });
    expect(keys({ status: 'nope' })).toHaveLength(4);
  });
});
