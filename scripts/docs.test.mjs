import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  DOCS_PAGE_KIND, DESIGN_SYSTEM_TYPE, checkManifestType, docTitle, escapeAttr, escapeHtml, isDesignSystem,
  plainTitle, renderInline, renderMarkdown, safeUrl, starterBoard, starterDoc, starterManifest, starterTokens,
} from '../host/docs-core.js';
import { docsPayload } from '../bin/docs.mjs';
import { checkBoard, serializeBoard } from '../host/board-core.js';
import { addPage } from '../host/pages-core.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI = path.join(ROOT, 'bin', 'flowstage.mjs');
const temps = [];
const tempDir = async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'flowstage-docs-test-'));
  temps.push(dir);
  return dir;
};
after(() => Promise.all(temps.map((dir) => fs.rm(dir, { recursive: true, force: true }))));

const checkIn = (dir) => spawnSync(process.execPath, [CLI, 'check', dir], { encoding: 'utf8' });

// ---------- Markdown: structure ----------

test('headings, paragraphs and skipTitle', () => {
  assert.equal(renderMarkdown('# Title\n\nintro'), '<h1>Title</h1>\n<p>intro</p>');
  assert.equal(renderMarkdown('## Sub\n\n### Deep'), '<h2>Sub</h2>\n<h3>Deep</h3>');
  assert.equal(renderMarkdown('# Title\n\ntext', { skipTitle: true }), '<p>text</p>');
  assert.equal(renderMarkdown('text\n\n## Sub', { skipTitle: true }), '<p>text</p>\n<h2>Sub</h2>');
});

test('lists nest, order, and render task checkboxes', () => {
  assert.equal(renderMarkdown('- a\n- b\n  - c'), '<ul><li>a</li><li>b<ul><li>c</li></ul></li></ul>');
  assert.equal(renderMarkdown('1. one\n2. two'), '<ol><li>one</li><li>two</li></ol>');
  assert.equal(renderMarkdown('- [x] done\n- [ ] todo'),
    '<ul><li><span class="dc-task" aria-hidden="true">☑</span> done</li><li><span class="dc-task" aria-hidden="true">☐</span> todo</li></ul>');
  assert.equal(renderMarkdown('- a\n\n- b'), '<ul><li>a</li></ul>\n<ul><li>b</li></ul>');
});

test('tables, blockquotes, rules and fenced code', () => {
  assert.equal(renderMarkdown('| A | B |\n| --- | ---: |\n| 1 | 2 |'),
    '<div class="dc-table-wrap"><table><thead><tr><th>A</th><th style="text-align:right">B</th></tr></thead>'
    + '<tbody><tr><td>1</td><td style="text-align:right">2</td></tr></tbody></table></div>');
  assert.equal(renderMarkdown('> quote\n> more'), '<blockquote><p>quote more</p></blockquote>');
  assert.equal(renderMarkdown('---'), '<hr>');
  assert.equal(renderMarkdown('```js\nconst a = 1 < 2;\n```'), '<pre class="dc-code" data-lang="js"><code>const a = 1 &lt; 2;</code></pre>');
});

test('inline marks and hard breaks', () => {
  assert.equal(renderInline('**bold** and *em* and ~~del~~ and `co<de>`'),
    '<strong>bold</strong> and <em>em</em> and <del>del</del> and <code>co&lt;de&gt;</code>');
  assert.equal(renderMarkdown('one  \ntwo'), '<p>one<br>two</p>');
  assert.equal(renderMarkdown('one\\\ntwo'), '<p>one<br>two</p>');
});

// ---------- Markdown: safety ----------

test('raw HTML is escaped, never passed through', () => {
  assert.equal(renderInline('<script>alert(1)</script>'), '&lt;script&gt;alert(1)&lt;/script&gt;');
  assert.equal(renderMarkdown('<div onclick="x">hi</div>'), '<p>&lt;div onclick=&quot;x&quot;&gt;hi&lt;/div&gt;</p>');
  assert.equal(renderMarkdown('<img src=x onerror=alert(1)>'), '<p>&lt;img src=x onerror=alert(1)&gt;</p>');
  assert.equal(escapeHtml('&<>"\''), '&amp;&lt;&gt;&quot;&#39;');
  assert.equal(escapeAttr('"`'), '&quot;&#96;');
});

