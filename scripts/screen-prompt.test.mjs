import test from 'node:test';
import assert from 'node:assert/strict';
import { screenPrompt, queueScreenBuild } from '../host/screen-prompt.js';
import { emptyStore, applyOps } from '../host/comments-core.js';

const cart = { id: 'cart', title: 'Cart', path: '#/cart', links: [{ target: 'place', to: 'done' }] };
const done = { id: 'done', title: 'Confirmation', path: '#/done' };
const manifest = {
  name: 'Brew', components: { catalog: {
    'gallery:Button': { screens: ['cart'], file: 'button.ts', tokens: ['color.bg'] },
    'gallery:Receipt': { screens: ['done'] },
  } },
  flows: [{ id: 'buy', steps: [{ title: 'Order', do: { tap: 'place' } }] }],
};
const options = {
  manifest, theme: 'dark', base: 'https://test.example/project/', instructions: 'Support large text.',
  focus: { screen: 'cart', selector: '[data-fs="place"]', bindings: [
    { property: 'background-color', variable: '--bg', path: 'color.bg', value: '#333' },
  ] },
  model: { tokens: [{ path: 'color.bg', value: '#fff', modes: { dark: '#222' } }] },
};

test('screen prompt includes scoped references and separates live values from file values', () => {
  const prompt = screenPrompt({ ...options, screens: [cart] });
  for (const text of ['Support large text.', 'gallery:Button', 'button.ts', 'color.bg → #222',
    'var(--bg) · rendered #333', 'https://test.example/project/#/flow/buy?step=1',
    'theme=dark&layer=%5Bdata-fs%3D%22place%22%5D']) assert.ok(prompt.includes(text), text);
  assert.doesNotMatch(prompt, /gallery:Receipt/);
});

test('removing a screen also removes its selection, tokens and interaction links', () => {
  const prompt = screenPrompt({ ...options, screens: [done] });
  assert.match(prompt, /gallery:Receipt/);
  assert.doesNotMatch(prompt, /button.ts|color.bg|Selected layer|flow\/buy/);
});

test('sending multiple screens produces one sent task with the reviewed text', async () => {
  const store = emptyStore();
  const ctx = { prefs: { theme: 'dark' }, comments: {
    author: () => 'Tester', sentToast() {}, apply: ops => { applyOps(store, ops); return true; },
  } };
  assert.ok(await queueScreenBuild(ctx, [cart, done], 'Reviewed brief'));
  assert.equal(store.comments.length, 1);
  const [task] = store.comments;
  assert.ok(task.task.sent);
  assert.equal(task.text, 'Reviewed brief');
  assert.deepEqual(task.context.screens, ['cart', 'done']);
  assert.equal(task.anchor.screen, 'cart');
});
