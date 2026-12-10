import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  addDocAttachment,
  addDocumentFile,
  attachmentForDownload,
  CoreError,
  createDoc,
  createProject,
  deleteDocument,
  deleteProject,
  editDoc,
  getDocument,
  listActivity,
  listDocuments,
  listTrash,
  markdownToDoc,
  purgeTrash,
  restoreFromTrash,
  searchDocuments,
  sweepAttachments,
  updateDoc,
  updateProject,
} from '../../src/server/core/index.ts';
import { tempDir } from '../helpers.ts';
import { coreSetup, DAY, MIN } from './helpers.ts';

function setup() {
  const s = coreSetup();
  createProject(s.owner, { name: 'Website', key: 'WEB' });
  createProject(s.owner, { name: 'Infra', key: 'OPS' });
  const dir = tempDir('helm-docs-');
  /** Simulates the HTTP/MCP adapter having streamed an upload to a temp file. */
  const upload = (filename: string, mime: string, content: string | Buffer) => {
    const buf = Buffer.from(content);
    mkdirSync(join(dir, '.tmp'), { recursive: true });
    const tempPath = join(dir, '.tmp', `${Math.random().toString(36).slice(2)}`);
    writeFileSync(tempPath, buf);
    return {
      filename,
      mime,
      size: buf.length,
      sha256: createHash('sha256').update(buf).digest('hex'),
      tempPath,
    };
  };
  return { ...s, dir, upload };
}

const errorOf = (fn: () => unknown) => {
  try {
    fn();
  } catch (err) {
    return err as CoreError;
  }
  throw new Error('expected an error');
};

describe('docs', () => {
  it('creates, edits and lists docs, pinned first then most recently updated', () => {
    const s = setup();
    const a = createDoc(s.owner, 'web', { title: 'Launch plan', bodyMd: 'Ship it' });
    expect(a).toMatchObject({ kind: 'doc', title: 'Launch plan', version: 1, projectKey: 'WEB' });
    s.advance(MIN);
    const b = createDoc(s.owner, 'WEB', {});
    expect(b.title).toBe('Untitled');
    s.advance(MIN);
    updateDoc(s.owner, a.id, { bodyMd: 'Ship it on Friday' });
    expect(listDocuments(s.owner, 'WEB').map((d) => d.id)).toEqual([a.id, b.id]);
    updateDoc(s.owner, b.id, { pinned: true });
    expect(listDocuments(s.owner, 'WEB').map((d) => d.id)).toEqual([b.id, a.id]);

    const got = getDocument(s.owner, a.id);
    expect(got).toMatchObject({ bodyMd: 'Ship it on Friday', version: 2 });
    // Pinning isn't an edit: no version bump.
    expect(getDocument(s.owner, b.id).version).toBe(1);
    expect(listDocuments(s.owner, 'OPS')).toEqual([]);
  });

  it('refuses a save based on an old version, returning the current doc', () => {
    const s = setup();
    const doc = createDoc(s.owner, 'WEB', { title: 'Spec', bodyMd: 'v1' });
    const agent = s.token({ name: 'Claude Code' });
    updateDoc(agent, doc.id, { bodyMd: 'agent edit', baseVersion: 1 });
    const err = errorOf(() => updateDoc(s.owner, doc.id, { bodyMd: 'mine', baseVersion: 1 }));
    expect(err.kind).toBe('conflict');
    expect(err.extra?.current).toMatchObject({ bodyMd: 'agent edit', version: 2 });
    // Without a base version (or with the current one) it saves.
    expect(updateDoc(s.owner, doc.id, { bodyMd: 'mine', baseVersion: 2 }).version).toBe(3);
  });

  it('edit_doc replaces exactly one passage', () => {
    const s = setup();
    const doc = createDoc(s.owner, 'WEB', { title: 'Plan', bodyMd: 'one two two three' });
    expect(editDoc(s.owner, doc.id, { oldText: 'one', newText: 'uno $&' }).bodyMd).toBe(
      'uno $& two two three',
    );
    expect(
      errorOf(() => editDoc(s.owner, doc.id, { oldText: 'two', newText: '2' })).message,
    ).toMatch(/appears 2 times/);
    expect(
      errorOf(() => editDoc(s.owner, doc.id, { oldText: 'four', newText: '4' })).message,
    ).toMatch(/wasn’t found/);
  });

  it('records activity, merging an author’s rapid edits into one entry', () => {
    const s = setup();
    const doc = createDoc(s.owner, 'WEB', { title: 'Notes' });
    for (let i = 0; i < 5; i++) {
      s.advance(MIN);
      updateDoc(s.owner, doc.id, { bodyMd: `draft ${i}` });
    }
    s.advance(11 * MIN);
    updateDoc(s.owner, doc.id, { bodyMd: 'later' });
    updateDoc(s.owner, doc.id, { title: 'Meeting notes' });
    const { items } = listActivity(s.owner, { documentId: doc.id });
    expect(items.map((i) => i.action)).toEqual([
      'doc.updated',
      'doc.updated',
      'doc.updated',
      'doc.created',
    ]);
    expect(items[0]).toMatchObject({
      documentTitle: 'Meeting notes',
      changes: { title: ['Notes', 'Meeting notes'] },
    });
  });

  it('respects token scope, project restrictions and archived projects', () => {
    const s = setup();
    const doc = createDoc(s.owner, 'WEB', { title: 'Private' });
    const opsOnly = s.token({ projectIds: [opsId(s)] });
    expect(errorOf(() => getDocument(opsOnly, doc.id)).kind).toBe('not_found');
    expect(errorOf(() => listDocuments(opsOnly, 'WEB')).kind).toBe('not_found');
    const reader = s.token({ scope: 'read' });
    expect(getDocument(reader, doc.id).title).toBe('Private');
    expect(errorOf(() => createDoc(reader, 'WEB', {})).kind).toBe('forbidden');
    expect(errorOf(() => deleteDocument(s.token({ scope: 'read-write' }), doc.id)).kind).toBe(
      'forbidden',
    );
    updateProject(s.owner, 'WEB', { archived: true });
    expect(errorOf(() => createDoc(s.owner, 'WEB', {})).message).toMatch(/archived/);
  });

  it('searches titles and bodies, optionally within one project', () => {
    const s = setup();
    const a = createDoc(s.owner, 'WEB', { title: 'Pricing research', bodyMd: 'Competitors' });
    createDoc(s.owner, 'OPS', { title: 'Backups', bodyMd: 'restic pricing on R2' });
    expect(searchDocuments(s.owner, 'pricing').map((h) => h.document.title)).toEqual([
      'Pricing research',
      'Backups',
    ]);
    const [hit] = searchDocuments(s.owner, 'pric', { projectKey: 'OPS' });
    expect(hit!.snippet).toContain('<mark>pricing</mark>');
    deleteDocument(s.owner, a.id);
    expect(searchDocuments(s.owner, 'research')).toEqual([]);
  });
});

