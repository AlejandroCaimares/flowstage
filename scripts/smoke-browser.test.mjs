// Smoke test in a real browser: the host boots, Layers works on all three tabs, Canvas pages open in any order, and an import offers Find screens.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CLI, EXAMPLE, addOp, startHost, tmpProject } from './smoke-helpers.mjs';

let server, base;
before(async () => {
  ({ srv: server, url: base } = await startHost(EXAMPLE));
});
after(() => server?.kill());

test('the host boots at its bare address (no #/… route) in a real browser', (t) => {
  // Every other test uses hash URLs; a bare "/" once read the manifest before it loaded and drew nothing.
  const r = spawnSync(process.execPath, [CLI, 'shot', base + '/', '--wait', '2500', '--out', path.join(os.tmpdir(), `fs-bare-${server.pid}.png`),
    '--eval', "document.querySelector('#topbar .tabs') ? 'booted' : 'blank'"], { encoding: 'utf8', timeout: 60000 });
  const out = `${r.stdout}${r.stderr}`;
  if (/No Chrome found/.test(out)) return t.skip('needs Chrome');
  assert.match(out, /eval: "booted"/, out);
  assert.doesNotMatch(out, /exception:/, out);
});

test('Layers opens on all three tabs and a Flow layer navigates to Prototype', (t) => {
  const exercise = async () => {
    const find = async (selector) => {
      for (let i = 0; i < 100; i++) {
        const el = document.querySelector(selector);
        if (el?.getClientRects().length) return el;
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      throw new Error('Missing ' + selector);
    };
    const controls = async (action) => {
      await find('#toolbar [data-fs="' + action + '"]');
      const bar = (await find('.zoom-bar')).getBoundingClientRect();
      const label = await find('.zoom-bar .zl');
      const before = label.textContent;
      (await find('[data-fs="zoom-in"]')).click();
      if (label.textContent === before) throw new Error('Zoom did not change on ' + location.hash);
      label.click();
      const toggleButton = await find('[data-fs="toggle-sidebar"]');
      const expanded = toggleButton.ariaExpanded;
      toggleButton.click();
      await find('.panel-btn[aria-expanded="' + (expanded !== 'true') + '"]');
      toggle();
      if (toggleButton.ariaExpanded !== expanded || !toggleButton.isConnected) return false;
      return [bar.right, bar.bottom].join(',');
    };
    const toggle = () => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'l' }));
    const corner = await controls('next-screen');
    if (!corner) return false;
    (await find('.dl-tab[data-mode="layers"]')).click();
    await find('.dl-list .ly-row');
    location.hash = '#/canvas';
    await find('.cv-board');
    if (await controls('board-sticky') !== corner) return false;
    toggle();
    await find('.cv-layers .ly-row');
    location.hash = '#/flow/order-latte';
    await find('.view-flow');
    if (await controls('flow-captions') !== corner) return false;
    (await find('.dl-tab[data-mode="sidebar"]')).click();
    await find('.flow-list');
    toggle();
    toggle();
    if (!document.querySelector('.dl-tab[data-mode="sidebar"][aria-pressed="true"]')) return false;
    (await find('.dl-tab[data-mode="layers"]')).click();
    (await find('.dl-list .ly-row[data-kind="screen"]')).click();
    await find('.view-prototype');
    await find('.dl-list .ly-row[aria-selected="true"]');
    return location.hash.startsWith('#/prototype?screen=');
  };
  const r = spawnSync(process.execPath, [CLI, 'shot', base + '/#/prototype', '--wait', '1500',
    '--eval', '(' + exercise + ')()', '--out', path.join(os.tmpdir(), 'fs-layers-' + server.pid + '.png')],
    { encoding: 'utf8', timeout: 60000 });
  const out = r.stdout + r.stderr;
  if (/No Chrome found/.test(out)) return t.skip('needs Chrome');
  assert.match(out, /eval: true/, out);
  assert.doesNotMatch(out, /exception:/, out);
});

