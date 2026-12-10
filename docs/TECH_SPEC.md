# Helm — Technical Specification

**Status:** v0.2 (Phases 0–3 complete) · **Last updated:** 2026-12-09 · **Companion to:** [PRD.md](./PRD.md)
**License:** MIT · **Repo:** GitHub (CI on Actions, images on GHCR)

---

## 1. Architectural Philosophy

Helm is a single-user, self-hosted app. Every architectural choice is measured against one question: **does this make it faster, more reliable, or easier to run for one person on one VPS?** If not, we don't add it.

**What we chose:**

- **One process, one container, one data folder.** The UI, REST API, MCP server, auth, and background jobs all run in the same Node process.
- **SQLite** is the database. It runs embedded in the process with no network hop, a backup is a file copy, and it is far faster than needed for one user.
- **One language (TypeScript) end to end.** Validation schemas and types are shared by the UI, the API, and the MCP tools.
- **One service layer.** The UI's API and the MCP tools are thin adapters over the same core functions, so behavior, validation, and audit logging can't drift apart.

**What we deliberately avoided, and why:**

| Not using                                | Why not                                                                                                                       |
| ---------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| Postgres / MySQL                         | A separate server to run, tune, and back up. SQLite handles this workload with orders of magnitude of headroom.               |
| Redis, queues, workers                   | Nothing needs them. Background jobs are in-process timers.                                                                    |
| Microservices / separate auth gateway    | Helm's built-in auth also serves Caddy's `forward_auth` (§7.5).                                                               |
| Next.js / SSR                            | The app is behind a login, so there's no SEO to gain. A static SPA is simpler, caches better, and handles a base path easily. |
| GraphQL / tRPC                           | Plain JSON over HTTP with shared Zod schemas gives typed calls without a framework.                                           |
| Local-first sync engine (Linear-style)   | Huge complexity. We get ~90% of the snappiness from client caching + optimistic updates (§6.3).                               |
| WebSockets                               | Live updates (v1.1) use Server-Sent Events: one-directional, works through Caddy unchanged, reconnects automatically.         |
| Kubernetes, separate object storage (S3) | Attachments are files on disk.                                                                                                |

**Scaling ceiling (on purpose):** one human plus a handful of agents, up to ~100k tickets. That is far beyond realistic personal use, and SQLite in WAL mode handles thousands of writes per second.

---

## 2. System Overview

```
                 Internet
                    │ HTTPS
          ┌─────────▼──────────┐
          │  Caddy (existing)  │  TLS, HSTS, compression
          └─────────┬──────────┘
                    │ http://127.0.0.1:3100  (path prefix preserved)
┌───────────────────▼─────────────────────────────────────────────┐
│ Helm container (Node 24 LTS, single process)                     │
│                                                                  │
│  Hono HTTP router  (mounted at HELM_BASE_PATH, e.g. /helm)       │
│  ├── /            static SPA (index.html + hashed assets)        │
│  ├── /api/*       JSON API for the UI      ── session cookie     │
│  ├── /mcp         MCP Streamable HTTP      ── Bearer token       │
│  ├── /auth/*      login, passkeys, TOTP, forward_auth verify     │
│  ├── /files/*     attachment downloads     ── session or signed URL │
│  └── /events      SSE stream (v1.1)        ── session cookie     │
│                          │                                       │
│                ┌─────────▼─────────┐                             │
│                │   Core services   │  validation · transactions  │
│                │ (projects, epics, │  activity log · events      │
│                │  tickets, ...)    │                             │
│                └─────────┬─────────┘                             │
│        ┌─────────────────┼──────────────────┐                    │
│   SQLite (WAL)     Attachment store    In-process jobs           │
│   helm.db          /data/attachments   (trash purge, claim       │
│                                         expiry, backups)         │
└──────────────────────────────────────────────────────────────────┘
                    │ volume
              ./data  (the only stateful thing)
```

---

## 3. Tech Stack

