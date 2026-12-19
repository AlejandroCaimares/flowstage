import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { argsToTweaks, checkComponentsConfig, diffStoryArgs, galleryStories, groupStories, preparedStory, readStoryIndex, storyArgsTaskText, storybookBase, storyUrl } from '../host/components-core.js';
import { componentCatalog } from '../host/components-data.js';
import { readStorybook, storybookFile } from '../bin/components.mjs';
import { addPage } from '../host/pages-core.js';

const fixture = (name) => new URL('./fixtures/storybook/' + name + '/index.json', import.meta.url);

test('modern Storybook index groups stories by title and skips docs', async () => {
  const stories = readStoryIndex(JSON.parse(await fs.readFile(fixture('storybook-static'))));
  const groups = groupStories(stories);
  assert.deepEqual([...groups.keys()], ['Actions / Button', 'Feedback / Order status']);
  assert.deepEqual(groups.get('Actions / Button').map(({ title }) => title), ['Primary', 'Quiet']);
  assert.equal(stories[0].id, 'storybook:actions-button--primary');
  assert.equal(stories[0].args.label, 'Order a latte');
  assert.equal(readStoryIndex(JSON.parse(await fs.readFile(fixture('storybook-60')))).length, 60);
});

test('older indexes use the same story shape and skip docs-only entries', () => {
  const stories = readStoryIndex({ v: 3, stories: {
    'button--primary': { kind: 'Button', story: 'Primary', importPath: './Button.stories.js', args: { disabled: false } },
    'button--docs': { title: 'Button', name: 'Docs', parameters: { docsOnly: true } },
  } });
  assert.equal(stories.length, 1);
  assert.equal(stories[0].title, 'Primary');
  assert.equal(stories[0].group, 'Button');
  assert.equal(stories[0].importPath, './Button.stories.js');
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
  assert.deepEqual(preparedStory(data, { allowCurrentArgs: false }).args, { disabled: false });
  delete data.event.args[0].initialArgs;
  assert.deepEqual(preparedStory(data).args, { disabled: true });
  assert.equal(preparedStory(data, { allowCurrentArgs: false }), null);
  assert.equal(preparedStory('bad json'), null);
  assert.equal(preparedStory({ ...data, key: 'other' }), null);
});

test('story arg diffs return no changes for equal args, including nested objects and arrays', () => {
  assert.deepEqual(diffStoryArgs({ disabled: false }, { disabled: false }), []);
  assert.deepEqual(diffStoryArgs(
    { config: { rows: [{ label: 'A', size: 2 }], active: false } },
    { config: { active: false, rows: [{ size: 2, label: 'A' }] } },
  ), []);
  assert.deepEqual(diffStoryArgs({ config: [1, 2] }, { config: [2, 1] }),
    [{ name: 'config', before: [1, 2], after: [2, 1] }]);
});

test('story arg diffs include changed, added and removed args', () => {
  assert.deepEqual(diffStoryArgs({ count: 1, obsolete: false }, { count: 2, extra: null }), [
    { name: 'count', before: 1, after: 2 },
    { name: 'obsolete', before: false, after: undefined },
    { name: 'extra', before: undefined, after: null },
  ]);
});

test('catalog diffs overrides against saved index or prepared args and resets one story', () => {
  const catalog = componentCatalog({});
  const [story, other] = readStoryIndex({ entries: {
    first: { title: 'Button', args: { disabled: false, label: 'Save' } },
    second: { title: 'Button', args: { label: 'Open' } },
  } });
  catalog.set(story.id, { disabled: true });
  catalog.set(other.id, { label: 'Close' });
  assert.deepEqual(catalog.changes(story), [{ name: 'disabled', before: false, after: true }]);
  catalog.prepared(story, { args: { disabled: true, label: 'Save' }, controls: [] });
  assert.deepEqual(catalog.changes(story), []);
  catalog.set(story.id, {});
  catalog.invalidate();
  assert.deepEqual(catalog.values(story.id), {});
  assert.deepEqual(catalog.changes(story), []);
  assert.deepEqual(catalog.changes(other), [{ name: 'label', before: 'Open', after: 'Close' }]);
});

