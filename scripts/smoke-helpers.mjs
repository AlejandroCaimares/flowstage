// Shared by the smoke, export and publish tests: the CLI, a throwaway copy of the example, and a running host.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// The servers this starts register their projects: keep that list out of the real ~/.flowstage.
process.env.FLOWSTAGE_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'fs-home-'));
export const CLI = path.join(ROOT, 'bin', 'flowstage.mjs');
export const EXAMPLE = path.join(ROOT, 'examples', 'barista');

// Let the OS assign each port. A guessed port may already serve another project.
export async function startHost(dir, ...args) {
  const srv = spawn(process.execPath, [CLI, 'dev', dir, '--port', '0', '--no-cover', ...args], { stdio: ['ignore', 'pipe', 'pipe'] });
  let log = '';
  srv.stdout.on('data', (chunk) => { log += chunk; });
  srv.stderr.on('data', (chunk) => { log += chunk; });
  for (let i = 0; i < 50 && srv.exitCode === null; i++) {
    const url = log.match(/http:\/\/localhost:\d+/)?.[0];
    if (url) return { srv, url, log: () => log };
    await new Promise((r) => setTimeout(r, 100));
  }
  srv.kill();
  throw new Error('host did not start: ' + log);
}

export const run = (...a) => spawnSync(process.execPath, [CLI, ...a], { encoding: 'utf8' });
export const tmpProject = () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fs-cm-'));
  fs.cpSync(EXAMPLE, path.join(tmp, 'p'), { recursive: true, filter: (s) => !/comments\.json$|\.flowstage$|flowstage-export$/.test(s) });
  return { tmp, dir: path.join(tmp, 'p') };
};
export const addOp = (id, extra = {}) => ({ op: 'add', comment: { id, anchor: { view: 'canvas', screen: 'cart', x: 10, y: 20 }, text: 'hi ' + id, author: 'T', created: '2026-01-01T00:00:00Z', ...extra } });