| Concern          | Choice                                                            | Notes                                                                                                                                                                                |
| ---------------- | ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Runtime          | **Node.js 24 LTS**                                                | Boring and reliable. The server runs `.ts` files directly via Node's built-in type stripping, so there's **no server build step** (erasable TS syntax only, explicit `.ts` imports). |
| HTTP             | **Hono 4** (`@hono/node-server`)                                  | Tiny, fast, good middleware, first-class Zod validation. (Hono 5 shipped 2026-12-08; revisit once it has settled.)                                                                   |
| Database         | **SQLite** via **better-sqlite3**                                 | Synchronous API = simple transactions, very fast. WAL mode.                                                                                                                          |
| ORM / migrations | **Drizzle ORM** + drizzle-kit                                     | Thin and SQL-shaped, with typed schemas. Migrations are generated SQL files applied on boot.                                                                                         |
| Validation       | **Zod**                                                           | One schema per input, shared by API, MCP tool definitions, and UI forms.                                                                                                             |
| MCP              | **@modelcontextprotocol/sdk** (official TS SDK)                   | Streamable HTTP transport, stateless mode.                                                                                                                                           |
| Passkeys         | **@simplewebauthn/server** + **/browser**                         | The de facto WebAuthn library.                                                                                                                                                       |
| Passwords        | **@node-rs/argon2** (Argon2id)                                    | Prebuilt native binaries, no compiler needed.                                                                                                                                        |
| TOTP             | **otpauth**                                                       | RFC 6238.                                                                                                                                                                            |
| Logging          | **pino**                                                          | JSON logs to stdout; Docker captures them.                                                                                                                                           |
| Frontend         | **React 19 + Vite**                                               | SPA, code-split.                                                                                                                                                                     |
| Routing          | **TanStack Router**                                               | Type-safe routes, search-param state (filters in URL), built-in preloading.                                                                                                          |
| Server state     | **TanStack Query**                                                | Cache, optimistic mutations, focus refetch.                                                                                                                                          |
| Styling          | **Tailwind CSS v4** + CSS variables for theme tokens              | Dark-first tokens with a light override (see §6.7).                                                                                                                                  |
| Fonts            | **IBM Plex Sans** (variable) + **IBM Plex Mono** (code only)      | Self-hosted via Fontsource, as the CSP forbids third-party fonts.                                                                                                                    |
| Icons            | **lucide-react**                                                  | Tree-shaken.                                                                                                                                                                         |
| UI primitives    | **shadcn/ui** (Radix + `cn`), copied into `src/web/components/ui` | We own the source. shadcn's theme variables are mapped onto Helm tokens in `styles.css`, and controls are tightened to 32px. `dark:` follows `data-theme`, not the OS.               |
| Command palette  | **cmdk**                                                          |                                                                                                                                                                                      |
| Drag & drop      | **dnd-kit**                                                       | Board columns + list reordering.                                                                                                                                                     |
| Editor           | **Tiptap v3** + `@tiptap/markdown`                                | Block-style editing with Markdown in and out (see §6.5 risk note).                                                                                                                   |
| Ordering         | **fractional-indexing**                                           | Reorder by writing one row.                                                                                                                                                          |
| IDs              | **UUIDv7** (internal) + human ticket keys                         | Time-sortable, so they index well.                                                                                                                                                   |
| Tests            | **Vitest** (unit/integration), **Playwright** (a few E2E)         |                                                                                                                                                                                      |
| Package manager  | **pnpm 10**                                                       | `minimumReleaseAge: 14 days` blocks freshly published (possibly compromised) versions.                                                                                               |
| Packaging        | Multi-stage **Dockerfile**, `docker-compose.yml`                  | Published image: `ghcr.io/colbyb2/helm` (multi-arch amd64/arm64, on version tags).                                                                                                   |

Exact versions are pinned in `pnpm-lock.yaml`. **Convention:** `dependencies` holds only server runtime packages; everything bundled into the web UI is a `devDependency`, which keeps the production image lean.

---

## 4. Repository Layout

A single package rather than a monorepo: fewer config files, one `package.json`, one lockfile.

```
helm/
├── src/
│   ├── shared/              # Imported by both server and web
│   │   ├── schemas/         # Zod: ticket, project, epic, comment, filters...
│   │   ├── types.ts         # Inferred types
│   │   └── constants.ts     # statuses, priorities, relation types
│   ├── server/
│   │   ├── index.ts         # boot: config → migrate → jobs → listen
│   │   ├── config.ts        # env parsing (Zod)
│   │   ├── db/
│   │   │   ├── schema.ts    # Drizzle tables
│   │   │   ├── client.ts    # better-sqlite3 + pragmas
│   │   │   └── migrations/  # generated SQL
│   │   ├── core/            # ★ The service layer, the heart of the app
│   │   │   ├── context.ts   # Actor, tx helpers
│   │   │   ├── projects.ts
│   │   │   ├── epics.ts
│   │   │   ├── tickets.ts
│   │   │   ├── comments.ts
│   │   │   ├── attachments.ts
│   │   │   ├── relations.ts
│   │   │   ├── work.ts      # start/progress/complete/release
│   │   │   ├── search.ts    # FTS5
│   │   │   ├── activity.ts
│   │   │   └── events.ts    # in-process event emitter
│   │   ├── http/
│   │   │   ├── app.ts       # Hono app, base-path mount, middleware
│   │   │   ├── api/         # REST routes → core
│   │   │   ├── auth/        # login, passkeys, TOTP, sessions, verify
│   │   │   ├── files.ts
│   │   │   ├── events.ts    # SSE (v1.1)
│   │   │   └── static.ts    # SPA + index.html injection
│   │   ├── mcp/
│   │   │   ├── server.ts    # McpServer + transport
│   │   │   └── tools/       # one file per tool group → core
│   │   ├── jobs.ts          # interval jobs
│   │   └── cli.ts           # `helm setup`, `helm reset-auth`, `helm backup`
│   └── web/
│       ├── main.tsx
│       ├── routes/          # TanStack Router file routes
│       ├── components/      # ui/ (primitives), ticket/, board/, list/, editor/
│       ├── lib/             # api client, query keys, shortcuts, theme
│       └── styles.css
├── tests/
├── Dockerfile
├── docker-compose.yml
├── Caddyfile.example
└── docs/
```

---

## 5. Data Model (SQLite)

All timestamps are integer milliseconds (UTC). All `id`s are UUIDv7 text. Soft-deletable tables carry `deleted_at`.

