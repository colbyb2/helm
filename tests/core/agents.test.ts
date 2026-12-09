import { describe, expect, it } from 'vitest';
import {
  addComment,
  addRelation,
  authenticateToken,
  completeWork,
  createEpic,
  createProject,
  createTicket,
  createTickets,
  createToken,
  deleteProject,
  expireClaims,
  getTicket,
  listActivity,
  listTokens,
  purgeTrash,
  releaseWork,
  revokeToken,
  startWork,
  summarize,
  updateTicket,
} from '../../src/server/core/index.ts';
import { coreSetup, DAY, MIN } from './helpers.ts';

function withProject() {
  const s = coreSetup();
  createProject(s.owner, { name: 'Website', key: 'WEB' });
  createProject(s.owner, { name: 'Infra', key: 'OPS' });
  return s;
}

describe('API tokens', () => {
  it('issues a secret once and authenticates it as a scoped, named actor', () => {
    const s = withProject();
    const { token, secret } = createToken(s.owner, {
      name: 'Claude Code',
      scope: 'read-write',
      projectKeys: ['WEB'],
      expiresInDays: 30,
    });
    expect(secret).toMatch(/^helm_[0-9A-Za-z]{43}$/);
    expect(secret.startsWith(token.prefix)).toBe(true);
    expect(token).toMatchObject({ projectKeys: ['WEB'], expiresAt: s.clock.t + 30 * DAY });
    // Only the hash is stored.
    expect(JSON.stringify(s.sqlite.prepare('SELECT * FROM api_tokens').all())).not.toContain(
      secret,
    );

    const auth = authenticateToken(s.deps, secret, '203.0.113.9')!;
    expect(auth.token.name).toBe('Claude Code');
    expect(auth.ctx.actor).toBe(`token:${token.id}`);
    expect(auth.ctx.scope).toBe('read-write');
    expect(listTokens(s.owner)[0]).toMatchObject({
      lastUsedIp: '203.0.113.9',
      lastUsedAt: s.clock.t,
    });

    // Limited to WEB: OPS doesn't exist as far as it can tell.
    createTicket(s.owner, 'OPS', { title: 'Secret infra work' });
    expect(() => getTicket(auth.ctx, 'OPS-1')).toThrow(/No ticket OPS-1/);
  });

  it('rejects unknown, revoked and expired tokens', () => {
    const s = withProject();
    expect(authenticateToken(s.deps, 'helm_nope', 'x')).toBeNull();
    const a = createToken(s.owner, { name: 'A', scope: 'read' });
    const b = createToken(s.owner, { name: 'B', scope: 'read', expiresInDays: 30 });
    revokeToken(s.owner, a.token.id);
    expect(authenticateToken(s.deps, a.secret, 'x')).toBeNull();
    expect(authenticateToken(s.deps, b.secret, 'x')).not.toBeNull();
    s.advance(31 * DAY);
    expect(authenticateToken(s.deps, b.secret, 'x')).toBeNull();
  });

  it('keeps names unique among active tokens, and leaves management to the owner', () => {
    const s = withProject();
    const first = createToken(s.owner, { name: 'Grok bot', scope: 'read' });
    expect(() => createToken(s.owner, { name: 'Grok bot', scope: 'read' })).toThrow(
      /already exists/,
    );
    revokeToken(s.owner, first.token.id);
    expect(() => createToken(s.owner, { name: 'Grok bot', scope: 'read' })).not.toThrow();

    const agent = s.token();
    expect(() => listTokens(agent)).toThrow(/Only the owner/);
    expect(() => createToken(agent, { name: 'Escalate', scope: 'read-write-delete' })).toThrow(
      /Only the owner/,
    );
    expect(() => deleteProject(agent, 'WEB', 'WEB')).toThrow(/Only the owner/);
    expect(() => purgeTrash(agent, { olderThanRetention: false })).toThrow(/Only the owner/);
  });
});

