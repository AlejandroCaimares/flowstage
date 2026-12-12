import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { createComponents } from '../bin/components.mjs';
import { checkComponentsConfig } from '../host/components-core.js';
import { findStoryUses } from '../host/where-used-core.js';

const dir = path.resolve('scripts/fixtures/external-storybooks');

test('keeps matching own and external story IDs and links to the external build', async () => {
  const manifest = { components: { storybook: 'own', sources: [{ name: 'Shared UI', path: 'shared' }] } };
  const components = createComponents({ dir, getManifest: () => manifest, noApp: true });
  const deck = await components.catalog();
  const [own, shared] = deck.stories;
  assert.equal(own.id, 'storybook:button--primary');
  assert.equal(own.importPath, 'src/Button.stories.jsx');
  assert.equal(shared.storyId, own.storyId);
  assert.match(shared.id, /^storybook:external:/);
  assert.equal(shared.sourceName, 'Shared UI');
  assert.equal(shared.importPath, undefined);
  assert.equal(findStoryUses(null, shared).status, 'external');
  assert.equal(await components.external.staticRoot(shared.sourceId), path.join(dir, 'shared'));
  assert.equal((await components.catalog({ includeExternal: false })).stories.length, 1);
});

test('an unreachable source keeps working stories visible and explains how to retry', async () => {
  const manifest = { components: { storybook: 'own', sources: [{ name: 'Missing', path: 'missing' }] } };
  const deck = await createComponents({ dir, getManifest: () => manifest, noApp: true }).catalog();
  assert.equal(deck.stories.length, 1);
  assert.match(deck.sources[0].message, /No Storybook build found/);
});

test('validates source names, allowed keys and locators', () => {
  assert.deepEqual(checkComponentsConfig({ sources: [
    { name: 'Folder', path: '../storybook-static' }, { name: 'Hosted', url: 'https://docs.example.org/' }, { name: 'Git', git: 'team/app' },
  ] }), []);
  for (const sources of [
    [{ name: 'Two addresses', path: 'shared', url: 'https://docs.example.org/' }],
    [{ name: 'Unknown field', path: 'shared', command: 'npm start' }],
    [{ name: 'Unsafe transport', git: 'file:///tmp/shared' }],
    [{ name: 'Credentials', url: 'https://user:pass@docs.example.org/' }],
    [{ name: 'Repeat', path: 'one' }, { name: 'repeat', path: 'two' }],
  ]) assert.equal(checkComponentsConfig({ sources }).length, 1);
});
