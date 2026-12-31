import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { findChrome } from '../bin/browsers.mjs';
import { connect, firstPage, launchChrome, sleep } from '../bin/cdp.mjs';
import { startServer } from '../bin/video-cmd.mjs';

// Barista keeps its orders in localStorage, and this flow taps order 101: it fails if an earlier order is still there.
test('a flow opened again after a reload starts from the app\'s start, not from what it saved', { timeout: 90000 }, async (t) => {
  if (!findChrome()) return t.skip('Chrome unavailable');
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'flowstage-flow-reset-'));
  t.after(() => fs.rm(tmp, { recursive: true, force: true }));
  await fs.cp('examples/barista', tmp, { recursive: true });
  const server = await startServer(tmp);
  t.after(() => server.stop());
  const browser = await launchChrome(findChrome());
  t.after(() => browser.close());
  const page = await connect((await firstPage(browser.port)).webSocketDebuggerUrl);
  t.after(() => page.close());
  const played = async () => {
    for (let i = 0; i < 250; i++) {
      const state = await page.evaluate('window.__fsFlow?.ready && !window.__old ? JSON.stringify([__fsFlow.done, __fsFlow.error?.message ?? null]) : null').catch(() => null);
      if (state) return JSON.parse(state);
      await sleep(100);
    }
    throw new Error('The flow did not open.');
  };
  await page.send('Page.enable');
  await page.send('Page.navigate', { url: server.url + '/#/flow/rush?step=4' });
  assert.deepEqual(await played(), [4, null]);
  await page.evaluate('window.__old = true');
  await page.send('Page.reload');
  assert.deepEqual(await played(), [4, null]);
});