describe('agent work loop', () => {
  it('claims, reports and completes a ticket', () => {
    const s = withProject();
    const agent = s.token({ name: 'Claude Code' });
    createTicket(s.owner, 'WEB', { title: 'Fix login' });

    const started = startWork(agent, 'WEB-1');
    expect(started).toMatchObject({ status: 'in_progress', claimedByTokenId: expect.any(String) });
    expect(started.startedAt).toBe(s.clock.t);
    startWork(agent, 'WEB-1'); // idempotent

    const done = completeWork(agent, 'WEB-1', {
      summaryMd: 'Fixed the redirect loop.',
      links: [{ url: 'https://github.com/o/r/pull/7' }, { url: 'https://github.com/o/r/pull/7' }],
    });
    expect(done).toMatchObject({ status: 'in_review', claimedByTokenId: null });
    expect(done.links).toHaveLength(1);
    expect(done.links[0]!.kind).toBe('github_pr');
    expect(done.comments.at(-1)).toMatchObject({
      kind: 'completion',
      bodyMd: 'Fixed the redirect loop.',
    });

    const actions = listActivity(s.owner, { ticketId: done.id }).items.map((a) => a.action);
    expect(actions.filter((a) => a === 'work.started')).toHaveLength(1);
    expect(actions).toContain('work.completed');
  });

  it('protects a claim from other agents unless forced', () => {
    const s = withProject();
    const a = s.token({ name: 'Agent A' });
    const b = s.token({ name: 'Agent B' });
    createTicket(s.owner, 'WEB', { title: 'Shared work' });
    startWork(a, 'WEB-1');

    expect(() => startWork(b, 'WEB-1')).toThrow(/claimed by Agent A/);
    expect(() => completeWork(b, 'WEB-1', { summaryMd: 'x' })).toThrow(/claimed by Agent A/);
    const taken = startWork(b, 'WEB-1', { force: true });
    expect(taken.claimedByTokenId).toBe(b.actor.slice('token:'.length));

    expect(() => startWork(s.owner, 'WEB-1')).toThrow(/Only agents/);
  });

  it('releases with a reason, and closing a ticket ends the claim', () => {
    const s = withProject();
    const agent = s.token();
    createTicket(s.owner, 'WEB', { title: 'One' });
    createTicket(s.owner, 'WEB', { title: 'Two' });

    startWork(agent, 'WEB-1');
    const released = releaseWork(agent, 'WEB-1', { reason: 'Needs a design decision.' });
    expect(released).toMatchObject({ status: 'todo', claimedByTokenId: null });
    expect(released.comments.at(-1)!.bodyMd).toContain('Needs a design decision.');

    startWork(agent, 'WEB-2');
    expect(updateTicket(s.owner, 'WEB-2', { status: 'canceled' }).claimedByTokenId).toBeNull();
  });

  it('expires claims after 24 quiet hours, and releases them when the token is revoked', () => {
    const s = withProject();
    const agent = s.token();
    createTicket(s.owner, 'WEB', { title: 'Busy' });
    createTicket(s.owner, 'WEB', { title: 'Abandoned' });
    startWork(agent, 'WEB-1');
    startWork(agent, 'WEB-2');

    s.advance(20 * 60 * MIN);
    addComment(agent, 'WEB-1', { bodyMd: 'Still going' }); // activity keeps WEB-1's claim alive
    // The owner touching the ticket doesn't count as the agent being active.
    updateTicket(s.owner, 'WEB-2', { priority: 2 });
    s.advance(5 * 60 * MIN);

    expect(expireClaims(s.owner)).toBe(1);
    expect(getTicket(s.owner, 'WEB-1').claimedByTokenId).not.toBeNull();
    const expired = getTicket(s.owner, 'WEB-2');
    expect(expired).toMatchObject({ claimedByTokenId: null, status: 'in_progress' });
    expect(listActivity(s.owner, { ticketId: expired.id }).items[0]!.action).toBe('work.expired');

    revokeToken(s.owner, agent.actor.slice('token:'.length));
    expect(getTicket(s.owner, 'WEB-1').claimedByTokenId).toBeNull();
  });
});

describe('planning helpers', () => {
  it('creates a batch in the order given, above existing tickets, all or nothing', () => {
    const s = withProject();
    createEpic(s.owner, 'WEB', { title: 'Auth' });
    createTicket(s.owner, 'WEB', { title: 'Existing' });
    const made = createTickets(s.token(), 'WEB', [
      { title: 'Design', epicId: 'auth' },
      { title: 'Build', epicId: 'Auth' },
      { title: 'Ship', status: 'todo' },
    ]);
    expect(made.map((t) => t.key)).toEqual(['WEB-2', 'WEB-3', 'WEB-4']);
    const backlog = [getTicket(s.owner, 'WEB-1'), ...made.slice(0, 2)]
      .filter((t) => t.status === 'backlog')
      .sort((a, b) => (a.sortKey < b.sortKey ? -1 : 1))
      .map((t) => t.title);
    expect(backlog).toEqual(['Design', 'Build', 'Existing']);

    expect(() =>
      createTickets(s.owner, 'WEB', [{ title: 'Fine' }, { title: 'Bad epic', epicId: 'Nope' }]),
    ).toThrow(/No epic "Nope"/);
    expect(() => getTicket(s.owner, 'WEB-5')).toThrow(); // rolled back
  });

  it('summarizes progress, blocked and overdue work for an epic', () => {
    const s = withProject();
    const epic = createEpic(s.owner, 'WEB', { title: 'Launch' });
    createTickets(s.owner, 'WEB', [
      { title: 'Copy', epicId: epic.id, status: 'done' },
      { title: 'Deploy', epicId: epic.id, dueDate: '2026-12-01' },
      { title: 'DNS', epicId: epic.id, status: 'canceled' },
      { title: 'Elsewhere' },
    ]);
    createTicket(s.owner, 'OPS', { title: 'Provision server' });
    addRelation(s.owner, 'WEB-2', { type: 'blocked_by', key: 'OPS-1' });

    const sum = summarize(s.owner, { projectKey: 'WEB', epic: 'launch', today: '2026-12-09' });
    expect(sum.progress).toEqual({ done: 1, total: 2 });
    expect(sum.counts).toMatchObject({ done: 1, backlog: 1, canceled: 1 });
    expect(sum.blocked).toEqual([
      { ticket: expect.objectContaining({ key: 'WEB-2' }), blockedBy: ['OPS-1'] },
    ]);
    expect(sum.overdue.map((t) => t.key)).toEqual(['WEB-2']);
  });
});
