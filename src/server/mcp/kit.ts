import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult, ToolAnnotations } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { CoreError, type Ctx } from '../core/index.ts';
import { HttpError } from '../http/context.ts';
import type { Logger } from '../logger.ts';
import { Names } from './format.ts';

export interface McpDeps {
  attachmentsDir: string;
  maxUploadBytes: number;
  /** For signing download links. */
  secret: string;
  /** Public URL of the Helm install, e.g. https://admin.colbybrown.net/helm */
  baseUrl: string;
  log: Logger;
}

/** What every tool handler gets: who's calling, name lookups, and config. */
export interface Kit {
  ctx: Ctx;
  names: Names;
  deps: McpDeps;
}

export interface ToolOutput {
  /** What the agent reads. */
  text: string;
  /** The same result as JSON, for clients that use structuredContent. */
  data?: unknown;
  /** Extra content blocks (e.g. an image). */
  content?: CallToolResult['content'];
}

type Shape = Record<string, z.ZodType>;

export function createKit(ctx: Ctx, deps: McpDeps): Kit {
  return { ctx, names: new Names(ctx), deps };
}

/** Today's date (UTC) for tools whose `today` argument was left out. */
export const utcToday = () => new Date().toISOString().slice(0, 10);

/**
 * Registers a tool. Handlers return text (+ optional data); errors from the
 * core become tool errors whose message and hints tell the agent what to
 * do instead, rather than protocol failures.
 */
export function tool<S extends Shape>(
  server: McpServer,
  kit: Kit,
  name: string,
  config: {
    title: string;
    description: string;
    input: S;
    annotations?: ToolAnnotations;
  },
  run: (args: z.infer<z.ZodObject<S>>) => ToolOutput | Promise<ToolOutput>,
) {
  server.registerTool(
    name,
    {
      title: config.title,
      description: config.description,
      inputSchema: config.input,
      annotations: { title: config.title, openWorldHint: false, ...config.annotations },
    },
    (async (args: z.infer<z.ZodObject<S>>): Promise<CallToolResult> => {
      try {
        const out = await run(args);
        const data =
          out.data === undefined
            ? undefined
            : Array.isArray(out.data)
              ? { items: out.data }
              : (out.data as Record<string, unknown>);
        return {
          content: [{ type: 'text', text: out.text }, ...(out.content ?? [])],
          ...(data ? { structuredContent: data } : {}),
        };
      } catch (err) {
        return { isError: true, content: [{ type: 'text', text: errorText(err, kit, name) }] };
      }
    }) as never,
  );
}

function errorText(err: unknown, kit: Kit, toolName: string): string {
  if (err instanceof CoreError) return [err.message, ...err.hints].join('\n');
  if (err instanceof HttpError) return err.message;
  kit.deps.log.error({ err, tool: toolName }, 'MCP tool failed');
  return 'Something went wrong on the Helm server. The error has been logged.';
}

// ── Shared parameter schemas ───────────────────────────────────────────────

export const p = {
  ticketKey: z.string().describe('Ticket key, like "WEB-42"'),
  projectKey: z.string().describe('Project key, like "WEB"'),
  epic: z.string().describe('Epic id, or its exact title (case-insensitive)'),
  today: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional()
    .describe('Your local date (YYYY-MM-DD), for due/overdue; defaults to UTC today'),
  markdown: (what: string) => z.string().max(200_000).describe(`${what} (Markdown)`),
};
