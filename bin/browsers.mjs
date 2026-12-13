// Find a Chromium-based browser for headless pictures (canvas, covers, shot, targets).
// Any Chromium browser speaks the same DevTools protocol, so Edge, Brave and Vivaldi work as well as Chrome.
// Arc and Opera are left out: their headless mode is not reliable.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { browserPlatform, shellExecutable, VERSION } from './setup-browser-core.mjs';

export const BROWSER_NAMES = 'Chrome, Edge, Brave, Vivaldi or Chromium';

/** Candidate executables in the order they are tried, for one platform. */
export function browserCandidates({ env = process.env, platform = process.platform } = {}) {
  const list = [];
  if (env.CHROME_PATH) list.push(env.CHROME_PATH);
  if (platform === 'darwin') {
    const app = (name, bin = name) => `/Applications/${name}.app/Contents/MacOS/${bin}`;
    const apps = [
      app('Google Chrome'), app('Chromium'), app('Microsoft Edge'), app('Brave Browser'), app('Vivaldi'),
      app('Google Chrome Canary'), app('Google Chrome Beta'), app('Microsoft Edge Beta'), app('Microsoft Edge Dev'),
    ];
    list.push(...apps);
    if (env.HOME) list.push(...apps.map((p) => path.join(env.HOME, p)));
  } else if (platform === 'win32') {
    const roots = [env.PROGRAMFILES, env['PROGRAMFILES(X86)'], env.LOCALAPPDATA].filter(Boolean);
    const rel = [
      'Google\\Chrome\\Application\\chrome.exe',
      'Microsoft\\Edge\\Application\\msedge.exe',
      'BraveSoftware\\Brave-Browser\\Application\\brave.exe',
      'Vivaldi\\Application\\vivaldi.exe',
      'Chromium\\Application\\chrome.exe',
    ];
    for (const r of rel) for (const root of roots) list.push(path.win32.join(root, r));
  } else {
    for (const dir of ['/usr/bin', '/usr/local/bin', '/snap/bin', '/opt/google/chrome']) {
      for (const b of ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser', 'microsoft-edge', 'microsoft-edge-stable', 'brave-browser', 'vivaldi', 'vivaldi-stable', 'chrome']) {
        list.push(`${dir}/${b}`);
      }
    }
  }
  return [...new Set(list)];
}

/** The first installed browser, falling back to Flowstage's managed shell. */
export function findChrome({ env = process.env, platform = process.platform, arch = process.arch,
  exists = fs.existsSync, list = fs.readdirSync } = {}) {
  const installed = browserCandidates({ env, platform }).find((p) => exists(p));
  if (installed) return installed;
  const target = browserPlatform(platform, arch);
  if (!target) return undefined;
  const root = path.resolve(env.FLOWSTAGE_HOME || path.join(env.HOME || os.homedir(), '.flowstage'), 'browser');
  let versions;
  try { versions = list(root); } catch { return undefined; }
  return versions.filter((v) => VERSION.test(v)).sort((a, b) => b.localeCompare(a, 'en', { numeric: true }))
    .map((v) => path.join(root, v, shellExecutable(target))).find((p) => exists(p));
}
