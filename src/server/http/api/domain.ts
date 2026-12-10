import { Hono, type Context, type MiddlewareHandler } from 'hono';
import { z } from 'zod';
import {
  AddCommentInput,
  AddLinkInput,
  AddRelationInput,
  BulkUpdateInput,
  CreateDocInput,
  CreateEpicInput,
  CreateProjectInput,
  CreateTicketInput,
  CreateTokenInput,
  DateString,
  MoveTicketInput,
  TicketFilter,
  UpdateCommentInput,
  UpdateDocInput,
  UpdateEpicInput,
  UpdateProjectInput,
  UpdateTicketInput,
} from '../../../shared/schemas/domain.ts';
import * as core from '../../core/index.ts';
import type { CoreDeps } from '../../core/index.ts';
import { HttpError, parseJson, type AppEnv } from '../context.ts';
import { receiveUpload, safeFilename, safeMime } from '../files.ts';

const DeleteProjectBody = z.object({ confirmKey: z.string() });
const TrashKind = z.enum(['ticket', 'comment', 'document']);

function today(c: Context): string {
  const raw = c.req.query('today');
  if (!raw) throw new HttpError(400, 'validation_failed', 'today: required (YYYY-MM-DD).');
  const parsed = DateString.safeParse(raw);
  if (!parsed.success) throw new HttpError(400, 'validation_failed', 'today: must be YYYY-MM-DD.');
  return parsed.data;
}

/**
 * The web UI's data API, mounted at <base>/api behind requireSession.
 * Each handler parses input, calls one core function as the owner, and
 * returns its result; all rules live in the core layer.
 */
