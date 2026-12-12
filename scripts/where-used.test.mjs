import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildWhereUsed, canonicalName, cleanName, componentsForScreens, findComponent, findStoryUses,
  mergeTrees, normalizeName, renameMap, storyComponentCandidates,
} from '../host/where-used-core.js';

const node = (name, children = [], file) => ({ name, ...(file && { file }), children });
const screens = [
  { id: 'menu', title: 'Menu' },
  { id: 'cart', title: 'Cart' },
  { id: 'profile', title: 'Profile' },
];
const menuTree = [node('App', [
  node('Header', [node('Button', [], 'src/Button.jsx')], 'src/Header.jsx'),
  node('ProductCard', [node('PriceTag')], 'src/ProductCard.jsx'),
  node('Button'),
])];
const cartTree = [node('App', [
  node('Header', [node('Button')]),
  node('CartLine', [node('PriceTag')]),
  node('Button'),
])];

test('component names ignore case, spaces, dashes, paths and a Component suffix', () => {
  assert.equal(cleanName('/app/src/ProductCard.jsx'), 'ProductCard');
  assert.equal(cleanName('src\\Order.Status.vue'), 'Order.Status');
  assert.equal(normalizeName('ProductCard'), 'productcard');
  assert.equal(normalizeName('product-card'), 'productcard');
  assert.equal(normalizeName('Product Card'), 'productcard');
  assert.equal(normalizeName('src/ProductCard.jsx'), 'productcard');
  assert.equal(normalizeName('ProductCardComponent'), 'productcard');
  assert.equal(normalizeName('IconButton'), 'iconbutton');
  assert.equal(normalizeName('  '), '');
});

test('per-screen trees merge into one component forest with screens and files', () => {
  const merged = mergeTrees([
    { screen: 'menu', framework: 'react', tree: menuTree },
    { screen: 'cart', framework: 'react', tree: cartTree },
  ]);
  const button = merged.components.get('button');
  assert.deepEqual([...button.screens], ['menu', 'cart']);
  assert.deepEqual([...button.files], ['src/Button.jsx']);
  assert.deepEqual([...button.parents].sort(), ['app', 'header']);
  const price = merged.components.get('pricetag');
  assert.deepEqual([...price.screens], ['menu', 'cart']);
  assert.deepEqual([...price.parents].sort(), ['cartline', 'productcard']);
  assert.deepEqual(merged.screenComponents.get('menu'), ['App', 'Header', 'Button', 'ProductCard', 'PriceTag']);
  assert.deepEqual(merged.tree.map((root) => root.name), ['App']);
  assert.ok(merged.tree[0].children.some((child) => child.name === 'Header'));
});

test('the same component nested under several parents is one node, and recursion stops', () => {
  const merged = mergeTrees([{ screen: 'menu', tree: [node('List', [node('List', [node('Row')])])] }]);
  assert.equal([...merged.components.keys()].sort().join(), 'list,row');
  assert.deepEqual([...merged.components.get('list').parents], []);
  const built = buildWhereUsed({ screens, records: [{ screen: 'menu', framework: 'react', tree: [node('List', [node('List')])] }] });
  assert.equal(built.components.find((component) => component.name === 'List').children.length, 0);
  assert.deepEqual(built.tree.map((root) => root.name), ['List']);
});

test('renames resolve old component names to the current one', () => {
  assert.equal(canonicalName('IconButton', { IconButton: 'ButtonIcon' }), 'ButtonIcon');
  assert.equal(canonicalName('icon-button', [{ from: 'IconButton', to: 'ButtonIcon' }]), 'ButtonIcon');
  assert.equal(renameMap({ 'Icon Button': 'ButtonIcon' }).get('iconbutton'), 'ButtonIcon');
  const merged = mergeTrees([
    { screen: 'menu', tree: [node('IconButton')] },
    { screen: 'cart', tree: [node('ButtonIcon')] },
  ], { renames: { IconButton: 'ButtonIcon' } });
  assert.deepEqual([...merged.components.keys()], ['buttonicon']);
  assert.deepEqual([...merged.components.get('buttonicon').screens], ['menu', 'cart']);
});

test('story titles match component names; galleries use their own name', () => {
  const index = buildWhereUsed({
    screens,
    records: [
      { screen: 'menu', framework: 'react', tree: menuTree },
      { screen: 'cart', framework: 'react', tree: cartTree },
    ],
  });
  const primary = findStoryUses(index, { group: 'Actions / Button', title: 'Primary', id: 'storybook:actions-button--primary', storyId: 'actions-button--primary' });
  assert.equal(primary.status, 'ok');
  assert.deepEqual(primary.names, ['Button']);
  assert.deepEqual(primary.screens.map((screen) => screen.id), ['menu', 'cart']);
  const gallery = findStoryUses(index, { group: 'Gallery', title: 'Product Card', id: 'gallery:Product Card' });
  assert.deepEqual(gallery.names, ['ProductCard']);
  assert.deepEqual(gallery.screens.map((screen) => screen.id), ['menu']);
  assert.equal(findStoryUses(index, { group: 'Actions / Button', title: 'Ghost' }).status, 'ok');
  assert.equal(findStoryUses(index, { group: 'Other / Missing', title: 'No' }).status, 'unmatched');
});

