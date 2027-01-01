// The Agent chat: reading Claude's and Codex's output, the prompt, and the host route with a stand-in agent.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createTaskPictures } from '../bin/task-pictures.mjs';
import { blocks, buildPrompt, codexDefaults, codexModels, dictated, micHelp, pickOptions, signedIn, stepsLabel, CLAUDE_MODELS, newTurn, readLine, taskSummary, timeline, unseen } from '../host/chat-core.js';
import { partName } from '../host/comments-core.js';
import { agentArgs } from '../bin/chat.mjs';
import { runningPort } from '../bin/cli-common.mjs';
import { startHost, tmpProject } from './smoke-helpers.mjs';

const feed = (agent, events) => events.reduce((turn, e) => readLine(agent, turn, typeof e === 'string' ? e : JSON.stringify(e)), newTurn('/p'));

test('Claude: streamed text is not repeated, tools become steps, denials and errors show', () => {
  const turn = feed('claude', [
    'not json',
    { type: 'system', subtype: 'init', session_id: 's1' },
    { type: 'stream_event', event: { type: 'content_block_start', content_block: { type: 'text', text: '' } } },
    { type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'On ' } } },
    { type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'it.' } } },
    { type: 'assistant', message: { content: [{ type: 'text', text: 'On it.' }] } },
    { type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Edit', input: { file_path: '/p/app/a.css' } }] } },
    { type: 'assistant', message: { content: [{ type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'rm x' } }] } },
    { type: 'assistant', message: { content: [{ type: 'tool_use', id: 't2', name: 'Bash', input: { command: 'ls' } }] } },
    { type: 'assistant', parent_tool_use_id: 'x', message: { content: [{ type: 'tool_use', name: 'Read', input: { file_path: '/p/b' } }] } },
    { type: 'result', is_error: true, result: 'limit reached', permission_denials: [{ tool_name: 'Bash', tool_use_id: 't1', tool_input: { command: 'rm x' } }] },
  ]);
  assert.deepEqual(turn.parts.map((p) => p.label || p.text), ['On it.', 'Edited app/a.css', 'Not allowed: rm x', 'Ran ls']);
  assert.equal(turn.session, 's1');
  assert.equal(turn.error, 'limit reached');
});

test('Codex: messages, file changes and commands', () => {
  const turn = feed('codex', [
    { type: 'thread.started', thread_id: 't1' },
    { type: 'item.started', item: { type: 'command_execution', command: 'ls' } },
    { type: 'item.completed', item: { type: 'command_execution', command: '/bin/zsh -lc "rg -n x"', status: 'completed' } },
    { type: 'item.completed', item: { type: 'file_change', changes: [{ path: '/p/a.html', kind: 'update' }] } },
    { type: 'item.completed', item: { type: 'agent_message', text: 'Done.' } },
    { type: 'turn.completed' },
  ]);
  assert.deepEqual(turn.parts.map((p) => p.label || p.text), ['Ran rg -n x', 'Edited a.html', 'Done.']);
  assert.equal(turn.session, 't1');
  assert.ok(turn.finished && !turn.error);
});

test('the prompt carries the place, and what the other agent said', () => {
  const messages = [
    { id: '1', role: 'user', text: 'one', status: 'done' }, { id: '2', role: 'agent', agent: 'claude', parts: [{ type: 'text', text: 'did one' }], status: 'done' },
    { id: '3', role: 'user', text: 'two', status: 'done' }, { id: '4', role: 'agent', agent: 'codex', parts: [{ type: 'text', text: 'did two' }], status: 'done' },
    { id: '5', role: 'user', text: 'three', status: 'done', where: { screen: 'Menu (menu)', view: 'canvas' } }];
  assert.deepEqual(unseen(messages, 'claude', true, '5').map((m) => m.id), ['3', '4']);
  assert.equal(unseen(messages, 'codex', false, '5').length, 4);
  const prompt = buildPrompt({ message: messages[4], first: false, earlier: unseen(messages, 'claude', true, '5') });
  assert.match(prompt, /Codex: did two/);
  assert.match(prompt, /screen "Menu \(menu\)", in the canvas tab/);
  assert.ok(prompt.endsWith('three') && !prompt.includes('You are working in'));
});

