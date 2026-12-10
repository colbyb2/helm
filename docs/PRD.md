# PRD: Helm — Self-Hosted Project Manager

**Status:** Draft v0.2 · **Owner:** Colby · **Last updated:** 2026-12-09
**Distribution:** Open source, built for individuals self-hosting it (not an enterprise product). See [TECH_SPEC.md](./TECH_SPEC.md) for the architecture.

---

## 1. Summary

A personal, self-hosted project and ticket tracker that runs entirely on Colby's VPS behind Caddy. It has two equally important interfaces:

1. **A fast, beautiful web UI** for Colby, the only human user.
2. **An MCP server** that lets AI agents (Claude Code, T3 Code, Grok bots) manage projects, epics, and tickets, and work tickets end-to-end.

The guiding principle is **opinionated simplicity**: no configuration screens, no workflow designer, no custom fields, no learning curve. It should feel like Linear's polish with even less to learn than Linear.

It will be served at `https://admin.colbybrown.net/helm`. Helm's login also acts as a **shared auth gateway** that protects future tools at `admin.colbybrown.net/*`. Because Helm is open source, the domain and base path are configuration, never hardcoded.

---

## 2. Goals & Non-Goals

### Goals

- **Zero learning curve.** Anything you can do is visible and clickable. Shortcuts speed things up but are never required.
- **Feels instant.** Every interaction gets optimistic UI and sub-100ms perceived response. No spinners for ordinary actions.
- **Agent-native.** Agents are first-class actors with names, an audit trail, and tools designed around how agents actually work (claim → progress → complete).
- **Fully self-contained.** Frontend, API, MCP, database, and file storage all run on the VPS. No third-party SaaS dependencies.
- **Secure by default.** Nothing is reachable without auth, and agent access uses scoped, revocable tokens.

### Non-Goals (explicitly out of scope)

- Multiple human users, teams, roles, permissions, or invites.
- Custom workflows or statuses, custom fields, or per-project configuration.
- Sprints, story points, velocity, burndown, time tracking, or Gantt charts.
- Google/GitHub OAuth or any external identity provider.
- Integrations marketplace or plugin system.
- Native mobile apps (a responsive web app is enough).

---

## 3. Users & Actors

| Actor             | Description                                                                 | Interface             | Auth                                                                        |
| ----------------- | --------------------------------------------------------------------------- | --------------------- | --------------------------------------------------------------------------- |
| **Colby (Owner)** | The only human user. Full access to everything.                             | Web UI                | Passkey or password + TOTP at the gateway, plus a long-lived session cookie |
| **Agents**        | Claude Code, T3 Code, Grok bots, custom scripts. Each one has its own name. | MCP (Streamable HTTP) | Named API tokens (Bearer)                                                   |

Every write in the system records an **actor**: either `owner` or a named agent token (e.g. "Claude Code – laptop", "Grok bot"). The UI shows the actor on every activity entry.

---

## 4. Domain Model

```
Project ──┬── Epic (optional grouping) ──── Ticket
          └──────────────────────────────── Ticket (no epic)
Ticket ── Comments, Attachments, Relations, Links, Activity
Project ── Docs (Markdown docs and uploaded files; v1.1, see PROJECT_DOCS.md)
```

### 4.1 Project

| Field        | Notes                                                                                         |
| ------------ | --------------------------------------------------------------------------------------------- |
| Name         | Required                                                                                      |
| Key          | 2–5 uppercase letters, unique (e.g. `WEB`). Used in ticket IDs. Auto-suggested from the name. |
| Description  | Rich Markdown, optional                                                                       |
| Icon / color | An emoji or one of ~12 preset colors                                                          |
| State        | Active / Archived                                                                             |

### 4.2 Epic

| Field       | Notes                                                           |
| ----------- | --------------------------------------------------------------- |
| Title       | Required                                                        |
| Description | Rich Markdown                                                   |
| Color       | Preset palette                                                  |
| State       | Active / Completed / Archived                                   |
| Progress    | **Computed**: done tickets ÷ total tickets (excluding canceled) |

### 4.3 Ticket

