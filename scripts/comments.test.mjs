import test from 'node:test';
import assert from 'node:assert/strict';
import { applyOps, lastActivity } from '../host/comments-core.js';

test('a thread counts as written in when its newest reply was left', () => {
  const at = (iso) => Date.parse(iso);
  const s = { comments: [{ id: 'c1', text: 'Calmer header', anchor: { view: 'canvas', screen: 'a', x: 1, y: 1 }, created: '2026-12-01T00:00:00Z', replies: [] }] };
  assert.equal(lastActivity(s.comments[0]), at('2026-12-01T00:00:00Z'));
  // Replies pulled from a published copy can arrive out of order.
  applyOps(s, [
    { op: 'reply', parent: 'c1', reply: { id: 'r1', text: 'Done?', created: '2026-12-05T00:00:00Z' } },
    { op: 'reply', parent: 'c1', reply: { id: 'r2', text: 'Older', created: '2026-12-03T00:00:00Z' } },
  ]);
  assert.equal(lastActivity(s.comments[0]), at('2026-12-05T00:00:00Z'));
  assert.equal(lastActivity({ text: 'By hand, no date' }), 0);
});

test('a comment written by hand without a replies list can be replied to', () => {
  const s = { comments: [{ id: 'c1', text: 'Hi', anchor: {} }] };
  assert.equal(applyOps(s, [{ op: 'reply', parent: 'c1', reply: { id: 'r1', text: 'Hello' } }]), 1);
  assert.equal(s.comments[0].replies.length, 1);
});
