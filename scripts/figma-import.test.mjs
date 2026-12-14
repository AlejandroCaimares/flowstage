import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import test from 'node:test';
import { importFigmaProject } from '../bin/figma-import.mjs';
import { createFigma } from '../bin/figma.mjs';
import { buildModel } from '../host/tokens-core.js';

const run = promisify(execFile);
const fixtures = (p) => fs.readFile(new URL('./fixtures/' + p, import.meta.url));
const url = 'https://www.figma.com/design/FixtureCoffee/Checkout';
const secret = 'fixture-secret-never-write';
const file = await fixtures('figma/import-file.json');
const variables = await fixtures('figma/variables.json');
const card = await fixtures('preview/card.png');

async function work(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'fs-figma-import-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const env = { ...process.env, FLOWSTAGE_HOME: path.join(dir, 'home'), FIGMA_TOKEN: '' };
  return { dir, env, read: async (file) => JSON.parse(await fs.readFile(path.join(dir, file), 'utf8')) };
}

test('REST fixtures produce screens, flows, variants, modes, references and one task per frame', async (t) => {
  const { dir, env, read } = await work(t);
  const calls = [];
  const result = await importFigmaProject({ url, into: dir }, { makeClient(opts) {
    return createFigma({ ...opts, token: secret, async fetchImpl(input, init) {
      const address = new URL(input);
      calls.push(address.pathname);
      assert.equal(address.protocol, 'https:');
      if (address.origin === 'https://s3-alpha-sig.figma.com') {
        assert.equal(init.headers, undefined, 'signed image requests never get the PAT');
        return new Response(card, { headers: { 'content-type': 'image/png' } });
      }
      assert.equal(address.origin, 'https://api.figma.com');
      assert.equal(init.headers['X-Figma-Token'], secret);
      assert.equal(init.redirect, 'error');
      if (address.pathname === '/v1/files/FixtureCoffee') return new Response(file);
      if (address.pathname.endsWith('/variables/local')) return new Response(variables);
      if (address.pathname === '/v1/images/FixtureCoffee') {
        return Response.json({ images: { '12:34': 'https://s3-alpha-sig.figma.com/menu.png', '12:35': 'https://s3-alpha-sig.figma.com/cart.png' } });
      }
      assert.fail('Unexpected fixture request');
    } });
  } });
  assert.deepEqual([result.screens, result.tasks], [2, 2]);
  assert.equal(calls.length, 5);
  const manifest = await read('flowstage.json');
  assert.equal(manifest.name, 'Coffee Checkout');
  assert.deepEqual(manifest.screens.map((s) => s.figmaNodeId), ['12:34', '12:35']);
  assert.equal(manifest.flows[0].steps[0].do.goto, manifest.screens[1].path);
  assert.ok(manifest.tweaks.some((tweak) => tweak.label === 'Density'));
  assert.ok(manifest.tweaks.some((tweak) => tweak.label === 'Token mode'));
  const tokens = await read(manifest.figma.tokens.file);
  assert.ok(buildModel([{ name: 'Figma', json: tokens }]).tokens.size);
  const comments = await read('comments.json');
  assert.deepEqual(comments.comments.map((c) => c.id), manifest.screens.map((s) => s.figmaImportTask));
  assert.ok(comments.comments.every((c) => c.task.status === 'open' && c.task.sent));
  const image = path.join(dir, '.flowstage', 'figma', 'images', 'FixtureCoffee-12-34.png');
  assert.deepEqual(await fs.readFile(image), card);
  for (const file of await fs.readdir(dir, { recursive: true, withFileTypes: true })) {
    if (file.isFile()) assert.equal((await fs.readFile(path.join(file.parentPath, file.name))).includes(secret), false, file.name);
  }
  assert.match((await run(process.execPath, ['bin/flowstage.mjs', 'check', dir], { env })).stdout, /2 screens.*1 flow/);
});

test('CLI without a Figma token queues per-frame MCP tasks and adds a page to existing web projects', async (t) => {
  const { dir, env, read } = await work(t);
  const initial = { name: 'Existing app', app: { serve: './site' }, screens: [{ id: 'home', path: '/' }], flows: [] };
  await fs.writeFile(path.join(dir, 'flowstage.json'), JSON.stringify(initial));
  await run(process.execPath, ['bin/flowstage.mjs', 'figma', 'import', url, '--frames', '12-34,12:35', '--into', dir], { env });
  const manifest = await read('flowstage.json');
  assert.deepEqual(manifest.app, initial.app);
  assert.deepEqual(manifest.screens[0], initial.screens[0]);
  assert.equal((await read('flowstage.board.json')).pages.length, 2);
  const { comments } = await read('comments.json');
  assert.equal(comments.length, 2);
  for (const task of comments) {
    for (const tool of ['get_metadata', 'get_design_context', 'get_screenshot', 'get_variable_defs']) assert.ok(task.text.includes(tool));
    assert.match(task.text, /plain HTML/);
  }
  assert.match((await run(process.execPath, ['bin/flowstage.mjs', 'check', dir], { env })).stdout, /3 screens/);
});

test('a token-free file link without selected nodes creates a discovery task', async (t) => {
  const { dir, env, read } = await work(t);
  await run(process.execPath, ['bin/flowstage.mjs', 'figma', 'import', url, '--into', dir], { env });
  const { comments } = await read('comments.json');
  assert.equal(comments.length, 1);
  assert.match(comments[0].text, /get_metadata.*--frames.*--stack react/);
  assert.deepEqual((await read('flowstage.json')).screens, []);
  await assert.rejects(run(process.execPath, ['bin/flowstage.mjs', 'figma', 'import', url, '--into', dir], { env }), /already pending/);
  assert.deepEqual((await read('comments.json')).comments, comments);
});

test('stack: a new project gets React + Vite recommended but open; an existing app decides', async () => {
  const { recommendFigmaStack } = await import('../host/figma-import-core.js');
  assert.deepEqual(Object.keys(recommendFigmaStack()).sort(), ['locked', 'reason', 'stack']);
  assert.equal(recommendFigmaStack().stack, 'react');
  assert.equal(recommendFigmaStack().locked, false);
  assert.match(recommendFigmaStack().reason, /recommended/);
  assert.deepEqual([recommendFigmaStack({ existing: { app: { serve: 'app' } } }).stack, recommendFigmaStack({ existing: {}, detected: 'next' }).stack,
    recommendFigmaStack({ existing: {}, detected: 'vite', framework: 'Vue' }).stack, recommendFigmaStack({ existing: {}, detected: 'vite', framework: 'React' }).stack],
  ['html', 'next', 'vue', 'react']);
  assert.equal(recommendFigmaStack({ existing: {}, detected: 'next' }).locked, true);
});