```sql
-- ── Auth ─────────────────────────────────────────────
owner            (id, password_hash, totp_secret_enc, totp_last_step, created_at)  -- exactly one row
passkeys         (id, credential_id UNIQUE, public_key, counter, transports, name,
                  created_at, last_used_at)
recovery_codes   (id, code_hash, used_at)
sessions         (id_hash PRIMARY KEY, user_agent, ip, created_at, last_seen_at,
                  expires_at, reauth_at)
api_tokens       (id, name, token_hash UNIQUE, prefix, scope, project_ids JSON NULL,
                  expires_at NULL, last_used_at, last_used_ip, created_at, revoked_at)

-- ── Domain ───────────────────────────────────────────
projects         (id, key UNIQUE, name, description_md, icon, color, next_ticket_number, sort_key,
                  archived_at, created_at, updated_at)
epics            (id, project_id → projects, title, description_md, color,
                  state CHECK IN ('active','completed','archived'), sort_key,
                  created_at, updated_at)
tickets          (id, project_id, number, key UNIQUE,            -- key = 'WEB-42'
                  epic_id NULL, title, description_md,
                  status CHECK IN ('backlog','todo','in_progress','in_review','done','canceled'),
                  priority INTEGER (0..4),
                  due_date TEXT NULL,                             -- 'YYYY-MM-DD', no timezone games
                  sort_key TEXT,                                  -- fractional index within status
                  claimed_by_token_id NULL, claimed_at NULL,
                  started_at, completed_at, created_at, updated_at,
                  created_by, deleted_at,
                  UNIQUE(project_id, number))
ticket_aliases   (old_key PRIMARY KEY, ticket_id)                 -- after cross-project moves
ticket_relations (id, from_ticket_id, to_ticket_id,
                  type CHECK IN ('blocks','relates','duplicate'), created_at, created_by)
ticket_links     (id, ticket_id, url, title, kind ('github_pr','github_commit','url'),
                  created_at, created_by)
comments         (id, ticket_id, body_md, kind CHECK IN ('comment','progress','completion'),
                  author, created_at, updated_at, deleted_at)
documents        (id, project_id, kind CHECK IN ('doc','file'), title, body_md,
                  version, pinned_at NULL, created_at, created_by,
                  updated_at, updated_by, deleted_at)             -- v1.1 Project Docs
attachments      (id, ticket_id NULL, document_id NULL, comment_id NULL, filename,
                  mime, size, sha256, storage_path, created_at, created_by,
                  deleted_at)                  -- exactly one of ticket_id / document_id
activity         (id, ticket_id NULL, document_id NULL, project_id, epic_id NULL,
                  actor, action, changes JSON, created_at)        -- append-only

-- ── Search ───────────────────────────────────────────
tickets_fts      FTS5(key, title, description_md, comments_text,
                      content='', tokenize='porter unicode61')    -- kept in sync by core
documents_fts    FTS5(document_id UNINDEXED, project_id UNINDEXED, title, body)
```

**Notes**

- **Actor encoding:** `actor` / `author` / `created_by` are strings: `owner` or `token:<token_id>`. The UI resolves token IDs to names, and revoked tokens keep their name for history.
- **`blocked by`** is not stored. It's the inverse view of `blocks`.
- **Ticket numbering:** inside the create transaction, `UPDATE projects SET next_ticket_number = next_ticket_number + 1 … RETURNING`. Numbers are never reused.
- **Cross-project move:** assign a new number in the target project, write the old key to `ticket_aliases`, and log activity. Lookups by key check `tickets.key`, then `ticket_aliases`.
- **Epic progress** is computed with a `COUNT … GROUP BY status` query. It's cheap at this scale, so no denormalization.
- **FTS** is maintained explicitly by the core ticket/comment functions (not triggers) so the logic is visible and testable.
- **Pragmas on open:** `journal_mode=WAL`, `synchronous=NORMAL`, `foreign_keys=ON`, `busy_timeout=5000`, `cache_size=-20000`.

---

## 6. Frontend Architecture

### 6.1 Serving under a base path

The same Docker image must work at `/`, `/helm`, or any other path, so the base path is **runtime config, not build config**:

- Vite builds with `base: './'`, so all asset URLs are relative.
- At startup the server reads `index.html` once and injects `<base href="/helm/">` plus `window.__HELM__ = { basePath, version }`.
- TanStack Router uses `basepath` from that config, and the API client prefixes it.
- The PWA manifest (`<base>/manifest.webmanifest`) is generated per request with the right `id`, `start_url` and `scope`. Icons: 192, 512 and a maskable 512, plus a 180 px `apple-touch-icon`, rendered from the logo by `scripts/generate-icons.ts`. There's no service worker, since offline use isn't a goal. `theme-color` follows the app theme, and installed-app content respects the safe-area insets.

### 6.2 Data loading strategy (what makes it feel instant)

Single-user data is small, so we load generously and filter locally:

| Data                                                                                   | Loaded                                          | Size estimate                               |
| -------------------------------------------------------------------------------------- | ----------------------------------------------- | ------------------------------------------- |
| Bootstrap: projects, epics, API-token names, settings                                  | Once on app load (`GET /api/bootstrap`)         | ~10 KB                                      |
| Ticket index for a project: every non-deleted ticket's _list fields_ (no descriptions) | On first visit to the project, then cached      | 1,000 tickets ≈ 150 KB raw / ~25 KB gzipped |
| Focus view                                                                             | `GET /api/focus`                                | small                                       |
| Full ticket (description, comments, activity, attachments)                             | On open; **prefetched on hover/keyboard focus** | per ticket                                  |

- **Filtering, grouping, sorting** on Board and List run **client-side** over the cached index, so switching filters or views is instant with no network request.
- Full-text search (Cmd+K, `/`) goes to the server (FTS5), debounced to 120ms, and returns the top 20 results.
- Index payloads include an ETag, so revalidation is usually a `304`.

### 6.3 Mutations

- Every mutation uses **TanStack Query optimistic updates**: patch the cache, send the request, and roll back with a toast on failure.
- **Undo** (`⌘Z` / toast button) sends the inverse mutation. It is not a server-side transaction log.
- Reordering uses fractional keys generated on the client, so a drag sends a single `PATCH { status, sort_key }`.
- **Freshness before live updates (v1):** refetch the active project index and Focus on window focus and every 30s while visible. **v1.1** adds an SSE `/events` stream that pushes `{type, ticketKey, projectId}` invalidation hints, and the client refetches the affected query. That's simple, with no complex merge logic.