| Field          | Notes                                                                                                      |
| -------------- | ---------------------------------------------------------------------------------------------------------- |
| ID             | `{PROJECTKEY}-{n}`, e.g. `WEB-42`. Sequential per project, never reused.                                   |
| Title          | Required                                                                                                   |
| Description    | Rich Markdown, with inline images                                                                          |
| Status         | Fixed: **Backlog → Todo → In Progress → In Review → Done**, plus **Canceled**                              |
| Priority       | None / Low / Medium / High / Urgent                                                                        |
| Epic           | Optional (must belong to the same project)                                                                 |
| Due date       | Optional. Shows a "due soon" style within 3 days and an "overdue" style once past.                         |
| Timestamps     | Created, Updated, Started (first moved to In Progress), Completed (moved to Done/Canceled). All automatic. |
| Relations      | `blocks` / `blocked by` / `relates to` / `duplicate of`, linking to other tickets in any project           |
| External links | URL + optional title (PRs, commits, docs). Recognized as GitHub PR/commit links where possible.            |
| Agent claim    | Optional `claimed_by` (agent name + timestamp) while an agent is actively working the ticket               |
| Comments       | Rich Markdown, with an actor and timestamps, editable and deletable                                        |
| Attachments    | Files stored on the VPS (see §7)                                                                           |
| Activity       | Immutable log of every change: field, old → new, actor, and timestamp                                      |
| Sort order     | Manual ordering within a status column/list (fractional index)                                             |

**Decision:** labels and tags are **not** in v1. Priority, epic, and status cover organization. Revisit once there's real usage.

### 4.4 Deletion

- Projects and epics are **archived**, not deleted, from the UI. Hard delete requires typing the project key to confirm.
- Deleted tickets and comments go to a **Trash** and are kept for 30 days, then purged. This guards against agent mistakes.

### 4.5 Lifecycle and the project Overview

- Each project has an **Overview** tab (beside Tickets and Docs) showing its description, ticket counts by status, and every epic grouped as Active, Completed and Archived. Archived epics are collapsed but always reachable from there, with a one-click **Restore**.
- Epic and project state changes are explicit verbs in a "…" menu (Mark as complete, Reopen, Archive, Restore; Archive project, Unarchive project). Every state change offers **Undo**.
- Completed and archived epics leave the sidebar. The sidebar shows a "N completed or archived…" link under the open project and an "N archived projects" link to Settings.

---

## 5. Web UI

### 5.1 Design direction

- **Dark-first, minimal**, in the spirit of Linear and Raycast: near-black surfaces, subtle 1px borders, one accent color, and restrained motion (150–200ms easing). A light theme is available as a toggle but is secondary.
- Typography: one modern sans (e.g. Inter/Geist) and a monospace font for ticket IDs.
- Dense but airy: compact rows, generous padding around groups.
- Every empty state explains what to do next with a single clear action.
- **No modals stacked on modals.** Tickets open in a side **peek panel**, and can expand to a full page.

### 5.2 Layout

```
┌──────────────┬───────────────────────────────────────────────┐
│ ⌘K Search    │  Header: breadcrumb · view toggle · + New      │
│              ├───────────────────────────────────────────────┤
│ ◎ Focus      │                                               │
│ ⚡ Agent     │          Main view (Focus / Board / List)       │
│   activity   │                                ┌──────────────┤
│              │                                │ Ticket peek   │
│ PROJECTS     │                                │ panel         │
│  ● Website   │                                │               │
│    › Epics   │                                │               │
│  ● Infra     │                                │               │
│              │                                └──────────────┤
│ ⚙ Settings   │                                               │
└──────────────┴───────────────────────────────────────────────┘
```

### 5.3 Views

1. **Focus (home):** the cross-project dashboard.
   - _In Progress_: everything currently being worked, with an agent badge when it's claimed by an agent.
   - _Due soon / Overdue_
   - _In Review_: things waiting on Colby, often agent-completed work.
   - _Recently touched by agents_: the last 24–48 hours of agent activity.
2. **Board (Kanban):** status columns per project, optionally filtered to one epic. Drag to change status or reorder. Canceled is hidden by default.
3. **List:** dense, Linear-style rows grouped by status (default), epic, or priority. Inline edits for status, priority, due date, and epic. Multi-select with shift-click for bulk changes.
4. **Epic page:** description, progress bar, and that epic's tickets in List or Board.
5. **Ticket (peek / full page):** title, description editor, a properties sidebar, relations and links, attachments, then one unified **timeline** of comments and activity entries (activity entries collapsed by default).
6. **Agent activity:** a global feed of agent actions, filterable by agent.
7. **Settings:** API tokens, profile/auth (passkeys, TOTP, recovery codes), theme, trash.

**Filtering** (in every view): status, priority, epic, due (overdue/this week), "claimed by agent", and text. Filters live in the URL so views are linkable and bookmarkable.

