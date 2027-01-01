// Several agents at once: each in its own copy of the project, brought together file by file.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addOp, startHost, tmpProject } from './smoke-helpers.mjs';
import { copiesDir, openCopy, removeCopy } from '../bin/workcopy.mjs';
import { clashPrompt, taskPrompt, taskReply } from '../host/chat-core.js';

const project = (files) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fs-copy-'));
  for (const [p, text] of Object.entries({ 'flowstage.json': '{"name":"x"}\n', ...files })) { fs.mkdirSync(path.dirname(path.join(dir, p)), { recursive: true }); fs.writeFileSync(path.join(dir, p), text); }
  return dir;
};
const lines = (...x) => x.join('\n') + '\n';
const io = (dir) => ({ read: (p) => (fs.existsSync(path.join(dir, p)) ? fs.readFileSync(path.join(dir, p), 'utf8') : null), write: (p, t) => { fs.mkdirSync(path.dirname(path.join(dir, p)), { recursive: true }); fs.writeFileSync(path.join(dir, p), t); }, rm: (p) => fs.rmSync(path.join(dir, p)) });

test('a copy: changes go both ways, different lines are merged, and nothing newer is overwritten', async () => {
  const dir = project({ 'a.css': lines('one', 'two', 'three', 'four', 'five', 'six'), 'b.css': 'b\n', 'old.css': 'old\n', 'comments.json': '{"comments":[]}', 'node_modules/x/i.js': 'dep\n' });
  const P = io(dir);
  try {
    const a = await openCopy(dir, 'a'), b = await openCopy(dir, 'b'), A = io(a.dir), B = io(b.dir);
    assert.equal(A.read('comments.json'), null, 'comments stay with the person');
    assert.equal(A.read('node_modules/x/i.js'), 'dep\n', 'dependencies are there to read');
    A.write('a.css', lines('ONE', 'two', 'three', 'four', 'five', 'six')); A.write('sub/new.css', 'new\n'); A.rm('old.css');
    B.write('a.css', lines('one', 'two', 'three', 'four', 'five', 'SIX'));
    assert.equal(P.read('a.css').includes('ONE'), false, 'not in the project until it is brought in');
    assert.deepEqual((await a.sync()).landed.sort(), ['a.css', 'old.css', 'sub/new.css']);
    assert.deepEqual([P.read('old.css'), P.read('sub/new.css')], [null, 'new\n']);
    P.write('b.css', 'changed by hand\n');
    assert.deepEqual(await b.sync(), { landed: ['a.css'], open: [] });
    assert.equal(P.read('a.css'), lines('ONE', 'two', 'three', 'four', 'five', 'SIX'), 'both changes are in');
    assert.deepEqual([B.read('b.css'), B.read('sub/new.css'), B.read('old.css')], ['changed by hand\n', 'new\n', null], 'and the agent has the project’s news');
    assert.deepEqual(await b.sync(), { landed: [], open: [] });
    assert.deepEqual(fs.readdirSync(dir).filter((f) => f.includes('.fs-part')), []);
    // Opened again for an answer: the same copy, with what was not brought in yet.
    A.write('b.css', 'from the agent\n');
    await a.sync({ land: false });
    assert.equal(P.read('b.css'), 'changed by hand\n');
    assert.equal(io((await openCopy(dir, 'a')).dir).read('b.css').startsWith('<<<<<<<'), true);
    await removeCopy(dir, 'a');
    assert.equal(fs.readdirSync(copiesDir(dir)).length, 1);
    assert.equal(P.read('node_modules/x/i.js'), 'dep\n', 'removing a copy leaves shared dependencies alone');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('the same lines changed twice: the project keeps the newer one until the agent has sorted it out', async () => {
  const dir = project({ 'a.css': lines('a', 'color: red', 'z'), 'pic.bin': Buffer.from([0, 1, 2]), 'gone.css': 'x\n' });
  const P = io(dir);
  try {
    const a = await openCopy(dir, 'a'), A = io(a.dir);
    A.write('a.css', lines('a', 'color: green', 'z')); P.write('a.css', lines('a', 'color: blue', 'z'));
    A.write('pic.bin', Buffer.from([0, 9])); P.write('pic.bin', Buffer.from([0, 7]));
    A.write('gone.css', 'y\n'); P.rm('gone.css');
    const r = await a.sync();
    assert.deepEqual(r.landed, []);
    assert.deepEqual(r.open.map((x) => x.file).sort(), ['a.css', 'gone.css', 'pic.bin']);
    assert.equal(P.read('a.css'), lines('a', 'color: blue', 'z'));
    assert.equal(P.read('gone.css'), null);
    assert.match(A.read('a.css'), /color: green[^]*color: blue/);
    assert.deepEqual([...fs.readFileSync(path.join(a.dir, 'pic.bin'))], [0, 7], 'a picture cannot show both: the newer one');
    assert.deepEqual((await a.sync()).open.map((x) => x.file), ['a.css'], 'a file with both versions in it never goes in');
    A.write('a.css', lines('a', 'color: teal', 'z'));
    assert.deepEqual((await a.sync()).landed, ['a.css']);
    assert.equal(P.read('a.css'), lines('a', 'color: teal', 'z'));
    A.write('flowstage.json', '{"name":');
    assert.match((await a.sync()).open[0].why, /valid JSON/);
    assert.equal(P.read('flowstage.json'), '{"name":"x"}\n');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('a copy that lost its files, a link out of the project and ignored output change nothing', async () => {
  const dir = project(Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`src/${i}.js`, `${i}\n`]))), out = fs.mkdtempSync(path.join(os.tmpdir(), 'fs-out-'));
  const P = io(dir);
  try {
    spawnSync('git', ['init', '-q'], { cwd: dir }); P.write('.gitignore', 'dist/\n.env\n'); P.write('.env', 'SECRET=1\n'); P.write('dist/app.js', 'built\n');
    const a = await openCopy(dir, 'a'), A = io(a.dir);
    assert.deepEqual([A.read('.env'), A.read('dist/app.js'), A.read('src/3.js')], [null, null, '3\n'], 'what git ignores is not copied');
    A.write('dist/app.js', 'mine\n'); A.write('src/new.js', 'new\n');
    fs.symlinkSync(out, path.join(dir, 'link')); A.write('link/evil.js', 'x\n');
    await assert.rejects(a.sync(), /outside the project/);
    assert.deepEqual([fs.readdirSync(out), P.read('dist/app.js')], [[], 'built\n']);
    fs.rmSync(path.join(a.dir, 'link'), { recursive: true });
    await a.sync();
    assert.equal(P.read('src/new.js'), 'new\n');
    fs.rmSync(path.join(a.dir, 'src'), { recursive: true });
    await assert.rejects(a.sync(), /missing 31 files/);
    assert.equal(P.read('src/3.js'), '3\n');
    fs.rmSync(a.dir, { recursive: true });
    await assert.rejects(a.sync(), /is gone/);
  } finally { for (const d of [dir, out]) fs.rmSync(d, { recursive: true, force: true }); }
});

test('what a task agent is told, and what its last words mean', () => {
  const task = { text: 'Make it green', author: 'Ana', replies: [{ author: 'Ana', text: 'The dark one' }] };
  const first = taskPrompt({ task, brief: 'Where: Cart', first: true, dir: '/copy' });
  assert.match(first, /\/copy[^]*Make it green[^]*Where: Cart[^]*The dark one/);
  assert.match(taskPrompt({ task, first: false, news: task.replies }), /answered[^]*The dark one/);
  assert.doesNotMatch(taskPrompt({ task, first: false }), /answered/);
  assert.match(clashPrompt([{ file: 'a.css', why: 'changed in the same lines' }]), /- a\.css: changed in the same lines/);
  const t = (text) => ({ type: 'text', text }), s = { type: 'step', label: 'Edited a.css' };
  assert.deepEqual(taskReply([t('I will look.'), s, t('It is green now.')]), { says: 'done', text: 'It is green now.' });
  assert.deepEqual(taskReply([s, t('Two greens exist.\n\n**QUESTION:** Which one?')]), { says: 'question', text: 'Two greens exist.\n\nWhich one?' });
  assert.equal(taskReply([t('Changed it.'), s]).text, 'Changed it.');
  assert.equal(taskReply([]).text, 'Done.');
});

test('host: tasks run side by side, one waits for its screen, a clash is sorted out, and answers carry on', async () => {
  const { tmp, dir } = tmpProject(), fake = path.join(tmp, 'claude'), was = process.env.FLOWSTAGE_CLAUDE_BIN;
  const calls = path.join(tmp, 'calls'), css = path.join(dir, 'app', 'style.css');
  // It does what the task says: "append X", "line1 X", "ask", "fail"; "hold N" waits for the file go-N.
  fs.writeFileSync(fake, `#!${process.execPath}
const fs = require('fs'), path = require('path');
if (process.argv[2] === 'auth') { console.log('{"loggedIn":true}'); process.exit(0); }
const prompt = fs.readFileSync(0, 'utf8'), out = (o) => console.log(JSON.stringify(o)), id = process.env.FLOWSTAGE_TASK;
const r = process.argv.indexOf('--resume');
fs.appendFileSync(${JSON.stringify(calls)}, JSON.stringify({ id, cwd: process.cwd(), prompt, resume: r > 0 ? process.argv[r + 1] : null, args: process.argv.join(' ') }) + '\\n');
out({ type: 'system', session_id: 's-' + id });
const say = (text) => { out({ type: 'assistant', message: { content: [{ type: 'text', text }] } }); out({ type: 'result', is_error: false }); };
const text = prompt.split('The task, from').pop(), file = 'app/style.css';
const go = () => {
  let css = fs.readFileSync(file, 'utf8');
  if (/^Your work is not/.test(prompt)) { fs.writeFileSync(file, css.replace(/^(<<<<<<<|=======|>>>>>>>|\\|\\|\\|).*\\n/gm, '')); return say('Both are in.'); }
  if (/^Go on/.test(prompt)) return setInterval(() => {}, 1000);
  if (/answered/.test(prompt)) return say('Thanks, done.');
  const m = text.match(/line1 (\\S+)/); if (m) fs.writeFileSync(file, '/* ' + m[1] + ' */\\n' + css);
  const n = text.match(/append (\\S+)/); if (n) fs.writeFileSync(path.join('app', n[1] + '.css'), n[1]);
  if (/fail/.test(text)) { console.error('Usage limit reached'); process.exit(1); }
  say(/ask/.test(text) ? 'QUESTION: Which one?' : 'Changed.');
};
const hold = text.match(/hold (\\d)/);
if (!hold) go(); else { const t = setInterval(() => { if (fs.existsSync(path.join(${JSON.stringify(tmp)}, 'go-' + hold[1]))) { clearInterval(t); go(); } }, 20); }
`, { mode: 0o755 });
  process.env.FLOWSTAGE_CLAUDE_BIN = fake;
  let host;
  try { host = await startHost(dir); } finally { if (was === undefined) delete process.env.FLOWSTAGE_CLAUDE_BIN; else process.env.FLOWSTAGE_CLAUDE_BIN = was; }
  const { srv, url } = host;
  const until = async (what, fn) => { for (let i = 0; i < 250; i++) { const v = await fn(); if (v) return v; await new Promise((r) => setTimeout(r, 40)); } throw new Error('never: ' + what + ' ' + JSON.stringify((await chat()).jobs)); };
  const chat = async () => (await fetch(url + '/__fs/chat')).json();
  const act = async (b) => (await fetch(url + '/__fs/chat', { method: 'POST', body: JSON.stringify(b) })).json();
  const ops = (list) => fetch(url + '/__fs/comments', { method: 'POST', body: JSON.stringify({ ops: list }) });
  const comment = async (id) => JSON.parse(fs.readFileSync(path.join(dir, 'comments.json'), 'utf8')).comments.find((c) => c.id === id);
  const job = async (id) => (await chat()).jobs.find((j) => j.id === id);
  const at = new Date().toISOString(), go = (n) => fs.writeFileSync(path.join(tmp, 'go-' + n), '');
  const add = (id, screen, text) => { const o = addOp(id, { text, anchor: { view: 'canvas', screen, x: 1, y: 2 }, task: { to: 'agent', status: 'open' } }); return [o, { op: 'send', id, at }]; };
  const seen = () => fs.readFileSync(calls, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  try {
    await ops([...add('a', 'cart', 'hold 1 line1 A'), ...add('b', 'menu', 'hold 2 line1 B append two'), ...add('c', 'cart', 'append three')]);
    assert.match((await act({ action: 'tasks' })).error, /Turn the chat on/);
    await act({ action: 'enable', agent: 'claude' });
    await act({ action: 'tasks' });
    await until('two at work', async () => fs.existsSync(calls) && seen().length === 2);
    const jobs = Object.fromEntries((await chat()).jobs.map((j) => [j.id, [j.status, j.behind]]));
    assert.deepEqual(jobs, { a: ['running', undefined], b: ['running', undefined], c: ['waiting', 'a'] });
    assert.equal((await comment('a')).task.status, 'working');
    const [x, y] = seen();
    assert.notEqual(x.cwd, y.cwd);
    assert.ok(!x.cwd.startsWith(fs.realpathSync(dir)) && /screen id/.test(x.prompt) && !/flowstage tasks/.test(x.args));
    // The chat waits for the screen too, and other chat messages do not.
    await act({ action: 'send', text: 'chat on cart', where: { id: 'cart' } });
    assert.equal((await chat()).messages.at(-1).status, 'queued');
    go(1);
    await until('the first to finish, and the one behind it', async () => (await job('a')).status === 'done' && (await job('c')).status === 'done');
    await until('the chat turn', async () => { const s = await chat(); return !s.running && s.messages.at(-1).status === 'done'; });
    assert.match(fs.readFileSync(css, 'utf8'), /^\/\* A \*\//);
    assert.deepEqual([(await comment('a')).task.status, (await comment('a')).replies.at(-1).text], ['done', 'Changed.']);
    go(2); // changed the same first line: sent back to sort out, then both are there
    await until('the clash sorted out', async () => (await job('b')).status === 'done');
    assert.match(fs.readFileSync(css, 'utf8').split('\n').slice(0, 2).join(), /(A.*B|B.*A)/);
    assert.doesNotMatch(fs.readFileSync(css, 'utf8'), /<<<<|>>>>/);
    assert.ok(fs.existsSync(path.join(dir, 'app', 'two.css')));
    assert.equal(seen().filter((c) => c.id === 'b')[1].resume, 's-b');
    assert.equal((await comment('b')).replies.length, 1, 'one reply for the whole task');

    // A question, its answer in the same session, then accepted: the copy goes.
    await ops(add('q', 'queue', 'ask')); await act({ action: 'tasks' });
    await until('the question', async () => (await comment('q')).task.status === 'question');
    await ops([{ op: 'reply', parent: 'q', reply: { id: 'r1', text: 'The second', author: 'Ana', created: at } }, { op: 'send', id: 'q', at: new Date().toISOString() }]);
    await act({ action: 'tasks', ids: ['q'] });
    await until('the answer used', async () => (await comment('q')).task.status === 'done');
    assert.match(seen().at(-1).prompt, /Ana: The second/);
    assert.equal(seen().at(-1).resume, 's-q');
    assert.equal(seen().at(-1).cwd, seen().at(-2).cwd);
    const copies = () => fs.readdirSync(copiesDir(dir)).length, n = copies();
    await ops([{ op: 'resolve', id: 'q', resolved: true, at }]);
    await until('its copy removed', () => copies() === n - 1);

    // Written while the agent works: it goes on with that by itself.
    await ops(add('w', 'kiosk', 'hold 4')); await act({ action: 'tasks' });
    await until('it to start', () => seen().at(-1).id === 'w');
    await ops([{ op: 'reply', parent: 'w', reply: { id: 'r2', text: 'Bigger too', author: 'Ana', created: at } }]);
    go(4);
    await until('both done', async () => (await job('w')).status === 'done' && (await comment('w')).replies.length === 3);
    assert.match(seen().at(-1).prompt, /Ana: Bigger too/);

    // It fails: the task is back on the list, and only starts again when asked. A running one can be stopped.
    await ops([...add('f', 'ready', 'fail'), ...add('s', 'tracking', 'hold 3')]); await act({ action: 'tasks' });
    await until('the failure', async () => (await job('f')).status === 'error');
    assert.match((await job('f')).error, /Usage limit/);
    assert.equal((await comment('f')).task.status, 'open');
    await act({ action: 'stop', task: 's' });
    await until('stopped', async () => (await job('s')).status === 'stopped');
    const count = seen().length;
    await act({ action: 'tasks' });
    assert.equal(seen().length, count);
    assert.equal((await act({ action: 'land', task: 's' })).error, 'That task is not being worked on.');
    await act({ action: 'tasks', ids: ['s'] });
    await until('going again', async () => (await job('s')).status === 'running' && seen().length === count + 1);
    await ops([{ op: 'delete', id: 's' }]);
    await until('a deleted task stops', async () => !(await job('s')));
  } finally { srv.kill(); fs.rmSync(tmp, { recursive: true, force: true }); }
});