export function domainRoutes(
  deps: CoreDeps & {
    requireReauth: MiddlewareHandler<AppEnv>;
    attachmentsDir: string;
    maxUploadBytes: number;
  },
) {
  const { requireReauth } = deps;
  const owner = () => core.Ctx.owner(deps);
  const r = new Hono<AppEnv>();

  // ── Views ──────────────────────────────────────────────────────────────
  r.get('/bootstrap', (c) => c.json(core.getBootstrap(owner())));
  r.get('/focus', (c) => c.json(core.getFocus(owner(), today(c))));
  r.get('/search', (c) => c.json(core.quickSearch(owner(), c.req.query('q') ?? '')));
  r.get('/activity', (c) => {
    const ctx = owner();
    const q = c.req.query();
    return c.json(
      core.listActivity(ctx, {
        ticketId: q.ticket ? core.ticketRowByKey(ctx, q.ticket).id : undefined,
        documentId: q.document || undefined,
        projectId: q.project ? core.projectRowByKey(ctx, q.project).id : undefined,
        agentsOnly: q.agentsOnly === '1' || q.agentsOnly === 'true',
        actor: q.actor === 'owner' || q.actor?.startsWith('token:') ? q.actor : undefined,
        cursor: q.cursor,
      }),
    );
  });

  // ── Projects & epics ───────────────────────────────────────────────────
  r.post('/projects', async (c) =>
    c.json(core.createProject(owner(), await parseJson(c, CreateProjectInput)), 201),
  );
  r.patch('/projects/:key', async (c) =>
    c.json(core.updateProject(owner(), c.req.param('key'), await parseJson(c, UpdateProjectInput))),
  );
  r.delete('/projects/:key', requireReauth, async (c) => {
    const { confirmKey } = await parseJson(c, DeleteProjectBody);
    core.deleteProject(owner(), c.req.param('key'), confirmKey);
    return c.body(null, 204);
  });

  /** The board/list payload. Cheap to revalidate: 304 when nothing changed. */
  r.get('/projects/:key/tickets', (c) => {
    const index = core.projectTicketIndex(owner(), c.req.param('key'));
    const etag = `W/"${index.version}"`;
    c.header('ETag', etag);
    c.header('Cache-Control', 'no-cache');
    if (c.req.header('if-none-match') === etag) return c.body(null, 304);
    return c.json(index.list());
  });
  r.post('/projects/:key/tickets', async (c) =>
    c.json(
      core.createTicket(owner(), c.req.param('key'), await parseJson(c, CreateTicketInput)),
      201,
    ),
  );
  r.post('/projects/:key/epics', async (c) =>
    c.json(core.createEpic(owner(), c.req.param('key'), await parseJson(c, CreateEpicInput)), 201),
  );
  r.patch('/epics/:id', async (c) =>
    c.json(core.updateEpic(owner(), c.req.param('id'), await parseJson(c, UpdateEpicInput))),
  );
  r.delete('/epics/:id', (c) => {
    core.deleteEpic(owner(), c.req.param('id'));
    return c.body(null, 204);
  });

  // ── Tickets ────────────────────────────────────────────────────────────
  // Literal paths before ":key" so they aren't read as ticket keys.
  r.post('/tickets/query', async (c) =>
    c.json(core.searchTickets(owner(), await parseJson(c, TicketFilter))),
  );
  r.post('/tickets/bulk', async (c) => {
    core.bulkUpdateTickets(owner(), await parseJson(c, BulkUpdateInput));
    return c.body(null, 204);
  });
  r.get('/tickets/:key', (c) => c.json(core.getTicket(owner(), c.req.param('key'))));
  r.patch('/tickets/:key', async (c) =>
    c.json(core.updateTicket(owner(), c.req.param('key'), await parseJson(c, UpdateTicketInput))),
  );
  r.delete('/tickets/:key', (c) => {
    core.deleteTicket(owner(), c.req.param('key'));
    return c.body(null, 204);
  });
  r.post('/tickets/:key/move', async (c) =>
    c.json(core.moveTicket(owner(), c.req.param('key'), await parseJson(c, MoveTicketInput))),
  );
  r.post('/tickets/:key/restore', (c) => c.json(core.restoreTicket(owner(), c.req.param('key'))));

  // ── Comments, relations, links ─────────────────────────────────────────
  r.post('/tickets/:key/comments', async (c) =>
    c.json(core.addComment(owner(), c.req.param('key'), await parseJson(c, AddCommentInput)), 201),
  );
  r.patch('/comments/:id', async (c) => {
    const { bodyMd } = await parseJson(c, UpdateCommentInput);
    return c.json(core.updateComment(owner(), c.req.param('id'), bodyMd));
  });
  r.delete('/comments/:id', (c) => {
    core.deleteComment(owner(), c.req.param('id'));
    return c.body(null, 204);
  });
  r.post('/tickets/:key/relations', async (c) =>
    c.json(core.addRelation(owner(), c.req.param('key'), await parseJson(c, AddRelationInput))),
  );
  r.delete('/relations/:id', (c) => {
    core.removeRelation(owner(), c.req.param('id'));
    return c.body(null, 204);
  });
  r.post('/tickets/:key/links', async (c) =>
    c.json(core.addLink(owner(), c.req.param('key'), await parseJson(c, AddLinkInput))),
  );
  r.delete('/links/:id', (c) => {
    core.removeLink(owner(), c.req.param('id'));
    return c.body(null, 204);
  });

  // ── Attachments ────────────────────────────────────────────────────────
  /**
   * Raw body upload: the file's bytes, its type in Content-Type, its name in
   * ?filename=. Streams to a temp file; the caller records it.
   */
  async function receive(c: Context<AppEnv>): Promise<core.UploadedFile> {
    // Fail fast (before streaming) if it's declared too big.
    const declared = Number(c.req.header('content-length') ?? 0);
    if (declared > deps.maxUploadBytes)
      throw new HttpError(
        413,
        'too_large',
        `Files can be up to ${Math.round(deps.maxUploadBytes / 1024 / 1024)} MB.`,
      );
    const file = await receiveUpload(c.req.raw.body, deps.attachmentsDir, deps.maxUploadBytes);
    return {
      ...file,
      filename: safeFilename(c.req.query('filename')),
      mime: safeMime(c.req.header('content-type')),
    };
  }

  r.post('/tickets/:key/attachments', async (c) => {
    const ctx = owner();
    core.ticketRowByKey(ctx, c.req.param('key')); // fail fast on a bad key
    const file = await receive(c);
    return c.json(core.addAttachment(ctx, c.req.param('key'), file, deps.attachmentsDir), 201);
  });
  r.delete('/attachments/:id', (c) => {
    core.deleteAttachment(owner(), c.req.param('id'));
    return c.body(null, 204);
  });

  // ── Docs ───────────────────────────────────────────────────────────────
  r.get('/projects/:key/docs', (c) => c.json(core.listDocuments(owner(), c.req.param('key'))));
  r.post('/projects/:key/docs', async (c) =>
    c.json(core.createDoc(owner(), c.req.param('key'), await parseJson(c, CreateDocInput)), 201),
  );
  /** Raw body upload, like ticket attachments. Markdown becomes a doc. */
  r.post('/projects/:key/docs/upload', async (c) => {
    const ctx = owner();
    core.projectRowByKey(ctx, c.req.param('key')); // fail fast on a bad key
    const file = await receive(c);
    return c.json(core.addDocumentFile(ctx, c.req.param('key'), file, deps.attachmentsDir), 201);
  });
  // Literal path before ":id".
  r.get('/docs/search', (c) =>
    c.json(
      core.searchDocuments(owner(), c.req.query('q') ?? '', {
        projectKey: c.req.query('project') || undefined,
        limit: 10,
      }),
    ),
  );
  r.get('/docs/:id', (c) => c.json(core.getDocument(owner(), c.req.param('id'))));
  r.patch('/docs/:id', async (c) =>
    c.json(core.updateDoc(owner(), c.req.param('id'), await parseJson(c, UpdateDocInput))),
  );
  r.delete('/docs/:id', (c) => {
    core.deleteDocument(owner(), c.req.param('id'));
    return c.body(null, 204);
  });
  /** Images pasted or dropped into a doc. */
  r.post('/docs/:id/attachments', async (c) => {
    const ctx = owner();
    core.getDocument(ctx, c.req.param('id')); // fail fast on a bad id
    const file = await receive(c);
    return c.json(core.addDocAttachment(ctx, c.req.param('id'), file, deps.attachmentsDir), 201);
  });

  // ── Trash ──────────────────────────────────────────────────────────────
  r.get('/trash', (c) => c.json(core.listTrash(owner())));
  r.post('/trash/:kind/:id/restore', (c) => {
    const kind = TrashKind.safeParse(c.req.param('kind'));
    if (!kind.success) throw new HttpError(404, 'not_found', 'Not found.');
    core.restoreFromTrash(owner(), { kind: kind.data, id: c.req.param('id') });
    return c.body(null, 204);
  });
  // ── API tokens (agents) ────────────────────────────────────────────────
  r.get('/tokens', (c) => c.json(core.listTokens(owner())));
  // Creating a token hands out access, so it needs a recent sign-in.
  r.post('/tokens', requireReauth, async (c) =>
    c.json(core.createToken(owner(), await parseJson(c, CreateTokenInput)), 201),
  );
  r.delete('/tokens/:id', (c) => c.json(core.revokeToken(owner(), c.req.param('id'))));

  r.delete('/trash', requireReauth, (c) =>
    c.json(core.purgeTrash(owner(), { olderThanRetention: false })),
  );

  return r;
}
