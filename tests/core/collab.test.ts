import { describe, expect, it } from 'vitest';
import {
  addComment,
  addLink,
  addRelation,
  classifyLink,
  createProject,
  createTicket,
  deleteComment,
  deleteTicket,
  getFocus,
  getTicket,
  listProjects,
  listTrash,
  purgeTrash,
  quickSearch,
  removeRelation,
  restoreFromTrash,
  searchTickets,
  toFtsQuery,
  updateComment,
  updateProject,
  updateTicket,
} from '../../src/server/core/index.ts';
import { coreSetup, DAY } from './helpers.ts';

function withProject() {
  const s = coreSetup();
  createProject(s.owner, { name: 'Website', key: 'WEB' });
  return s;
}

describe('comments', () => {
  it('adds comments, makes them searchable, and bumps the ticket', () => {
    const { owner, advance } = withProject();
    const t = createTicket(owner, 'WEB', { title: 'a' });
    advance(1000);
    addComment(owner, t.key, { bodyMd: 'Found the flux capacitor bug' });
    const detail = getTicket(owner, t.key);
    expect(detail.comments).toHaveLength(1);
    expect(detail.commentCount).toBe(1);
    expect(detail.updatedAt).toBeGreaterThan(t.updatedAt);
    expect(searchTickets(owner, { text: 'capacitor' }).items).toHaveLength(1);
  });

  it('lets agents edit only their own comments', () => {
    const { owner, token } = withProject();
    const agent = token();
    const t = createTicket(owner, 'WEB', { title: 'a' });
    const mine = addComment(owner, t.key, { bodyMd: 'owner note' });
    const theirs = addComment(agent, t.key, { bodyMd: 'agent note', kind: 'progress' });
    expect(() => updateComment(agent, mine.id, 'hijack')).toThrow(
      /only change comments they wrote/,
    );
    expect(updateComment(agent, theirs.id, 'edited').bodyMd).toBe('edited');
    expect(updateComment(owner, theirs.id, 'owner edit').bodyMd).toBe('owner edit');
  });

  it('soft-deletes to Trash and restores', () => {
    const { owner } = withProject();
    const t = createTicket(owner, 'WEB', { title: 'a' });
    const c = addComment(owner, t.key, { bodyMd: 'regrettable remark' });
    deleteComment(owner, c.id);
    expect(getTicket(owner, t.key).comments).toHaveLength(0);
    expect(searchTickets(owner, { text: 'regrettable' }).items).toHaveLength(0);
    expect(listTrash(owner)).toEqual([expect.objectContaining({ kind: 'comment', id: c.id })]);
    restoreFromTrash(owner, { kind: 'comment', id: c.id });
    expect(getTicket(owner, t.key).comments).toHaveLength(1);
  });
});

describe('relations', () => {
  it('stores "blocked by" as the inverse and shows both sides', () => {
    const { owner } = withProject();
    const a = createTicket(owner, 'WEB', { title: 'deploy' });
    const b = createTicket(owner, 'WEB', { title: 'build' });
    addRelation(owner, a.key, { type: 'blocked_by', key: b.key });
    expect(getTicket(owner, a.key).relations).toEqual([
      expect.objectContaining({
        type: 'blocked_by',
        ticket: expect.objectContaining({ key: b.key }),
      }),
    ]);
    expect(getTicket(owner, b.key).relations[0]!.type).toBe('blocks');
  });

  it('rejects self links, duplicates and contradictory blocks', () => {
    const { owner } = withProject();
    const a = createTicket(owner, 'WEB', { title: 'a' });
    const b = createTicket(owner, 'WEB', { title: 'b' });
    expect(() => addRelation(owner, a.key, { type: 'relates', key: a.key })).toThrow(/itself/);
    addRelation(owner, a.key, { type: 'relates', key: b.key });
    expect(() => addRelation(owner, b.key, { type: 'relates', key: a.key })).toThrow(/already/);
    addRelation(owner, a.key, { type: 'blocks', key: b.key });
    expect(() => addRelation(owner, b.key, { type: 'blocks', key: a.key })).toThrow(
      /other direction/,
    );
  });

  it('removes relations and hides deleted counterparts', () => {
    const { owner } = withProject();
    const a = createTicket(owner, 'WEB', { title: 'a' });
    const b = createTicket(owner, 'WEB', { title: 'b' });
    const c = createTicket(owner, 'WEB', { title: 'c' });
    const rel = addRelation(owner, a.key, { type: 'relates', key: b.key }).relations[0]!;
    addRelation(owner, a.key, { type: 'duplicate', key: c.key });
    deleteTicket(owner, c.key);
    expect(getTicket(owner, a.key).relations).toHaveLength(1);
    removeRelation(owner, rel.id);
    expect(getTicket(owner, a.key).relations).toHaveLength(0);
  });
});

describe('links', () => {
  it('classifies GitHub links and ignores duplicate adds', () => {
    expect(classifyLink('https://github.com/a/b/pull/12')).toBe('github_pr');
    expect(classifyLink('https://github.com/a/b/commit/a1b2c3d')).toBe('github_commit');
    expect(classifyLink('https://example.com/pull/12')).toBe('url');
    const { owner } = withProject();
    const t = createTicket(owner, 'WEB', { title: 'a' });
    addLink(owner, t.key, { url: 'https://github.com/a/b/pull/12' });
    const after = addLink(owner, t.key, { url: 'https://github.com/a/b/pull/12' });
    expect(after.links).toEqual([expect.objectContaining({ kind: 'github_pr' })]);
  });
});