test('Canvas pages load on first use, and the open page is always the one on top', (t) => {
  const exercise = async () => {
    const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    const kinds = { '#/canvas?page=page-tokens': 'tokens', '#/canvas?page=page-components': 'components', '#/canvas?page=page-code': 'code',
      '#/canvas?page=page-tokens&code=1': 'code', '#/canvas?page=page-components&code=1': 'code' };
    const shown = () => {
      const view = document.elementFromPoint(innerWidth / 2, innerHeight / 2)?.closest('.fs-code-view, .cp-view, .tk-view');
      return !view ? 'board' : view.matches('.fs-code-view') ? 'code' : view.matches('.cp-view') ? 'components' : 'tokens';
    };
    const order = Object.keys(kinds);
    for (const hash of [...order, ...order.toReversed(), order[2], order[0], order[2], order[1], order[3], order[0]]) {
      location.hash = hash;
      for (let i = 0; i < 100 && shown() !== kinds[hash]; i++) await wait(50);
      await wait(120);
      if (shown() !== kinds[hash]) return hash + ' shows ' + shown();
    }
    return true;
  };
  const r = spawnSync(process.execPath, [CLI, 'shot', base + '/#/canvas', '--wait', '1500',
    '--eval', '(' + exercise + ')()', '--out', path.join(os.tmpdir(), 'fs-pages-' + server.pid + '.png')],
    { encoding: 'utf8', timeout: 60000 });
  const out = r.stdout + r.stderr;
  if (/No Chrome found/.test(out)) return t.skip('needs Chrome');
  assert.match(out, /eval: true/, out);
  assert.doesNotMatch(out, /exception:/, out);
});