### 6.3.1 Implementation notes (Phase 3)

- **One command registry** (`src/web/lib/commands.tsx`) feeds the ⌘K palette, the shortcut handler and the `?` sheet. Pickers (status, priority, epic, due, move) are one component used in popovers, the bulk-edit bar and the palette; number keys pick an option.
- **UI state** that isn't server data (palette, selection, J/K order, last undo) lives in a tiny `useSyncExternalStore` store, so commands outside React can read and change it.
- **Ordering:** a menu status change or a multi-line paste computes fractional keys on the client when the project's ticket list is cached, so the optimistic position matches the server's. Otherwise the server picks.
- **Filters** are short URL params (`?status=todo,in_progress&priority=4&q=…`), applied client-side to the cached index.
- **Done in Phase 5:** ticket-reference chips, list virtualization over 300 rows, and code-block syntax highlighting (see §6.5).

### 6.4 Performance budget

- Initial JS ≤ **200 KB gzipped**. The editor (Tiptap), dnd-kit, and the settings pages are lazy-loaded chunks. Measured (Phase 5): **~176 KB JS + 12 KB CSS** on first load. The editor chunk (~189 KB, including syntax highlighting and the `/` and `@` menus) loads the first time a ticket opens, and is prefetched on hover.
- Hashed assets served with `Cache-Control: immutable, max-age=1y`. `index.html` is `no-cache`.
- Lists over 300 rows are virtualized (`@tanstack/react-virtual`). Rows have a fixed height, and group headers stop being sticky in that mode. J/K scrolls the focused row into view.
- Animations stick to transform/opacity only.

### 6.5 Editor (Markdown round-trip)

- Tiptap v3 with StarterKit, task lists, tables, code blocks (lowlight with a curated set of 13 grammars), links and images. One shared module (`components/editor/extensions.tsx`) defines the schema, used by both the editor and the round-trip test.
- **Ticket references:** a plain `WEB-42` in text renders as a chip showing the ticket's status, through a ProseMirror _decoration_, not a node. The Markdown keeps the plain key, so round-trips are unaffected and agents read and write keys naturally. Only keys of existing projects become chips (so `UTF-8` stays text). Click a chip to open the ticket (⌘/Ctrl-click while editing). Typing `@` searches tickets and inserts the key.
- **`/` menu:** text, headings, lists, to-do list, code block, quote, table, divider, and image or file upload.
- **Markdown is the stored format.** The editor parses Markdown on load and serializes it on save (debounced autosave, ~800ms).
- **Risk:** Markdown round-trips can subtly rewrite content (list markers, escaping). **Spike result (Phase 0): resolved.** `tests/editor/markdown-roundtrip.test.ts` covers paragraphs and inline marks, headings, nested and ordered lists, task lists, links, code blocks, quotes, images, tables, rules, and a realistic agent progress comment. Every case is a fixed point after one save and preserves content. The only change is cosmetic column padding in tables. Milkdown is no longer needed as a fallback.

### 6.6 Keyboard & command system

- One central **command registry**: `{ id, title, shortcut, when(context), run(context) }`. The Cmd+K palette, keyboard shortcuts, context menus, and the `?` help sheet all read from it, so a single definition shows up everywhere.
- Shortcuts are ignored while typing in inputs or the editor (except `Esc` and `⌘`-combos).

### 6.7 Theming & visual identity

- **Direction:** a nautical instrument panel. Cool harbor-graphite surfaces, with **brass** as the only warm color, reserved for "where you are" (the active nav marker, focus rings) and primary actions. Status colors are muted so the brass stays meaningful.
- **Tokens** (`src/web/styles.css`): `ink` (background) → `hull` (panels) → `deck` (raised) surfaces, `rigging` borders, `chart` / `fog` / `mist` text tiers, `brass` accent, plus status tokens. `[data-theme="dark"]` is the default and light swaps the same tokens.
- Dense type scale: 14px base and 13px secondary, with tabular numerals everywhere so ticket keys and dates align.
- Tailwind v4 reads the tokens via `@theme inline`. No hardcoded colors in components.
- Runtime config is injected as an inert `<script type="application/json">`, so the strict `script-src 'self'` CSP needs no exceptions.

---

## 7. Authentication

### 7.1 First run

1. If no `owner` row exists, Helm logs a one-time setup URL: `https://…/helm/setup#t=<random>` (valid 1 hour, regenerated on each restart until setup completes). The token is in the URL **fragment**, so it never reaches proxies or access logs. Only its hash is stored, in `<data>/setup-token.json`, so `helm setup` (CLI) can issue one too.
2. Setup: choose a password → enroll TOTP (QR code) → _optionally_ register a passkey → recovery codes are shown once.
3. The setup routes are then permanently disabled.

### 7.2 Login