test('story task text locates the story, describes the requested change and asks for a rebuild', () => {
  const story = { group: 'Actions / Button', title: 'Primary', storyId: 'actions-button--primary', importPath: './Button.stories.ts' };
  const changes = diffStoryArgs({ label: 'Order', count: 1 }, { label: 'Pay', disabled: true });
  const update = storyArgsTaskText(story, changes);
  assert.match(update, /Actions \/ Button \/ Primary \(id: actions-button--primary\)/);
  assert.ok(update.includes('importPath: ./Button.stories.ts'));
  assert.ok(update.includes('Find the story file by its importPath.'));
  assert.ok(update.includes('Update the existing story’s args in its *.stories.* source file.'));
  assert.ok(update.includes('label: "Order" → "Pay"'));
  assert.ok(update.includes('count: 1 → (not set)'));
  assert.ok(update.includes('disabled: (not set) → true'));
  const add = storyArgsTaskText(story, changes, { newStory: true, storybook: { server: 'storybook-local' } });
  assert.ok(add.includes('Add a new named story export'));
  assert.ok(add.includes('Keep the existing story intact.'));
  assert.ok(add.includes('Use the Storybook MCP (server "storybook-local") to find the story file and check the story renders after the change.'));
  const withoutPath = storyArgsTaskText({ ...story, importPath: undefined }, changes, { newStory: true });
  assert.ok(withoutPath.includes('Add a new named story export'));
  assert.ok(withoutPath.includes('use the story title and id to locate the source'));
  assert.doesNotMatch(withoutPath, /importPath:|Storybook MCP/);
  for (const task of [update, add]) {
    assert.ok(task.endsWith('Rebuild Storybook (or tell the owner to) so Flowstage reads the new args.'));
  }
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

test('component pages use their own kind; a project keeps one, so a second add returns it', () => {
  const first = addPage({ pages: [] }, 'components');
  const second = addPage(first.board, 'components');
  assert.equal(first.page.kind, 'components');
  assert.equal(first.page.name, 'Components');
  assert.equal(second.page.id, first.page.id);
  assert.equal(second.board, first.board);
});

test('component sizes parse and clamp safely', async () => {
  const { previewSize, componentDevice, parseComponentDevice } = await import('../host/components-core.js');
  assert.deepEqual(previewSize([10.1, 9999]), [48, 2048]);
  assert.equal(previewSize([0, 180]), null);
  assert.equal(previewSize(['320', 180]), null);
  assert.equal(parseComponentDevice('component-preview@480x260').id, 'component-preview@480x260');
  assert.equal(parseComponentDevice('component-preview@0x260'), null);
  assert.equal(componentDevice([480,260]).h, 260);
});

test('category grouping, normalized tags and multi-word search', async () => {
  const { catalogEntries, normalizeTag, storyTags, matchesStory } = await import('../host/components-core.js');
  const stories = catalogEntries(readStoryIndex({entries:{
    search:{title:'Search/Results',name:'Empty'},
    payment:{title:'Checkout/Payment',name:'Panel'},
  }}),{'storybook:payment':{category:'Checkout',tags:['Route Planner'],kind:'block',summary:'Payment options'}});
  const payment = stories[1];
  assert.equal(normalizeTag(' Route Planner '),'route-planner');
  assert.deepEqual(storyTags(payment),['route-planner','checkout','payment','block']);
  for (const query of ['#checkout','#check*','panel options','route planner','payment #block']) assert.ok(matchesStory(payment,query),query);
  for (const query of ['#check','panel search','#checkout #search']) assert.ok(!matchesStory(payment,query),query);
  assert.deepEqual([...groupStories(stories,'category').keys()],['Checkout','Uncategorized']);
});

test('catalog accepts examples and validates metadata', () => {
  const config = entry => ({catalog:{'gallery:Example':entry}});
  assert.deepEqual(checkComponentsConfig(config({category:'Checkout',tags:['Payment'],of:'gallery:Panel',size:[480,260]})),[]);
  for (const entry of [{kind:'other'},{category:42},{tags:['']},{of:'gallery:Example'},{of:'bad'},{size:[0,180]},{size:[1,2,3]}]) {
    assert.ok(checkComponentsConfig(config(entry)).length,JSON.stringify(entry));
  }
});

test('source annotations and component structure enrich indexed previews', async t => {
  const { enrichStories } = await import('../bin/components.mjs');
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'fs-component-source-'));
  t.after(()=>fs.rm(root,{recursive:true,force:true}));
  await fs.writeFile(path.join(root,'Panel.stories.tsx'),"import { Panel } from './Panel';");
  await fs.writeFile(path.join(root,'Panel.tsx'),`/** @flowstage {"category":"Checkout","tags":["Payment"],"status":"ready"} */
export function Panel() { return <div style={{color:'var(--text)'}}><Search /></div>; }`);
  const stories=readStoryIndex({entries:{
    panel:{title:'Checkout/Panel',name:'Default',importPath:'./Panel.stories.tsx'},
    search:{title:'Search',name:'Default'},
  }});
  const [panel]=enrichStories(stories,root,{});
  assert.deepEqual(panel.entry,{file:'Panel.tsx',symbol:'Panel',tokens:['--text'],parts:['storybook:search'],category:'Checkout',tags:['Payment'],status:'ready'});
});