describe('uploads', () => {
  it('turns Markdown into an editable doc, titled by its heading', () => {
    const s = setup();
    const doc = addDocumentFile(
      s.owner,
      'WEB',
      s.upload('plan.md', 'application/octet-stream', '﻿# Launch plan\r\n\r\nStep 1'),
      s.dir,
    );
    expect(doc).toMatchObject({ kind: 'doc', title: 'Launch plan', bodyMd: 'Step 1', file: null });
    expect(markdownToDoc('No heading here', 'notes.markdown')).toEqual({
      title: 'notes',
      bodyMd: 'No heading here',
    });
    expect(markdownToDoc('## Sub\nbody', 'x.md').title).toBe('x');
  });

  it('stores non-Markdown (and invalid UTF-8 Markdown) as a File', () => {
    const s = setup();
    const pdf = addDocumentFile(
      s.owner,
      'WEB',
      s.upload('spec.pdf', 'application/pdf', '%PDF-1.7 fake'),
      s.dir,
    );
    expect(pdf).toMatchObject({ kind: 'file', title: 'spec.pdf', bodyMd: '' });
    expect(pdf.file).toMatchObject({ mime: 'application/pdf', size: 13 });
    const row = attachmentForDownload(s.owner, pdf.file!.attachmentId);
    expect(readFileSync(join(s.dir, row.storagePath), 'utf8')).toBe('%PDF-1.7 fake');

    const bad = addDocumentFile(
      s.owner,
      'WEB',
      s.upload('broken.md', 'text/markdown', Buffer.from([0xff, 0xfe, 0x00])),
      s.dir,
    );
    expect(bad.kind).toBe('file');
    expect(errorOf(() => updateDoc(s.owner, pdf.id, { bodyMd: 'x' })).message).toMatch(/no text/);
    expect(updateDoc(s.owner, pdf.id, { title: 'Final spec.pdf' }).title).toBe('Final spec.pdf');
  });

  it('hides a doc’s files while it’s in the Trash and removes them after purging', () => {
    const s = setup();
    const doc = createDoc(s.owner, 'WEB', { title: 'With image' });
    const img = addDocAttachment(s.owner, doc.id, s.upload('a.png', 'image/png', 'png'), s.dir);
    const path = join(s.dir, attachmentForDownload(s.owner, img.id).storagePath);

    deleteDocument(s.owner, doc.id);
    expect(errorOf(() => attachmentForDownload(s.owner, img.id)).kind).toBe('not_found');
    expect(listTrash(s.owner)).toEqual([
      expect.objectContaining({ kind: 'document', id: doc.id, projectKey: 'WEB' }),
    ]);
    restoreFromTrash(s.owner, { kind: 'document', id: doc.id });
    expect(attachmentForDownload(s.owner, img.id).id).toBe(img.id);
    expect(listDocuments(s.owner, 'WEB')).toHaveLength(1);

    deleteDocument(s.owner, doc.id);
    s.advance(31 * DAY);
    expect(purgeTrash(s.owner, { olderThanRetention: true })).toMatchObject({ documents: 1 });
    sweepAttachments(s.owner, s.dir);
    expect(existsSync(path)).toBe(false);
  });

  it('deleting a project removes its docs and their search rows', () => {
    const s = setup();
    createDoc(s.owner, 'WEB', { title: 'Gone soon' });
    deleteProject(s.owner, 'WEB', 'WEB');
    expect(s.sqlite.prepare('SELECT count(*) AS n FROM documents').get()).toEqual({ n: 0 });
    expect(s.sqlite.prepare('SELECT count(*) AS n FROM documents_fts').get()).toEqual({ n: 0 });
  });
});

function opsId(s: ReturnType<typeof setup>) {
  return (s.sqlite.prepare("SELECT id FROM projects WHERE key = 'OPS'").get() as { id: string }).id;
}
