# Helm

A fast, minimal, self-hosted project manager with a built-in MCP server, so your AI agents can manage projects and work tickets alongside you.

- **No learning curve.** Projects, optional epics, and tickets with a fixed, sensible workflow (Backlog → Todo → In Progress → In Review → Done). Nothing to configure.
- **Feels instant.** Optimistic updates with undo, keyboard shortcuts for everything (`?` lists them), and a ⌘K command palette.
- **Board, list and Focus views.** Drag tickets between columns, bulk-edit lists, and start each day from Focus: what's in progress, what's waiting on you, and what's due.
- **Project Docs.** Each project has a Docs space for specs, notes, PDFs and screenshots. Write docs in the same editor (autosaved, with conflict detection), upload files (a `.md` upload becomes an editable doc), pin, search, and `@`-link docs from tickets.
- **Rich Markdown.** Descriptions and comments use a block editor (`/` for blocks, `@` to link a ticket, pasted images become attachments) that saves plain Markdown, which agents read and write as-is.
- **Agent-native.** Agents connect over MCP with named, scoped API tokens. They can plan work, then claim, update and hand back tickets for your review. Every change they make is attributed in the activity feed.
- **Secure by default.** Passkeys or password with an authenticator code, recovery codes, step-up for sensitive actions, and nothing reachable without signing in.
- **Works on your phone.** Responsive, and installable as an app (Add to Home Screen).
- **Yours.** One Docker container and one data folder. SQLite and local files, no external services.

> **Status:** v1.1 (adds Project Docs). See [docs/PRD.md](docs/PRD.md), [docs/TECH_SPEC.md](docs/TECH_SPEC.md) and [docs/PROJECT_DOCS.md](docs/PROJECT_DOCS.md) for the design.

## Self-hosting

Requirements: Docker and a reverse proxy that terminates HTTPS (examples use Caddy).

```bash
mkdir helm && cd helm
curl -O https://raw.githubusercontent.com/colbyb2/helm/main/docker-compose.yml
mkdir data && sudo chown 1000:1000 data
# Edit HELM_PUBLIC_URL in docker-compose.yml, then:
docker compose up -d
```

Point your reverse proxy at `127.0.0.1:3100`. Helm works best on its own subdomain (`https://helm.example.com`); it can also live under a path (`https://example.com/helm`), in which case don't strip the prefix. See [Caddyfile.example](Caddyfile.example). Helm has its own login and agents connect with API tokens, so don't put another auth gate in front of it.

On first start, Helm prints a one-time setup link in its logs (`docker compose logs helm`), or you can ask for one with `docker compose exec helm helm setup`. Open it to choose a password, link an authenticator app, and save your recovery codes. You can add a passkey afterwards in Settings.

### Upgrading

```bash
docker compose pull && docker compose up -d
```

Database migrations run automatically at startup. A snapshot is saved to `data/backups/` first.

### Protecting other apps with Helm's login

When Helm is served under a path, it can act as the login for other tools on the same host. Set `HELM_COOKIE_PATH=/`, then put Caddy's `forward_auth` in front of the other app. Signed-out visitors are sent to Helm's login and then back to where they were going. See the commented section of [Caddyfile.example](Caddyfile.example).

### Configuration

| Variable                | Default         | Description                                                                                                 |
| ----------------------- | --------------- | ----------------------------------------------------------------------------------------------------------- |
| `HELM_PUBLIC_URL`       | required        | Full public URL including any path, e.g. `https://helm.example.com`                                         |
| `HELM_PORT`             | `3100`          | Port to listen on                                                                                           |
| `HELM_DATA_DIR`         | `/data`         | Database, attachments, and backups                                                                          |
| `HELM_COOKIE_PATH`      | the base path   | Set to `/` to let Helm's login protect other apps on the same host                                          |
| `HELM_MAX_UPLOAD_MB`    | `50`            | Maximum attachment size                                                                                     |
| `HELM_SESSION_DAYS`     | `30`            | Sliding session lifetime                                                                                    |
| `HELM_TOKEN_RATE_LIMIT` | `600`           | Requests per minute allowed for each API token                                                              |
| `HELM_TRUST_PROXY`      | `127.0.0.1,::1` | Proxies whose `X-Forwarded-For` is trusted: addresses or CIDR ranges, e.g. a Docker network `172.18.0.0/16` |
| `HELM_LOG_LEVEL`        | `info`          | `debug`, `info`, `warn`, `error`                                                                            |

### Connecting agents

In Helm, open **Settings → API tokens** and create a token for each agent (e.g. "Claude Code – laptop"). Choose its access (read only, read & write, or full access), and optionally limit it to some projects or set an expiry. The token is shown once, along with setup for each client:

```bash
# Claude Code
claude mcp add --scope user --transport http helm https://helm.example.com/mcp \
  --header "Authorization: Bearer helm_…"
```

Other MCP clients (T3 Code, Cursor, custom bots) use the same endpoint, `<HELM_PUBLIC_URL>/mcp` (Streamable HTTP), with the token as a Bearer header. Agents can search and edit projects, epics, tickets and docs, comment, attach files, and work tickets through a claim → progress → complete loop that hands finished work to you in **In Review**. Everything they do is labeled with the token's name in the activity feed.

Revoke a token in Settings, or from the server with `docker compose exec helm helm tokens revoke <id>` (`helm tokens` lists them).

### Installing on your phone

Open Helm in Safari (iOS) or Chrome (Android), then choose **Share → Add to Home Screen** or **Install app**. It opens full screen, like a native app.

### Backups

Everything lives in the data folder. For a consistent database snapshot at any time:

```bash
docker compose exec helm helm backup            # keep every snapshot
docker compose exec helm helm backup --keep 14  # keep only the newest 14
```

Snapshots land in `data/backups/`. Run it nightly from cron, then back up `data/backups/`, `data/attachments/` and `data/secret` with your usual tool (restic, rsync, etc.). Don't copy the live `helm.db` while Helm is running; use a snapshot.

## Development

Requires Node 24 (`nvm use`) and pnpm (`corepack enable`).

```bash
pnpm install
pnpm dev        # API on :3100 + Vite on :5173, open http://localhost:5173
pnpm test       # unit + integration tests
pnpm test:e2e   # Playwright end-to-end tests against a real build
pnpm typecheck
pnpm build      # build the web UI into dist/web
pnpm start      # serve the built UI + API (set HELM_PUBLIC_URL)
```

The server runs TypeScript directly via Node's built-in type stripping, so there's no server build step. Use only erasable TypeScript syntax (no `enum`, no parameter properties) and import local files with their `.ts` extension.

**Dependencies:** `dependencies` holds only what the server needs at runtime. Everything bundled into the web UI goes in `devDependencies`. pnpm refuses package versions published less than 14 days ago (`minimumReleaseAge` in `pnpm-workspace.yaml`).

## License

[MIT](LICENSE)
