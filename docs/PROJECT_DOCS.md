# Feature spec: Project Docs

**Status:** Implemented in v1.1.0 · **Owner:** Colby · **Last updated:** 2026-12-10 · **Target release:** v1.1.0

Product requirements and technical design for project-level documents. Once it ships, the relevant parts get folded into [PRD.md](./PRD.md) and [TECH_SPEC.md](./TECH_SPEC.md).

---

## 1. Summary

Each project gets a **Docs** space: one place to keep planning documents, research, screenshots and PDFs that belong to the project as a whole rather than to one ticket.

It holds two kinds of item:

- **Docs:** Markdown written and edited inside Helm, in the same editor as ticket descriptions. Uploaded `.md` files become Docs.
- **Files:** PDFs, images and anything else, stored as uploaded. PDFs and images display in Helm; everything else downloads.

Agents get the same access over MCP. An agent planning an epic can read the project's planning Docs first, or write a design Doc back to the project.

## 2. Decisions

| #   | Question                     | Decision                                                                                           |
| --- | ---------------------------- | -------------------------------------------------------------------------------------------------- |
| 1   | Organisation                 | **One flat list per project**, with search, sorting and pins. No folders for now.                  |
| 2   | Version history              | **Not in this release.** Saves check a version number so concurrent edits are never silently lost. |
| 3   | Scope                        | **Projects only.** Epics don't get their own Docs.                                                 |
| 4   | Uploaded `.md` files         | **Become editable Docs.**                                                                          |
| 5   | Editing Files (PDFs, images) | **No.** Files can be renamed, pinned, downloaded and deleted, but not edited.                      |

## 3. Non-goals

- Folders or nesting
- Version history and restore (a candidate for a later release)
- Docs on epics or tickets (tickets keep their existing attachments)
- Real-time co-editing (two people typing in the same Doc at once)
- Editing or annotating PDFs and images
- Previews for Office files (`.docx`, `.xlsx`, …), which download instead
- Public share links

---

## 4. User experience

### 4.1 Where it lives

The project header gets a **Tickets | Docs** switch next to the existing Board/List toggle.

- `/p/WEB/docs` shows the project's Docs list.
- `/p/WEB/docs/<id>` opens a single Doc or File.

The ⌘K palette gains **New doc in WEB…** and **Upload to WEB docs…**, and its search results include Docs.

### 4.2 The Docs list

A single list. Each row shows:

- an icon for the kind (Doc, PDF, image, other file)
- the title (a Doc's title, or a File's filename)
- who last changed it and when ("Claude Code · 2h ago")
- the size, for Files

Pinned items sit at the top under a small **Pinned** heading. Everything else is sorted by **last updated** by default, with **name** and **type** as alternatives. A filter box narrows the list as you type, matching titles and Doc contents.

Actions:

- **New doc** (also the `N` shortcut on this page) creates an untitled Doc and opens it with the title focused.
- **Upload** opens a file picker. You can also **drop files anywhere on the page**, several at once.
- Each row's **⋯** menu: Open, Rename, Pin/Unpin, Download, Delete.

**Empty state:** a short line ("Planning notes, specs, PDFs and screenshots for this project") with **New doc** and **Upload** buttons and a note that you can drop files here.

### 4.3 Viewing and editing a Doc

- A large title field above the existing Markdown editor. `/` commands, `@` ticket mentions, code blocks and pasted or dropped images all work as they do in ticket descriptions.
- **Autosave** about 1 second after you stop typing, and on blur. The header shows "Saving…" / "Saved" and "Last edited by <name>, <time>".
- **Conflict handling:** every save says which version it started from. If someone else, usually an agent, saved in between, the save is refused. A banner then says "Claude Code changed this doc while you were editing", with **Reload** (discard your unsaved changes and load theirs) and **Keep mine** (overwrite theirs). Your unsaved text is kept in the editor until you choose, so nothing is lost.
- The **⋯** menu: Pin/Unpin, **Download as .md**, Delete.

### 4.4 Viewing a File

| Type                                  | Display                                                               |
| ------------------------------------- | --------------------------------------------------------------------- |
| PDF                                   | The browser's built-in PDF viewer, filling the page                   |
| PNG / JPEG / GIF / WebP               | The image, fitted to the page; click to view at full size             |
| Everything else (including SVG, HTML) | A card with the file's name, type and size, and a **Download** button |

On phones, iOS Safari shows only the first page of a framed PDF, so on small screens the PDF view is a card with an **Open** button that opens the PDF in a new tab instead.

The header shows the filename (click to rename), size, uploader and date. The ⋯ menu offers Pin/Unpin, Download and Delete.

### 4.5 Uploading

