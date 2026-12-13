import fs from 'node:fs/promises';
import path from 'node:path';
import { createInterface } from 'node:readline/promises';
import { homeDir } from './projects.mjs';
import { browserPlatform, shellExecutable, selectDownload, zipEntries, METADATA, MAX_ARCHIVE } from './setup-browser-core.mjs';

const origins = new Set(['https://googlechromelabs.github.io', 'https://storage.googleapis.com']);

async function request(fetcher, input, method = 'GET') {
  let url = new URL(input);
  for (let redirects = 0; redirects <= 5; redirects++) {
    if (!origins.has(url.origin) || url.username || url.password) throw new Error('Unsafe Chrome for Testing redirect.');
    const response = await fetcher(url, { method, redirect: 'manual', signal: AbortSignal.timeout(method === 'GET' ? 300_000 : 30_000) });
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      await response.body?.cancel();
      const next = response.headers.get('location');
      if (!next) throw new Error('Chrome for Testing redirect has no destination.');
      url = new URL(next, url);
      continue;
    }
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error(`Chrome for Testing returned HTTP ${response.status}.`);
    }
    return response;
  }
  throw new Error('Too many Chrome for Testing redirects.');
}

async function confirmDownload(message) {
  if (!process.stdin.isTTY) throw new Error(`${message} Run with --yes to confirm the download.`);
  const prompt = createInterface({ input: process.stdin, output: process.stdout });
  try { return /^y(es)?$/i.test((await prompt.question(`${message} Download? [y/N] `)).trim()); }
  finally { prompt.close(); }
}

export async function setupBrowser(args, { fetcher = fetch, root = path.join(homeDir(), 'browser'),
  platform = browserPlatform(process.platform, process.arch), confirm = confirmDownload, log = console.log, warm = null } = {}) {
  if (args.remove) {
    await fs.rm(root, { force: true, recursive: true });
    log(`Removed the Flowstage browser from ${root}.`);
    return;
  }
  if (!platform) throw new Error('Chrome for Testing does not support this OS and architecture.');
  const channel = args.channel ?? 'stable';
  if (typeof channel !== 'string' || !/^(stable|beta|dev|canary)$/i.test(channel)) throw new Error('Choose stable, beta, dev or canary for --channel.');
  const { version, url } = selectDownload(await (await request(fetcher, METADATA)).json(), channel, platform);
  const dest = path.join(root, version);
  const executable = shellExecutable(platform);
  if (await fs.access(path.join(dest, executable)).then(() => true, () => false)) {
    log(`Chrome headless shell ${version} is already installed in ${dest}.`);
    return;
  }
  const info = await request(fetcher, url, 'HEAD');
  const expected = Number(info.headers.get('content-length'));
  if (!Number.isSafeInteger(expected) || expected <= 0 || expected > MAX_ARCHIVE) throw new Error('Invalid Chrome archive size.');
  const message = `Chrome headless shell ${version} (${expected.toLocaleString('en-US')} bytes) will be installed in ${dest}.`;
  if (args.yes) log(message);
  else if (!await confirm(message)) return;

  const download = await request(fetcher, url);
  const zip = Buffer.allocUnsafe(expected);
  let received = 0;
  for await (const chunk of download.body) {
    if (received + chunk.length > expected) throw new Error('Chrome archive exceeds the confirmed size.');
    zip.set(chunk, received);
    received += chunk.length;
  }
  if (received !== expected) throw new Error('Chrome archive does not match the confirmed size.');
  const entries = zipEntries(zip);
  if (!entries.some((entry) => entry.relative === path.normalize(executable) && !entry.dir)) {
    throw new Error('Chrome archive is missing its executable.');
  }
  await fs.mkdir(root, { recursive: true });
  const stage = await fs.mkdtemp(path.join(root, '.install-'));
  try {
    for (const entry of entries) {
      const file = path.join(stage, entry.relative);
      await fs.mkdir(entry.dir ? file : path.dirname(file), { recursive: true });
      if (!entry.dir) {
        const executableFile = (entry.mode & 0o111) || entry.relative === path.normalize(executable);
        await fs.writeFile(file, entry.read(), { flag: 'wx', mode: executableFile ? 0o755 : 0o644 });
      }
    }
    try { await fs.rename(stage, dest); }
    catch (error) {
      if (!['EEXIST', 'ENOTEMPTY', 'EPERM'].includes(error.code)) throw error;
      await fs.access(path.join(dest, executable));
    }
    log(`Installed Chrome headless shell ${version} in ${dest}.`);
  } finally {
    await fs.rm(stage, { recursive: true, force: true });
  }
  // The first launch of a fresh shell is slow (it builds its caches); do it now, once, and prove it starts.
  if (warm) {
    log('Starting it once to check it works…');
    const chrome = await warm(path.join(dest, executable));
    log('It works.');
    return chrome;
  }
}

/** Launch a freshly installed shell once and load a page, so its slow first start happens here, not mid-export. */
export async function warmBrowser(executable) {
  const { launchChrome, firstPage, connect, sleep } = await import('./cdp.mjs');
  const chrome = await launchChrome(executable, { size: { w: 800, h: 600 }, startTimeout: 60000 });
  try {
    const page = await connect((await firstPage(chrome.port)).webSocketDebuggerUrl);
    await page.send('Page.enable');
    await page.send('Page.navigate', { url: 'data:text/html,<p style="font:16px system-ui">Flowstage</p>' });
    for (let i = 0; i < 100 && (await page.evaluate('document.readyState')) !== 'complete'; i++) await sleep(100);
    page.close();
  } finally { await chrome.close(); }
}
