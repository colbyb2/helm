// @vitest-environment jsdom
/**
 * Spike for TECH_SPEC §6.5: Markdown is Helm's storage format, and agents
 * write it directly. Loading agent-written Markdown into the editor and
 * saving it again must not rewrite it. "Stable" means:
 *   1. normalize(md) is a fixed point: a second round trip changes nothing
 *   2. the first round trip preserves meaning (compared after whitespace
 *      normalization), for the constructs agents commonly produce.
 */
import { Editor } from '@tiptap/core';
import { schemaExtensions } from '../../src/web/components/editor/extensions.tsx';
import { afterEach, describe, expect, it } from 'vitest';

const editors: Editor[] = [];
afterEach(() => editors.splice(0).forEach((e) => e.destroy()));

function roundTrip(md: string): string {
  const editor = new Editor({
    // Exactly the editor's schema, so this tests what users and agents get.
    extensions: schemaExtensions(),
    content: md,
    contentType: 'markdown',
  });
  editors.push(editor);
  return editor.getMarkdown();
}

const GOLDEN: Record<string, string> = {
  paragraphs:
    'First paragraph with **bold**, *italic*, `code` and ~~strike~~.\n\nSecond paragraph.',
  headings: '# Title\n\n## Section\n\n### Subsection\n\nBody text.',
  bullets: '- one\n- two\n  - nested\n- three',
  ordered: '1. first\n2. second\n3. third',
  tasks: '- [ ] todo item\n- [x] done item',
  link: 'See [the PR](https://github.com/example/repo/pull/42) for details.',
  docLink: 'Read [Launch plan](doc:0193a1b2-0000-7000-8000-000000000002) first.',
  codeBlock: '```ts\nconst x: number = 1;\nconsole.log(x);\n```',
  codeBlockPlain: '```\nno language here\n```',
  codeBlockUnknown: '```brainfuck\n++[>+<-]\n```',
  quote: '> A quoted line\n> continues here.',
  image: '![screenshot](attachment:0193a1b2-0000-7000-8000-000000000001)',
  table: '| Field | Value |\n| --- | --- |\n| status | done |\n| priority | high |',
  hr: 'Above\n\n---\n\nBelow',
  agentProgress: [
    '## Progress update',
    '',
    'Implemented the login flow. Remaining:',
    '',
    '- [x] Password + TOTP',
    '- [ ] Passkeys',
    '',
    'Relevant commit: `a1b2c3d`. Blocked by WEB-12.',
  ].join('\n'),
};

/**
 * Whitespace-insensitive comparison for "meaning preserved". Tiptap pads
 * table columns to align them, which is cosmetic, so table rows are
 * compared with padding collapsed.
 */
const loose = (s: string) =>
  s
    .replace(/\u00a0/g, ' ')
    .replace(/^\|.*\|$/gm, (row) => row.replace(/ {2,}/g, ' ').replace(/-{3,}/g, '---'))
    .replace(/[ \t]+$/gm, '')
    .replace(/\n{2,}/g, '\n\n')
    .trim();

describe('Markdown round trip through the editor', () => {
  for (const [name, md] of Object.entries(GOLDEN)) {
    it(`${name}: is a fixed point after one normalization`, () => {
      const once = roundTrip(md);
      expect(roundTrip(once)).toBe(once);
    });

    it(`${name}: preserves content`, () => {
      expect(loose(roundTrip(md))).toBe(loose(md));
    });
  }
});

describe('links', () => {
  const html = (md: string) => {
    const editor = new Editor({
      extensions: schemaExtensions(),
      content: md,
      contentType: 'markdown',
    });
    editors.push(editor);
    return editor.getHTML();
  };

  it('renders doc links as chips that resolve through /d/<id>', () => {
    const out = html('[Plan](doc:0193a1b2-0000-7000-8000-000000000002)');
    expect(out).toContain('class="helm-doc-ref"');
    expect(out).toContain('href="/d/0193a1b2-0000-7000-8000-000000000002"');
    expect(out).not.toContain('target=');
  });

  it('still drops unsafe link targets', () => {
    expect(html('[x](javascript:alert(1))')).not.toContain('javascript:');
  });
});
