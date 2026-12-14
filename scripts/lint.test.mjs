import test from 'node:test';
import assert from 'node:assert/strict';
import { checks, findingKey, groupFindings, taskText } from '../host/lint-core.js';

const button = { label: { tag: 'button', name: 'checkout' }, selector: '#pay', control: 'button',
  components: [], rules: [0], file: 'Checkout.vue', declarations: { color: '#fff' } };
const inspect = checks(
  [{ path: 'color.text', type: 'color', value: '#111', modes: { dark: '#fff' } }],
  [{ id: 'storybook:button--quiet', group: 'Actions / Button', title: 'Quiet' }],
  { OldButton: 'Button' }, [{ doc: 'actions.md', message: 'Specify type' }], 'dark');

test('design lint connects guide, catalog and theme findings to a screen and agent task', () => {
  const findings = inspect({ screen: 'cart', title: 'Cart', path: '/cart' }, [button]);
  assert.deepEqual(findings.map((f) => f.kind), ['Docs', 'Components', 'Tokens']);
  assert.equal(new Set(findings.map(findingKey)).size, 3);
  const text = taskText(findings);
  for (const detail of ['Cart', '/cart', 'Checkout.vue', '#pay', 'actions.md', 'color.text', 'Button', 'flowstage check']) {
    assert.ok(text.includes(detail), detail);
  }
  assert.notEqual(findingKey(findings[0]), findingKey({ ...findings[0], screen: 'account' }));
});

test('a known component, renamed implementation or story does not suggest replacing itself', () => {
  for (const name of ['Button', 'OldButton']) {
    const nodes = [{ ...button, rules: [], components: [name], declarations: { color: 'var(--text)' } }];
    assert.deepEqual(inspect({ screen: 'cart' }, nodes), []);
  }
  assert.deepEqual(inspect({ story: 'gallery:Button' }, [button]).map((f) => f.kind), ['Docs', 'Tokens']);
});

test('repeated fixes share one instruction while keeping every independently sendable location', () => {
  const a = inspect({ screen: 'cart', title: 'Cart', mode: 'dark' }, [button]);
  const b = inspect({ story: 'gallery:Button', title: 'Button', mode: 'dark' }, [{ ...button, selector: '#order' }]);
  const groups = groupFindings([...a, ...b, { ...a[2], mode: 'light' }]);
  assert.deepEqual(groups.map((g) => g.items.length), [2, 1, 2, 1]);
  const pair = groups[2].items;
  assert.deepEqual(pair.map(findingKey), [findingKey(a[2]), findingKey(b[1])]);
  const text = taskText(pair);
  assert.equal(text.split('color.text').length, 2);
  for (const detail of ['fix it once', 'cart', 'gallery:Button', '#pay', '#order']) assert.ok(text.includes(detail));
});