### 5.4 Interaction model

- **Cmd+K command palette:** jump to any project, epic, or ticket (by ID or text), create things, and run actions on the current ticket ("Set status → Done").
- **Single-key shortcuts** with hints shown in tooltips and menus:
  `C` create ticket · `/` search · `S` status · `P` priority · `D` due date · `E` epic · `J/K` move selection · `Enter` open · `Esc` close · `?` shortcut sheet.
- **Quick create:** `C` opens a small composer. Type a title and press Enter, and you're done. Optional fields are reachable from the same composer. Pasting multiple lines offers to create one ticket per line.
- **Optimistic updates** everywhere, with an undo toast (`⌘Z`) for status changes, moves, and deletes.

### 5.5 Editor

- A rich Markdown editor (block-style, like Notion/Linear): Markdown shortcuts render inline, `/` opens a block menu, and you can paste or drag in images (uploaded as attachments).
- **Stored as Markdown.** Agents read and write the exact same format, with no HTML or proprietary JSON in the API.
- Supports headings, lists, checklists, code blocks with syntax highlighting, quotes, links, images, and tables.
- `@WEB-42`-style ticket references autocomplete and render as live chips.

### 5.6 Mobile

- Fully responsive. The sidebar collapses to a drawer, the board scrolls horizontally per column, and the peek panel becomes full screen.
- Installable as a **PWA** (home-screen icon, standalone window). Offline mode is not required.
- Core mobile jobs: check Focus, read and comment on tickets, change status, and quick-create.

---

## 6. MCP Server

### 6.1 Transport & endpoint

- **Streamable HTTP** at `https://admin.colbybrown.net/helm/mcp`.
- Auth: `Authorization: Bearer <token>` (see §8.3). This works with Claude Code, T3 Code, Grok bots, and any standard MCP client.
- Stateless request handling. No sticky sessions are required.

### 6.2 Design principles for tools

- **Ticket IDs are human keys** (`WEB-42`), not UUIDs, so agents and humans share the same vocabulary.
- **Descriptions and comments are Markdown in and out.**
- **Responses are compact by default**, with a `detail` flag for full content, to protect agent context windows.
- **Errors are actionable**, e.g. "Epic 'Auth' not found in project WEB. Available epics: Onboarding, Billing".
- **Every write is attributed** to the token's agent name and shows up in activity.
- **Deletes are soft** (to the Trash), and tokens can be scoped to forbid them entirely.

### 6.3 Tool catalog (v1)

**Discovery & search**

| Tool             | Purpose                                                                                                                                    |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `list_projects`  | Projects with keys, counts by status                                                                                                       |
| `get_project`    | Project details + epics + status summary                                                                                                   |
| `search_tickets` | Filter by project, epic, status[], priority[], due (overdue/before/after), claimed, text query; sorted and paginated                       |
| `get_ticket`     | Full ticket: fields, description, relations, links, attachments list, recent comments                                                      |
| `get_focus`      | The same content as the Focus view: in progress, in review, due soon/overdue                                                               |
| `summarize`      | Structured roll-up of a project or epic: counts, progress, blocked tickets, overdue, recent activity (raw data for the agent to summarize) |

**Projects & epics**

| Tool                                                    | Purpose                         |
| ------------------------------------------------------- | ------------------------------- |
| `create_project` / `update_project` / `archive_project` |                                 |
| `list_epics` / `create_epic` / `update_epic`            | Includes setting the epic state |

**Tickets**

| Tool                               | Purpose                                                                         |
| ---------------------------------- | ------------------------------------------------------------------------------- |
| `create_ticket`                    | Project key, title, plus optional description, priority, epic, due date, status |
| `create_tickets`                   | Batch create (e.g. break an epic into tickets in one call)                      |
| `update_ticket`                    | Any field change, including status and epic                                     |
| `delete_ticket`                    | Soft delete to the Trash                                                        |
| `add_relation` / `remove_relation` | blocks / blocked by / relates / duplicate                                       |
| `add_link` / `remove_link`         | External URLs (PRs, commits, docs)                                              |

**Comments & attachments**

| Tool                                               | Purpose                                                                                                                |
| -------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `add_comment` / `list_comments` / `update_comment` | Agents can only edit their own comments                                                                                |
| `upload_attachment`                                | Base64 content or a fetchable URL; filename + MIME type                                                                |
| `list_attachments` / `get_attachment`              | Text files returned inline; images returned as MCP image content; other types as metadata + a short-lived download URL |

