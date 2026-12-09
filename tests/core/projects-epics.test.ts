import { describe, expect, it } from 'vitest';
import {
  createEpic,
  createProject,
  createTicket,
  deleteEpic,
  deleteProject,
  getTicket,
  listActivity,
  listEpics,
  listProjects,
  projectTicketIndex,
  resolveEpic,
  updateEpic,
  updateProject,
  updateTicket,
} from '../../src/server/core/index.ts';
import { suggestProjectKey } from '../../src/shared/constants.ts';
import { coreSetup } from './helpers.ts';

describe('projects', () => {
  it('creates projects in order with status counts', () => {
    const { owner } = coreSetup();
    createProject(owner, { name: 'Website', key: 'WEB' });
    createProject(owner, { name: 'Infra', key: 'INF' });
    createTicket(owner, 'WEB', { title: 'a', status: 'todo' });
    createTicket(owner, 'WEB', { title: 'b', status: 'todo' });
    createTicket(owner, 'WEB', { title: 'c', status: 'done' });

    const list = listProjects(owner);
    expect(list.map((p) => p.key)).toEqual(['WEB', 'INF']);
    expect(list[0]!.counts).toMatchObject({ todo: 2, done: 1, backlog: 0 });
    expect(list[0]!.sortKey < list[1]!.sortKey).toBe(true);
  });

  it('rejects a duplicate key with a helpful message', () => {
    const { owner } = coreSetup();
    createProject(owner, { name: 'Website', key: 'WEB' });
    expect(() => createProject(owner, { name: 'Web 2', key: 'WEB' })).toThrow(
      /already used by "Website"/,
    );
  });

  it('lists existing keys when a project is not found', () => {
    const { owner } = coreSetup();
    createProject(owner, { name: 'Website', key: 'WEB' });
    expect(() => createTicket(owner, 'NOPE', { title: 'x' })).toThrow(
      expect.objectContaining({ kind: 'not_found', hints: ['Existing projects: WEB'] }),
    );
  });

  it('archives and unarchives, hiding archived projects by default', () => {
    const { owner } = coreSetup();
    createProject(owner, { name: 'Website', key: 'WEB' });
    updateProject(owner, 'WEB', { archived: true });
    expect(listProjects(owner)).toHaveLength(0);
    expect(listProjects(owner, { includeArchived: true })).toHaveLength(1);
    expect(() => createTicket(owner, 'WEB', { title: 'x' })).toThrow(/archived/);
    updateProject(owner, 'WEB', { archived: false });
    expect(listProjects(owner)).toHaveLength(1);

    const actions = listActivity(owner, {}).items.map((a) => a.action);
    expect(actions).toEqual(['project.unarchived', 'project.archived', 'project.created']);
  });

  it('deletes permanently only with the typed key, cascading everything', () => {
    const { owner, sqlite } = coreSetup();
    createProject(owner, { name: 'Website', key: 'WEB' });
    createTicket(owner, 'WEB', { title: 'searchable thing' });
    expect(() => deleteProject(owner, 'WEB', 'web2')).toThrow(/Type the project key "WEB"/);
    deleteProject(owner, 'WEB', 'web');
    expect(listProjects(owner, { includeArchived: true })).toHaveLength(0);
    expect(sqlite.prepare('SELECT count(*) AS n FROM tickets').get()).toEqual({ n: 0 });
    expect(sqlite.prepare('SELECT count(*) AS n FROM tickets_fts').get()).toEqual({ n: 0 });
  });

  it('suggests keys from names', () => {
    expect(suggestProjectKey('Website Redesign')).toBe('WR');
    expect(suggestProjectKey('Infrastructure')).toBe('INF');
    expect(suggestProjectKey('a')).toBe('APR');
    expect(suggestProjectKey('My Big Fancy New App Thing')).toBe('MBFN');
  });
});

describe('epics', () => {
  it('computes progress excluding canceled tickets', () => {
    const { owner } = coreSetup();
    createProject(owner, { name: 'Website', key: 'WEB' });
    const epic = createEpic(owner, 'WEB', { title: 'Auth' });
    for (const status of ['done', 'done', 'todo', 'canceled'] as const)
      createTicket(owner, 'WEB', { title: status, status, epicId: epic.id });
    expect(listEpics(owner, { projectKey: 'WEB' })[0]!.progress).toEqual({ done: 2, total: 3 });
  });

  it('resolves epics by id or case-insensitive title, listing options when missing', () => {
    const { owner } = coreSetup();
    const p = createProject(owner, { name: 'Website', key: 'WEB' });
    const epic = createEpic(owner, 'WEB', { title: 'Onboarding' });
    createEpic(owner, 'WEB', { title: 'Billing' });
    expect(resolveEpic(owner, p.id, 'onboarding').id).toBe(epic.id);
    expect(() => resolveEpic(owner, p.id, 'Auth')).toThrow(
      expect.objectContaining({ hints: ['Available epics: "Onboarding", "Billing"'] }),
    );
  });

  it('refuses an epic from another project', () => {
    const { owner } = coreSetup();
    createProject(owner, { name: 'Website', key: 'WEB' });
    createProject(owner, { name: 'Infra', key: 'INF' });
    const infraEpic = createEpic(owner, 'INF', { title: 'Servers' });
    const t = createTicket(owner, 'WEB', { title: 'x' });
    expect(() => updateTicket(owner, t.key, { epicId: infraEpic.id })).toThrow(/No epic/);
  });

  it('deleting an epic keeps its tickets and refreshes cached lists', () => {
    const { owner, advance } = coreSetup();
    createProject(owner, { name: 'Website', key: 'WEB' });
    const epic = createEpic(owner, 'WEB', { title: 'Auth' });
    const t = createTicket(owner, 'WEB', { title: 'x', epicId: epic.id });
    const v1 = projectTicketIndex(owner, 'WEB').version;
    advance(1000);
    deleteEpic(owner, epic.id);
    expect(getTicket(owner, t.key).epicId).toBeNull();
    expect(projectTicketIndex(owner, 'WEB').version).not.toBe(v1);
  });

  it('updates state and records changes', () => {
    const { owner } = coreSetup();
    createProject(owner, { name: 'Website', key: 'WEB' });
    const epic = createEpic(owner, 'WEB', { title: 'Auth' });
    expect(updateEpic(owner, epic.id, { state: 'completed' }).state).toBe('completed');
    expect(listEpics(owner, { projectKey: 'WEB' })).toHaveLength(1);
    updateEpic(owner, epic.id, { state: 'archived' });
    expect(listEpics(owner, { projectKey: 'WEB' })).toHaveLength(0);
  });
});