test('only safe URLs become links or images', () => {
  assert.equal(safeUrl('https://example.com/a'), 'https://example.com/a');
  assert.equal(safeUrl('mailto:a@example.com'), 'mailto:a@example.com');
  assert.equal(safeUrl('#section'), '#section');
  assert.equal(safeUrl('/docs/a.md'), '/docs/a.md');
  assert.equal(safeUrl('images/a.png'), 'images/a.png');
  for (const bad of ['javascript:alert(1)', 'JaVaScRiPt:alert(1)', 'data:text/html,<b>x</b>', 'file:///etc/passwd', '//evil.example/x', 'vbscript:x', 'java\nscript:x', '']) {
    assert.equal(safeUrl(bad), null, bad);
  }
  assert.equal(renderInline('[x](javascript:alert(1))').includes('<a'), false);
  assert.equal(renderInline('[x](javascript:alert(1))').includes('javascript:'), false);
  assert.equal(renderInline('![a](data:text/html,x)'), 'a');
  assert.equal(renderInline('![a](file:///etc/passwd)'), 'a');
  assert.equal(renderInline('[ok](https://example.com)'),
    '<a href="https://example.com" rel="noreferrer noopener">ok</a>');
  assert.equal(renderInline('[local](/docs/a.md)'), '<a href="/docs/a.md">local</a>');
  assert.equal(renderInline('![alt](/images/a.png)'), '<img src="/images/a.png" alt="alt" loading="lazy">');
});

// ---------- titles ----------

test('plainTitle and docTitle', () => {
  assert.equal(plainTitle('**Bold** [link](/x) `code`'), 'Bold link code');
  assert.equal(docTitle('# Real title\n\ntext'), 'Real title');
  assert.equal(docTitle('Intro line\n\n# Later'), 'Later', 'the first H1 wins over earlier prose');
  assert.equal(docTitle('Intro line\n\nmore'), 'Intro line');
  assert.equal(docTitle('```js\ncode\n```\n\nlater', 'docs/guide.md'), 'guide');
  assert.equal(docTitle('', 'docs/getting-started.md'), 'getting-started');
  assert.equal(docTitle('', ''), 'Untitled');
});

// ---------- project type and starter project ----------

test('type is absent for apps and exactly "design-system" for design systems', () => {
  assert.equal(isDesignSystem({}), false);
  assert.equal(isDesignSystem({ type: DESIGN_SYSTEM_TYPE }), true);
  assert.deepEqual(checkManifestType({}), []);
  assert.deepEqual(checkManifestType({ type: 'design-system' }), []);
  assert.equal(checkManifestType({ type: 'app' }).length, 1);
  assert.equal(checkManifestType({ type: null }).length, 1);
});

test('starter board is Tokens, Components and Docs, and validates as a board', () => {
  const board = starterBoard();
  assert.deepEqual(board.pages.map((page) => [page.id, page.name, page.kind]), [
    ['tokens', 'Tokens', 'tokens'],
    ['components', 'Components', 'components'],
    ['docs', 'Docs', DOCS_PAGE_KIND],
  ]);
  assert.deepEqual(checkBoard(board, []), { errs: [], warns: [] });
  assert.deepEqual(checkBoard(starterBoard(), []), { errs: [], warns: [] });
  assert.deepEqual(checkBoard({ ...board, pages: [{ ...board.pages[0], kind: 'nope' }] }, []).errs.length, 1);
});

test('starter manifest is a design system with no screens, flows or app', () => {
  const m = starterManifest('Acme UI');
  assert.equal(m.type, 'design-system');
  assert.equal(m.name, 'Acme UI');
  assert.deepEqual(m.screens, []);
  assert.deepEqual(m.flows, []);
  assert.equal(m.app, undefined);
  assert.equal(starterManifest('Acme', { storybook: 'storybook-static/' }).components.storybook, 'storybook-static/');
  assert.equal(starterManifest('Acme').components, undefined);
});

test('starter tokens are DTCG with light and dark files and the same paths', () => {
  const files = starterTokens();
  assert.deepEqual(Object.keys(files), ['tokens/light.json', 'tokens/dark.json']);
  const paths = (json, prefix = '') => Object.entries(json).flatMap(([key, value]) =>
    value && typeof value === 'object' && '$value' in value ? [prefix + key] : value && typeof value === 'object' ? paths(value, prefix + key + '.') : []);
  assert.deepEqual(paths(files['tokens/light.json']), paths(files['tokens/dark.json']));
  assert.equal(files['tokens/light.json'].color.brand.primary.$value, '#6f4bd8');
  assert.equal(files['tokens/dark.json'].color.brand.primary.$value, '#b7a3ff');
});

