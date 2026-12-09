import { describe, expect, it } from 'vitest';
import {
  bulkUpdateTickets,
  createEpic,
  createProject,
  createTicket,
  deleteTicket,
  events,
  getTicket,
  listActivity,
  moveTicket,
  projectTicketIndex,
  restoreTicket,
  searchTickets,
  updateTicket,
  type DomainEvent,
} from '../../src/server/core/index.ts';
import { coreSetup, DAY, MIN } from './helpers.ts';

function withProject() {
  const s = coreSetup();
  createProject(s.owner, { name: 'Website', key: 'WEB' });
  return s;
}

describe('ticket numbering', () => {
  it('numbers tickets per project and never reuses numbers', () => {
    const { owner } = withProject();
    createProject(owner, { name: 'Infra', key: 'INF' });
    expect(createTicket(owner, 'WEB', { title: 'a' }).key).toBe('WEB-1');
    const b = createTicket(owner, 'WEB', { title: 'b' });
    expect(createTicket(owner, 'INF', { title: 'c' }).key).toBe('INF-1');
    deleteTicket(owner, b.key);
    expect(createTicket(owner, 'WEB', { title: 'd' }).key).toBe('WEB-3');
  });

  it('looks tickets up case-insensitively and rejects malformed keys', () => {
    const { owner } = withProject();
    createTicket(owner, 'WEB', { title: 'a' });
    expect(getTicket(owner, 'web-1').key).toBe('WEB-1');
    expect(() => getTicket(owner, 'WEB42')).toThrow(/isn't a ticket key/);
    expect(() => getTicket(owner, 'WEB-99')).toThrow(/No ticket WEB-99/);
  });
});

describe('status and ordering', () => {
  it('sets started/completed timestamps from status changes', () => {
    const { owner, advance, clock } = withProject();
    const t = createTicket(owner, 'WEB', { title: 'a' });
    expect(t.startedAt).toBeNull();

    advance(MIN);
    const started = updateTicket(owner, t.key, { status: 'in_progress' });
    expect(started.startedAt).toBe(clock.t);

    advance(MIN);
    const done = updateTicket(owner, t.key, { status: 'done' });
    expect(done.completedAt).toBe(clock.t);
    expect(done.startedAt).toBe(started.startedAt);

    advance(MIN);
    const reopened = updateTicket(owner, t.key, { status: 'in_progress' });
    expect(reopened.completedAt).toBeNull();
    expect(reopened.startedAt).toBe(started.startedAt); // first start is kept
  });

  it('puts new tickets and status changes at the top of the column', () => {
    const { owner } = withProject();
    const a = createTicket(owner, 'WEB', { title: 'a', status: 'todo' });
    const b = createTicket(owner, 'WEB', { title: 'b', status: 'todo' });
    const c = createTicket(owner, 'WEB', { title: 'c' });
    updateTicket(owner, c.key, { status: 'todo' });
    const todo = projectTicketIndex(owner, 'WEB')
      .list()
      .filter((t) => t.status === 'todo')
      .map((t) => t.key);
    expect(todo).toEqual([c.key, b.key, a.key]);
  });

  it('keeps an explicit sort key from a drag', () => {
    const { owner } = withProject();
    const a = createTicket(owner, 'WEB', { title: 'a', status: 'todo' });
    const moved = updateTicket(owner, a.key, { status: 'done', sortKey: 'a5' });
    expect(moved.sortKey).toBe('a5');
  });
});

describe('activity', () => {
  it('records field-level changes but not sort-key noise', () => {
    const { owner } = withProject();
    const t = createTicket(owner, 'WEB', { title: 'Old title' });
    updateTicket(owner, t.key, { title: 'New title', priority: 3, sortKey: 'Zz' });
    const [entry] = listActivity(owner, { ticketId: t.id }).items;
    expect(entry!.changes).toEqual({ title: ['Old title', 'New title'], priority: [0, 3] });
  });

  it('merges rapid description edits (autosave) into one entry', () => {
    const { owner, advance } = withProject();
    const t = createTicket(owner, 'WEB', { title: 'a' });
    for (const text of ['d', 'de', 'des', 'desc']) {
      updateTicket(owner, t.key, { descriptionMd: text });
      advance(2000);
    }
    let items = listActivity(owner, { ticketId: t.id }).items;
    expect(items.map((i) => i.action)).toEqual(['ticket.updated', 'ticket.created']);
    expect(items[0]!.changes).toEqual({ descriptionMd: true });

    advance(11 * MIN);
    updateTicket(owner, t.key, { descriptionMd: 'later edit' });
    items = listActivity(owner, { ticketId: t.id }).items;
    expect(items).toHaveLength(3);
  });

  it('attributes changes to the acting token', () => {
    const { owner, token } = withProject();
    const agent = token({ name: 'Claude Code' });
    const t = createTicket(agent, 'WEB', { title: 'from agent' });
    expect(getTicket(owner, t.key).createdBy).toBe(agent.actor);
    expect(listActivity(owner, { agentsOnly: true }).items).toHaveLength(1);
  });
});

describe('moving between projects', () => {
  it('assigns a new key, keeps the old one resolving, and clears the epic', () => {
    const { owner } = withProject();
    createProject(owner, { name: 'Infra', key: 'INF' });
    const epic = createEpic(owner, 'WEB', { title: 'Auth' });
    const t = createTicket(owner, 'WEB', { title: 'misfiled', epicId: epic.id });

    const moved = moveTicket(owner, t.key, { projectKey: 'INF' });
    expect(moved.key).toBe('INF-1');
    expect(moved.epicId).toBeNull();
    expect(getTicket(owner, 'WEB-1').key).toBe('INF-1');
    expect(projectTicketIndex(owner, 'WEB').list()).toHaveLength(0);
    expect(searchTickets(owner, { text: 'misfiled' }).items[0]!.key).toBe('INF-1');
  });
});

describe('bulk update', () => {
  it('is all-or-nothing', () => {
    const { owner } = withProject();
    const a = createTicket(owner, 'WEB', { title: 'a' });
    expect(() =>
      bulkUpdateTickets(owner, { keys: [a.key, 'WEB-404'], changes: { priority: 4 } }),
    ).toThrow();
    expect(getTicket(owner, a.key).priority).toBe(0);
    bulkUpdateTickets(owner, { keys: [a.key], changes: { priority: 4 } });
    expect(getTicket(owner, a.key).priority).toBe(4);
  });
});

describe('delete and restore', () => {
  it('hides deleted tickets everywhere until restored', () => {
    const { owner } = withProject();
    const t = createTicket(owner, 'WEB', { title: 'ephemeral widget' });
    deleteTicket(owner, t.key);
    expect(() => getTicket(owner, t.key)).toThrow(
      expect.objectContaining({ hints: ['It was deleted; restore it from Trash.'] }),
    );
    expect(projectTicketIndex(owner, 'WEB').list()).toHaveLength(0);
    expect(searchTickets(owner, { text: 'widget' }).items).toHaveLength(0);

    restoreTicket(owner, t.key);
    expect(searchTickets(owner, { text: 'widget' }).items).toHaveLength(1);
  });
});

describe('searchTickets filters', () => {
  it('filters by status, priority, due dates and text, excluding closed by default', () => {
    const { owner } = withProject();
    createTicket(owner, 'WEB', { title: 'overdue thing', dueDate: '2026-12-01', priority: 3 });
    createTicket(owner, 'WEB', { title: 'future thing', dueDate: '2027-01-15' });
    createTicket(owner, 'WEB', { title: 'finished thing', status: 'done' });

    const keys = (f: Parameters<typeof searchTickets>[1]) =>
      searchTickets(owner, f).items.map((t) => t.title);
    expect(keys({})).toHaveLength(2);
    expect(keys({ includeClosed: true })).toHaveLength(3);
    expect(keys({ statuses: ['done'] })).toEqual(['finished thing']);
    expect(keys({ overdueAsOf: '2026-12-09' })).toEqual(['overdue thing']);
    expect(keys({ priorities: [3] })).toEqual(['overdue thing']);
    expect(keys({ dueAfter: '2027-01-01' })).toEqual(['future thing']);
    expect(keys({ text: 'futu' })).toEqual(['future thing']);
  });

  it('paginates with a cursor', () => {
    const { owner } = withProject();
    for (let i = 0; i < 5; i++) createTicket(owner, 'WEB', { title: `t${i}` });
    const page1 = searchTickets(owner, { limit: 2 });
    const page2 = searchTickets(owner, { limit: 2, cursor: page1.nextCursor! });
    const page3 = searchTickets(owner, { limit: 2, cursor: page2.nextCursor! });
    expect([...page1.items, ...page2.items, ...page3.items].map((t) => t.key).sort()).toHaveLength(
      5,
    );
    expect(page3.nextCursor).toBeNull();
  });
});

describe('index version (ETag)', () => {
  it('changes when any ticket changes', () => {
    const { owner, advance } = withProject();
    const t = createTicket(owner, 'WEB', { title: 'a' });
    const v1 = projectTicketIndex(owner, 'WEB').version;
    expect(projectTicketIndex(owner, 'WEB').version).toBe(v1);
    advance(DAY);
    updateTicket(owner, t.key, { priority: 2 });
    expect(projectTicketIndex(owner, 'WEB').version).not.toBe(v1);
  });
});

describe('events', () => {
  it('emits after commit, and nothing when a transaction rolls back', () => {
    const { owner } = withProject();
    const seen: DomainEvent[] = [];
    const listener = (e: DomainEvent) => seen.push(e);
    events.on('change', listener);
    try {
      const t = createTicket(owner, 'WEB', { title: 'a' });
      expect(seen.map((e) => e.type)).toEqual(['ticket.created']);
      seen.length = 0;
      expect(() =>
        bulkUpdateTickets(owner, { keys: [t.key, 'WEB-404'], changes: { priority: 1 } }),
      ).toThrow();
      expect(seen).toHaveLength(0);
    } finally {
      events.off('change', listener);
    }
  });
});
