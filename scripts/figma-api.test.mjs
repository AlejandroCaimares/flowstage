// C6: the Figma REST client against a LOCAL MOCK server (recorded variables, 403, 429, images). No real network.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createFigma, figmaCmd, figmaToken, forgetToken, saveToken, tokenSource } from '../bin/figma.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const fixture = (...p) => path.join(here, 'fixtures', 'figma', ...p);
const variables = JSON.parse(fs.readFileSync(fixture('variables.json'), 'utf8'));
const CODE_CONNECT = fs.readFileSync(fixture('code-connect', 'Button.figma.tsx'), 'utf8');
const TOKEN = 'figd_SECRET_TOKEN_6';
const LAST_MODIFIED = 'Tue, 02 Dec 2025 09:30:00 GMT';

const temp = () => fsp.mkdtemp(path.join(os.tmpdir(), 'flowstage-c6-api-'));

/** A mock Figma: /variables/local with a scripted status list, /images with a local picture URL. */
async function mock({ statuses = [200] } = {}) {
  const requests = [];
  let port = 0;
  const server = http.createServer((req, res) => {
    requests.push({ url: req.url, token: req.headers['x-figma-token'] || null });
    if (req.url.includes('/variables/local')) {
      const status = statuses[Math.min(requests.filter((r) => r.url.includes('/variables/local')).length - 1, statuses.length - 1)];
      res.writeHead(status, { 'Content-Type': 'application/json', ...(status === 429 ? { 'Retry-After': '0' } : {}), ...(status === 200 ? { 'Last-Modified': LAST_MODIFIED, ETag: '"v1"' } : {}) });
      if (status === 200) return res.end(JSON.stringify(variables));
      return res.end(JSON.stringify({ status, error: true, message: status === 403 ? 'Forbidden' : 'Rate limited' }));
    }
    if (req.url.includes('/v1/images/')) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: false, images: { '12:34': `http://127.0.0.1:${port}/render.png` } }));
    }
    if (req.url === '/render.png') {
      res.writeHead(200, { 'Content-Type': 'image/png' });
      return res.end(Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex'));
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  port = server.address().port;
  return { url: `http://127.0.0.1:${port}`, requests, close: () => new Promise((r) => server.close(r)) };
}

const manifest = (figma) => ({ name: 'Test', figma });
const make = (dir, api, token = () => TOKEN, logs = []) => createFigma({
  dir, apiBase: api.url, token, cacheRoot: path.join(dir, '.flowstage', 'figma'),
  getManifest: () => manifest({ file: 'AbC123fileKey', tokens: { modes: { Light: 'light', Dark: 'dark' } } }),
  log: (s) => logs.push(s), fetchImpl: fetch,
});

test('variables: token header, cache, lastModified, then no token needed', async () => {
  const dir = await temp();
  const api = await mock();
  const logs = [];
  let tok = TOKEN;
  const client = make(dir, api, () => tok, logs);
  try {
    const first = await client.variables();
    assert.equal(first.error, undefined);
    assert.equal(first.lastModified, LAST_MODIFIED);
    assert.equal(api.requests[0].token, TOKEN);
    assert.match(api.requests[0].url, /\/v1\/files\/AbC123fileKey\/variables\/local$/);
    assert.ok(fs.existsSync(path.join(client.cacheDir, 'AbC123fileKey.variables.json')));
    assert.equal(JSON.parse(fs.readFileSync(path.join(client.cacheDir, 'AbC123fileKey.variables.meta.json'), 'utf8')).lastModified, LAST_MODIFIED);
    tok = null;
    const second = await client.variables();
    assert.equal(second.cached, true);
    assert.equal(second.data.meta.variables.V_BG.name, 'color/bg');
    assert.equal(api.requests.length, 1, 'cached read makes no request');
    // The cache and the log never hold the token.
    const onDisk = (await fsp.readdir(client.cacheDir)).map((f) => fs.readFileSync(path.join(client.cacheDir, f), 'utf8')).join('\n');
    assert.equal(onDisk.includes(TOKEN), false);
    assert.equal(logs.join('\n').includes(TOKEN), false);
    assert.equal(JSON.stringify(client.info()).includes(TOKEN), false);
  } finally { await api.close(); await fsp.rm(dir, { recursive: true, force: true }); }
});

test('variables: 403 says Enterprise-only and offers the other two routes', async () => {
  const dir = await temp();
  const api = await mock({ statuses: [403] });
  const client = make(dir, api);
  try {
    const r = await client.variables();
    assert.equal(r.forbidden, true);
    assert.match(r.error, /Enterprise-only/);
    assert.match(r.error, /figma\.tokens\.file/);
    assert.match(r.error, /Sync from Figma \(via agent\)/);
    assert.equal(fs.existsSync(path.join(client.cacheDir, 'AbC123fileKey.variables.json')), false);
  } finally { await api.close(); await fsp.rm(dir, { recursive: true, force: true }); }
});

test('variables: 429 backs off and succeeds on the retry', async () => {
  const dir = await temp();
  const api = await mock({ statuses: [429, 200] });
  const client = make(dir, api);
  try {
    const r = await client.variables();
    assert.equal(r.error, undefined);
    assert.equal(api.requests.length, 2);
    assert.equal(api.requests.every((q) => q.token === TOKEN), true);
  } finally { await api.close(); await fsp.rm(dir, { recursive: true, force: true }); }
});

test('variables: a lasting 429 is a plain message, not a crash', async () => {
  const dir = await temp();
  const api = await mock({ statuses: [429] });
  const client = make(dir, api);
  try {
    const r = await client.variables();
    assert.equal(r.rateLimited, true);
    assert.match(r.error, /rate limiting/);
    assert.equal(api.requests.length, 3); // two retries
  } finally { await api.close(); await fsp.rm(dir, { recursive: true, force: true }); }
});

test('variables: without a token it explains both token-free routes', async () => {
  const dir = await temp();
  const api = await mock();
  const client = make(dir, api, () => null);
  try {
    const r = await client.variables();
    assert.equal(r.needsToken, true);
    assert.match(r.error, /figma figma login|flowstage figma login/);
    assert.match(r.error, /figma\.tokens\.file/);
    assert.equal(api.requests.length, 0);
  } finally { await api.close(); await fsp.rm(dir, { recursive: true, force: true }); }
});

test('images are cached under .flowstage/figma and served by the local route', async () => {
  const dir = await temp();
  const api = await mock();
  const client = make(dir, api);
  try {
    const first = await client.images(['12:34', 'bad id', '12:34']);
    assert.deepEqual(Object.keys(first.images), ['12:34']);
    assert.match(first.images['12:34'], /^\/__fs\/figma\/image\//);
    assert.equal(api.requests.filter((r) => r.url.includes('/render.png')).length, 1);
    const file = client.imageFile(decodeURIComponent(first.images['12:34'].split('/').pop()));
    assert.ok(file && fs.statSync(file).size > 0);
    // The picture file and the metadata never contain the token.
    assert.equal(fs.readFileSync(file, 'latin1').includes(TOKEN), false);
    assert.equal(fs.readFileSync(path.join(client.cacheDir, 'images.meta.json'), 'utf8').includes(TOKEN), false);
    // A later read (no token) uses the cache.
    const second = await client.images(['12:34']);
    assert.deepEqual(second.images, first.images);
    assert.equal(api.requests.filter((r) => r.url.includes('/v1/images/')).length, 1);
  } finally { await api.close(); await fsp.rm(dir, { recursive: true, force: true }); }
});

test('the export-file route needs no token and tags tokens as Figma', async () => {
  const dir = await temp();
  await fsp.mkdir(path.join(dir, 'tokens'), { recursive: true });
  await fsp.copyFile(fixture('code.tokens.json'), path.join(dir, 'tokens', 'figma.tokens.json'));
  const api = await mock();
  const client = createFigma({
    dir, apiBase: api.url, token: () => null, cacheRoot: path.join(dir, '.flowstage', 'figma'),
    getManifest: () => manifest({ file: 'AbC123fileKey', tokens: { file: 'tokens/figma.tokens.json', modes: { Light: 'light', Dark: 'dark' } } }),
  });
  try {
    const r = await client.tokens();
    assert.equal(r.source, 'file');
    assert.equal(r.file, 'tokens/figma.tokens.json');
    assert.ok(r.model.tokens.get('color.bg'));
    assert.equal(r.model.tokens.get('color.bg').source[0].kind, 'figma');
    await fsp.copyFile(fixture('variables.json'), path.join(dir, 'tokens', 'figma.tokens.json'));
    const raw = await client.tokens();
    assert.equal(raw.source, 'file');
    assert.equal(raw.model.tokens.get('color.brand').aliasOf[0], 'color.base.brown');
    assert.equal(raw.model.tokens.get('color.bg').modes.dark, '#14100d');
    assert.ok(raw.model.collections.includes('Semantic'));
    assert.equal(api.requests.length, 0);
  } finally { await api.close(); await fsp.rm(dir, { recursive: true, force: true }); }
});

test('Code Connect maps story components to Figma links', async () => {
  const dir = await temp();
  await fsp.mkdir(path.join(dir, 'src'), { recursive: true });
  await fsp.writeFile(path.join(dir, 'src', 'Button.figma.tsx'), CODE_CONNECT);
  await fsp.copyFile(fixture('code-connect', 'figma.config.json'), path.join(dir, 'figma.config.json'));
  const client = createFigma({ dir, token: () => null, getManifest: () => manifest({ file: 'AbC123fileKey' }) });
  const links = await client.linkMap();
  assert.equal(links.byComponent.get('button').nodeId, '12:34');
  const [story] = await client.stories([{ id: 'storybook:button--primary', group: 'Example/Button', title: 'Primary' }]);
  assert.match(story.figma, /node-id=12%3A34/);
  assert.equal(story.figmaVia, 'code-connect');
});

test('credentials file is 0600, FIGMA_TOKEN wins, and logout removes only Figma', async () => {
  const home = await temp();
  const file = path.join(home, 'credentials.json');
  try {
    await saveToken(TOKEN, file);
    assert.equal(fs.statSync(file).mode & 0o777, 0o600);
    assert.equal((fs.statSync(path.dirname(file)).mode & 0o777) & 0o077, 0, 'the folder is not world-readable');
    assert.equal(tokenSource({ file, env: {} }), 'saved');
    assert.equal(tokenSource({ file, env: { FIGMA_TOKEN: 'figd_ENV' } }), 'environment');
    assert.equal(figmaToken({ file, env: { FIGMA_TOKEN: 'figd_ENV' } }), 'figd_ENV');
    await saveToken('figd_NEXT', file);
    assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).figma.token, 'figd_NEXT');
    assert.equal(fs.statSync(file).mode & 0o777, 0o600);
    assert.equal(await forgetToken(file), true);
    assert.equal(fs.existsSync(file), false);
  } finally { await fsp.rm(home, { recursive: true, force: true }); }
});