test('after an import the Canvas offers Find screens once', async (t) => {
  const { tmp, dir } = tmpProject();
  const marker = path.join(dir, '.flowstage', 'find-screens.pending');
  fs.mkdirSync(path.dirname(marker), { recursive: true });
  fs.writeFileSync(marker, 'x');
  const { srv, url } = await startHost(dir);
  const exercise = async () => {
    for (let i = 0; i < 40; i++) {
      const dialog = document.querySelector('.fs-find-screens[open]');
      if (dialog) {
        dialog.querySelector('.cv-page-dialog-actions .btn').click();
        for (let n = 0; n < 40 && (await (await fetch('__fs/screens/pending')).json()).pending; n++) await new Promise((r) => setTimeout(r, 50));
        return 'offered';
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    return 'nothing';
  };
  const visit = () => {
    const r = spawnSync(process.execPath, [CLI, 'shot', url + '/#/canvas', '--wait', '1500', '--eval', '(' + exercise + ')()',
      '--out', path.join(tmp, 'shot.png')], { encoding: 'utf8', timeout: 60000 });
    return r.stdout + r.stderr;
  };
  try {
    const first = visit();
    if (/No Chrome found/.test(first)) return t.skip('needs Chrome');
    assert.match(first, /eval: "offered"/, first);
    assert.equal(fs.existsSync(marker), false);
    assert.match(visit(), /eval: "nothing"/);
  } finally { srv.kill(); fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('a comment thread moves between its pin and the sidebar with the reply being typed', async (t) => {
  const { tmp, dir } = tmpProject();
  fs.writeFileSync(path.join(dir, 'comments.json'), JSON.stringify({ comments: [addOp('c1').comment, addOp('c2').comment] }));
  const { srv, url } = await startHost(dir);
  const exercise = async () => {
    localStorage.setItem('flowstage:author', 'Pat');
    const until = async (what, fn) => {
      for (let i = 0; i < 80; i++) { const x = fn(); if (x) return x; await new Promise((r) => setTimeout(r, 100)); }
      throw new Error('never: ' + what);
    };
    const key = (k, shiftKey = false) => window.dispatchEvent(new KeyboardEvent('keydown', { key: k, shiftKey }));
    const $ = (s) => document.querySelector(s);
    const type = (el, text) => { el.value = text; el.dispatchEvent(new Event('input')); };
    try {
      key('c');
      (await until('the list', () => [...document.querySelectorAll('#comments .cm-item')].find((x) => x.textContent.includes('hi c1')))).click();
      type(await until('floating', () => $('.cm-pop.thread textarea')), 'half typed');
      $('[data-fs="thread-dock"]').click();
      const box = await until('in the sidebar', () => $('#comments.open .cm-side textarea'));
      if ($('.cm-pop') || box.value !== 'half typed') return 'lost on the way to the sidebar';
      box.blur();
      key('C', true);
      await until('only its pin while pins are hidden', () => [...document.querySelectorAll('.cm-pin')].map((p) => p.dataset.id).join() === 'c1');
      key('C', true);
      location.hash = '#/prototype?screen=menu';
      await until('the other view', () => document.documentElement.dataset.view === 'prototype');
      if (!box.isConnected || box.value !== 'half typed') return 'lost when the view changed';
      $('[data-fs="thread-float"]').click(); // its pin is on the Canvas: back there, floating
      const back = await until('floating again', () => $('.cm-pop.thread textarea'));
      if (document.documentElement.dataset.view !== 'canvas' || back.value !== 'half typed' || $('.cm-side')) return 'lost on the way back';
      back.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
      await until('the reply', () => document.querySelectorAll('.cm-pop.thread .cm-msg').length === 2);
      return $('.cm-pop.thread textarea').value === '' ? 'ok' : 'reply box not emptied';
    } catch (e) { return e.message; }
  };
  try {
    const r = spawnSync(process.execPath, [CLI, 'shot', url + '/#/canvas', '--wait', '1000', '--eval', '(' + exercise + ')()',
      '--out', path.join(tmp, 'shot.png')], { encoding: 'utf8', timeout: 60000 });
    if (/No Chrome found/.test(r.stdout + r.stderr)) return t.skip('needs Chrome');
    assert.match(r.stdout + r.stderr, /eval: "ok"/, r.stdout + r.stderr);
    const saved = JSON.parse(fs.readFileSync(path.join(dir, 'comments.json'), 'utf8')).comments[0];
    assert.deepEqual(saved.replies.map((x) => x.text), ['half typed']);
  } finally { srv.kill(); fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('a task thread shows the question, the review and the acceptance; a comment sent to the agent moves to its panel', async (t) => {
  const { tmp, dir } = tmpProject();
  const task = { task: { to: 'agent', status: 'open' } };
  fs.writeFileSync(path.join(dir, 'comments.json'), JSON.stringify({ comments: [addOp('c1', task).comment, addOp('c2').comment] }));
  const { srv, url } = await startHost(dir);
  const cli = (...a) => spawnSync(process.execPath, [CLI, 'task', ...a, '--dir', dir, '--as', 'Claude', '--port', new URL(url).port], { encoding: 'utf8' });
  assert.equal(cli('ask', '#1', 'Which orange?').status, 0);
  const exercise = async () => {
    localStorage.setItem('flowstage:author', 'Pat');
    const until = async (what, fn) => {
      for (let i = 0; i < 80; i++) { const x = fn(); if (x) return x; await new Promise((r) => setTimeout(r, 100)); }
      throw new Error('never: ' + what);
    };
    const $ = (s) => document.querySelector(s);
    const ops = (list) => fetch('__fs/comments', { method: 'POST', body: JSON.stringify({ ops: list }) });
    try {
      (await until('the pin', () => $('.cm-pin[data-id="c1"]'))).click();
      await until('the question', () => $('.cm-pop.thread .cm-msg.asking')?.textContent.includes('Which orange?'));
      const box = $('.cm-pop.thread textarea');
      box.value = 'The dark one'; box.dispatchEvent(new Event('input'));
      box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
      await until('the question answered', () => !$('.cm-msg.asking') && $('.cm-msg.says-question') && $('.cm-pop .cm-event, .cm-pop .cm-hold'));
      const at = new Date().toISOString();
      await ops([{ op: 'reply', parent: 'c1', reply: { id: 'd1', text: 'Dark orange now.', author: 'Claude', kind: 'agent', says: 'done', created: at } }, { op: 'task', id: 'c1', status: 'done', by: 'Claude', at }]);
      (await until('the review', () => $('.cm-pop.thread [data-fs="thread-good"]'))).click();
      await until('accepted, still open', () => $('.cm-pop.thread .cm-event.ok'));
      await until('its pin stays while it is open', () => $('.cm-pin[data-id="c1"]'));
      $('.cm-pop.thread [title="Close (Esc)"]').click();
      await until('its pin gone once closed', () => !$('.cm-pin[data-id="c1"]'));
      $('.cm-pin[data-id="c2"]').click();
      (await until('the comment', () => $('.cm-pop [data-fs="thread-dock"]'))).click();
      (await until('it in Comments', () => $('#comments.open .cm-side .cm-send'))).click();
      await until('it in the Agent panel', () => $('#agent.open .cm-side') && !$('#comments.open'));
      return 'ok';
    } catch (e) { return e.message; }
  };
  try {
    const r = spawnSync(process.execPath, [CLI, 'shot', url + '/#/canvas?focus=cart', '--wait', '1000', '--eval', '(' + exercise + ')()',
      '--out', path.join(tmp, 'shot.png')], { encoding: 'utf8', timeout: 60000 });
    if (/No Chrome found/.test(r.stdout + r.stderr)) return t.skip('needs Chrome');
    assert.match(r.stdout + r.stderr, /eval: "ok"/, r.stdout + r.stderr);
    const [c1, c2] = JSON.parse(fs.readFileSync(path.join(dir, 'comments.json'), 'utf8')).comments;
    assert.deepEqual(c1.replies.map((x) => x.says || null), ['question', null, 'done']);
    assert.equal(c1.resolved, true);
    assert.equal(c2.task.status, 'open');
  } finally { srv.kill(); fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('Ask for a change: the box takes the toolbar’s place, and clicking a part asks about it with what was typed', async (t) => {
  const { tmp, dir } = tmpProject();
  const fake = path.join(tmp, 'claude'), was = process.env.FLOWSTAGE_CLAUDE_BIN;
  const file = path.join(dir, 'flowstage.json'), { components, ...bare } = JSON.parse(fs.readFileSync(file, 'utf8')); // no gallery yet: the Components page offers to ask for one
  fs.writeFileSync(file, JSON.stringify(bare, null, 2));
  fs.writeFileSync(fake, `#!${process.execPath}\nif (process.argv[2] === 'auth') console.log('{"loggedIn":true}');\nelse { console.log('{"type":"system","session_id":"s"}'); console.log('{"type":"result","is_error":false}'); }\n`, { mode: 0o755 });
  process.env.FLOWSTAGE_CLAUDE_BIN = fake;
  let host;
  try { host = await startHost(dir); } finally { if (was === undefined) delete process.env.FLOWSTAGE_CLAUDE_BIN; else process.env.FLOWSTAGE_CLAUDE_BIN = was; }
  const { srv, url } = host;
  const exercise = async () => {
    localStorage.setItem('flowstage:author', 'Pat');
    const until = async (what, fn) => {
      // A busy machine (CI) can take a while over a step; a passing run never waits this long.
      for (const end = Date.now() + 30000; Date.now() < end;) { const x = await fn(); if (x) return x; await new Promise((r) => setTimeout(r, 100)); }
      throw new Error('never: ' + what);
    };
    const $ = (s) => document.querySelector(s), fs = (n) => $(`[data-fs="${n}"]`);
    const press = (key) => window.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
    const type = (el, v) => { el.value = v; el.dispatchEvent(new Event('input')); };
    try {
      await fetch('__fs/chat', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'enable', agent: 'claude' }) });
      await until('the logo in the toolbar', () => $('#toolbar .tb-logo'));
      press('q');
      if (!$('#askbox [data-fs="chat-input"]') || $('#askbox').hidden || document.activeElement !== fs('chat-input')) return 'the ask box did not open';
      type(fs('chat-input'), 'Make this green');
      // Aimed anew each time: the canvas may still be moving, or draw the screen again.
      const cart = () => $('.cv-card[data-id="cart"] .cm-layer.placing-agent');
      const send = (Kind, type, y) => { const layer = cart(), b = layer?.getBoundingClientRect(); layer?.dispatchEvent(new Kind(type, { clientX: b.left + b.width / 2, clientY: b.top + b.height * y, bubbles: true, cancelable: true })); };
      await until('the part outlined', () => { send(PointerEvent, 'pointermove', 0.9); return $('.cm-mark.hover'); });
      send(MouseEvent, 'click', 0.9);
      await until('the part named', () => $('.ask-part .cm-what')?.textContent.includes('“Place order” button'));
      if ($('.cm-mark.hover')) return 'two outlines';
      if (fs('ask-part-input').value !== 'Make this green') return 'what was typed did not come along';
      fs('ask-part-send').click();
      await until('closed and empty', () => $('#askbox').hidden && !$('.cm-pop') && fs('chat-input').value === '');
      // Its agent: in the row above the toolbar, with a ring around the screen, until the result is accepted.
      const done = await until('the agent in the row, done', () => $('#agent-tray:not([hidden]) .tray-pill.st-done'));
      await until('the ring', () => $('.cv-card[data-id="cart"] .cm-ring[data-state="done"]'));
      done.click();
      (await until('its thread', () => fs('thread-good'))).click();
      await until('the row and the ring gone', () => $('#agent-tray').hidden && !$('.cm-ring'));
      $('.cm-pop.thread [title="Close (Esc)"]').click();
      // About the whole screen: also a task of its own.
      document.activeElement.blur(); press('q'); type(fs('chat-input'), 'Calmer, please');
      fs('chat-input').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
      await until('another agent', () => $('#askbox').hidden && $('#agent-tray .tray-pill.st-done .tray-text')?.textContent === 'Calmer, please');
      // E, zoomed out, where a screen is only a picture: its app starts, and the part can be made larger.
      document.activeElement.blur();
      for (let i = 0; i < 8; i++) press('-');
      await until('pictures only', () => !$('.cv-live'));
      press('e');
      if ($('#aim-hint').hidden || !$('#askbox').hidden) return 'E did not start pointing';
      await until('the far screen', cart);
      await until('the far part', () => { send(PointerEvent, 'pointermove', 0.92); return $('.cm-mark.hover span')?.textContent.includes('“Place order” button'); });
      press('ArrowUp');
      await until('a larger part', () => { const s = $('.cm-mark.hover span')?.textContent; return s && !s.includes('button'); });
      press('ArrowDown');
      await until('the button again', () => $('.cm-mark.hover span')?.textContent.includes('“Place order” button'));
      send(MouseEvent, 'click', 0.92);
      await until('what it is about', () => $('.ask-part .cm-what')?.textContent.includes('“Place order” button'));
      type(fs('ask-part-input'), 'Rounder');
      fs('part-up').click();
      await until('larger, text kept', () => !$('.ask-part .cm-what').textContent.includes('button') && fs('ask-part-input').value === 'Rounder');
      fs('part-down').click();
      await until('smaller', () => $('.ask-part .cm-what').textContent.includes('“Place order” button'));
      fs('ask-part-send').click();
      await until('pointing over', () => $('#aim-hint').hidden && !$('.cm-pop') && $('#toolbar [data-fs="ask-target"]'));
      // A points too. Empty space picks nothing, a screen's name is the whole screen, and nobody is asked for a name.
      press('a');
      await until('A points', () => document.documentElement.classList.contains('pointing') && $('#agent.open'));
      send(MouseEvent, 'click', 0.75);
      await until('nothing picked there', () => !$('.cm-pop') && $('#toasts')?.textContent.includes('Nothing there to pick'));
      $('.cv-card[data-id="cart"] .cv-title b').click();
      await until('the whole screen', () => $('.ask-part .cm-what')?.textContent === 'Whole screen');
      if ($('.cm-name')) return 'asked for a name';
      // Talking: it asks for the microphone first, and says so when it is refused.
      const media = (f) => Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: f } });
      window.SpeechRecognition = class { start() { this.onstart(); this.onresult({ results: [[{ transcript: 'calmer' }], [{ transcript: 'please' }]] }); } abort() {} };
      media(() => Promise.reject(new DOMException('Permission denied by system', 'NotAllowedError')));
      fs('part-mic').click();
      await until('why not', () => /System Settings|privacy settings/.test($('.ask-part .ch-voice').textContent));
      let asked = 0;
      media(async () => { asked++; return { getTracks: () => [{ stop() {} }] }; });
      fs('part-mic').click();
      await until('what was said', () => fs('ask-part-input').value === 'calmer please' && $('.ask-part .ch-mic.live'));
      if (asked !== 1 || !$('.ask-part .ch-voice').hidden) return 'the microphone was not asked for';
      fs('part-mic').click();
      if ($('.ch-mic.live')) return 'still listening';
      fs('part-close').click();
      if ($('.cm-pop')) return 'the box did not close';
      press('a');
      await until('A closes', () => !$('#agent.open') && !document.documentElement.classList.contains('pointing'));
      // A task that was saved while no agent took it says so, and starts from its thread.
      const sent = new Date().toISOString();
      await fetch('__fs/comments', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ops: [{ op: 'add', comment: { id: 'cleft', anchor: { view: 'canvas', screen: 'cart', x: 40, y: 200 }, text: 'Left behind', author: 'Pat', created: sent, task: { to: 'agent' } } }, { op: 'send', id: 'cleft', to: 'agent', by: 'Pat', at: sent }] }) });
      (await until('its pin', () => $('.cv-card[data-id="cart"] .cm-pin[data-id="cleft"]'))).click();
      (await until('not started', () => $('.cm-pop')?.textContent.includes('Not started yet') && fs('task-start'))).click();
      await until('started', () => $('.cm-pop .cm-review'));
      // A button elsewhere that sends a task starts an agent too.
      location.hash = '#/canvas?page=page-components';
      const card = (text) => [...document.querySelectorAll('.tk-source')].find((x) => x.textContent.includes(text));
      (await until('the gallery button', () => card('Add a components gallery route'))).click();
      await until('the gallery task done', () => card('Ready to review'));
      location.hash = '#/canvas?focus=cart';
      await until('back', () => $('.cv-card[data-id="cart"]'));
      if ($('.cm-pop')) press('Escape'); // shortcuts wait while a conversation is open
      press('q'); if ($('#askbox').hidden) return 'Q did nothing';
      type(fs('chat-input'), 'half typed');
      document.activeElement.blur(); // in the box, A is a letter
      press('a');
      if (!$('#agent.open .ch-panel [data-fs="chat-input"]') || fs('chat-input').value !== 'half typed' || !$('#askbox').hidden) return 'the sidebar did not take the message box: ' + JSON.stringify([!!$('#agent.open'), !!$('#agent.open .ch-panel [data-fs="chat-input"]'), fs('chat-input').value, $('#askbox').hidden, $('.cm-pop')?.className, document.activeElement.tagName]);
      return 'ok';
    } catch (e) { return e.message; }
  };
  try {
    const r = spawnSync(process.execPath, [CLI, 'shot', url + '/#/canvas?focus=cart', '--wait', '1000', '--eval', '(' + exercise + ')()',
      '--out', path.join(tmp, 'shot.png')], { encoding: 'utf8', timeout: 120000 });
    if (/No Chrome found/.test(r.stdout + r.stderr)) return t.skip('needs Chrome');
    assert.match(r.stdout + r.stderr, /eval: "ok"/, r.stdout + r.stderr);
    const [c, whole, far] = JSON.parse(fs.readFileSync(path.join(dir, 'comments.json'), 'utf8')).comments;
    assert.deepEqual([whole.anchor.screen, whole.anchor.whole, whole.task.status], ['cart', true, 'done']);
    assert.deepEqual([far.text, far.anchor.target, far.context.tag, far.context.pick], ['Rounder', 'place', 'button', undefined]);
    assert.equal(c.text, 'Make this green');
    assert.equal(c.anchor.target, 'place');
    assert.ok(c.task.sent);
  } finally { srv.kill(); fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('an answer that arrives late does not undo what came after it: a finished task stays finished', async (t) => {
  const { tmp, dir } = tmpProject();
  // It works for a moment, so that the page asks while the task is not done yet.
  const fake = path.join(tmp, 'claude'), was = process.env.FLOWSTAGE_CLAUDE_BIN;
  fs.writeFileSync(fake, `#!${process.execPath}\nif (process.argv[2] === 'auth') console.log('{"loggedIn":true}');\nelse { console.log('{"type":"system","session_id":"s"}'); setTimeout(() => console.log('{"type":"result","is_error":false}'), 1500); }\n`, { mode: 0o755 });
  process.env.FLOWSTAGE_CLAUDE_BIN = fake;
  let host;
  try { host = await startHost(dir); } finally { if (was === undefined) delete process.env.FLOWSTAGE_CLAUDE_BIN; else process.env.FLOWSTAGE_CLAUDE_BIN = was; }
  const { srv, url } = host;
  const exercise = async () => {
    localStorage.setItem('flowstage:author', 'Pat');
    const until = async (what, fn) => {
      for (const end = Date.now() + 30000; Date.now() < end;) { const x = fn(); if (x) return x; await new Promise((r) => setTimeout(r, 50)); }
      throw new Error('never: ' + what);
    };
    const $ = (s) => document.querySelector(s), pill = (state) => $(`#agent-tray:not([hidden]) .tray-pill.st-${state}`);
    try {
      await fetch('__fs/chat', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'enable', agent: 'claude' }) });
      await until('the logo in the toolbar', () => $('#toolbar .tb-logo'));
      // Hold every answer from before the task was done until the page shows it done.
      const real = window.fetch, held = { chat: 0, comments: 0 };
      let holding = true, late = 0;
      window.fetch = async (u, o) => {
        const r = await real(u, o), kind = String(u).match(/__fs\/(chat|comments)$/)?.[1];
        if (!kind || !holding) return r;
        const body = await r.clone().json();
        const old = kind === 'chat' ? body.jobs?.some((j) => j.status === 'waiting' || j.status === 'running') : !o?.method && body.store.comments.some((c) => c.task?.status === 'working');
        if (!old) return r;
        held[kind]++; late++;
        await until('done, while an answer is late', () => !holding);
        setTimeout(() => late--, 0);
        return r;
      };
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'q', bubbles: true, cancelable: true }));
      const box = $('#askbox [data-fs="chat-input"]');
      box.value = 'Calmer, please';
      // Before the Canvas has gone to the screen, this would be a question in the chat, not a task about the screen.
      await until('the screen it is about', () => { box.dispatchEvent(new Event('input')); return $('#askbox .ch-where')?.textContent.trim() !== 'Canvas'; });
      box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
      await until('the task done', () => pill('done'));
      if (!held.chat || !held.comments) return 'nothing was late: ' + JSON.stringify(held);
      holding = false;
      await until('the late answers', () => !late);
      await new Promise((r) => setTimeout(r, 500));
      return pill('done') ? 'ok' : 'a late answer undid it: ' + $('#agent-tray').innerHTML.slice(0, 300);
    } catch (e) { return e.message; }
  };
  try {
    const r = spawnSync(process.execPath, [CLI, 'shot', url + '/#/canvas?focus=cart', '--wait', '1000', '--eval', '(' + exercise + ')()',
      '--out', path.join(tmp, 'shot.png')], { encoding: 'utf8', timeout: 120000 });
    if (/No Chrome found/.test(r.stdout + r.stderr)) return t.skip('needs Chrome');
    assert.match(r.stdout + r.stderr, /eval: "ok"/, r.stdout + r.stderr);
  } finally { srv.kill(); fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('a component shows whole: on its page, in the grid and on the board', async (t) => {
  const { tmp, dir } = tmpProject(), file = path.join(dir, 'flowstage.json'), m = JSON.parse(fs.readFileSync(file, 'utf8'));
  // Taller than any preview, and it shrinks (and scrolls) in a short window, as dialogs do.
  fs.writeFileSync(path.join(dir, 'app', 'tall.html'), '<!doctype html><body style="margin:0;background:#eee"><div style="padding:24px;min-height:100vh;box-sizing:border-box"><div id="card" style="width:420px;max-height:calc(100vh - 48px);overflow:auto;background:#fff"><p style="height:600px;margin:0">Tall</p></div></div>');
  // Four in a row that wrap when the window is trimmed to less than their wide margins.
  fs.writeFileSync(path.join(dir, 'app', 'row.html'), '<!doctype html><body style="margin:0;background:#eee"><div style="padding:40px;display:flex;flex-wrap:wrap;gap:20px">' + '<i class="four" style="width:260px;height:500px;background:#fff"></i>'.repeat(4) + '</div>');
  fs.writeFileSync(path.join(dir, 'app', 'one.html'), '<!doctype html><script>location.replace(new URLSearchParams(location.search).get("name").toLowerCase() + ".html")</script>');
  m.components = { gallery: 'one.html?name={name}', names: ['Tall', 'Row'] };
  fs.writeFileSync(file, JSON.stringify(m, null, 2));
  const { srv, url } = await startHost(dir);
  const exercise = async () => {
    const until = async (what, fn) => { for (let i = 0; i < 100; i++) { const x = fn(); if (x) return x; await new Promise((r) => setTimeout(r, 100)); } throw new Error('never: ' + what); };
    const inside = (stage) => {
      const f = stage?.querySelector('iframe'), card = f?.contentDocument?.querySelector('#card');
      if (!card || f.style.opacity === '0' || !f.style.transform) return null;
      const s = stage.getBoundingClientRect(), b = f.getBoundingClientRect(), k = b.width / f.offsetWidth, r = card.getBoundingClientRect();
      const top = b.top + r.top * k, left = b.left + r.left * k;
      return r.height === 600 && top >= s.top && left >= s.left && top + r.height * k <= s.bottom && left + r.width * k <= s.right ? { k, h: s.height } : null;
    };
    try {
      const page = await until('whole on its page', () => inside(document.querySelector('.lib-preview')));
      if (page.h < 600) return 'its page did not grow: ' + page.h;
      location.hash = '#/canvas?page=page-components&view=grid';
      const tile = await until('whole in the grid', () => inside(document.querySelector('.lib-tile-stage')));
      if (tile.k >= 1) return 'not scaled to fit';
      location.hash = '#/canvas?page=page-components';
      await until('whole on the board', () => { const f = document.querySelector('.cp-card .cv-frame'); return f && parseFloat(f.style.width) === 468 && parseFloat(f.style.height) >= 648; });
      await until('a row stays a row on the board', () => { const f = document.querySelector('[data-story="gallery:Row"] .cv-frame'); return f && parseFloat(f.style.width) >= 1180 && parseFloat(f.style.height) >= 548 && parseFloat(f.style.height) < 1000; });
      return 'ok';
    } catch (e) { return e.message + ' ' + [...document.querySelectorAll('.cv-frame, .whole, .whole iframe')].map((x) => x.getAttribute('style')).join(' | '); }
  };
  try {
    const r = spawnSync(process.execPath, [CLI, 'shot', url + '/#/canvas?page=page-components&component=gallery:Tall', '--wait', '1000', '--eval', '(' + exercise + ')()', '--out', path.join(tmp, 'shot.png')], { encoding: 'utf8', timeout: 60000 });
    if (/No Chrome found/.test(r.stdout + r.stderr)) return t.skip('needs Chrome');
    assert.match(r.stdout + r.stderr, /eval: "ok"/, r.stdout + r.stderr);
  } finally { srv.kill(); fs.rmSync(tmp, { recursive: true, force: true }); }
});