- `.md` and `.markdown` files (or any file sent as `text/markdown`) become **Docs**. The title is the file's first `# Heading` if it starts with one (that heading is then removed from the body), otherwise the filename without its extension. The file must be valid UTF-8 and no larger than the Doc size limit (200 KB, the same limit as ticket descriptions); otherwise it's stored as a File.
- Everything else becomes a **File**, subject to the existing upload limit (`HELM_MAX_UPLOAD_MB`, default 50 MB).
- Relative image links inside an uploaded Markdown file (`![](./diagram.png)`) can't be resolved and are left as they are. Images can be added afterwards by pasting or dropping them into the Doc.
- Several files dropped at once upload one after another, with progress shown in a toast.

### 4.6 Linking

- In any editor (tickets, comments or Docs), `@` suggests Docs from the current project alongside tickets. Choosing one inserts a link (`/d/<id>`) that shows as a chip. The chip shows the title as it was when the link was inserted; the link keeps working after the Doc is renamed. In an editable editor a plain click places the cursor, and ⌘/Ctrl-click opens the Doc.
- Docs can mention tickets with `@`, the same way ticket descriptions do.
- In Markdown, a Doc link is stored as `[Title](doc:<id>)`, so agents see a stable reference they can pass to `get_doc`.

### 4.7 Trash and activity

- Deleting a Doc or File moves it to the **Trash** for 30 days, like tickets. Restoring brings it back as it was.
- The activity feed records: doc created, doc renamed, doc edited, file uploaded, pinned/unpinned, deleted and restored, each with who did it. Edits are combined: repeated saves by the same person within 10 minutes count as one "edited" entry, so autosave doesn't flood the feed.
- Deleting a project deletes its Docs and Files with it.

---

## 5. Agents (MCP)

### 5.1 New tools

| Tool          | Scope | Purpose                                                                                                                                                                   |
| ------------- | ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `list_docs`   | read  | A project's Docs and Files: id, kind, title, size, updated by/at, pinned. Optional `query` searches titles and Doc contents.                                              |
| `get_doc`     | read  | A Doc: title, Markdown body and `version`. A File: behaves like `get_attachment` (images as image content, text inline, others as metadata + a short-lived download URL). |
| `create_doc`  | write | Create a Doc in a project from a title and Markdown body.                                                                                                                 |
| `update_doc`  | write | Replace a Doc's title and/or body, or pin/unpin it. Optional `expectedVersion`: if given and stale, the call fails and returns the current version.                       |
| `edit_doc`    | write | Exact text replacement in a Doc's body (`oldText` → `newText`). Fails unless `oldText` occurs exactly once. Safe to use without knowing the version.                      |
| `upload_file` | write | Add a file to a project's Docs from base64 content or a fetchable URL. `.md` files become Docs.                                                                           |
| `delete_doc`  | write | Move a Doc or File to the Trash.                                                                                                                                          |

`restore_ticket` is generalised to also restore Docs, or a sibling `restore_doc` is added, whichever reads better in the tool list.

### 5.2 Discovery

- `get_project` adds a **Docs** section listing pinned items, then the 20 most recently updated, so an agent sees them while it plans.
- The server instructions gain one line: "Projects also hold Docs (Markdown) and Files: list_docs, then get_doc. Prefer edit_doc for small changes to an existing Doc."
- A new resource, `helm://doc/{id}`, mirrors `helm://ticket/{key}`.

Project restrictions on tokens apply as usual: a token limited to WEB can't see or change other projects' Docs.

---

## 6. Technical design

### 6.1 Data model

New table:

```sql
documents (
  id            TEXT PRIMARY KEY,                -- UUIDv7
  project_id    TEXT NOT NULL → projects ON DELETE CASCADE,
  kind          TEXT NOT NULL CHECK (kind IN ('doc','file')),
  title         TEXT NOT NULL,                   -- Doc title, or File display name
  body_md       TEXT NOT NULL DEFAULT '',        -- Docs only
  version       INTEGER NOT NULL DEFAULT 1,      -- bumped on every content/title save
  pinned_at     INTEGER NULL,
  created_at, created_by, updated_at, updated_by,
  deleted_at    INTEGER NULL
)
INDEX documents_project_idx ON documents (project_id, updated_at)
```

Changes to existing tables:

- **`attachments`** gains `document_id` (NULL, → documents ON DELETE CASCADE); `ticket_id` becomes nullable. Exactly one of `ticket_id` / `document_id` is set. A File's stored file is its oldest attachment; images pasted into a Doc are attachments with `document_id` set too. There's no `project_id` column: the project is derived through the ticket or the document, so it can never drift. SQLite can't relax `NOT NULL` in place, so the migration rebuilds the table (Drizzle generates this; the copy step selects `NULL` for `document_id`).
- **`activity`** gains `document_id` (NULL).
- **Search:** a new `documents_fts(document_id UNINDEXED, title, body)` table, maintained explicitly by the core layer, like `tickets_fts`. Files index their title only.

### 6.2 Core layer (`src/server/core/documents.ts`)

