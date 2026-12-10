import { McpServer, ResourceTemplate } from '@modelcontextprotocol/sdk/server/mcp.js';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { Hono } from 'hono';
import { z } from 'zod';
import {
  authenticateToken,
  getDocument,
  getTicket,
  type CoreDeps,
  type Ctx,
} from '../core/index.ts';
import type { AppEnv } from '../http/context.ts';
import { ticketDetail } from './format.ts';
import { createKit, type McpDeps } from './kit.ts';
import { docText, registerDocTools } from './tools/docs.ts';
import { registerReadTools } from './tools/read.ts';
import { registerWorkTools } from './tools/work.ts';
import { registerWriteTools } from './tools/write.ts';

const INSTRUCTIONS = `Helm is a project manager. Projects (keyed like "WEB") hold tickets (keyed like "WEB-42"), optionally grouped into epics.
- Statuses: backlog → todo → in_progress → in_review → done (or canceled). Priority: 0 none … 4 urgent.
- Descriptions and comments are Markdown. Images attached to a ticket can be embedded as ![name](attachment:<id>).
- To work a ticket: start_work → post_progress (as you go) → complete_work (moves it to In Review with your summary and PR links), or release_work if you get stuck.
- To plan: create_epic, then create_tickets to add its tasks in one step; add_relation for "blocks" dependencies.
- Projects also have a Docs space: Markdown docs (plans, specs, notes) and uploaded files. Read them with list_docs → get_doc before planning; prefer edit_doc for small changes to an existing doc.
- Deleted tickets and docs go to the Trash for 30 days (restore_ticket, restore_doc).
- Everything you do is recorded under this token's name.`;

/** Builds an MCP server bound to one caller. Cheap enough to do per request. */
export function buildMcpServer(ctx: Ctx, deps: McpDeps, version: string) {
  const server = new McpServer(
    { name: 'helm', title: 'Helm', version },
    { instructions: INSTRUCTIONS, capabilities: { logging: undefined } },
  );
  const kit = createKit(ctx, deps);
  registerReadTools(server, kit);
  registerWriteTools(server, kit);
  registerWorkTools(server, kit);
  registerDocTools(server, kit);

  server.registerResource(
    'ticket',
    new ResourceTemplate('helm://ticket/{key}', { list: undefined }),
    {
      title: 'Ticket',
      description: 'A ticket with its description and recent comments',
      mimeType: 'text/markdown',
    },
    (uri, { key }) => ({
      contents: [
        {
          uri: uri.href,
          mimeType: 'text/markdown',
          text: ticketDetail(getTicket(ctx, String(key)), kit.names, false),
        },
      ],
    }),
  );

  server.registerResource(
    'doc',
    new ResourceTemplate('helm://doc/{id}', { list: undefined }),
    {
      title: 'Doc',
      description: 'A project doc (Markdown)',
      mimeType: 'text/markdown',
    },
    (uri, { id }) => ({
      contents: [
        {
          uri: uri.href,
          mimeType: 'text/markdown',
          text: docText(getDocument(ctx, String(id)), kit.names),
        },
      ],
    }),
  );

  server.registerPrompt(
    'work_on_ticket',
    {
      title: 'Work on a ticket',
      description: 'Pick up a Helm ticket and work it through to review',
      argsSchema: { key: z.string().describe('Ticket key, like WEB-42') },
    },
    ({ key }) => ({
      messages: [
        {
          role: 'user',
          content: {
            type: 'text',
            text: `Work on Helm ticket ${key}:
1. Read it with get_ticket (and any blocking tickets it mentions).
2. Call start_work to claim it.
3. Do the work. After meaningful steps, call post_progress with a short update.
4. When finished, call complete_work with a summary of what changed, how you verified it, and links to any PR or commits.
If you get blocked or need a decision, call release_work with the reason instead.`,
          },
        },
      ],
    }),
  );
  return server;
}

/** Per-token token bucket: `perMinute` requests, refilling continuously. */
function createRateLimiter(perMinute: number, now = Date.now) {
  const buckets = new Map<string, { tokens: number; at: number }>();
  return (key: string): number => {
    const t = now();
    const b = buckets.get(key) ?? { tokens: perMinute, at: t };
    b.tokens = Math.min(perMinute, b.tokens + ((t - b.at) / 60_000) * perMinute);
    b.at = t;
    buckets.set(key, b);
    if (b.tokens < 1) return Math.ceil(((1 - b.tokens) / perMinute) * 60);
    b.tokens -= 1;
    return 0;
  };
}

/**
 * <base>/mcp — Streamable HTTP, stateless: every POST carries its own
 * bearer token and is handled by a fresh server, so there's no session
 * state and restarts never break connected agents.
 */
export function mcpRoutes(deps: CoreDeps & McpDeps & { version: string; rateLimitPerMin: number }) {
  const limit = createRateLimiter(deps.rateLimitPerMin);
  const r = new Hono<AppEnv>();

  const unauthorized = (message: string) =>
    new Response(JSON.stringify({ error: 'unauthorized', message }), {
      status: 401,
      headers: { 'content-type': 'application/json', 'www-authenticate': 'Bearer realm="helm"' },
    });

  r.post('/', async (c) => {
    const header = c.req.header('authorization') ?? '';
    const secret = /^Bearer\s+(\S+)$/i.exec(header)?.[1];
    if (!secret)
      return unauthorized(
        'Send an API token as "Authorization: Bearer helm_…". Create one in Helm → Settings → API tokens.',
      );
    const auth = authenticateToken(deps, secret, c.get('ip'));
    if (!auth) return unauthorized('This API token is invalid, revoked, or expired.');

    const wait = limit(auth.token.id);
    if (wait > 0)
      return c.json(
        { error: 'rate_limited', message: `Too many requests; retry in ${wait}s.` },
        429,
        { 'retry-after': String(wait) },
      );

    const server = buildMcpServer(auth.ctx, deps, deps.version);
    const transport = new WebStandardStreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
      // Room for a 10 MB file sent as base64 (upload_attachment), plus the JSON around it.
      maxRequestBodySize: 15 * 1024 * 1024,
    });
    await server.connect(transport);
    try {
      return await transport.handleRequest(c.req.raw);
    } finally {
      void server.close();
    }
  });

  // Stateless: no server-initiated streams or sessions to end.
  r.on(['GET', 'DELETE'], '/', (c) =>
    c.json({ error: 'method_not_allowed', message: 'Use POST.' }, 405, { allow: 'POST' }),
  );
  return r;
}