describe('search', () => {
  it('neutralizes FTS syntax in user input', () => {
    expect(toFtsQuery('foo OR bar')).toBe('"foo" "or" "bar"*');
    expect(toFtsQuery('"quoted" NEAR(x) -minus')).toBe('"quoted" "near" "x" "minus"*');
    expect(toFtsQuery('   ')).toBeNull();
  });

  it('ranks title matches above comment matches, and finds exact keys first', () => {
    const { owner } = withProject();
    const inComment = createTicket(owner, 'WEB', { title: 'unrelated' });
    addComment(owner, inComment.key, { bodyMd: 'mentions kubernetes once' });
    const inTitle = createTicket(owner, 'WEB', { title: 'Kubernetes upgrade' });
    expect(quickSearch(owner, 'kube').map((r) => r.key)).toEqual([inTitle.key, inComment.key]);
    expect(quickSearch(owner, 'web-1')[0]!.key).toBe('WEB-1');
    expect(quickSearch(owner, 'kubernetes')[0]!.snippet).toContain('<mark>');
  });

  it('survives hostile input', () => {
    const { owner } = withProject();
    createTicket(owner, 'WEB', { title: 'a' });
    for (const q of ['"', "'; DROP TABLE tickets; --", '*', 'NEAR(', 'a AND OR NOT']) {
      expect(() => quickSearch(owner, q)).not.toThrow();
    }
  });
});

describe('focus', () => {
  it('collects in progress, in review, due soon and recent agent activity', () => {
    const { owner, token } = withProject();
    createProject(owner, { name: 'Old', key: 'OLD' });
    createTicket(owner, 'WEB', { title: 'working', status: 'in_progress', priority: 1 });
    createTicket(owner, 'WEB', { title: 'urgent work', status: 'in_progress', priority: 4 });
    createTicket(owner, 'WEB', { title: 'check me', status: 'in_review' });
    createTicket(owner, 'WEB', { title: 'due friday', dueDate: '2026-12-11' });
    createTicket(owner, 'WEB', { title: 'overdue', dueDate: '2026-12-01' });
    createTicket(owner, 'WEB', { title: 'later', dueDate: '2026-12-31' });
    createTicket(owner, 'WEB', { title: 'done late', dueDate: '2026-12-01', status: 'done' });
    createTicket(owner, 'OLD', { title: 'archived work', status: 'in_progress' });
    updateProject(owner, 'OLD', { archived: true });
    createTicket(token(), 'WEB', { title: 'agent made this' });

    const focus = getFocus(owner, '2026-12-09');
    expect(focus.inProgress.map((t) => t.title)).toEqual(['urgent work', 'working']);
    expect(focus.inReview.map((t) => t.title)).toEqual(['check me']);
    expect(focus.dueSoon.map((t) => t.title)).toEqual(['overdue', 'due friday']);
    expect(focus.agentActivity).toHaveLength(1);
  });
});

describe('access control', () => {
  it('enforces token scopes', () => {
    const { owner, token } = withProject();
    const t = createTicket(owner, 'WEB', { title: 'a' });
    const reader = token({ scope: 'read' });
    expect(getTicket(reader, t.key).title).toBe('a');
    expect(() => updateTicket(reader, t.key, { title: 'b' })).toThrow(
      /isn't allowed to make changes/,
    );
    const writer = token({ scope: 'read-write' });
    expect(() => deleteTicket(writer, t.key)).toThrow(/isn't allowed to delete/);
  });

  it('makes other projects invisible to project-restricted tokens', () => {
    const { owner, token } = withProject();
    const infra = createProject(owner, { name: 'Infra', key: 'INF' });
    const secret = createTicket(owner, 'WEB', { title: 'secret web thing' });
    const scoped = token({ projectIds: [infra.id] });
    expect(listProjects(scoped).map((p) => p.key)).toEqual(['INF']);
    expect(() => getTicket(scoped, secret.key)).toThrow(/No ticket/);
    expect(searchTickets(scoped, { text: 'secret' }).items).toHaveLength(0);
    expect(quickSearch(scoped, 'secret')).toHaveLength(0);
    expect(() => createProject(scoped, { name: 'New', key: 'NEW' })).toThrow(/limited to specific/);
  });
});

describe('trash retention', () => {
  it('purges only items older than 30 days', () => {
    const { owner, advance } = withProject();
    const old = createTicket(owner, 'WEB', { title: 'old' });
    deleteTicket(owner, old.key);
    advance(31 * DAY);
    const recent = createTicket(owner, 'WEB', { title: 'recent' });
    deleteTicket(owner, recent.key);
    expect(purgeTrash(owner, { olderThanRetention: true })).toEqual({
      tickets: 1,
      comments: 0,
      documents: 0,
    });
    expect(listTrash(owner).map((i) => (i.kind === 'document' ? i.id : i.ticketKey))).toEqual([
      recent.key,
    ]);
  });
});
