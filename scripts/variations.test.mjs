import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { checkBoard } from '../host/board-core.js';
import { initialVariationBoard, variationResult, variationTaskText } from '../host/variations-core.js';
import { saveVariations } from '../bin/variations.mjs';

const manifest = {
  app: { serve: './app' }, screens: [{ id: 'menu', title: 'Menu', path: '#/menu' }, { id: 'menu@2', variantOf: 'menu', variant: 2, path: '#/menu' }],
  canvas: { sections: [{ title: 'App', screens: ['menu'] }] },
};
const context = {
  screen: 'menu', path: '#/menu', brief: 'Put the prices first', keep: ['copy', 'colours'], appFolder: './app',
  variants: [{ id: 'menu@3', variant: 3 }, { id: 'menu@4', variant: 4 }],
  source: { framework: 'react', components: ['Menu'], file: 'src/Menu.jsx:10' },
};

test('variation task carries the direction, constraints, implementation, source and verification', () => {
  const text = variationTaskText(context, 'Menu');
  for (const fragment of [
    'Make 2 variations of Menu', context.brief, 'copy, brand colours', 'Base screen: menu · app path #/menu',
    'react · <Menu> · src/Menu.jsx:10', 'App folder: ./app', 'menu@3: implement behind Flowstage.variant === 3',
    'menu@4: implement behind Flowstage.variant === 4', '{variant}', 'Preserve the base rendering', 'flowstage check',
    '#/capture?screen=menu', 'before.png', 'after.png', 'flowstage diff', 'under 0.1%', 'byte for byte',
    'screen=menu%403', 'screen=menu%404', 'picture paths', '<variant id>: <what changed>',
  ]) assert.ok(text.includes(fragment), fragment);
  assert.doesNotMatch(variationTaskText({ ...context, source: null }, 'Menu'), /Design source hint/);
});

test('a completion reply yields one summary per variant and clears when reopened', () => {
  const task = {
    task: { status: 'done', at: 'now' },
    replies: [
      { kind: 'agent', created: 'now', text: '- menu@3: Compact list\nmenu@4: Larger art' },
      { created: 'later', text: 'menu@3: user reply' },
    ],
  };
  assert.equal(variationResult(task, 'menu@3'), 'Compact list');
  assert.equal(variationResult(task, 'menu@4'), 'Larger art');
  assert.equal(variationResult(task, 'menu@5'), 'Ready to review');
  assert.equal(variationResult({ ...task, task: { status: 'open' } }, 'menu@3'), null);
});

test('creation and cancellation save one linked task, its page and only the allocated variants', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'flowstage-variations-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const manifestName = 'flowstage.json', commentsName = 'comments.json';
  const read = (name) => JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8'));
  fs.writeFileSync(path.join(dir, manifestName), JSON.stringify(manifest));
  const save = (request) => saveVariations(dir, manifestName, commentsName, request);
  const request = { action: 'make-variations', base: null, screen: 'menu', count: 3, brief: context.brief, keep: context.keep, source: context.source };
  assert.equal(save({ ...request, count: 5 }).status, 400);
  assert.equal(fs.existsSync(path.join(dir, commentsName)), false);
  const result = save(request);
  assert.equal(result.status, 200);
  assert.equal(save(request).status, 409);
  const [task] = read(commentsName).comments;
  assert.equal(read(commentsName).comments.length, 1);
  assert.equal(task.task.status, 'open');
  assert.ok(task.task.sent);
  const ids = ['menu@3', 'menu@4', 'menu@5'];
  assert.deepEqual(task.context.variants.map(({ id }) => id), ids);
  assert.deepEqual(task.context.source, context.source);
  const [original, page] = result.board.pages;
  assert.deepEqual(original, initialVariationBoard(manifest).pages[0]);
  assert.equal(page.iteration.request, task.id);
  assert.equal(page.items[0].title, context.brief);
  assert.ok(page.items.slice(1).every((item, i, items) => item.y === items[0].y && item.parent === page.items[0].id));
  assert.ok(page.items[2].x > page.items[1].x);
  assert.deepEqual(page.items.slice(1).map(({ screen }) => screen), ids);
  assert.deepEqual(checkBoard(result.board, ['menu', 'menu@2', ...ids]).errs, []);
  const cancel = { action: 'cancel-variations', base: result.base, page: result.page, request: task.id };
  assert.equal(save({ ...cancel, request: 'another-task' }).status, 409);

  const commentsFile = path.join(dir, commentsName);
  fs.writeFileSync(commentsFile, JSON.stringify({ comments: [{ ...task, task: { status: 'done' } }] }));
  assert.equal(save(cancel).status, 409);
  fs.writeFileSync(commentsFile, JSON.stringify({ comments: [task] }));
  assert.equal(save(cancel).status, 200);
  assert.deepEqual(read(manifestName), manifest);
  assert.deepEqual(read('flowstage.board.json').pages, JSON.parse(JSON.stringify([original])));
  assert.deepEqual(read(commentsName).comments, []);
});