test('story candidates are the group leaf, gallery title and story id group', () => {
  assert.deepEqual(storyComponentCandidates({ group: 'Actions / Button', title: 'Primary', id: 'storybook:actions-button--primary', storyId: 'actions-button--primary' }), ['Button', 'actions-button']);
  assert.deepEqual(storyComponentCandidates({ group: 'Gallery', title: 'ProductCard', id: 'gallery:ProductCard' }), ['ProductCard']);
  assert.deepEqual(storyComponentCandidates({ group: '', title: 'Loose', id: 'storybook:loose--one', storyId: 'loose--one' }), ['loose']);
  assert.deepEqual(storyComponentCandidates({ group: 'Example/Button', title: 'Primary', component: 'FancyButton', id: 'storybook:example-button--primary', storyId: 'example-button--primary' }), ['Button', 'FancyButton', 'example-button']);
});

test('renames make old stories find the current component, and current stories find old trees', () => {
  const index = buildWhereUsed({
    screens,
    renames: { IconButton: 'ButtonIcon' },
    records: [
      { screen: 'menu', framework: 'vue', tree: [node('IconButton')] },
      { screen: 'cart', framework: 'vue', tree: [node('ButtonIcon')] },
    ],
  });
  assert.deepEqual(findStoryUses(index, { group: 'Actions / IconButton' }).names, ['ButtonIcon']);
  assert.deepEqual(findStoryUses(index, { group: 'Actions / ButtonIcon' }).screens.map((screen) => screen.id), ['menu', 'cart']);
  assert.equal(findComponent(index, 'IconButton').name, 'ButtonIcon');
});

test('screens without a recorded tree are unscanned, not empty', () => {
  const index = buildWhereUsed({
    screens,
    records: [{ screen: 'menu', framework: 'react', tree: menuTree }],
  });
  assert.equal(index.available, true);
  assert.equal(index.complete, false);
  assert.deepEqual(index.screens.map((screen) => screen.status), ['ok', 'unscanned', 'unscanned']);
  assert.equal(index.scanned, 1);
  assert.equal(index.total, 3);
});

test('canvas-rendered and componentless apps say why the map is unavailable', () => {
  const canvas = buildWhereUsed({ screens, records: [], canvas: true });
  assert.equal(canvas.available, false);
  assert.equal(canvas.reason, 'canvas');
  const none = buildWhereUsed({
    screens: [{ id: 'menu', title: 'Menu' }],
    records: [{ screen: 'menu', framework: null, tree: [] }],
  });
  assert.equal(none.available, false);
  assert.equal(none.reason, 'none');
  const unavailable = buildWhereUsed({
    screens: [{ id: 'menu', title: 'Menu' }],
    records: [{ screen: 'menu', unavailable: true }],
  });
  assert.equal(unavailable.reason, 'none');
  const unscanned = buildWhereUsed({ screens, records: [] });
  assert.equal(unscanned.reason, 'unscanned');
});

test('a section asks for the components its screens use, most used first', () => {
  const index = buildWhereUsed({
    screens,
    records: [
      { screen: 'menu', framework: 'react', tree: menuTree },
      { screen: 'cart', framework: 'react', tree: cartTree },
      { screen: 'profile', framework: 'react', tree: [node('App', [node('Button')])] },
    ],
  });
  const used = componentsForScreens(index, ['menu', 'cart']);
  assert.deepEqual(used.map((component) => component.name), ['App', 'Button', 'Header', 'PriceTag', 'CartLine', 'ProductCard']);
  assert.deepEqual(used[0].screens, ['menu', 'cart']);
  assert.deepEqual(componentsForScreens(index, ['profile']).map((component) => component.name), ['App', 'Button']);
  assert.deepEqual(componentsForScreens(index, ['missing']), []);
});

test('the map is serializable, stable, and says which framework it read', () => {
  const index = buildWhereUsed({
    screens,
    records: [
      { screen: 'cart', framework: 'react', tree: cartTree },
      { screen: 'menu', framework: 'react', tree: menuTree },
    ],
  });
  const round = JSON.parse(JSON.stringify(index));
  assert.equal(round.framework, 'react');
  assert.deepEqual(round.components.map((component) => component.name), ['App', 'Button', 'CartLine', 'Header', 'PriceTag', 'ProductCard']);
  assert.deepEqual(round.components[0].screens, ['menu', 'cart']);
  assert.equal(findComponent(round, 'button').screens.length, 2);
});
