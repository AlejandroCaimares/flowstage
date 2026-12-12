import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { argsToTweaks, checkComponentsConfig, galleryStories, groupStories, preparedStory, readStoryIndex, storybookBase, storyUrl } from '../host/components-core.js';
import { readStorybook, storybookFile } from '../bin/components.mjs';
import { addPage } from '../host/pages-core.js';

const fixture = (name) => new URL('./fixtures/storybook/' + name + '/index.json', import.meta.url);

test('modern Storybook index groups stories by title and skips docs', async () => {
  const stories = readStoryIndex(JSON.parse(await fs.readFile(fixture('storybook-static'))));
  const groups = groupStories(stories);
  assert.deepEqual([...groups.keys()], ['Actions / Button', 'Feedback / Order status']);
  assert.deepEqual(groups.get('Actions / Button').map(({ title }) => title), ['Primary', 'Quiet']);
  assert.equal(stories[0].id, 'storybook:actions-button--primary');
  assert.equal(readStoryIndex(JSON.parse(await fs.readFile(fixture('storybook-60')))).length, 60);
});

test('older indexes use the same story shape and skip docs-only entries', () => {
  const stories = readStoryIndex({ v: 3, stories: {
    'button--primary': { kind: 'Button', story: 'Primary', args: { disabled: false } },
    'button--docs': { title: 'Button', name: 'Docs', parameters: { docsOnly: true } },
  } });
  assert.equal(stories.length, 1);
  assert.equal(stories[0].title, 'Primary');
  assert.equal(stories[0].group, 'Button');
  assert.equal(stories[0].controls[0].type, 'toggle');
});

test('the Storybook reader falls back to stories.json on a bad index', async () => {
  const seen = [];
  const stories = await readStorybook((name) => {
    seen.push(name);
    return name === 'index.json' ? '<html>Not found</html>' : '{"stories":{"one":{"title":"Button"}}}';
  });
  assert.deepEqual(seen, ['index.json', 'stories.json']);
  assert.equal(stories[0].storyId, 'one');
  await assert.rejects(() => readStorybook(() => '{}'), /Could not read/);
});

test('args map to toggles, numbers, text, color and options', () => {
  const controls = argsToTweaks({ disabled: false, count: 2, label: 'Order now', accent: '#abc', size: 'small', child: {}, hidden: 'x' },
    { size: { options: ['small', 'large'] }, hidden: { control: false } });
  assert.deepEqual(controls.map(({ type }) => type), ['toggle', 'number', 'text', 'color', 'select']);
  assert.equal(controls[3].default, '#aabbcc');
  assert.deepEqual(controls[4].options, ['small', 'large']);
});

test('preview channels use initial args and ignore unrelated messages', () => {
  const data = { key: 'storybook-channel', event: { type: 'storyPrepared', args: [{ id: 'button--primary',
    initialArgs: { disabled: false }, args: { disabled: true } }] } };
  assert.equal(preparedStory(JSON.stringify(data)).controls[0].default, false);
  assert.equal(preparedStory('bad json'), null);
  assert.equal(preparedStory({ ...data, key: 'other' }), null);
});

test('story URL retains the deployment subpath and restricts arg overrides', () => {
  const base = storybookBase('https://example.com/catalog/index.html?path=/story/button#old');
  const controls = argsToTweaks({ name: 'Menu', active: false, accent: '#abc', count: 0, size: 'M' }, { size: { options: ['M', 'L'] } });
  const url = new URL(storyUrl(base, 'button/a & b', controls, {
    name: 'Hi;active:true', active: true, accent: '#123456', count: -0.5, size: 'XL', extra: 'ignored',
  }));
  assert.equal(url.pathname, '/catalog/iframe.html');
  assert.equal(url.searchParams.get('id'), 'button/a & b');
  assert.equal(url.searchParams.get('viewMode'), 'story');
  assert.equal(url.searchParams.get('args'), 'active:true;accent:!hex(123456);count:-0.5');
});

test('gallery names are deduplicated and encoded as route values', () => {
  const stories = galleryStories({ gallery: '#/__components?name={name}', names: ['Button & icon', 'Button & icon'] });
  assert.equal(stories.length, 1);
  assert.equal(stories[0].path, '#/__components?name=Button%20%26%20icon');
});

test('components config validates URL, command and gallery source forms', () => {
  for (const storybook of ['storybook-static/', 'http://localhost:6006', { command: 'storybook --port {port}' }]) {
    assert.deepEqual(checkComponentsConfig({ storybook }), []);
  }
  for (const storybook of ['file:///secret', 'http://user:pwd@example.com/', '../secret', { command: 'storybook' }]) {
    assert.equal(checkComponentsConfig({ storybook }).length, 1);
  }
  assert.equal(checkComponentsConfig({ gallery: '//example.com/{name}', names: 42 }).length, 2);
});

test('static storybook files must resolve inside the configured folder', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'fs-component-files-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const root = path.join(dir, 'book');
  await fs.mkdir(root);
  await fs.writeFile(path.join(root, 'iframe.html'), '');
  await fs.writeFile(path.join(dir, 'outside.html'), '');
  await fs.symlink(path.join(dir, 'outside.html'), path.join(root, 'outside.html'));
  assert.equal(await storybookFile(await fs.realpath(root), 'iframe.html'), await fs.realpath(path.join(root, 'iframe.html')));
  assert.equal(await storybookFile(root, '..%2Foutside.html'), null);
  assert.equal(await storybookFile(root, 'outside.html'), null);
});

test('component pages use their own kind and unique names', () => {
  const first = addPage({ pages: [] }, 'components');
  const second = addPage(first.board, 'components');
  assert.equal(first.page.kind, 'components');
  assert.equal(second.page.name, 'Components 2');
  assert.notEqual(first.page.id, second.page.id);
});