test('starter doc names the project and the three pages', () => {
  const doc = starterDoc('Acme UI');
  assert.match(doc, /^# Acme UI design system/);
  assert.match(doc, /\*\*Tokens\*\*/);
  assert.match(doc, /\*\*Components\*\*/);
  assert.match(doc, /\*\*Docs\*\*/);
});

test('adding a Docs page gives the docs kind; the starter board already has one, so it is returned, not duplicated', () => {
  const board = starterBoard();
  const { board: next, page } = addPage(board, 'docs');
  assert.equal(next, board);
  assert.deepEqual([page.name, page.kind], ['Docs', 'docs']);
  const without = { ...board, pages: board.pages.filter((p) => p.kind !== 'docs') };
  const added = addPage(without, 'docs');
  assert.deepEqual([added.page.name, added.page.kind, added.page.items], ['Docs', 'docs', []]);
  assert.deepEqual(checkBoard(added.board, []), { errs: [], warns: [] });
});

// ---------- docs folder ----------

test('docsPayload reads only Markdown under docs/, sorted, with titles', async () => {
  const dir = await tempDir();
  await fs.mkdir(path.join(dir, 'docs', 'guides'), { recursive: true });
  await fs.writeFile(path.join(dir, 'docs', 'index.md'), '# Welcome\n\nHello.\n');
  await fs.writeFile(path.join(dir, 'docs', 'guides', 'start.md'), '# Get started\n');
  await fs.writeFile(path.join(dir, 'docs', 'notes.txt'), 'not markdown');
  await fs.writeFile(path.join(dir, 'docs', 'guides', 'image.png'), 'png');
  await fs.writeFile(path.join(dir, 'outside.md'), '# Outside\n');
  const { docs, problems } = await docsPayload(dir);
  assert.deepEqual(problems, []);
  assert.deepEqual(docs.map((doc) => doc.path), ['guides/start.md', 'index.md']);
  assert.deepEqual(docs.map((doc) => doc.title), ['Get started', 'Welcome']);
  assert.equal(docs[1].markdown, '# Welcome\n\nHello.\n');
});

test('docsPayload on a project without a docs folder is empty and does not throw', async () => {
  const dir = await tempDir();
  assert.deepEqual(await docsPayload(dir), { docs: [], problems: [] });
  assert.deepEqual(await docsPayload(path.join(dir, 'missing')), { docs: [], problems: [] });
});

// ---------- check: design-system rules are relaxed, app rules are not ----------

const writeProject = async (dir, manifest, board = starterBoard()) => {
  await fs.writeFile(path.join(dir, 'flowstage.json'), JSON.stringify(manifest, null, 2) + '\n');
  await fs.writeFile(path.join(dir, 'flowstage.board.json'), serializeBoard(board));
};

test('a design-system manifest without an app, screens or flows passes check', async () => {
  const dir = await tempDir();
  await writeProject(dir, starterManifest('Acme UI'));
  const r = checkIn(dir);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /design system/);
  assert.doesNotMatch(r.stdout, /error/);
});

test('the same manifest without type is still checked as an app', async () => {
  const dir = await tempDir();
  const { type, ...app } = starterManifest('Acme UI');
  await writeProject(dir, app);
  const r = checkIn(dir);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /app\.url/);
});

test('design-system screens and flows are not validated; app ones are', async () => {
  const screens = [{ id: 'home' }]; // no path
  const flows = [{ id: 'buy' }]; // no steps
  const ds = await tempDir();
  await writeProject(ds, { type: 'design-system', name: 'Acme', screens, flows });
  const d = checkIn(ds);
  assert.equal(d.status, 0, d.stdout + d.stderr);

  const app = await tempDir();
  await writeProject(app, { name: 'Acme', app: { url: 'http://localhost:3000' }, screens, flows });
  const a = checkIn(app);
  assert.equal(a.status, 1);
  assert.match(a.stdout, /has no path/);
  assert.match(a.stdout, /no steps/);
});

test('an unknown type is an error', async () => {
  const dir = await tempDir();
  await writeProject(dir, { type: 'app', name: 'Acme' });
  const r = checkIn(dir);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /type must be "design-system"/);
});

test('an app project is unchanged: examples/barista still passes with its screens and flows', async () => {
  const dir = await tempDir();
  await fs.cp(path.join(ROOT, 'examples', 'barista'), dir, { recursive: true });
  const r = checkIn(dir);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /13 screens · 4 flows/);
  assert.doesNotMatch(r.stdout, /design system/);
});