- **Passkey:** a "Sign in with passkey" button using discoverable credentials (no username), so the browser lists the owner's passkeys. Verified with `@simplewebauthn/server`; the RP ID is derived from `HELM_PUBLIC_URL` (e.g. `admin.colbybrown.net`). Challenges travel in a short-lived HMAC-signed, `SameSite=Strict` cookie bound to their purpose (login / register / reauth), so there's no server-side challenge store. _(Autofill-style "conditional UI" is deferred: it needs a username field, which a single-user app doesn't have.)_
- **Password + TOTP:** an Argon2id verify, then a 6-digit code (±1 step window, replay of the last used step rejected).
- **Recovery code** replaces TOTP or a passkey, is consumed on use, and the UI nudges you to generate new codes.
- **Rate limiting:** in-memory per-IP limiter with exponential backoff (5 failures → 1 min, doubling, capped at 1 hour).

### 7.3 Sessions

- 256-bit random session ID. Only its SHA-256 is stored.
- Cookie: `helm_session`, `HttpOnly; Secure; SameSite=Lax; Path=<HELM_COOKIE_PATH>`, with no `Domain` attribute (host-only).
  - `HELM_COOKIE_PATH` defaults to the base path (`/helm`). Colby sets it to `/` so the login covers sibling apps.
- **Sliding 30-day expiry:** `last_seen_at`/`expires_at` are updated at most once per hour per session, so we don't write on every request.
- **Step-up:** sensitive routes require `reauth_at` within the last 10 minutes and otherwise return `403 {error: "reauth_required"}`. The UI's `useReauth()` wrapper catches that, shows a passkey or password + code prompt, and retries the action.
- **CSRF:** `SameSite=Lax`, plus every non-GET `/api` request must carry a same-origin `Origin` header. No tokens to manage.

### 7.4 API tokens (agents)

- Format: `helm_` + 32 random bytes, base62. Only the SHA-256 is stored (high-entropy tokens don't need Argon2). The first 8 characters are kept as a display `prefix`.
- Checked on `/mcp` (and `/files/*` when using signed URLs). `last_used_at` is written at most once a minute.
- Scope enforcement happens in the core layer: each core function declares the scope it needs (`read`/`write`/`delete`) and checks the token's project restriction.
- In-memory token-bucket rate limit per token (default 600 requests/min, configurable).

### 7.5 `forward_auth` for sibling apps

`GET <base>/auth/verify`:

- Valid session → `200` with header `X-Helm-User: owner`.
- Otherwise → `302` to `<base>/auth/login?next=<original URL from X-Forwarded-Uri>`. The `next` must be same-host to prevent open redirects.

```caddyfile
admin.colbybrown.net {
	encode zstd gzip

	# Helm itself: it handles its own auth (UI sessions + MCP bearer tokens)
	handle /helm* {
		reverse_proxy 127.0.0.1:3100
	}

	# Any future admin app: protected by Helm's login
	handle /otherapp* {
		forward_auth 127.0.0.1:3100 {
			uri /helm/auth/verify
			copy_headers X-Helm-User
		}
		reverse_proxy 127.0.0.1:4000
	}
}
```

The path prefix is **not stripped**. Helm knows its base path, which keeps redirects and cookies correct.

### 7.6 Optional: trusted-header mode (for other self-hosters)

`HELM_AUTH_MODE=proxy` + `HELM_TRUSTED_PROXY_HEADER=Remote-User` lets people who already run Authelia/Authentik skip Helm's login. Only honored when the request comes from `HELM_TRUSTED_PROXIES`. It's about 30 lines and makes the open-source story better, but it's a v1.1 item, not v1.

---

## 8. Core Service Layer

Every operation follows the same shape:

```ts
// src/server/core/tickets.ts
export function updateTicket(ctx: Ctx, key: string, input: UpdateTicketInput): Ticket {
  ctx.require('write');                                  // scope check
  return ctx.tx(() => {                                  // one SQLite transaction
    const before = getByKeyOrAlias(ctx, key);            // throws NotFound with suggestions
    ctx.requireProject(before.projectId);                // token project restriction
    const after = applyChanges(before, input);           // pure: computes started_at/completed_at, etc.
    db.update(tickets).set(after)...;
    fts.upsertTicket(after);
    activity.record(ctx, before, after);                 // field-level diff, actor attached
    ctx.afterCommit(() => events.emit('ticket.updated', after));
    return after;
  });
}
```

- **`Ctx`** carries the actor (`owner` | token), scopes, project restriction, and request ID.
- **Errors** are typed (`NotFound`, `Validation`, `Conflict`, `Forbidden`) with human/agent-friendly messages and `hints[]`. HTTP and MCP adapters map them to status codes or MCP tool errors.
- **No business logic in adapters.** HTTP routes and MCP tools only: parse → call core → shape the response.
- Because better-sqlite3 is synchronous and Node is single-threaded, each transaction runs atomically with no lock contention or race conditions on ticket numbers.

---

## 9. MCP Server

- Built on `McpServer` from the official SDK with `StreamableHTTPServerTransport` in **stateless mode** (`sessionIdGenerator: undefined`). Each POST is self-contained, so there's no session store and restarts are harmless.
- Mounted at `<base>/mcp`. Auth middleware resolves the Bearer token into a `Ctx` before the transport runs.
- Tools are registered from the same Zod schemas in `src/shared/schemas` (the SDK accepts Zod directly), so the UI and agents validate identically.
- **Tool output format:** a short human-readable text summary plus `structuredContent` (JSON) for clients that use it. Lists default to 25 items with cursor pagination. `detail: "full"` opts into descriptions/comments.
- **Attachments:**
  - `upload_attachment`: base64 content (≤ 10 MB over MCP), or a `url` that Helm fetches server-side (≤ 50 MB). Fetching is HTTPS-only and blocks private/loopback IPs to prevent SSRF.
  - `get_attachment`: text ≤ 256 KB is returned inline, images ≤ 5 MB as MCP image content, and anything else as metadata plus a **signed download URL** (HMAC of `attachment_id + expiry`, valid 15 minutes) so agents without cookies can fetch it.
- **Docs (v1.1):** `list_docs` (optional full-text query), `get_doc`, `create_doc`, `update_doc` (with `expectedVersion` for optimistic concurrency), `edit_doc` (exact text replacement that must match once), `upload_file`, `delete_doc`, `restore_doc`, plus the `helm://doc/{id}` resource. `get_project` lists pinned docs and up to 20 recent ones. See [PROJECT_DOCS.md](./PROJECT_DOCS.md).
- **Claims:** `start_work` sets `claimed_by_token_id`. A job every 15 minutes releases claims where neither the ticket nor its comments have been touched by the claiming token for 24 hours, and logs it to activity.
- **Client config** (shown in Settings → API Tokens after creating one, with copy buttons per client):
  ```bash
  claude mcp add --transport http helm https://admin.colbybrown.net/helm/mcp \
    --header "Authorization: Bearer helm_xxxxxxxx"
  ```
  ```json
  {
    "mcpServers": {
      "helm": {
        "type": "http",
        "url": "https://admin.colbybrown.net/helm/mcp",
        "headers": { "Authorization": "Bearer helm_xxxxxxxx" }
      }
    }
  }
  ```

### 9.1 Implementation notes (Phase 4)

- **Per-request server.** Each POST builds a fresh `McpServer` bound to the caller's `Ctx` and answers with plain JSON (`enableJsonResponse`), using the SDK's web-standard transport mounted directly in Hono. `GET`/`DELETE /mcp` return 405, since there are no sessions or server-initiated streams.
- **Auth and limits.** Bad or missing tokens get `401` with `WWW-Authenticate: Bearer`. Each token has an in-memory token bucket (`HELM_TOKEN_RATE_LIMIT`/min), and going over it returns `429` with `Retry-After`. `last_used_at`/`last_used_ip` are written at most once a minute, or whenever the IP changes.
- **31 tools**, with camelCase parameters matching the shared schemas:
  - **Read:** `list_projects`, `get_project`, `search_tickets`, `get_ticket`, `get_focus`, `summarize`, `list_epics`, `list_comments`.
  - **Projects and epics:** `create_project`, `update_project`, `archive_project`, `create_epic`, `update_epic`.
  - **Tickets:** `create_ticket`, `create_tickets` (≤ 50 in one call, all or nothing, kept in the given order), `update_ticket`, `move_ticket`, `delete_ticket`, `restore_ticket`.
  - **Relations, links and comments:** `add_relation`, `remove_relation` (by the other ticket's key), `add_link`, `remove_link` (by URL or id), `add_comment`, `update_comment`.
  - **Work loop:** `start_work`, `post_progress`, `complete_work`, `release_work`.
  - **Attachments:** `list_attachments`, `upload_attachment`, `get_attachment`.

  Also a `helm://ticket/{key}` resource, a `work_on_ticket` prompt, and server `instructions` that explain keys, statuses and the work loop.

- **Results:** compact Markdown text (ticket lines like `WEB-12 · In Progress · High · "Title" · epic "Auth" · claimed by Claude Code`), plus the same data as `structuredContent`. Core errors become tool errors (`isError`) whose text is the message plus its hints, so agents can correct themselves.
- **Epics by name.** Anywhere an epic is accepted, its exact title (case-insensitive) works as well as its id.
- **Owner-only actions:** managing tokens, permanently deleting projects, and emptying the trash (`ctx.requireOwner`). No token can do these, whatever its scope.
- **Claims:**
  - `start_work` is idempotent for the agent that holds the claim.
  - Closing a ticket (Done or Canceled) clears any claim.
  - Revoking a token releases its claims.
  - The 15-minute expiry job compares `claimed_at` with the claiming token's latest activity on that ticket.
  - A released claim keeps the ticket's status. A release by the agent moves the ticket to Todo by default.
- **URL uploads:**
  - HTTPS only, with at most 3 redirects and a 30 s timeout.
  - Every resolved address is checked at connect time through a custom DNS `lookup`. IP-literal hosts are checked directly. Loopback, private, link-local, CGNAT, documentation and multicast ranges (v4, v6 and v4-mapped) are refused.
  - Bodies stream through the same size-capped upload path as the UI.
- **Signed links:** `GET /files/:id?exp=&sig=`, where `sig` is an HMAC of the id and expiry. They're valid for 15 minutes and are accepted in place of a session. A bad or expired signature gets `403`.
- **Verified end to end:** a real Claude Code session was given only Helm's tools and a vague request. It planned an epic into 6 chained tickets, claimed the unblocked one, posted progress, attached its deliverable and completed the ticket to In Review. Every write was attributed to the token.

---

## 10. HTTP API (UI-facing)

JSON over HTTP, session-authenticated, under `<base>/api`. It's internal to the UI (not a public, versioned API), but stable enough to be useful.

```
GET    /api/bootstrap                      # projects (incl. archived), epics, actor names
GET    /api/focus?today=YYYY-MM-DD         # client sends its local date for due/overdue
GET    /api/search?q=                      # Cmd+K: exact key first, then FTS
GET    /api/projects/:key/tickets          # board/list index, weak ETag → 304
POST   /api/projects        PATCH /api/projects/:key       DELETE /api/projects/:key (step-up, confirmKey)
POST   /api/projects/:key/epics            PATCH|DELETE /api/epics/:id
POST   /api/projects/:key/tickets          GET|PATCH|DELETE /api/tickets/:key
POST   /api/tickets/query                  # TicketFilter body (cross-project list view)
POST   /api/tickets/bulk                   # bulk status/priority/epic, all-or-nothing
POST   /api/tickets/:key/move              # cross-project; old key stays as an alias
POST   /api/tickets/:key/restore
POST   /api/tickets/:key/comments          PATCH|DELETE /api/comments/:id
POST   /api/tickets/:key/attachments?filename=   # raw body (not multipart), streamed to disk
DELETE /api/attachments/:id
POST   /api/tickets/:key/relations         DELETE /api/relations/:id
POST   /api/tickets/:key/links             DELETE /api/links/:id
GET    /api/projects/:key/docs             POST /api/projects/:key/docs
POST   /api/projects/:key/docs/upload?filename=  # .md becomes a doc, anything else a file
GET    /api/docs/search?q=&project=        GET|PATCH|DELETE /api/docs/:id  # PATCH baseVersion → 409 {current}
POST   /api/docs/:id/attachments?filename=        # images pasted into a doc
GET    /api/activity?ticket=&project=&document=&agentsOnly=&actor=&cursor=
GET    /api/trash         POST /api/trash/:kind/:id/restore     DELETE /api/trash (step-up)
/api/security (passkeys, sessions, recovery codes, password)
GET    /api/tokens        POST /api/tokens (step-up)        DELETE /api/tokens/:id   # revoke
```

Core errors map to HTTP as `not_found` 404, `validation` 400, `conflict` 409 and `forbidden` 403, with the body `{ error, message, hints[] }` (plus extra fields some errors carry, e.g. a doc conflict's `current`). Domain events are emitted only after the outer transaction commits; nothing listens yet, and SSE in v1.1 will subscribe to them.

---

## 11. Attachments & Files

- Layout: `/data/attachments/ab/cd/<uuid>` (sharded by ID prefix). The original filename lives in the DB only.
- Uploads send the file's raw bytes (`Content-Type` = its type, name in `?filename=`), so no multipart parser is needed. They stream to `<attachments>/.tmp/`, computing SHA-256 and size on the way; the size cap applies to bytes actually received. The file is renamed into place inside the transaction that records it; if recording fails, the file is removed.
- A daily sweep (after the trash purge) forgets attachments deleted over 30 days ago and deletes files no row points at (purged tickets, deleted projects, interrupted uploads). Files younger than a day are skipped, so in-flight uploads are safe.
- Serving: `GET <base>/files/:id` with a session cookie, or `?sig=&exp=` for signed agent URLs.
  - Only PNG/JPEG/GIF/WebP and PDF are served `inline` with their type; everything else (SVG and HTML included) is served as `application/octet-stream` with `Content-Disposition: attachment` and `X-Content-Type-Options: nosniff`.
  - Supports `Range` for large files and PDFs.
  - PDFs may be framed by Helm's own pages (the Docs viewer): they get `X-Frame-Options: SAMEORIGIN` and `frame-ancestors 'self'`. Every other response keeps `DENY` / `'none'`.
- Attachments belong to a ticket or (since v1.1) a document. A File-kind doc's stored file is its oldest attachment.
- Images pasted into the editor upload immediately and are referenced in Markdown as `![name](attachment:<id>)`. The UI rewrites these to real URLs, and agents see stable references.
- Deleting an attachment soft-deletes the row. The purge job removes the file after 30 days.

---

## 12. Background Jobs

In-process `setInterval`s, all idempotent and safe to run at startup:

| Job             | Interval                    | Purpose                                                                      |
| --------------- | --------------------------- | ---------------------------------------------------------------------------- |
| Trash purge     | 24h                         | Hard-delete rows where `deleted_at` > 30 days, then sweep unreferenced files |
| Claim expiry    | 15m                         | Release stale agent claims                                                   |
| Session cleanup | 24h                         | Delete expired sessions                                                      |
| Backup (v1.1)   | daily at `HELM_BACKUP_HOUR` | `VACUUM INTO /data/backups/helm-YYYYMMDD.db`; keep the last N (default 14)   |

Backups cover the DB. Attachments are immutable files, so `rsync`/`restic` of `/data` is enough off-box. Docs will recommend backing up the whole `/data` folder.

---

## 13. Configuration

All via environment variables, validated at boot (Zod). Helm fails fast with clear messages.

| Variable                | Default                                          | Example                                                                 |
| ----------------------- | ------------------------------------------------ | ----------------------------------------------------------------------- |
| `HELM_PUBLIC_URL`       | _(required)_                                     | `https://admin.colbybrown.net/helm` (base path + RP ID derived from it) |
| `HELM_PORT`             | `3100`                                           |                                                                         |
| `HELM_DATA_DIR`         | `/data`                                          |                                                                         |
| `HELM_COOKIE_PATH`      | base path                                        | `/`                                                                     |
| `HELM_SECRET`           | auto-generated into `/data/secret` on first boot | used for HMAC signing + TOTP secret encryption                          |
| `HELM_MAX_UPLOAD_MB`    | `50`                                             |                                                                         |
| `HELM_SESSION_DAYS`     | `30`                                             |                                                                         |
| `HELM_TOKEN_RATE_LIMIT` | `600` per min                                    |                                                                         |
| `HELM_TRUST_PROXY`      | `127.0.0.1,::1`                                  | addresses or CIDR ranges whose `X-Forwarded-For` is trusted             |
| `HELM_LOG_LEVEL`        | `info`                                           |                                                                         |

---

## 14. Deployment

### Docker image

- Multi-stage build: a `node:24-bookworm-slim` builder (install, `vite build`) → a slim runtime with production deps only. TypeScript runs directly, with no `tsc` step. Runs as the non-root `node` user.
- `HEALTHCHECK` hits `<base>/healthz` (checks the DB with `SELECT 1`).
- Measured: **~52 MiB container memory at idle** (Phase 0). The image is **~470 MB** (Phase 5, after adding the MCP SDK); a local build plus smoke test passed, and so did the health check. Most of the image is the Node runtime itself (the binary alone is 118 MB); the app and its dependencies add ~65 MB. An Alpine base could roughly halve it if that ever matters.

### docker-compose.yml

```yaml
services:
  helm:
    image: ghcr.io/colbyb2/helm:latest
    restart: unless-stopped
    ports: ['127.0.0.1:3100:3100'] # localhost only; Caddy proxies
    environment:
      HELM_PUBLIC_URL: https://admin.colbybrown.net/helm
      HELM_COOKIE_PATH: /
    volumes:
      - ./data:/data
```

### Lifecycle

- **Boot:** load config → open DB → apply pending migrations (in a transaction, after an automatic `VACUUM INTO pre-migrate-<version>.db` snapshot) → start jobs → listen.
- **Upgrade:** `docker compose pull && docker compose up -d`. Downtime is a couple of seconds, which is acceptable for single-user use.
- **Graceful shutdown:** on SIGTERM, stop accepting connections, let in-flight requests finish (5s cap), close the DB.
- **CLI:** `docker compose exec helm helm <setup|reset-auth|backup [--keep N]|healthcheck|tokens|tokens revoke <id>>`.

---

## 15. Security Summary

| Threat                            | Control                                                                                                                                         |
| --------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| Unauthenticated access            | Every route except `/auth/login`, `/auth/setup` (pre-setup only), `/healthz`, and static assets requires a session or token                     |
| Credential stuffing / brute force | Passkeys preferred; Argon2id; TOTP; per-IP backoff                                                                                              |
| Session theft                     | HttpOnly + Secure cookies; hashed IDs at rest; revocable; step-up for sensitive actions                                                         |
| CSRF                              | SameSite=Lax + Origin check                                                                                                                     |
| XSS                               | Markdown rendered through the editor's schema (never as raw HTML); strict CSP (`script-src 'self'`); user files never served inline as HTML/SVG |
| Leaked agent token                | Scoped, project-restricted, expirable, revocable; last-used IP visible; soft deletes only                                                       |
| Over-privileged agent             | `read` / `read-write` / `read-write-delete` scopes enforced in core                                                                             |
| SSRF via attachment URL fetch     | HTTPS only, private IP ranges blocked, size + time limits                                                                                       |
| Open redirect                     | `next` param must be same-host                                                                                                                  |
| Data loss                         | WAL + transactions; pre-migration snapshots; daily backups (v1.1); trash                                                                        |

---

## 16. Testing Strategy

Focused where bugs would hurt:

- **Core (most tests):** Vitest against a fresh in-memory SQLite per test, covering ticket numbering, status timestamps, moves/aliases, relations, scopes, the claim lifecycle, activity diffs, and FTS sync.
- **MCP:** an in-process SDK `Client` against the server, testing every tool's happy path plus the key error messages agents rely on.
- **Auth:** session sliding, step-up, CSRF/Origin, rate limits, the token scope matrix, forward_auth redirects.
- **Editor:** golden-file Markdown round-trip tests (§6.5).
- **E2E (Playwright, a handful):** runs the real built app at `/helm` with a throwaway data dir. Auth is covered today: CLI setup link → password → TOTP → recovery codes → passkey (Chromium **virtual authenticator** via CDP) → passkey sign-in → password + recovery code → used code rejected → signed-out redirect. Also covered: projects, quick create, board drag, peek, palette, list bulk edits, attachments and epics; the agent flow (create a token in Settings → real MCP client works a ticket → revoke); the `/` and `@` editor menus, chips and highlighting; list virtualization with 400 tickets; the PWA manifest and icons; and mobile layouts.
- CI: GitHub Actions running typecheck, lint, tests, and the Docker build; tagged releases publish the image to GHCR.

---

## 17. Build Plan

| Phase                                       | Scope                                                                                                           | Exit criteria                                                                            |
| ------------------------------------------- | --------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| **0. Foundations** ✅                       | Scaffold, config, DB + migrations, Hono with base path, SPA serving, design tokens, **editor round-trip spike** | `docker compose up` serves an empty app at `/helm` (verified)                            |
| **1. Auth** ✅                              | Setup flow, password + TOTP, passkeys, sessions, recovery codes, step-up, forward_auth                          | Can log in on laptop + phone; stays logged in (E2E verified; real-device check pending)  |
| **2. Core domain** ✅                       | Projects, epics, tickets, comments, relations, links, activity, trash, FTS, core tests                          | Core test suite green                                                                    |
| **3. UI** ✅                                | App shell, Cmd+K + command registry, List, Board, Ticket peek/page, editor, Focus, Epic page, settings          | Daily-usable by Colby                                                                    |
| **4. MCP + tokens** ✅                      | Token management UI, MCP server, all tools, work loop, attachments, signed URLs                                 | Claude Code can break down an epic and work a ticket end-to-end                          |
| **5. Polish & ship v1** ✅ (deploy pending) | Mobile/PWA, empty states, performance budget, Playwright E2E, README, Caddy docs, GHCR publish                  | Built and verified locally (incl. the Docker image); deployment to be planned separately |
| **v1.1**                                    | SSE live updates, nightly backups + export/import, trusted-header auth mode, labels (maybe)                     |                                                                                          |

---

## 18. Resolved Decisions

| Question     | Decision                                                    |
| ------------ | ----------------------------------------------------------- |
| License      | **MIT**                                                     |
| Repo hosting | **GitHub**: Actions CI, multi-arch images on GHCR           |
| Runtime      | **Node 24 LTS**, TypeScript run directly via type stripping |