**Agent work loop**

| Tool            | Purpose                                                                                                                                                     |
| --------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `start_work`    | Claim a ticket: sets `claimed_by`, moves it to In Progress, and logs "Claude Code started working". Fails if another agent holds the claim, unless `force`. |
| `post_progress` | Adds a comment tagged as a progress update (rendered distinctly in the UI)                                                                                  |
| `complete_work` | Releases the claim, moves the ticket to **In Review** (default) or Done, attaches PR/commit links, and posts a completion summary comment                   |
| `release_work`  | Releases the claim without completing it (gave up / blocked), with a reason                                                                                 |

Claims **expire after 24 hours** without activity, so a crashed agent can't lock a ticket forever.

### 6.4 MCP resources & prompts (nice to have)

- Resource: `helm://ticket/WEB-42` for clients that support resource reads.
- Prompt: `work_on_ticket`, a canned prompt that runs the start → progress → complete loop.

---

## 7. Attachments

- Stored on the VPS filesystem (a configurable data directory), outside the web root, with metadata in the database.
- **Max 50 MB per file** (configurable). There is no total quota in v1, but the Settings page shows disk usage.
- Image (PNG/JPG/GIF/WebP), PDF, and text/code previews in the UI. Everything else is download-only.
- Served only through authenticated app routes, with `Content-Disposition` and a strict `Content-Type`. Uploaded HTML/SVG is never rendered inline.
- Images pasted into the editor become attachments on that ticket automatically.
- Since v1.1, projects also have a **Docs** space for project-level documents and files (PDFs, screenshots, Markdown). See [PROJECT_DOCS.md](./PROJECT_DOCS.md).

---

## 8. Authentication & Security

### 8.1 Architecture: Helm is the gateway

```
                    ┌─────────────── Caddy (admin.colbybrown.net) ───────────────┐
Browser ──HTTPS──▶  │ /helm/*      → Helm (own login, sessions, UI, API, MCP)     │
                    │ /<future>/*  → forward_auth(Helm /helm/auth/verify)        │
                    │                 → future app                               │
                    └────────────────────────────────────────────────────────────┘
```

- **Helm has auth built in.** It's required for open-source users anyway, and it means one service instead of two.
- Helm also exposes a **`forward_auth` verify endpoint**. Any future app under `admin.colbybrown.net/*` gets the same login by adding one Caddy block. The session cookie can be scoped to `/` (configurable) so one login covers the whole host.
- Agents never touch the login flow: the MCP endpoint uses Bearer API tokens.
- _Changed from v0.1:_ a separate gateway service was dropped as unnecessary complexity. If Colby ever wants a standalone identity provider, Helm can trust it through a header instead (see the tech spec).

### 8.2 Human login

- **Primary: passkeys (WebAuthn).** Touch ID / Face ID / a security key. Phishing-resistant and the fastest option day to day. Register several (laptop, phone).
- **Backup: password + TOTP** (any authenticator app). The password is hashed with Argon2id.
- **Recovery:** 10 single-use recovery codes, shown once at setup. As a last resort, the server owner can run `helm reset-auth` on the box (e.g. `docker compose exec helm helm reset-auth`). There's no email dependency: owning the server is the root of trust.
- **Bootstrap:** on first run, Helm prints a one-time setup URL/token to the server logs to create the owner account. Registration is closed after that.
- **Sessions:** an opaque random session ID in a cookie, `HttpOnly; Secure; SameSite=Lax; Path=/`, host-only on `admin.colbybrown.net`. **30-day sliding expiry** (renewed on use), so you almost never sign in again. Sessions are stored server-side so they can be revoked. Settings lists active sessions ("MacBook – Safari, last seen 2h ago") with a "sign out everywhere" button.
- **Step-up re-auth** (passkey prompt) required for sensitive actions: creating API tokens, changing auth methods, emptying the trash, hard deletes.
- Rate limiting and lockout backoff on login attempts. CSRF protection on all state-changing browser requests.

### 8.3 Agent API tokens

- Created in Helm Settings → API Tokens. Each token has:
  - **Name** (shown as the actor everywhere, e.g. "Grok bot")
  - **Scope:** `read` | `read-write` | `read-write-delete`
  - **Project restriction** (optional): limits the token to specific projects
  - **Expiry** (optional; never / 30 / 90 / 365 days)