test('agents never get to skip every permission', () => {
  for (const id of ['claude', 'codex']) for (const session of [null, 'abc']) assert.doesNotMatch(agentArgs(id, session).join(' '), /dangerous|bypass|full-access/);
  assert.deepEqual(blocks('Hi\n\n- a\n```css\nx{}\n```').map((b) => b.type), ['p', 'li', 'code']);
});

test('model and reasoning: only what the agent offers reaches its command line', () => {
  const models = codexModels({ models: [{ slug: 'gpt-a', display_name: 'GPT A', visibility: 'list', supported_reasoning_levels: [{ effort: 'low' }, { effort: 'persistent' }] }, { slug: 'x', visibility: 'hide' }, { slug: 'old', visibility: 'list', supported_in_api: false }, { slug: '--bad flag', visibility: 'list' }] });
  assert.deepEqual(models, [{ id: 'gpt-a', name: 'GPT A', efforts: ['low'] }]);
  assert.deepEqual(codexModels(null), []);
  assert.deepEqual(codexDefaults('model = "gpt-a"\n[profiles.x]\nmodel_reasoning_effort = "max"'), { model: 'gpt-a', effort: undefined });
  assert.deepEqual(pickOptions(models, { model: 'gpt-a', effort: 'max' }), { model: 'gpt-a' });
  assert.deepEqual(pickOptions(CLAUDE_MODELS, { model: '--evil', effort: 'high' }), { effort: 'high' });
  const codex = agentArgs('codex', 's', { model: 'gpt-a', effort: 'low' });
  assert.ok(codex.indexOf('-m') < codex.indexOf('resume') && codex.includes('model_reasoning_effort=low'));
  assert.match(agentArgs('claude', null, { model: 'opus', effort: 'max' }).join(' '), /--model opus --effort max/);
  assert.doesNotMatch(agentArgs('claude', null).join(' '), /--model|--effort/);
  const failed = feed('codex', [{ type: 'turn.failed', error: { message: '{"error":{"message":"Model not available"}}' } }]);
  assert.equal(failed.error, 'Model not available');
});

test('sign-in: what each agent says about itself', () => {
  assert.deepEqual(['{"loggedIn":true}', '{"loggedIn":false}', 'unknown command'].map((s) => signedIn('claude', s)), ['ready', 'signin', 'unknown']);
  assert.deepEqual(['Logged in using ChatGPT', 'Not logged in', '?'].map((s) => signedIn('codex', s)), ['ready', 'signin', 'unknown']);
});

test('dictation goes after what was typed', () => {
  assert.equal(dictated('Please', ['make it', ' blue ']), 'Please make it blue');
  assert.equal(dictated('', ['hi']), 'hi');
  assert.equal(dictated('kept ', []), 'kept ');
});

const until = async (fn, ms = 8000) => {
  for (const end = Date.now() + ms; Date.now() < end;) { const v = await fn(); if (v) return v; await new Promise((r) => setTimeout(r, 40)); }
  throw new Error('timed out');
};

