// Phase C6: Figma, the part that touches the token. This module is the only code that reads FIGMA_TOKEN or
// ~/.flowstage/credentials.json. The token goes in the X-Figma-Token header of HTTPS requests to api.figma.com and
// nowhere else: not to the browser, the cache, flowstage.json, exports, published copies or logs.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import { HOME_PORT, addProject, homeDir, readList } from './projects.mjs';
import {
  FIGMA_API, FIGMA_DEFAULT_TOKEN_FILE, checkFigmaConfig, codeConnectLinks, decorateStories, figmaDriftTaskText,
  figmaFileKey, figmaModel, figmaSyncTaskText, pendingFigmaSync, readFigmaConfig,
} from '../host/figma-core.js';
import { buildModel, modeFilesFromDTCG, readTokenFile } from '../host/tokens-core.js';
import { loadTokenFiles, globRe } from './tokens.mjs';
import { newId } from '../host/comments-core.js';

const SKIP = new Set(['node_modules', '.git', '.flowstage', 'dist', 'build', '.next', 'coverage', 'storybook-static', 'flowstage-export', 'flowstage-assets']);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

// ---------- credentials ----------

/** ~/.flowstage/credentials.json; FLOWSTAGE_HOME moves the folder (tests use it). */
export const credentialsFile = () => path.join(homeDir(), 'credentials.json');

/** Read the credentials file without ever logging its contents. */
export async function readCredentials(file = credentialsFile()) {
  let text;
  try { text = await fsp.readFile(file, 'utf8'); }
  catch (e) { if (e.code === 'ENOENT') return {}; throw e; }
  try { return JSON.parse(text); }
  catch { throw new Error(`${file} is not valid JSON; fix or remove it, then run flowstage figma login.`); }
}

/**
 * Save a token pasted in Home, once Figma has accepted it for the linked file. Errors never repeat the token.
 * A file this account can't open (404) or a rate limit still proves the token works.
 */
export async function connectToken(token, fileKey, { request = fetch } = {}) {
  const value = String(token || '').trim();
  if (!value || value.length > 512 || /[^\x21-\x7e]/.test(value)) throw Error('Paste the whole Figma token: one line, no spaces.');
  if (!/^[a-zA-Z0-9]{6,}$/.test(fileKey || '')) throw Error('Paste a Figma link first.');
  let response;
  try {
    response = await request(`${FIGMA_API}/v1/files/${fileKey}?depth=1`, { headers: { 'X-Figma-Token': value }, redirect: 'error', signal: AbortSignal.timeout(30000) });
  } catch { throw Error('Couldn’t reach Figma to check the token. Try again.'); }
  if (response.status === 401 || response.status === 403) {
    const why = await response.text().catch(() => '');
    throw Error(/scope/i.test(why) ? 'This token can’t read files. Create one with File content set to Read.' :
      'Figma didn’t accept this token. Check that it’s complete, hasn’t expired and can read file content.');
  }
  await response.body?.cancel();
  if (!response.ok && ![404, 429].includes(response.status)) throw Error('Figma couldn’t check the token right now. Try again.');
  await saveToken(value);
}

/** The saved Figma token, or null. Synchronous so the server can ask cheaply. */
export function savedToken(file = credentialsFile()) {
  try {
    const json = JSON.parse(fs.readFileSync(file, 'utf8'));
    return typeof json?.figma?.token === 'string' && json.figma.token.trim() ? json.figma.token.trim() : null;
  } catch { return null; }
}

/** FIGMA_TOKEN wins over the saved token. */
export function figmaToken({ file = credentialsFile(), env = process.env } = {}) {
  const fromEnv = typeof env.FIGMA_TOKEN === 'string' && env.FIGMA_TOKEN.trim() ? env.FIGMA_TOKEN.trim() : null;
  return fromEnv || savedToken(file);
}