test('figma login writes 0600 without printing the token; sync names the MCP tool', async () => {
  const home = await temp();
  const dir = await temp();
  const old = process.env.FLOWSTAGE_HOME, oldToken = process.env.FIGMA_TOKEN;
  delete process.env.FIGMA_TOKEN;
  process.env.FLOWSTAGE_HOME = home;
  try {
    await fsp.writeFile(path.join(dir, 'flowstage.json'), JSON.stringify({ name: 'T', figma: { file: 'AbC123fileKey', tokens: { file: 'tokens/figma.tokens.json', modes: { Light: 'light' } } } }));
    const out = [];
    const c = { green: (s) => s, yellow: (s) => s, red: (s) => s, dim: (s) => s, bold: (s) => s, cyan: (s) => s, magenta: (s) => s };
    const log = console.log;
    console.log = (...a) => out.push(a.join(' '));
    try {
      await figmaCmd({ _: ['figma', 'login'], dir }, { c, stdin: async () => TOKEN });
    } finally { console.log = log; }
    const text = out.join('\n');
    assert.equal(text.includes(TOKEN), false);
    assert.match(text, /0600/);
    const saved = JSON.parse(fs.readFileSync(path.join(home, 'credentials.json'), 'utf8'));
    assert.equal(saved.figma.token, TOKEN);
    assert.equal(fs.statSync(path.join(home, 'credentials.json')).mode & 0o777, 0o600);

    const ops = [];
    await fsp.writeFile(path.join(dir, 'flowstage.json'), JSON.stringify({ name: 'T', figma: { file: 'AbC123fileKey', tokens: { file: 'tokens/figma.tokens.json' } } }));
    await figmaCmd({ _: ['figma', 'sync'], dir }, {
      c, readManifest: async (d) => JSON.parse(await fsp.readFile(path.join(d, 'flowstage.json'), 'utf8')),
      sendOps: async (d, a, list) => { ops.push(...list); return { comments: [] }; },
    });
    assert.equal(ops[0].op, 'add');
    assert.match(ops[0].comment.text, /get_variable_defs/);
    assert.match(ops[0].comment.text, /tokens\/figma\.tokens\.json/);
    assert.match(ops[0].comment.text, /DTCG/);
    assert.equal(ops[1].op, 'send');
    assert.equal(ops[0].comment.text.includes(TOKEN), false);
  } finally {
    if (old === undefined) delete process.env.FLOWSTAGE_HOME; else process.env.FLOWSTAGE_HOME = old;
    if (oldToken !== undefined) process.env.FIGMA_TOKEN = oldToken;
    await fsp.rm(home, { recursive: true, force: true });
    await fsp.rm(dir, { recursive: true, force: true });
  }
});
