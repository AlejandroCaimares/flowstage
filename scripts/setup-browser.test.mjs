import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { setupBrowser } from '../bin/setup-browser.mjs';
import { browserPlatform, METADATA, selectDownload, shellExecutable, zipEntries } from '../bin/setup-browser-core.mjs';

const fixture = (file) => fs.readFile(new URL(`./fixtures/chrome-for-testing/${file}`, import.meta.url));
const metadata = await fixture('versions.json');
const archive = await fixture('shell.zip');
const platform = 'mac-arm64';
const selected = selectDownload(JSON.parse(metadata), 'stable', platform);

test('selects the official platform archive from Chrome for Testing metadata', () => {
  assert.equal(browserPlatform('darwin', 'arm64'), platform);
  assert.equal(browserPlatform('linux', 'arm64'), undefined);
  assert.equal(selected.version, '137.0.7151.70');
  assert.equal(selected.url.hostname, 'storage.googleapis.com');
  assert.throws(() => selectDownload(JSON.parse(metadata), 'stable', 'win32'), /no stable headless shell/);
});

test('inflates the ZIP and verifies its integrity', () => {
  const [entry] = zipEntries(archive);
  assert.equal(entry.relative, path.normalize(shellExecutable(platform)));
  assert.equal(entry.read().toString(), 'fixture\n');
  const corrupt = Buffer.from(archive);
  corrupt.writeUInt32LE(0, corrupt.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02])) + 16);
  assert.throws(() => zipEntries(corrupt)[0].read(), /integrity/);
});

test('refuses ZIP traversal, absolute paths, Windows drives and symlinks', async () => {
  for (const file of ['escape', 'absolute', 'windows', 'symlink']) {
    const zip = await fixture(`${file}.zip`);
    assert.throws(() => zipEntries(zip), /unsafe/i, file);
  }
});

async function installOptions(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'flowstage-browser-test-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const calls = [];
  const opts = { root, platform, log() {}, async fetcher(url, { method, redirect }) {
    calls.push([url.href, method]);
    assert.equal(redirect, 'manual');
    if (url.href === METADATA) return new Response(metadata);
    assert.equal(url.href, selected.url.href);
    return method === 'HEAD'
      ? new Response(null, { headers: { 'content-length': String(archive.length) } })
      : new Response(archive);
  } };
  return { opts, calls, file: path.join(root, selected.version, shellExecutable(platform)) };
}

test('shows size and destination before GET, installs, and removes the managed shell', async (t) => {
  const { opts, calls, file } = await installOptions(t);
  await setupBrowser({}, { ...opts, confirm(message) {
    assert.match(message, new RegExp(`\\b${archive.length} bytes\\b`));
    assert.ok(message.includes(opts.root));
    return false;
  } });
  assert.deepEqual(calls.map(([, method]) => method), ['GET', 'HEAD']);
  await setupBrowser({ yes: true }, opts);
  assert.equal(await fs.readFile(file, 'utf8'), 'fixture\n');
  if (process.platform !== 'win32') assert.ok((await fs.stat(file)).mode & 0o100);
  await setupBrowser({ remove: true }, { ...opts, fetcher: () => assert.fail('remove made a request') });
  await assert.rejects(fs.stat(file), /ENOENT/);
});

test('refuses a mismatched size and off-origin redirect without an installation', async (t) => {
  const { opts, file } = await installOptions(t);
  await assert.rejects(setupBrowser({ yes: true }, { ...opts, fetcher(url, args) {
    if (url.href !== METADATA && args.method === 'GET') return new Response(archive.subarray(0, -1));
    return opts.fetcher(url, args);
  } }), /confirmed size/);
  await assert.rejects(setupBrowser({ yes: true }, { ...opts, fetcher(url, args) {
    if (url.href !== METADATA) return Response.redirect('https://example.com/archive', 302);
    return opts.fetcher(url, args);
  } }), /Unsafe Chrome for Testing redirect/);
  await assert.rejects(fs.stat(file), /ENOENT/);
});
