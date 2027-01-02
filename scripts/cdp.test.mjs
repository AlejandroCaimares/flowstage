import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import { findChrome } from '../bin/browsers.mjs';
import { sleep } from '../bin/cdp.mjs';

// A browser profile is 20 to 180 MB. Left behind at every stop, they once filled a disk.
test('a command that ends with its browser open takes the browser and its profile with it', { timeout: 60000 }, async (t) => {
  if (!findChrome()) return t.skip('Chrome unavailable');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fs-cdp-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  const code = `import { launchChrome } from ${JSON.stringify(new URL('../bin/cdp.mjs', import.meta.url).href)};
    const b = await launchChrome(${JSON.stringify(findChrome())}, { prefix: 'left-', startTimeout: 40000 });
    if (!(await import('node:fs')).existsSync(b.profile)) process.exit(3);
    console.log(b.proc.pid);
    process.exit(0);`;
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', code], { encoding: 'utf8', env: { ...process.env, TMPDIR: tmp, TEMP: tmp, TMP: tmp } });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(fs.readdirSync(tmp).filter((f) => f.startsWith('left-')), []);
  // Killed is not gone yet: on a busy machine the system takes a moment to clear the process away.
  const alive = () => { try { process.kill(Number(r.stdout), 0); return true; } catch { return false; } };
  for (const end = Date.now() + 10000; alive() && Date.now() < end;) await sleep(50);
  assert.equal(alive(), false, 'the browser is still running');
  assert.deepEqual(fs.readdirSync(tmp).filter((f) => f.startsWith('left-')), [], 'the browser wrote its folder again');
});