Synchronous functions taking `Ctx`, following the existing conventions:

- `listDocuments(ctx, projectKey, { query?, sort? })`
- `getDocument(ctx, id)`
- `createDoc(ctx, projectKey, { title, bodyMd })`
- `updateDoc(ctx, id, { title?, bodyMd?, pinned?, expectedVersion? })`, which throws a `conflict` `CoreError` with the current version and editor when `expectedVersion` is stale
- `editDoc(ctx, id, { oldText, newText })`
- `addFile(ctx, projectKey, upload)`, which turns Markdown into a Doc (§4.5)
- `deleteDocument` and `restoreDocument`

Rules:

- Every function checks token scope and project restrictions through the existing helpers.
- Every content or title change bumps `version`, updates `updated_at`/`updated_by`, reindexes FTS and records activity, all in one transaction.
- Activity coalescing: if the latest activity row for this Doc is a `doc.edited` by the same actor less than 10 minutes old, its timestamp is updated instead of inserting a new row.

`trash.ts` gains `document` as an item kind. Purging removes the row, and the existing attachment sweep then deletes the files.

### 6.3 HTTP API

All routes are under `/api`, session-authenticated, with the usual Origin-check CSRF protection.

| Method & path                       | Purpose                                                                  |
| ----------------------------------- | ------------------------------------------------------------------------ |
| `GET    /projects/:key/docs`        | List (`?q=&sort=`)                                                       |
| `POST   /projects/:key/docs`        | Create a Doc                                                             |
| `POST   /projects/:key/docs/upload` | Raw-body upload (same streaming path as ticket attachments)              |
| `GET    /docs/:id`                  | One Doc or File                                                          |
| `PATCH  /docs/:id`                  | Title, body, pin, with `baseVersion`; 409 with current state on conflict |
| `DELETE /docs/:id`                  | Move to Trash                                                            |
| `POST   /docs/:id/attachments`      | Image pasted or dropped into a Doc                                       |

File bytes keep coming from the existing `GET /files/:id`, with the same rules: only images and PDFs are served inline, everything else as a download.

### 6.4 Framing PDFs (security)

Helm currently sends `X-Frame-Options: DENY` and `frame-ancestors 'none'` on every response, which would stop the PDF viewer from showing Helm's own PDFs. The change:

- `GET /files/:id` responses for `application/pdf` only send `X-Frame-Options: SAMEORIGIN` and `Content-Security-Policy: frame-ancestors 'self'`.
- The app's CSP gains `frame-src 'self'`.
- Everything else keeps `DENY`, and other sites still can't frame Helm. Uploaded HTML and SVG are still never rendered.

### 6.5 Web UI

- **Routes:** `p/$key/docs/index.tsx` and `p/$key/docs/$docId.tsx`, both lazy-loaded.
- **Data:** a TanStack Query `docsQuery(projectKey)` for the list, and `docQuery(id)` for one item. Mutations update the cache optimistically, as tickets do.
- **Editor:** reuses `MarkdownEditor`, so the `/` menu, `@` mentions, code highlighting and image paste behave the same. `@` suggestions add a Docs group. Doc chips reuse the ticket-ref chip styling with a document icon.
- **Autosave:** a debounced save hook that sends `baseVersion` and handles the 409 banner (§4.3).
- **Upload:** a page-level drop zone. Uploads use the same raw-body helper as ticket attachments.

### 6.6 Limits

- Doc body: 200 KB of Markdown, the same as ticket descriptions.
- Files: `HELM_MAX_UPLOAD_MB` (default 50 MB).
- Titles: 300 characters.
- No limit on the number of Docs per project.

---

## 7. Testing

- **Core (Vitest):** create/update/edit rules, version conflicts, `edit_doc` uniqueness, Markdown-upload conversion (heading → title, invalid UTF-8 → File), activity coalescing, trash and restore, token scope and project restrictions, and project deletion cascading to Docs and files.
- **Migration:** upgrading a v1.0 database keeps every existing ticket attachment and passes a foreign-key check.
- **HTTP:** the 409 conflict body, and framing headers only on PDFs.
- **MCP:** each new tool, and Docs appearing in `get_project`.
- **E2E (Playwright):** create a Doc, type, reload and see it saved; upload a PDF and a `.md` file; mention a Doc from a ticket and follow the chip; delete a Doc and restore it from the Trash.

## 8. Build plan

1. **Data and core:** migration, `documents.ts`, search, trash and activity, with unit tests.
2. **API and MCP:** HTTP routes, framing headers, MCP tools, `get_project` changes, with tests.
3. **UI:** Docs list, Doc editor with autosave and conflict banner, File viewer, uploads and drop zone.
4. **Integration:** `@` Doc mentions and chips, ⌘K entries, activity descriptions, README and spec updates, E2E tests.
5. **Release** v1.1.0 (tag, then update the pinned image on the VPS).
