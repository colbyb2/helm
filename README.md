# Helm

A fast, minimal, self-hosted project manager with a built-in MCP server, so your AI agents can manage projects and work tickets alongside you.

- **No learning curve.** Projects, optional epics, and tickets with a fixed, sensible workflow. Nothing to configure.
- **Feels instant.** Optimistic updates, keyboard shortcuts, and a ⌘K command palette.
- **Agent-native.** Agents connect over MCP with named, scoped API tokens, and every change they make is attributed in the activity history.
- **Yours.** One Docker container and one data folder. SQLite and local files, no external services.

> **Status:** early development. See [docs/PRD.md](docs/PRD.md) and [docs/TECH_SPEC.md](docs/TECH_SPEC.md) for the plan.

## Self-hosting

Requirements: Docker and a reverse proxy that terminates HTTPS (examples use Caddy).

```bash
mkdir helm && cd helm
curl -O https://raw.githubusercontent.com/colbyb2/helm/main/docker-compose.yml
mkdir data && sudo chown 1000:1000 data
# Edit HELM_PUBLIC_URL in docker-compose.yml, then:
docker compose up -d
```

Point your reverse proxy at `127.0.0.1:3100` without stripping the path prefix. See [Caddyfile.example](Caddyfile.example).

### Configuration

| Variable                | Default       | Description                                                               |
| ----------------------- | ------------- | ------------------------------------------------------------------------- |
| `HELM_PUBLIC_URL`       | required      | Full public URL including any path, e.g. `https://admin.example.com/helm` |
| `HELM_PORT`             | `3100`        | Port to listen on                                                         |
| `HELM_DATA_DIR`         | `/data`       | Database, attachments, and backups                                        |
| `HELM_COOKIE_PATH`      | the base path | Set to `/` to let Helm's login protect other apps on the same host        |
| `HELM_MAX_UPLOAD_MB`    | `50`          | Maximum attachment size                                                   |
| `HELM_SESSION_DAYS`     | `30`          | Sliding session lifetime                                                  |
| `HELM_TOKEN_RATE_LIMIT` | `600`         | Requests per minute allowed for each API token                            |
| `HELM_LOG_LEVEL`        | `info`        | `debug`, `info`, `warn`, `error`                                          |

### Connecting agents

In Helm, open **Settings → API tokens** and create a token for each agent (e.g. "Claude Code – laptop"). Choose its access (read only, read & write, or full access), and optionally limit it to some projects or set an expiry. The token is shown once, along with setup for each client:

```bash
# Claude Code
claude mcp add --scope user --transport http helm https://admin.example.com/helm/mcp \
  --header "Authorization: Bearer helm_…"
```

Other MCP clients (T3 Code, Cursor, custom bots) use the same endpoint, `<HELM_PUBLIC_URL>/mcp` (Streamable HTTP), with the token as a Bearer header. Agents can search and edit projects, epics and tickets, comment, attach files, and work tickets through a claim → progress → complete loop that hands finished work to you in **In Review**. Everything they do is labeled with the token's name in the activity feed.

Revoke a token in Settings, or from the server with `docker compose exec helm helm tokens revoke <id>` (`helm tokens` lists them).

### Backups

Everything lives in the data folder. For a consistent database snapshot at any time:

```bash
docker compose exec helm helm backup
```

Then back up the whole `data/` folder with your usual tool (restic, rsync, etc.).

## Development

Requires Node 24 (`nvm use`) and pnpm (`corepack enable`).

```bash
pnpm install
pnpm dev        # API on :3100 + Vite on :5173, open http://localhost:5173
pnpm test       # unit + integration tests
pnpm typecheck
pnpm build      # build the web UI into dist/web
pnpm start      # serve the built UI + API (set HELM_PUBLIC_URL)
```

The server runs TypeScript directly via Node's built-in type stripping, so there's no server build step. Use only erasable TypeScript syntax (no `enum`, no parameter properties) and import local files with their `.ts` extension.

**Dependencies:** `dependencies` holds only what the server needs at runtime. Everything bundled into the web UI goes in `devDependencies`. pnpm refuses package versions published less than 14 days ago (`minimumReleaseAge` in `pnpm-workspace.yaml`).

## License

[MIT](LICENSE)
