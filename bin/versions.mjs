// What the project looked like in an older version: its screens, components and flows, and its design tokens. A version is a git
// tree: its files are written to a folder of their own, a server of its own shows them, and the pictures are kept in
// .flowstage/versions. The project is not touched.
import crypto from 'node:crypto';
import { rmSync } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { BOARD_FILE, checkBoard } from '../host/board-core.js';
import { galleryStories } from '../host/components-core.js';
import { flowSteps } from '../host/flow-board-core.js';
import { startServer } from './diff.mjs';
import { alignSteps } from '../host/version-board-core.js';
import { difference, plain, tokenChanges, tokensIn } from './version-changes.mjs';
import { lookChanges } from './version-details.mjs';

const KEEP = 40, IDLE = 20000, AT_ONCE = 3, FILES = 30000;
const hash = (x) => crypto.createHash('sha1').update(x).digest('hex').slice(0, 20);

export function createVersions({ dir, git, tweakDefaults = () => ({}), serve = startServer }) {
  const folder = path.join(dir, '.flowstage', 'versions');
  const servers = new Map(); // tree → { ready, stop, uses, timer }
  const taking = new Map(); // file → the picture being taken
  const manifests = new Map();
  const out = async (...a) => (await git(...a)).out;
  const nameIn = (at, file) => (at.rel ? `${at.rel}/${file}` : file);

  async function manifest(at, tree) {
    if (!manifests.has(tree)) manifests.set(tree, out(at.top, ['show', `${tree}:${nameIn(at, 'flowstage.json')}`]).then(JSON.parse).catch(() => null));
    return manifests.get(tree);
  }
  /** What a canvas is drawn from: the screens, the flows, and where that version had them on its board. */
  async function canvas(at, tree) {
    const m = await manifest(at, tree);
    if (!m) return null;
    const { app, defaults, devices, screens, flows, flowDefaults, canvas: layout } = m, board = await out(at.top, ['show', `${tree}:${nameIn(at, BOARD_FILE)}`]).then(JSON.parse).catch(() => null);
    return { manifest: { app: { start: app?.start }, defaults, devices, screens, flows, flowDefaults, canvas: layout }, board: board && !checkBoard(board, (screens || []).map((s) => s.id)).errs.length ? board : null };
  }
  /** The server for a version, started when the first picture is asked for. */
  function server(at, tree, m) {
    const was = servers.get(tree);
    if (was) return was;
    const over = new AbortController(), one = { uses: 0, timer: null };
    let home = null, running = null;
    one.stop = async () => {
      if (servers.get(tree) === one) servers.delete(tree);
      clearTimeout(one.timer); over.abort(new Error('Stopped.'));
      await one.files.catch(() => {}); await one.ready?.catch(() => {});
      await running?.stop();
      if (home) await fs.rm(home, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 }).catch(() => {});
    };
    // Flowstage is closing: no time to wait.
    one.halt = () => { over.abort(new Error('Stopped.')); running?.stop(); if (home) try { rmSync(home, { recursive: true, force: true }); } catch {} };
    const app = m.app || {}, own = !!(app.command || app.argv?.length);
    one.files = (async () => {
      home = await fs.mkdtemp(path.join(os.tmpdir(), 'flowstage-version-'));
      const work = path.join(home, 'work'), env = { GIT_DIR: at.gitDir, GIT_WORK_TREE: work, GIT_INDEX_FILE: path.join(home, 'index') };
      await fs.mkdir(work);
      await git(work, ['read-tree', tree], '', { env });
      // An app with a command may need what is around it; plain files do not.
      const files = (await out(at.top, ['ls-tree', '-r', '--name-only', '-z', '--full-tree', tree, ...(own || !at.rel ? [] : ['--', at.rel])])).split('\0').filter(Boolean);
      if (files.length > FILES) throw new Error('This project has too many files to show an older version of it.');
      await git(work, ['checkout-index', '-f', '-z', '--stdin'], files.join('\0'), { env });
      for (const part of new Set(['', at.rel])) await fs.symlink(path.join(at.top, part, 'node_modules'), path.join(work, part, 'node_modules'), 'junction').catch(() => {});
      over.signal.throwIfAborted();
      return path.join(work, at.rel);
    })();
    one.files.catch(() => {});
    // The server comes when the first picture is asked for: tokens need only the files.
    one.start = () => (one.ready ??= (async () => {
      const files = await one.files;
      // An app on a fixed address would show the project as it is now.
      if (own ? !/\{port\}/.test(app.url || '') : /^https?:/.test(app.url || '')) throw new Error('This app runs at a fixed address, so an older version cannot be shown.');
      over.signal.throwIfAborted();
      running = serve(files, path.join(home, 'cache'), over.signal, own, { FLOWSTAGE_CLOCK: '1' });
      return running.ready;
    })());
    one.signal = over.signal;
    servers.set(tree, one);
    return one;
  }
  /** Do something with a version's files or its server, which stays a while for the next one. */
  async function using(at, tree, m, work) {
    const one = server(at, tree, m);
    one.uses++; clearTimeout(one.timer);
    try { return await work(one); } finally {
      if (!--one.uses) { one.timer = setTimeout(one.stop, IDLE); one.timer.unref(); }
    }
  }
  async function keep(file, bytes) {
    await fs.mkdir(path.dirname(file), { recursive: true });
    const part = `${file}.${crypto.randomUUID()}`;
    await fs.writeFile(part, bytes);
    await fs.rename(part, file);
  }
  async function ask(one, where, options) {
    const r = await fetch(await one.start() + where, { ...options, signal: AbortSignal.any([one.signal, AbortSignal.timeout(90000)]) });
    if (!r.ok) throw new Error((await r.text()).slice(0, 240));
    return r;
  }
  const componentsOf = (m) => (m?.components?.gallery ? galleryStories(m.components) : []);
  const there = (file) => fs.access(file).then(() => true, () => false);
  async function shoot(at, tree, id, theme, file) {
    const m = await manifest(at, tree), s = m?.screens?.find((x) => x.id === id);
    if (!s && !componentsOf(m).some((x) => x.id === id)) throw new Error('No such screen in that version.');
    const q = new URLSearchParams({ screen: id, theme, ...(s ? { device: s.device || m.defaults?.device || 'iphone-16', tweaks: JSON.stringify({ ...tweakDefaults(m), ...s.tweaks }) } : {}) });
    await using(at, tree, m, async (one) => {
      const png = Buffer.from(await (await ask(one, `/__fs/shot.png?${q}`)).arrayBuffer()), { look } = await (await ask(one, `/__fs/shot.json?${q}`)).json();
      if (look) await keep(lookFile(file), JSON.stringify(look));
      await keep(file, png); // last: when it is there, all is
    });
  }
  const once = async (file, take) => {
    if (await there(file)) return;
    if (!taking.has(file)) taking.set(file, take().finally(() => taking.delete(file)));
    await taking.get(file);
  };
  const lookFile = (file) => file.replace(/\.png$/, '.look.json'); // what was on it: see version-details.mjs
  const stepFile = (tree, id, n, theme) => path.join(folder, tree, `${hash(`step ${id} ${n}`)}-${theme}.png`);
  const spotsFile = (tree, id, theme) => path.join(folder, tree, `${hash(`steps ${id}`)}-${theme}.json`);
  /** A flow is played once, and every step photographed on the way. Written last: the spots that were touched, by step. */
  async function play(at, tree, id, theme) {
    const m = await manifest(at, tree), flow = m.flows.find((f) => f.id === id), steps = flowSteps(flow, m);
    if (!steps.length) return {};
    const spots = spotsFile(tree, id, theme);
    await once(spots, () => using(at, tree, m, async (one) => {
      const tweaks = tweakDefaults(m), said = await (await ask(one, '/__fs/flow-shots', { method: 'POST', body: JSON.stringify({ flows: [id], theme, tweaks }) })).text();
      const told = said.split('\n').filter(Boolean).map((x) => JSON.parse(x)), wrong = told.find((x) => x.error);
      if (wrong) throw new Error(wrong.error);
      for (const { n } of steps) await keep(stepFile(tree, id, n, theme), Buffer.from(await (await ask(one, `/__fs/flow-shot.png?${new URLSearchParams({ flow: id, n, theme, tweaks: JSON.stringify(tweaks) })}`)).arrayBuffer()));
      for (const { n, look } of told) if (look) await keep(lookFile(stepFile(tree, id, n, theme)), JSON.stringify(look));
      await keep(spots, JSON.stringify(Object.fromEntries(told.filter((x) => x.spot).map((x) => [x.n, x.spot]))));
    }));
    return JSON.parse(await fs.readFile(spots, 'utf8'));
  }
  /** The picture's file. Taken once: a version never changes. */
  async function picture(at, tree, screen, theme) {
    const file = path.join(folder, tree, `${hash('look ' + screen)}-${theme}.png`);
    await once(file, () => shoot(at, tree, screen, theme, file));
    return file;
  }
  async function tidy() {
    const list = await fs.readdir(folder).catch(() => []);
    if (list.length <= KEEP) return;
    const old = await Promise.all(list.map(async (x) => ({ x, at: (await fs.stat(path.join(folder, x)).catch(() => ({ mtimeMs: 0 }))).mtimeMs })));
    for (const { x } of old.sort((a, b) => b.at - a.at).slice(KEEP)) await fs.rm(path.join(folder, x), { recursive: true, force: true }).catch(() => {});
  }

  /** What exactly differs, in words: { list, more }. null when it cannot be told. */
  async function details(x, y) {
    try { return lookChanges(...await Promise.all([x, y].map(async (f) => JSON.parse(await fs.readFile(lookFile(f), 'utf8'))))); } catch { return null; }
  }
  /** Two pictures → { where, what }, or null when nothing changed. When all that is on them is the same, a grain is no change. */
  async function differ(x, y) {
    const files = await Promise.all([fs.readFile(x), fs.readFile(y)]), where = difference(...files);
    if (!where) return null;
    const what = await details(x, y);
    return what && !what.list.length && !plain(...files) ? null : { where, what };
  }
  const byId = (list) => new Map((list || []).map((x) => [x.id, x]));

  return {
    picture,
    /** A version's app, running for as long as the signal says: where it is, and the tweaks it starts with. */
    async live(at, tree, { signal, tell }) {
      const m = await manifest(at, tree);
      if (!m) throw new Error('This project is not in this version.');
      await using(at, tree, m, async (one) => {
        const base = await one.start(), { app = {} } = await (await ask(one, '/__fs/manifest')).json();
        tell({ url: base, app: { serve: !!app.serve, entry: app.entry, url: app.url, start: app.start, readyTimeout: app.readyTimeout }, tweaks: tweakDefaults(m) });
        if (!signal.aborted) await new Promise((over) => { signal.addEventListener('abort', over, { once: true }); one.signal.addEventListener('abort', over, { once: true }); });
      });
    },
    /** A step's picture, when its flow was played. */
    async step(tree, id, n, theme) { const file = stepFile(tree, id, n, theme); return await there(file) ? file : null; },
    /**
     * Everything that differs between two versions, told as it is known. First { kind: 'canvas', before, after }, then { kind, total } for the tokens, screens, components
     * and flows there are, then for each { kind, id, no: its place, title, is: 'changed' | 'same' | 'new' | 'gone' | 'error', where }.
     * Tokens come at once, with values; a flow has its steps. first: the screen to begin with. Playing a flow takes long: one whose
     * steps nobody changed is told as 'later', and played when only is 'flows'.
     */
    async compare(at, from, to, { theme, first, only, tell, signal }) {
      const [a, b] = await Promise.all([from ? manifest(at, from) : null, manifest(at, to)]);
      const told = (kind, was, now, top) => { const list = [...new Set([...now.keys(), ...was.keys()])].sort((x, y) => (y === top) - (x === top)); tell({ kind, total: list.length }); return list; };
      const pair = (m, n) => [byId(m), byId(n)];
      const [screensA, screensB] = pair(a?.screens, b?.screens), [partsA, partsB] = pair(componentsOf(a), componentsOf(b)), [flowsA, flowsB] = pair(a?.flows, b?.flows);
      const playing = async (id, had, has) => {
        const [before, after] = await Promise.all([had && play(at, from, id, theme), has && play(at, to, id, theme)]);
        const steps = [];
        for (const [x, y] of alignSteps(had ? flowSteps(flowsA.get(id), a) : [], has ? flowSteps(flowsB.get(id), b) : [])) {
          const change = x && y ? await differ(stepFile(from, id, x.n, theme), stepFile(to, id, y.n, theme)) : null;
          steps.push({ title: (y || x).step.title || `Step ${(y || x).n}`, before: x?.n ?? null, after: y?.n ?? null, is: !x ? 'new' : !y ? 'gone' : change ? 'changed' : 'same', where: change?.where ?? null, ...(change ? { what: change.what } : {}) });
        }
        return { is: !had ? 'new' : !has ? 'gone' : steps.some((x) => x.is !== 'same') ? 'changed' : 'same', steps, spots: { before: before || {}, after: after || {} } };
      };
      const asWritten = (id) => JSON.stringify(flowsA.get(id)) === JSON.stringify(flowsB.get(id));
      if (only === 'flows') return each('flows', [...new Set([...flowsB.keys(), ...flowsA.keys()])], flowsA, flowsB, 2, async (id, had, has) => (asWritten(id) ? playing(id, had, has) : { is: 'told' }));
      const [before, after] = await Promise.all([from ? canvas(at, from) : null, canvas(at, to)]);
      tell({ kind: 'canvas', before, after });
      const screens = told('screens', screensA, screensB, first), parts = told('components', partsA, partsB), flows = told('flows', flowsA, flowsB);
      const tokens = (async () => {
        try {
          const [x, y] = await Promise.all([[from, a], [to, b]].map(([tree, m]) => (m ? using(at, tree, m, async (one) => tokensIn(await one.files, m)) : [])));
          tell({ kind: 'tokens', total: new Set([...x, ...y].map((t) => t.path)).size, list: a ? tokenChanges(x, y) : [] });
        } catch (error) { if (!signal.aborted) tell({ kind: 'tokens', total: 0, list: [], error: error.message }); }
      })();
      async function each(kind, list, was, now, at_once, look) {
        const next = list.values();
        await Promise.all(Array.from({ length: at_once }, async () => {
          for (const id of next) {
            if (signal.aborted) return;
            const say = (more) => { if (!signal.aborted) tell({ kind, id, no: list.indexOf(id), title: (now.get(id) || was.get(id)).title || id, ...more }); };
            try { say(await look(id, was.has(id), now.has(id))); } catch (error) { say({ is: 'error', error: error.message }); }
          }
        }));
      }
      const look = async (id, had, has) => {
        const [x, y] = await Promise.all([had && picture(at, from, id, theme), has && picture(at, to, id, theme)]), change = x && y ? await differ(x, y) : null;
        return !x ? { is: 'new' } : !y ? { is: 'gone' } : change ? { is: 'changed', ...change } : { is: 'same' };
      };
      // Screens first: they are what people look for.
      await each('screens', screens, screensA, screensB, AT_ONCE, look);
      await each('components', parts, partsA, partsB, AT_ONCE, look);
      await each('flows', flows, flowsA, flowsB, 2, async (id, had, has) => (asWritten(id) ? { is: 'later' } : playing(id, had, has)));
      await tokens;
      tidy().catch(() => {});
    },
    close() { for (const x of servers.values()) x.halt(); },
  };
}