/** Save a token with mode 0600, keeping other providers' entries. Never write it anywhere else. */
export async function saveToken(token, file = credentialsFile()) {
  const value = String(token || '').trim();
  if (!value || /\s/.test(value)) throw new Error('A Figma personal access token is one line with no spaces.');
  const current = await readCredentials(file);
  const json = { ...current, figma: { ...(isObj(current.figma) ? current.figma : {}), token: value, savedAt: new Date().toISOString() } };
  await fsp.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  const temp = `${file}.${process.pid}.${Date.now()}.tmp`;
  try {
    await fsp.writeFile(temp, JSON.stringify(json, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
    await fsp.chmod(temp, 0o600);
    await fsp.rename(temp, file);
    await fsp.chmod(file, 0o600);
  } finally {
    await fsp.rm(temp, { force: true });
  }
  return file;
}

/** Remove only the Figma token; other credentials stay. */
export async function forgetToken(file = credentialsFile()) {
  const current = await readCredentials(file);
  if (!current.figma) return false;
  delete current.figma;
  if (Object.keys(current).length) {
    const temp = `${file}.${process.pid}.${Date.now()}.tmp`;
    await fsp.writeFile(temp, JSON.stringify(current, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
    await fsp.chmod(temp, 0o600);
    await fsp.rename(temp, file);
    await fsp.chmod(file, 0o600);
  } else {
    await fsp.rm(file, { force: true });
  }
  return true;
}

export function tokenSource({ file = credentialsFile(), env = process.env } = {}) {
  if (typeof env.FIGMA_TOKEN === 'string' && env.FIGMA_TOKEN.trim()) return 'environment';
  return savedToken(file) ? 'saved' : null;
}

// ---------- cache helpers ----------

const safeKey = (key) => String(key || '').replace(/[^A-Za-z0-9._-]+/g, '_').slice(0, 120) || 'file';
const imageName = (key, id) => `${safeKey(key).slice(0, 24)}-${String(id).replace(/[^A-Za-z0-9_-]+/g, '-')}.png`;

async function readJson(file) {
  try { return JSON.parse(await fsp.readFile(file, 'utf8')); }
  catch (e) { if (e.code === 'ENOENT') return null; throw e; }
}

async function writeCacheFile(file, bytes) {
  await fsp.mkdir(path.dirname(file), { recursive: true });
  const temp = `${file}.${randomUUID()}.tmp`;
  try {
    await fsp.writeFile(temp, bytes, { mode: 0o600, flag: 'wx' });
    await fsp.rename(temp, file);
  } finally {
    await fsp.rm(temp, { force: true });
  }
}

const writeJson = (file, value) => writeCacheFile(file, JSON.stringify(value, null, 2) + '\n');

function retryAfter(res, attempt) {
  const raw = res.headers?.get?.('retry-after');
  if (raw != null && raw !== '') {
    const seconds = Number(raw);
    if (Number.isFinite(seconds)) return Math.max(0, Math.min(seconds, 10));
    const date = Date.parse(raw);
    if (Number.isFinite(date)) return Math.max(0, Math.min((date - Date.now()) / 1000, 10));
  }
  return Math.min(2 ** attempt, 8);
}

/**
 * The server-side Figma client. Files under dir/.flowstage/figma; token from opts.token (tests), a function, or
 * FIGMA_TOKEN / credentials. `apiBase` exists for the local mock server in tests; it is always HTTPS in real use.
 */
export function createFigma({ dir, getManifest = () => ({}), token = null, credentials = credentialsFile(), apiBase = FIGMA_API,
  cacheRoot = null, fetchImpl = globalThis.fetch, log = () => {} } = {}) {
  const configuredCache = () => getManifest()?.figma?.cache?.folder;
  const cacheDir = path.resolve(cacheRoot || path.join(dir, configuredCache() || '.flowstage/figma'));
  const imageDir = path.join(cacheDir, 'images');
  const tokenValue = () => {
    if (typeof token === 'function') return token() || null;
    if (typeof token === 'string' && token.trim()) return token.trim();
    return figmaToken({ file: credentials });
  };
  let lastMeta = null;

  const config = () => getManifest()?.figma || null;
  const fileKey = () => {
    const cfg = config();
    return cfg?.file ? figmaFileKey(cfg.file) : null;
  };
  const variablesFile = () => path.join(cacheDir, `${safeKey(fileKey() || 'figma')}.variables.json`);
  const variablesMeta = () => path.join(cacheDir, `${safeKey(fileKey() || 'figma')}.variables.meta.json`);
  const imagesMeta = () => path.join(cacheDir, 'images.meta.json');

  async function request(pathname, { method = 'GET', headers = {}, retries = 2 } = {}) {
    const tok = tokenValue();
    if (!tok) return { error: 'no-token', needsToken: true };
    const base = String(apiBase).replace(/\/+$/, '');
    for (let attempt = 0; ; attempt++) {
      let res;
      try {
        res = await fetchImpl(base + pathname, { method, redirect: 'error', signal: AbortSignal.timeout(30000),
          headers: { 'X-Figma-Token': tok, Accept: 'application/json', ...headers } });
      } catch (e) {
        return { error: 'Could not reach the Figma API.' };
      }
      if (res.status === 429 && attempt < retries) {
        const wait = retryAfter(res, attempt);
        log(`Figma is rate limiting; retrying in ${wait}s`);
        await sleep(wait * 1000);
        continue;
      }
      return res;
    }
  }

  async function cachedVariables() {
    const [data, meta] = await Promise.all([readJson(variablesFile()), readJson(variablesMeta())]);
    return data ? { data, meta: meta || {}, cached: true } : null;
  }

  /** GET /v1/files/:key/variables/local, cached with lastModified; 403 and 429 get plain answers. */
  async function variables({ refresh = false } = {}) {
    const key = fileKey();
    if (!key) return { error: 'figma.file is not set in flowstage.json.' };
    const cached = await cachedVariables();
    if (cached && !refresh) { lastMeta = cached.meta; return { ...cached, lastModified: cached.meta.lastModified || null, fetchedAt: cached.meta.fetchedAt || null }; }
    if (!tokenValue()) {
      return {
        ...(cached || {}),
        needsToken: true,
        error: 'Figma needs a personal access token. Run flowstage figma login, or set FIGMA_TOKEN. There is a token-free route: figma.tokens.file (an exported DTCG file), or Sync from Figma (via agent).',
      };
    }
    const headers = cached?.meta?.etag && !refresh ? { 'If-None-Match': cached.meta.etag } : {};
    const res = await request(`/v1/files/${encodeURIComponent(key)}/variables/local`, { headers });
    if (res.error) return { ...(cached || {}), ...res };
    if (res.status === 304 && cached) {
      lastMeta = cached.meta;
      return { ...cached, notModified: true, lastModified: cached.meta.lastModified || null, fetchedAt: cached.meta.fetchedAt || null };
    }
    if (res.status === 403) {
      return {
        ...(cached || {}),
        forbidden: true,
        error: 'Figma says this token cannot read variables: the Variables REST API is Enterprise-only. Use figma.tokens.file with an exported DTCG file, or Sync from Figma (via agent) instead.',
      };
    }
    if (res.status === 401) return { ...(cached || {}), needsToken: true, error: 'Figma did not accept the token. Run flowstage figma login again.' };
    if (res.status === 429) return { ...(cached || {}), rateLimited: true, error: 'Figma is rate limiting requests. Wait a minute, then Refresh.' };
    if (!res.ok) return { ...(cached || {}), error: `Figma returned ${res.status} for the variables.` };
    let data;
    try { data = await res.json(); } catch { return { ...(cached || {}), error: 'Figma returned a response that is not JSON.' }; }
    const meta = {
      lastModified: res.headers?.get?.('last-modified') || null,
      etag: res.headers?.get?.('etag') || null,
      fetchedAt: new Date().toISOString(),
      file: key,
    };
    await writeJson(variablesFile(), data);
    await writeJson(variablesMeta(), meta);
    lastMeta = meta;
    log('Fetched Figma variables');
    return { data, meta, lastModified: meta.lastModified, fetchedAt: meta.fetchedAt, cached: false };
  }

  /** The C1 model for the Figma side, from the export file or the REST response. */
  async function tokens({ refresh = false } = {}) {
    const cfg = config();
    if (!cfg) return null;
    const errors = checkFigmaConfig(cfg);
    if (errors.length) return { error: errors.join('; ') };
    const variablesModel = (json, file) => figmaModel(json, { modes: cfg.tokens?.modes || {},
      collections: cfg.tokens?.collections || null, kinds: cfg.tokens?.kinds || {}, file });
    if (cfg.tokens?.file) {
      const rel = cfg.tokens.file;
      const full = path.resolve(dir, rel);
      if (!full.startsWith(path.resolve(dir) + path.sep)) return { error: 'figma.tokens.file must stay inside the project.' };
      let json;
      try { json = JSON.parse(await fsp.readFile(full, 'utf8')); }
      catch (e) { return { error: e.code === 'ENOENT' ? `figma.tokens.file ${rel} does not exist yet. Use Sync from Figma (via agent) to create it.` : `${rel}: ${e.message}` }; }
      if (json?.meta?.variableCollections && json.meta.variables) {
        return { model: variablesModel(json, rel), file: rel, source: 'file', lastModified: null, fetchedAt: null };
      }
      const read = readTokenFile(json, cfg.tokens.format || 'auto', rel);
      const files = [{ name: rel, json, kind: 'figma' }, ...modeFilesFromDTCG(json).map((x) => ({ name: rel, json: x.json, mode: x.mode, kind: 'figma' }))];
      const model = buildModel(files, { format: 'auto', collectionKinds: cfg.tokens.kinds || {} });
      return { model: { ...model, source: 'figma', file: rel, collections: [], problems: [...read.problems, ...model.problems] }, file: rel, source: 'file', lastModified: null, fetchedAt: null };
    }
    const r = await variables({ refresh });
    const base = { file: fileKey() ? `Figma · ${fileKey()}` : 'Figma', source: 'rest', lastModified: r.lastModified || null, fetchedAt: r.fetchedAt || null, message: r.error || null, stale: !!r.error && !!r.data };
    if (!r.data) return base;
    const model = variablesModel(r.data, base.file);
    return { ...base, model };
  }

  /** GET /v1/images/:key?ids=… for stories' Figma pictures; cached as files under .flowstage/figma/images. */
  async function images(ids, { refresh = false, allowNetwork = true, file } = {}) {
    const key = file ? figmaFileKey(file) : fileKey();
    const wanted = [...new Set((ids || []).filter((id) => typeof id === 'string' && /^\d+:\d+$/.test(id)))].slice(0, 50);
    const out = {};
    if (!key) return { images: out, error: 'figma.file is not set in flowstage.json.' };
    const meta = (await readJson(imagesMeta())) || {};
    const missing = [];
    for (const id of wanted) {
      const name = imageName(key, id);
      if (!refresh && imageFile(name)) out[id] = `/__fs/figma/image/${encodeURIComponent(name)}`;
      else missing.push(id);
    }
    if (!missing.length) return { images: out, stale: false };
    if (!allowNetwork) return { images: out, needsFetch: true };
    if (!tokenValue()) {
      return { images: out, needsToken: true, error: 'Figma pictures need a personal access token. Run flowstage figma login, then Refresh. The links still work without it.' };
    }
    const res = await request(`/v1/images/${encodeURIComponent(key)}?ids=${encodeURIComponent(missing.join(','))}&format=png&scale=2`);
    if (res.error) return { images: out, ...res };
    if (res.status === 403) return { images: out, forbidden: true, error: 'Figma refused the picture request. The Open in Figma links still work.' };
    if (res.status === 429) return { images: out, rateLimited: true, error: 'Figma is rate limiting pictures. Wait a minute, then Refresh.' };
    if (!res.ok) return { images: out, error: `Figma returned ${res.status} for the pictures.` };
    const body = await res.json().catch(() => null);
    if (!body?.images) return { images: out, error: 'Figma returned no picture URLs.' };
    await fsp.mkdir(imageDir, { recursive: true });
    const failures = [];
    const base = String(apiBase);
    const local = /^http:\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/i.test(base);
    for (const [id, url] of Object.entries(body.images)) {
      let remote;
      try { remote = new URL(url); } catch { continue; }
      const https = remote.protocol === 'https:' && !remote.username && !remote.password &&
        (remote.hostname === 'figma.com' || remote.hostname.endsWith('.figma.com') ||
         /^figma-alpha-api\.s3[.-][a-z0-9-]+\.amazonaws\.com$/.test(remote.hostname));
      const loopback = local && /^http:\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?\//i.test(String(url));
      if (!missing.includes(id) || !(https || loopback)) continue;
      try {
        // The signed S3 URL is not api.figma.com, so it gets no token header.
        const img = await fetchImpl(url, { redirect: 'error', signal: AbortSignal.timeout(30000) });
        if (!img.ok) throw new Error(`picture download ${img.status}`);
        const type = img.headers?.get?.('content-type') || '';
        if (type && !/^image\//i.test(type)) throw new Error('not an image');
        const buf = Buffer.from(await img.arrayBuffer());
        if (!buf.length) throw new Error('empty picture');
        const name = imageName(key, id);
        await writeCacheFile(path.join(imageDir, name), buf);
        meta[`${key}:${id}`] = { file: name, fetchedAt: new Date().toISOString(), nodeId: id };
        out[id] = `/__fs/figma/image/${encodeURIComponent(name)}`;
      } catch { failures.push(id); }
    }
    await writeJson(imagesMeta(), meta);
    log(`Cached ${Object.keys(out).length} Figma picture${Object.keys(out).length === 1 ? '' : 's'}`);
    return { images: out, ...(failures.length && { error: `Some Figma pictures could not be saved (${failures.join(', ')}).` }) };
  }

  /** A cached picture file name, validated under the image folder. */
  function imageFile(name) {
    const leaf = path.basename(String(name || ''));
    if (!/^[\w.-]+\.(?:png|svg|jpe?g|webp)$/i.test(leaf)) return null;
    const full = path.join(imageDir, leaf);
    return full.startsWith(imageDir + path.sep) && fs.lstatSync(full, { throwIfNoEntry: false })?.isFile() ? full : null;
  }

  function walkCode(rel = '', depth = 7, out = []) {
    if (depth < 0) return out;
    let entries = [];
    try { entries = fs.readdirSync(path.join(dir, rel), { withFileTypes: true }); } catch { return out; }
    for (const e of entries) {
      if (SKIP.has(e.name) || e.name.startsWith('.')) continue;
      const r = rel ? rel + '/' + e.name : e.name;
      if (e.isDirectory()) walkCode(r, depth - 1, out);
      else if (e.isFile() && /\.figma\.(?:tsx|ts|jsx|js)$/i.test(e.name)) out.push(r);
    }
    return out;
  }

  /** Code Connect files + figma.config.json, plus manifest figma.components, for story links. */
  async function linkMap() {
    const cfg = config() || {};
    let read = { include: [], exclude: [], parser: null, label: null };
    if (cfg.codeConnect !== false && cfg.codeConnect !== undefined) {
      if (typeof cfg.codeConnect === 'string') {
        try { read = readFigmaConfig(JSON.parse(await fsp.readFile(path.resolve(dir, cfg.codeConnect), 'utf8'))); } catch {}
      } else if (Array.isArray(cfg.codeConnect)) read = { ...read, include: cfg.codeConnect };
    } else {
      try { read = readFigmaConfig(JSON.parse(await fsp.readFile(path.join(dir, 'figma.config.json'), 'utf8'))); } catch {}
    }
    const include = read.include.length ? read.include.map(globRe) : null;
    const exclude = read.exclude.map(globRe);
    const names = walkCode().filter((f) => (!include || include.some((re) => re.test(f))) && !exclude.some((re) => re.test(f)));
    const files = [];
    for (const name of names) {
      try { files.push({ name, source: await fsp.readFile(path.join(dir, name), 'utf8') }); } catch {}
    }
    const links = codeConnectLinks(files, { config: read, components: cfg.components || {}, file: cfg.file || null });
    return { ...links, config: read, files: names };
  }

  async function stories(list) {
    const cfg = config() || {};
    const links = await linkMap();
    // Decorate even with no Code Connect links: a story's own design URL still needs its node id for pictures and Compare.
    return decorateStories(list, { links, components: cfg.components || {}, file: cfg.file || null });
  }

  function info() {
    const cfg = config() || {};
    return {
      configured: !!config(),
      file: cfg.file || null,
      fileKey: fileKey(),
      tokensFile: cfg.tokens?.file || null,
      tokenSource: tokenSource({ file: credentials }),
      codeConnect: cfg.codeConnect === false ? false : true,
      cache: cacheDir,
      lastModified: lastMeta?.lastModified || null,
    };
  }

  async function importFile() {
    const key = fileKey();
    if (!key) throw new Error('A valid Figma file key is required.');
    if (!tokenValue()) return null;
    const response = await request('/v1/files/' + encodeURIComponent(key));
    if (response.error || !response.ok) throw new Error(response.error || `Figma returned HTTP ${response.status} for this file.`);
    const data = await response.json().catch(() => null);
    if (!data?.document) throw new Error('Figma did not return a design document.');
    return data;
  }
  return { variables, tokens, images, imageFile, linkMap, stories, info, cacheDir, importFile, close() {} };
}

// ---------- CLI ----------

async function readStdin() {
  if (process.stdin.isTTY) return '';
  let text = '';
  for await (const chunk of process.stdin) text += chunk;
  return text.trim();
}

const projectDir = (args, i = 1) => path.resolve(args.dir || (args._[i] && fs.existsSync(path.join(args._[i], 'flowstage.json')) ? args._[i] : '.'));

/**
 * flowstage figma login|logout|status|pull|sync. The token is read from stdin, saved 0600 and never printed.
 * opts: { c, readManifest, sendOps, stdin, home } (tests pass their own folder and stdin).
 */
export async function figmaCmd(args, { c, readManifest, readComments, checkManifest, sendOps, stdin = readStdin } = {}) {
  const sub = args._[1];
  if (sub === 'import' && /\.fig$/i.test(args._[2] || '')) {
    // A saved file needs no account: its layers become editable screens in a new project.
    const { importFig } = await import('./fig-upload.mjs');
    const parent = path.resolve(typeof args.into === 'string' ? args.into : '.');
    fs.mkdirSync(parent, { recursive: true });
    const ids = typeof args.frames === 'string' ? args.frames.split(',').map((id) => id.trim().replace('-', ':')).filter(Boolean) : null;
    const result = await importFig(path.resolve(args._[2]), { parent, ids, name: typeof args.name === 'string' ? args.name : undefined });
    console.log(`${c.green('✓')} ${result.imported} of ${result.total} screens · ${result.dir}`);
    if (result.library) console.log('  ' + result.library);
    if (result.fonts.length) console.log(c.dim('  Fonts: ' + result.fonts.join(', ') + '. Text in a font this computer lacks is drawn from the outlines in the file.'));
    if (result.missing.includes('pictures')) console.log(c.yellow('  Some pictures are missing from the file. Open it in Figma, wait for them to load and save a new copy.'));
    return;
  }
  if (sub === 'import') {
    const { importFigmaProject, figmaStackFor } = await import('./figma-import.mjs');
    const { FIGMA_IMPORT_STACKS, FIGMA_STACK_LABELS } = await import('../host/figma-import-core.js');
    let stack = args.stack;
    if (!stack) {
      // The user chooses; Flowstage recommends (an existing app decides for itself).
      const rec = await figmaStackFor(args.into || '.');
      if (rec.locked || !process.stdin.isTTY || args.yes) {
        stack = rec.stack;
        console.log(c.dim(`${FIGMA_STACK_LABELS[stack]}: ${rec.reason}${rec.locked ? '' : ' (pass --stack to choose another)'}`));
      } else {
        const { createInterface } = await import('node:readline/promises');
        console.log(rec.reason + '\n');
        FIGMA_IMPORT_STACKS.forEach((s, i) => console.log(`  ${i + 1}. ${FIGMA_STACK_LABELS[s]}${s === rec.stack ? c.green('  (recommended)') : ''}`));
        const rl = createInterface({ input: process.stdin, output: process.stdout });
        const answer = (await rl.question(`Stack [${FIGMA_IMPORT_STACKS.indexOf(rec.stack) + 1}]: `)).trim();
        rl.close();
        stack = answer ? FIGMA_IMPORT_STACKS[Number(answer) - 1] || FIGMA_IMPORT_STACKS.find((s) => s === answer.toLowerCase()) : rec.stack;
        if (!stack) throw new Error(`Choose 1–${FIGMA_IMPORT_STACKS.length}, or one of ${FIGMA_IMPORT_STACKS.join(', ')}.`);
      }
    }
    const result = await importFigmaProject({ url: args._[2], frames: args.frames, into: args.into, stack, checkManifest });
    console.log(`${c.green('✓')} ${result.screens} frames · ${result.tasks} agent tasks · ${result.dir}`);
    for (const warning of result.warnings) console.log(c.yellow(warning));
    return;
  }
  if (sub === 'new') return projectFromLink(args._[2], args, { c });
  if (sub === 'app') {
    const port = (await readList()).homePort || HOME_PORT;
    if (process.stdin.isTTY && stdin === readStdin) console.log(`Create an app at https://www.figma.com/developers/apps with the scope file_content:read\nand the redirect URL http://localhost:${port}/figma/callback, then paste what Figma shows.\n`);
    const [id, secret] = await askClientApp(stdin);
    const file = await saveClientApp(id, secret);
    console.log(`${c.green('✓')} Saved in ${file} (mode 0600). Paste a Figma link in Home: it asks you to sign in once.`);
    return;
  }
  if (sub === 'login') {
    const env = process.env.FIGMA_TOKEN?.trim();
    const token = (await stdin()).trim();
    if (!token) {
      if (env) { console.log(c.dim('FIGMA_TOKEN is set in this shell, and it wins over any saved token. Nothing to do.')); return; }
      throw new Error('flowstage figma login reads a personal access token from stdin:  pbpaste | flowstage figma login  (or paste it and press Ctrl-D). Create one in Figma → Settings → Security.');
    }
    const file = await saveToken(token);
    console.log(`${c.green('✓')} Saved the Figma token in ${file} (mode 0600).${env ? c.dim(' FIGMA_TOKEN is also set; it wins.') : ''}`);
    return;
  }
  if (sub === 'logout') {
    const gone = await forgetToken();
    console.log(gone ? c.green('✓') + ' Removed the saved Figma token.' : c.dim('No saved Figma token.'));
    return;
  }
  if (sub === 'status') {
    const source = tokenSource() || ((await readCredentials()).figma?.bearer ? 'oauth' : null), file = credentialsFile();
    const dir = projectDir(args, 2);
    let manifest = null;
    try { manifest = await readManifest(dir); } catch {}
    const cfg = manifest?.figma || null;
    const client = createFigma({ dir, getManifest: () => manifest || {} });
    const info = client.info();
    console.log(`Figma token: ${source === 'environment' ? c.green('from FIGMA_TOKEN (wins)') : source === 'oauth' ? c.green('OAuth for link imports') : source === 'saved' ? c.green(`saved in ${file} (mode 0600)`) : c.yellow('none — flowstage figma login')}`);
    if (cfg) {
      console.log(`File: ${cfg.file ? figmaFileKey(cfg.file) || cfg.file : c.dim('(figma.file not set)')}`);
      console.log(`Tokens: ${cfg.tokens?.file ? 'export file ' + cfg.tokens.file : c.dim('REST Variables API')}`);
      if (info.lastModified) console.log(c.dim(`Cached variables: last modified ${info.lastModified}`));
      console.log(c.dim(`Cache: ${info.cache}`));
      const errs = checkFigmaConfig(cfg);
      for (const e of errs) console.log(c.red('  error ') + e);
    } else console.log(c.dim('This project has no "figma" in flowstage.json.'));
    return;
  }
  if (sub === 'pull') {
    const dir = projectDir(args, 2);
    if (!fs.existsSync(path.join(dir, 'flowstage.json'))) throw new Error(`No flowstage.json in ${dir}.`);
    const manifest = await readManifest(dir);
    const errs = checkFigmaConfig(manifest.figma);
    if (errs.length) throw new Error(errs.join('\n'));
    if (!manifest.figma) throw new Error('Add "figma": { "file": "<key or URL>" } to flowstage.json first.');
    const client = createFigma({ dir, getManifest: () => manifest, log: (s) => console.log(c.dim('  ' + s)) });
    const r = await client.tokens({ refresh: !args.cached });
    if (!r.model) throw new Error(r.message || 'No Figma variables.');
    console.log(`${c.green('✓')} ${r.model.tokens.size} Figma tokens from ${r.source === 'file' ? r.file : 'the Variables API'}${r.model.modes.length ? c.dim(' · themes ' + r.model.modes.join(', ')) : ''}`);
    if (r.lastModified) console.log(c.dim(`  last modified ${r.lastModified}`));
    for (const p of r.model.problems) console.log(c.red('  problem ') + p);
    return;
  }
  if (sub === 'sync') {
    const dir = projectDir(args, 2);
    const manifest = await readManifest(dir);
    const cfg = manifest.figma || {};
    if (readComments && pendingFigmaSync((await readComments(dir)).comments, cfg)) {
      console.log('A sync task for this Figma file is already pending. Open it in Agent tasks.');
      return;
    }
    const output = cfg.tokens?.file || FIGMA_DEFAULT_TOKEN_FILE;
    const text = figmaSyncTaskText({ file: cfg.file ? figmaFileKey(cfg.file) || cfg.file : null, output, collections: cfg.tokens?.collections || [], modes: cfg.tokens?.modes || {} });
    const author = args.as || process.env.FLOWSTAGE_AGENT_NAME || 'Agent';
    const at = new Date().toISOString();
    const comment = {
      id: newId(), anchor: { view: 'tokens' }, author, created: at, text,
      context: { kind: 'tokens', figmaSync: true, output, ...(cfg.file && { figmaFile: cfg.file }) }, task: { to: 'agent' },
    };
    await sendOps(dir, args, [{ op: 'add', comment }, { op: 'send', id: comment.id, to: 'agent', by: author, at }]);
    console.log(`${c.green('✓')} Sent a task to the agent: get_variable_defs → ${output} (DTCG).`);
    return;
  }
  throw new Error(`flowstage figma new|app|login|logout|status|pull|sync|import\n` +
    `  new      make a project of editable screens from a Figma link\n` +
    `  app      turn on Sign in with Figma (save an app’s client ID and secret, once)\n` +
    `  login    read a personal access token from stdin; save it in ~/.flowstage/credentials.json (0600)\n` +
    `  status   where the token comes from, the file, and the cache\n` +
    `  pull     read the Variables API now (or the file set in figma.tokens.file)\n` +
    `  sync     ask the agent, through the Figma MCP, to write figma.tokens.file as DTCG`);
}

/** Drift rows as one agent task, used by the Tokens page (server-side shape only; the UI builds the comment). */
export { figmaDriftTaskText };

// Home owns the OAuth redirect. Keep both kinds of credentials outside projects.
/** The Figma app people sign in through: from the environment, or saved once with flowstage figma app. */
function clientApp() {
  const { FIGMA_CLIENT_ID: id, FIGMA_CLIENT_SECRET: secret } = process.env;
  if (id && secret) return { id, secret };
  try {
    const app = JSON.parse(fs.readFileSync(credentialsFile(), 'utf8')).figmaApp;
    return app?.id && app.secret ? app : null;
  } catch { return null; }
}
export const oauthReady = () => !!clientApp();

/** Save the app's ID and secret beside the other credentials, never in a project. */
export async function saveClientApp(id, secret) {
  if (![id, secret].every((v) => /^[\x21-\x7e]{4,512}$/.test(v || ''))) throw Error('Figma shows a Client ID and a Client secret. Give both, each on its own line.');
  const file = credentialsFile();
  await fsp.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  await writeJson(file, { ...await readCredentials(file), figmaApp: { id, secret } });
  return file;
}

/** Sign in from Terminal. Home owns the redirect address, so use the one running or start it until this is done. */
async function signIn(say) {
  const { homeServer, isHome, open } = await import('./home.mjs');
  const port = (await readList()).homePort || HOME_PORT;
  const server = await isHome(port) ? null : await homeServer({ port });
  try {
    const response = await fetch(`http://localhost:${port}/api/design/connect`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    const { url, error } = await response.json();
    if (!url) throw Error(error || 'Couldn’t start the Figma sign-in. Restart Flowstage Home and try again.');
    say('Sign in to Figma in the browser. This continues by itself.\n  ' + url);
    open(url);
    const deadline = Date.now() + 600000;
    while (Date.now() < deadline) {
      await sleep(1000);
      if ((await readCredentials()).figma?.bearer) return;
    }
    throw Error('Figma sign-in timed out. Run the command again.');
  } finally { server?.close(); }
}

/** One link in, one project of editable screens out. */
async function projectFromLink(link, args, { c }) {
  const [{ cloudImporter }, { figmaPreview, figmaLinkProblem }] = await Promise.all([import('./figma-cloud.mjs'), import('../home/figma-preview.js')]);
  const source = figmaPreview(link);
  if (!source) throw Error(figmaLinkProblem(link || '') || 'Give a Figma link: flowstage figma new <link>');
  if (!tokenSource() && !(await readCredentials()).figma?.bearer) {
    if (!oauthReady()) throw Error('Flowstage can’t open Figma links yet. Run flowstage figma app once to turn on Sign in with Figma, or flowstage figma login to use a token. A saved copy needs neither: flowstage figma import <file.fig>');
    await signIn((text) => console.log(text));
  }
  const parent = path.resolve(typeof args.into === 'string' ? args.into : '.');
  fs.mkdirSync(parent, { recursive: true });
  const made = await cloudImporter().create({ url: source.source, parent, unique: true, agent: args.agent === true,
    name: typeof args.name === 'string' ? args.name : source.name }, [parent]);
  const project = await addProject(made.dir);
  console.log(`${c.green('✓')} ${made.imported} of ${made.total} screens · ${made.dir}`);
  if (made.library) console.log('  ' + made.library);
  if (made.warning) console.log(c.yellow('  ' + made.warning));
  console.log(`  Open it: flowstage dev ${JSON.stringify(made.dir)} --open${project ? c.dim('  (also in Flowstage Home)') : ''}`);
}

/** Ask for the two values without showing the secret. Piped input works too: one value per line. */
async function askClientApp(stdin) {
  if (!process.stdin.isTTY || stdin !== readStdin) return (await stdin()).split(/\s+/);
  const { createInterface } = await import('node:readline/promises');
  const { Writable } = await import('node:stream');
  let quiet = false;
  const output = new Writable({ write(chunk, _, done) { if (!quiet) process.stdout.write(chunk); done(); } });
  const rl = createInterface({ input: process.stdin, output, terminal: true });
  try {
    const id = (await rl.question('Client ID: ')).trim();
    process.stdout.write('Client secret (hidden): ');
    quiet = true;
    return [id, (await rl.question('')).trim()];
  } finally { rl.close(); process.stdout.write('\n'); }
}

async function oauthGrant(endpoint, params, previous) {
  const app = clientApp();
  const basic = Buffer.from(app.id + ':' + app.secret).toString('base64');
  const response = await fetch(FIGMA_API + '/v1/oauth/' + endpoint, {
    method:'POST', redirect:'error', signal:AbortSignal.timeout(20000),
    headers:{Authorization:'Basic ' + basic}, body:new URLSearchParams(params)
  });
  if (!response.ok) throw Error('Figma authorization expired or was refused. Connect again from Home.');
  const data = await response.json();
  if (!data.access_token || !data.expires_in) throw Error('Incomplete Figma authorization.');
  const file = credentialsFile(), current = await readCredentials(file);
  if (previous && current.figma?.refresh !== previous) throw Error('Account changed. Retry the import.');
  const figma = { bearer:data.access_token, refresh:data.refresh_token || previous,
    expires:Date.now() + Number(data.expires_in)*1000 };
  await writeJson(file, {...current,figma});
  return figma.bearer;
}

export function figmaAuthorization(port) {
  const redirect_uri = 'http://localhost:' + port + '/figma/callback';
  const pending = new Map();
  return {
    async status() {
      return {oauth:oauthReady(), connected:!!tokenSource() || !!(await readCredentials()).figma?.bearer};
    },
    start() {
      if (!oauthReady()) throw Error('Configure the Figma OAuth client first.');
      for (const [key,item] of pending) if (item.until<Date.now()) pending.delete(key);
      const state = randomUUID(), verifier = randomUUID()+randomUUID();
      pending.set(state,{verifier,until:Date.now()+600000});
      const scope = 'file_content:read' + (process.env.FIGMA_VARIABLES_SCOPE==='1'?' file_variables:read':'');
      return {url:'https://www.figma.com/oauth?' + new URLSearchParams({
        client_id:clientApp().id,redirect_uri,scope,state,response_type:'code',
        code_challenge_method:'S256',code_challenge:createHash('sha256').update(verifier).digest('base64url')
      })};
    },
    async finish(query) {
      const state=query.get('state'), item=pending.get(state);
      pending.delete(state);
      if (!item || item.until<Date.now() || !query.get('code')) throw Error('Authorization canceled or expired.');
      await oauthGrant('token',{redirect_uri,code:query.get('code'),grant_type:'authorization_code',code_verifier:item.verifier});
    }
  };
}

let refreshing;
export async function designRequest(route) {
  const token=figmaToken();
  let headers;
  if (token) headers={'X-Figma-Token':token};
  else {
    const {figma} = await readCredentials();
    if (!figma?.bearer) throw Error('Connect Figma first or run flowstage figma login in Terminal.');
    let bearer=figma.bearer;
    if (figma.expires < Date.now()+60000) {
      if (!oauthReady() || !figma.refresh) throw Error('Reconnect Figma in Home.');
      refreshing ??= oauthGrant('refresh',{refresh_token:figma.refresh},figma.refresh).finally(()=>{ refreshing=null; });
      bearer=await refreshing;
    }
    headers={Authorization:'Bearer '+bearer};
  }
  const res=await fetch(FIGMA_API+'/v1/'+route,{headers,redirect:'error',signal:AbortSignal.timeout(90000)});
  if (res.status===429) {
    const retryAfter=Number(res.headers.get('retry-after'))||60;
    throw Object.assign(Error('Figma rate limit reached. Retry in '+retryAfter+' seconds.'),{retryAfter});
  }
  if (!res.ok) throw Error('Figma returned '+res.status+'. Check file access and file_content:read permission.');
  return res.json();
}
