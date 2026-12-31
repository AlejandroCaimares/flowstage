// Smoke test in a real browser: the host boots, Layers works on all three tabs, Canvas pages open in any order, and an import offers Find screens.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CLI, EXAMPLE, startHost, tmpProject } from './smoke-helpers.mjs';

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