test('built story fingerprints change independently when one bundle changes', async t => {
  const { buildFingerprints }=await import('../bin/components.mjs');
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'fs-component-build-'));
  t.after(()=>fs.rm(root,{recursive:true,force:true}));
  await fs.writeFile(path.join(root,'Panel.stories.js'),'export const label = "Panel";');
  await fs.writeFile(path.join(root,'Search.stories.js'),'export const label = "Search";');
  const stories=readStoryIndex({entries:{
    panel:{title:'Checkout/Panel',importPath:'./Panel.stories.tsx'},
    search:{title:'Search',importPath:'./Search.stories.tsx'},
  }});
  const before=await buildFingerprints(root,stories);
  await fs.writeFile(path.join(root,'Panel.stories.js'),'export const label = "Other";');
  const after=await buildFingerprints(root,stories);
  assert.notEqual(before[0].builtHash,after[0].builtHash);
  assert.equal(before[1].builtHash,after[1].builtHash);
});

test('readiness score reads a Markdown heading or labelled value', async () => {
  const { readinessScore }=await import('../host/components-core.js');
  assert.deepEqual(readinessScore('# Panel\n\n## Readiness\n\n80%\n\n## Usage\n50%'),{value:80,max:100});
  assert.deepEqual(readinessScore('Readiness: 4/5'),{value:4,max:5});
  assert.equal(readinessScore('Readiness: 110%'),null);
});

test('an allow-listed library root provides source while traversal stays blocked', async t => {
  const { readWorkspaceCode }=await import('../bin/code.mjs');
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'fs-component-code-'));
  t.after(()=>fs.rm(root,{recursive:true,force:true}));
  const project=path.join(root,'project'), library=path.join(root,'library');
  await fs.mkdir(project); await fs.mkdir(library);
  await fs.writeFile(path.join(library,'Panel.tsx'),'export const Panel = () => null;');
  assert.equal(readWorkspaceCode(project,'Panel.tsx'),null);
  assert.equal(readWorkspaceCode(project,'Panel.tsx',library).text,'export const Panel = () => null;');
  assert.equal(readWorkspaceCode(project,'../library/Panel.tsx',library),null);
  await fs.symlink(path.join(library,'Panel.tsx'),path.join(project,'Panel.tsx'));
  assert.equal(readWorkspaceCode(project,'Panel.tsx'),null);
});