test('host: turn on, send, resume, queue, stop; other sites and guests are refused', async () => {
  const { tmp, dir } = tmpProject();
  const fake = path.join(tmp, 'claude');
  fs.writeFileSync(fake, `#!${process.execPath}
if (process.argv[2] === 'auth') { console.log(JSON.stringify({ loggedIn: !require('fs').existsSync(${JSON.stringify(path.join(tmp, 'signed-out'))}) })); process.exit(0); }
const fs = require('fs'); const prompt = fs.readFileSync(0, 'utf8');
fs.appendFileSync(${JSON.stringify(path.join(tmp, 'calls'))}, JSON.stringify({ args: process.argv.slice(2), prompt, cwd: process.cwd(), nested: process.env.CLAUDECODE }) + '\\n');
const out = (o) => console.log(JSON.stringify(o));
if (process.argv.includes('--resume') && prompt.includes('FORGET')) { console.error('No conversation found with session ID: s-1'); process.exit(1); }
out({ type: 'system', session_id: 's-1' });
if (prompt.includes('SLOW')) setInterval(() => {}, 1000);
else { out({ type: 'assistant', message: { content: [{ type: 'text', text: 'ok' }] } }); out({ type: 'result', is_error: false }); }
`, { mode: 0o755 });
  const keep = { ...process.env };
  Object.assign(process.env, { FLOWSTAGE_CLAUDE_BIN: fake, FLOWSTAGE_CODEX_BIN: path.join(tmp, 'none'), CLAUDECODE: '1' });
  let srv;
  try {
    const host = await startHost(dir);
    srv = host.srv;
    const url = host.url + '/__fs/chat';
    const get = async () => (await fetch(url)).json();
    const post = (body, headers = {}) => fetch(url, { method: 'POST', body: JSON.stringify(body), headers });
    const calls = () => fs.readFileSync(path.join(tmp, 'calls'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    const idle = (n) => until(async () => { const s = await get(); return !s.running && s.messages.length === n && s; });

    assert.equal(runningPort(dir), Number(new URL(url).port)); // what `flowstage shot '#…'` opens from this folder
    assert.equal((await post({ action: 'send', text: 'x' })).status, 403); // off until turned on
    assert.equal((await post({ action: 'enable', agent: 'codex' })).status, 400);
    assert.equal((await post({ action: 'enable', agent: 'claude' })).status, 200);
    assert.equal((await post({ action: 'send', text: 'x' }, { Origin: 'http://evil.test' })).status, 403);
    assert.equal((await fetch(url, { headers: { 'X-Forwarded-For': '10.0.0.9' } })).status, 403);
    const rebound = await new Promise((resolve, reject) => http.get(url, { headers: { Host: 'evil.test' } }, (r) => { r.resume(); resolve(r.statusCode); }).on('error', reject));
    assert.equal(rebound, 403);

    const status = async () => (await (await post({ action: 'check' })).json()).agents.map((a) => a.status);
    assert.deepEqual(await status(), ['ready', 'missing']);
    fs.writeFileSync(path.join(tmp, 'signed-out'), '');
    assert.deepEqual(await status(), ['signin', 'missing']);
    fs.rmSync(path.join(tmp, 'signed-out'));
    await status();
    await post({ action: 'options', agent: 'claude', model: 'sonnet', effort: 'low' });
    await post({ action: 'send', text: 'Make it blue', where: { screen: 'Menu (menu)' } });
    let s = await idle(2);
    assert.equal(s.messages[1].status, 'done');
    assert.equal(s.messages[1].parts[0].text, 'ok');
    let [first] = calls();
    assert.ok(!first.args.join(' ').includes('Make it blue')); // on stdin, never on the command line
    assert.match(first.prompt, /You are working in[^]*Menu \(menu\)[^]*Make it blue$/);
    assert.match(first.args.join(' '), /--model sonnet --effort low/);
    assert.deepEqual([s.messages[1].model, s.messages[1].effort], ['sonnet', 'low']);
    assert.equal(first.cwd, fs.realpathSync(dir));
    assert.equal(first.nested, undefined);

    await post({ action: 'send', text: 'FORGET' }); // the session is gone: a new one is started with the earlier messages
    s = await idle(4);
    assert.equal(s.messages[3].status, 'done');
    assert.deepEqual(calls().slice(1).map((c) => c.args.includes('--resume')), [true, false]);
    assert.match(calls()[2].prompt, /Person: Make it blue/);

    await post({ action: 'send', text: 'SLOW' });
    await until(() => calls().length === 4);
    await post({ action: 'send', text: 'after' });
    s = await get();
    assert.equal(s.messages.at(-1).status, 'queued');
    assert.equal((await post({ action: 'clear' })).status, 409);
    await post({ action: 'stop' });
    s = await idle(7);
    assert.deepEqual(s.messages.slice(-2).map((m) => m.status), ['stopped', 'stopped']);
    assert.equal(calls().length, 4); // what waited was not sent
    await post({ action: 'clear' });
    assert.equal((await get()).messages.length, 0);
    assert.ok(fs.existsSync(path.join(dir, '.flowstage', '.gitignore')));
  } finally {
    srv?.kill();
    for (const k of ['FLOWSTAGE_CLAUDE_BIN', 'FLOWSTAGE_CODEX_BIN', 'CLAUDECODE']) { if (keep[k] === undefined) delete process.env[k]; else process.env[k] = keep[k]; }
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('a run of steps reads as one line', () => {
  assert.equal(stepsLabel(['Read a.js', 'Read a.js', 'Read b.css', 'Edited a.js', 'Ran npm test']), 'Read 2 files, changed 1 file, ran 1 command');
  assert.equal(stepsLabel(['Searched x', 'Used y']), '2 steps');
});

test('a part is named the way a person would', () => {
  assert.equal(partName({ tag: 'button', text: 'Place order', target: 'place' }), '“Place order” button');
  assert.equal(partName({ tag: 'div', text: 'Flat white Ristretto, velvet milk', target: 'drink-flatwhite' }), 'drink flatwhite');
  assert.equal(partName({ tag: 'div', source: { components: ['Card'] } }), 'Card');
  assert.equal(partName({ tag: 'svg' }), 'icon');
  assert.equal(partName(null), '');
});

test('before and after pictures: kept from the first hand-over, and only shown when something changed', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fs-pictures-'));
  let look = 'one', taken = 0;
  const shoot = async (screen, theme, tweaks) => { taken++; const f = path.join(tmp, 'shot.png'); fs.writeFileSync(f, [look, screen.id, theme, tweaks.brand].join()); return f; };
  const p = createTaskPictures({ dir: tmp, shoot, settle: 0, screenOf: async (id) => (id === 'menu' ? { id } : null), tweaks: async () => ({ brand: 'red' }) });
  const store = { comments: [{ id: 'c1', theme: 'dark', anchor: { screen: 'menu' }, task: {} }, { id: 'c2', anchor: { view: 'flow' }, task: {} }, { id: 'c3', anchor: { screen: 'gone' }, task: {} }] };
  const op = (id, status) => p.onOps(store, [{ op: 'task', id, status }]);
  try {
    p.onOps(store, [{ op: 'send', id: 'c1' }, { op: 'send', id: 'c2' }, { op: 'send', id: 'c3' }]);
    assert.equal(await p.file('c1', 'before'), null, 'nothing to compare yet');
    op('c1', 'done');
    assert.equal(await p.file('c1', 'after'), null, 'it looks the same');
    look = 'two'; op('c1', 'working'); op('c1', 'done');
    assert.equal(fs.readFileSync(await p.file('c1', 'before'), 'utf8'), 'one,menu,dark,red');
    assert.equal(fs.readFileSync(await p.file('c1', 'after'), 'utf8'), 'two,menu,dark,red');
    assert.equal(taken, 3, 'the first picture is not taken again');
    assert.equal(await p.file('c3', 'after'), null);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('tasks sit in the chat by when they last changed, and finished ones from before it stay out', () => {
  const t = (m) => new Date(Date.UTC(2027, 0, 1, 0, m)).toISOString();
  const task = (id, status, m, x = {}) => ({ id, created: t(0), task: { status, at: t(m) }, replies: [], ...x });
  const messages = [
    { id: 'u1', role: 'user', at: t(10) }, { id: 'a1', role: 'agent', status: 'done', at: t(10), ended: t(20) },
    { id: 'u2', role: 'user', at: t(15) }, { id: 'run', role: 'user', tasks: true, at: t(25) }, { id: 'a2', role: 'agent', status: 'running', at: t(25) },
  ];
  const tasks = [task('q', 'question', 30), task('d', 'done', 12), task('old', 'done', 2, { resolved: true, resolvedAt: t(3) })];
  const ids = (x) => x.items.map((i) => i.task?.id || i.message.id);
  const all = timeline(messages, tasks, t(5));
  assert.deepEqual(ids(all), ['u1', 'd', 'a1', 'u2', 'q', 'a2'], 'the running turn stays last; messages keep their order');
  assert.equal(all.older, 1);
  assert.equal(all.items.at(-1).forTasks, true);
  assert.equal(ids(timeline(messages, tasks, t(5), true))[0], 'old');
  assert.deepEqual(taskSummary(tasks).map((x) => x.label), ['1 needs your answer', '1 to review']);
});

test('the microphone: every way it can fail says what to do', () => {
  for (const code of ['blocked', 'dismissed', 'system', 'audio-capture', 'busy', 'no-speech', 'network', 'unsupported', 'insecure']) assert.notEqual(micHelp(code), micHelp('anything else'), code);
  assert.match(micHelp('system', true), /System Settings/);
  assert.doesNotMatch(micHelp('system', false), /Mac/);
});