- Format: `helm_` + 32+ random bytes. **Shown once.** Only a hash is stored.
- Shows last-used time and IP. Revoke instantly.
- Rate limited per token.

### 8.4 Other security requirements

- HTTPS only (Caddy-managed certificates), with HSTS.
- Security headers: CSP (no inline scripts), `X-Content-Type-Options`, `frame-ancestors 'none'`.
- No service ports exposed publicly. App containers listen only on localhost or a Docker network that Caddy reaches.
- All Markdown is sanitized on render.

---

## 9. Hosting & Deployment Constraints

(Detailed technical choices are deferred to the tech spec.)

- Runs on the existing VPS alongside other sites, **behind the existing Caddy**.
- Served under a **path prefix** (`/helm`). The app must be base-path aware for routing, assets, cookies, and the PWA manifest/scope.
- Packaged as **one Docker image** (a Compose file is provided). One command to start or upgrade.
- **Local storage only:** an embedded/local database plus attachments on a mounted volume. Everything lives under one data directory so backup is "copy one folder".
- Light footprint: should idle comfortably under ~200 MB RAM total.
- Schema migrations run automatically on start.

---

## 10. Non-Functional Requirements

| Area            | Requirement                                                                                                          |
| --------------- | -------------------------------------------------------------------------------------------------------------------- |
| Performance     | First load < 1.5s on broadband; navigation between views < 100ms perceived; search results < 150ms for ≤ 50k tickets |
| Reliability     | No data loss on container restart; DB writes are transactional                                                       |
| Accessibility   | Full keyboard operability, visible focus states, WCAG AA contrast in both themes                                     |
| Browser support | Latest Safari, Chrome, Firefox; iOS Safari for the PWA                                                               |
| Auditability    | Every mutation appears in activity with its actor; activity is append-only                                           |

---

## 11. Release Plan

### v1 — MVP

- Auth gateway: passkeys, password + TOTP, recovery codes, 30-day sessions, session management
- Projects, epics, tickets with all fields in §4, comments, attachments, relations, links
- Focus, Board, List, Epic, and Ticket views; Agent activity feed
- Cmd+K palette, shortcuts, quick create, undo
- Rich Markdown editor stored as Markdown
- Dark theme (light toggle), responsive + PWA
- MCP server with the full v1 tool catalog and the agent work loop
- API tokens with scopes, project restriction, and expiry
- Trash with 30-day retention
- Docker Compose deploy + Caddy config snippet

### v1.1 — Fast follow

- **Project Docs** (shipped in v1.1.0): editable Markdown docs and uploaded files per project, with `@` links, search and MCP tools. See [PROJECT_DOCS.md](./PROJECT_DOCS.md).
- **Live updates** (agent changes appear without a refresh). Until then, the UI refetches on window focus and every ~30s on Focus/Board.
- **Automated nightly backups** + full JSON/Markdown export and import
- Labels (if still wanted after real use)

### v2 — Later

- Notifications: web push / email / webhook (agent finished, ticket due)
- Timeline / calendar view
- Saved filters / custom views
- GitHub integration (auto-link PRs mentioning `WEB-42`, auto-move to Done on merge)
- Recurring tickets, ticket templates

---

## 12. Success Criteria

- Create a ticket from anywhere in **< 3 seconds** (shortcut → type → Enter).
- Connect a new agent in **< 2 minutes** (create token → paste MCP config).
- An agent can take a vague request ("break the auth epic into tickets and start on the first one") and complete it with no human cleanup.
- Colby uses it daily instead of any other tracker after 2 weeks.
- No sign-in prompts in normal daily use for 30 days on a trusted device.

---

## 13. Decisions Log

| #   | Question                      | Decision                                                                                        |
| --- | ----------------------------- | ----------------------------------------------------------------------------------------------- |
| 1   | Name                          | **Helm**, at `/helm`, token prefix `helm_`                                                      |
| 2   | Email recovery                | **No email.** Recovery codes, plus a server-side `helm reset-auth` CLI.                         |
| 3   | Agent completion default      | **In Review.** An agent can pass `status: "done"` explicitly.                                   |
| 4   | Move tickets between projects | **Yes.** The ticket gets a new key, and the old key keeps resolving (UI redirect + MCP lookup). |
| 5   | Gateway                       | **Built into Helm** (see §8.1). No separate service.                                            |
| 6   | Grok bots                     | They speak MCP natively, so **no public REST API** for agents in v1.                            |
| 7   | Distribution                  | **Open source.** Domain, base path, and cookie scope are config.                                |
