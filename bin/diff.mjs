import { execFile, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import * as fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs, promisify, stripVTControlCharacters } from 'node:util';
import { deviceTable } from '../host/devices.js';
import { DIFF_TOLERANCE, diffPixels, formatDiffPercent } from '../host/diff-core.js';
import { decodePng, encodePng } from './png.mjs';

const CLI = fileURLToPath(new URL('./flowstage.mjs', import.meta.url));
const usage = 'flowstage diff <screen> [dir] --from <git ref> [--to <ref>|working] [--out dir]';
const exec = promisify(execFile);
const git = async (cwd, ...args) => (await exec('git', ['-c', 'core.hooksPath=/dev/null', ...args], { cwd })).stdout;

function validateRef(ref) {
  if (ref.startsWith('-')) throw new Error(`Ref refused: "${ref}". Git refs cannot start with "-".`);
  if (!ref || ref.includes('\0')) throw new Error('Expected a git ref.');
}

export function diffOptions(argv) {
  // parseArgs calls a separate dash-prefixed value ambiguous. Give it the same refusal as --from=<ref>.
  for (const [index, arg] of argv.entries()) {
    if (arg === '--') break;
    if ((arg === '--from' || arg === '--to') && argv[index + 1]?.startsWith('-')) validateRef(argv[index + 1]);
  }
  const { values, positionals } = parseArgs({
    args: argv, allowPositionals: true,
    options: { from: { type: 'string' }, to: { type: 'string', default: 'working' }, out: { type: 'string', default: 'flowstage-diff' } },
  });
  const [screen, dir = '.'] = positionals;
  if (!screen || !values.from || positionals.length > 2) throw new Error(`Usage: ${usage}`);
  validateRef(values.from);
  validateRef(values.to);
  return { screen, dir: path.resolve(dir), from: values.from, to: values.to, out: path.resolve(values.out) };
}

async function commitId(cwd, ref) {
  try { return (await git(cwd, 'rev-parse', '--verify', '--end-of-options', ref + '^{commit}')).trim(); }
  catch { throw new Error(`Unknown git commit or ref "${ref}".`); }
}

export function startServer(dir, cache, signal, app, more) {
  const env = { ...process.env, ...more, FLOWSTAGE_NO_REGISTRY: '1', FLOWSTAGE_NO_WELCOME: '1', FLOWSTAGE_ISOLATED: '1', FLOWSTAGE_SHOT_CACHE: cache };
  const child = spawn(process.execPath, [CLI, 'dev', dir, '--port', '0', ...(app ? [] : ['--no-app']), '--no-cover', '--no-open'],
    { env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
  const exit = new Promise((resolve) => {
    child.once('error', resolve);
    child.once('exit', resolve);
  });
  let log = '';
  let timer, abort;
  const ready = new Promise((resolve, reject) => {
    timer = setTimeout(() => reject(new Error('The capture server did not start within 15 seconds.')), 15_000);
    abort = () => reject(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
    const read = (data) => {
      log = (log + stripVTControlCharacters(String(data))).slice(-6000);
      const hit = /Flowstage\s+http:\/\/localhost:(\d+)/.exec(log);
      if (hit) resolve(`http://127.0.0.1:${hit[1]}`);
    };
    child.stdout.on('data', read);
    child.stderr.on('data', read);
    exit.then(() => reject(new Error(`The capture server stopped. ${log.trim()}`)));
  }).finally(() => {
    clearTimeout(timer);
    signal.removeEventListener('abort', abort);
  });
  async function stop() {
    if (child.exitCode !== null || child.signalCode !== null || !child.pid) return;
    child.kill('SIGTERM');
    const timer = setTimeout(() => child.kill('SIGKILL'), 15_000);
    try { await exit; } finally { clearTimeout(timer); }
  }
  return { ready, stop };
}

/** One screen of the project in dir, from a server of its own. app: start the project's app too. */
export async function takePicture(dir, cache, screen, settings, signal, { app = false } = {}) {
  signal.throwIfAborted();
  const server = startServer(dir, cache, signal, app);
  try {
    const base = await server.ready;
    const query = new URLSearchParams({ screen, device: settings.device, theme: settings.theme, tweaks: JSON.stringify(settings.tweaks) });
    const response = await fetch(`${base}/__fs/shot.png?${query}`, { signal: AbortSignal.any([signal, AbortSignal.timeout(90_000)]) });
    if (!response.ok) throw new Error(`Could not take a picture of "${screen}". ${(await response.text()).slice(0, 240)}`);
    return Buffer.from(await response.arrayBuffer());
  } finally {
    await server.stop();
  }
}

async function writeOutput(out, name, bytes) {
  const target = path.join(out, name);
  const temporary = `${target}.${randomUUID()}.tmp`;
  try {
    await fs.writeFile(temporary, bytes, { flag: 'wx' });
    await fs.rename(temporary, target);
  } finally { await fs.rm(temporary, { force: true }); }
}

export async function diffCmd(argv, { readManifest, tweakDefaults }) {
  // Parse both refs before the first git invocation, even if only the second is unsafe.
  const options = diffOptions(argv);
  const controller = new AbortController();
  const { signal } = controller;
  const interrupt = () => controller.abort(Object.assign(new Error('Diff interrupted (SIGINT).'), { exitCode: 130 }));
  const terminate = () => controller.abort(Object.assign(new Error('Diff interrupted (SIGTERM).'), { exitCode: 143 }));
  process.on('SIGINT', interrupt);
  process.on('SIGTERM', terminate);

  let temp, root;
  const worktrees = [];
  const readProject = async (dir) => {
    const manifest = await readManifest(dir);
    if (!manifest.app?.serve || manifest.app.url || manifest.app.command) {
      throw Object.assign(new Error('Visual diff is not supported yet for app.url or app.command projects. Use app.serve.'), { exitCode: 2 });
    }
    const screen = (manifest.screens || []).find((screen) => screen.id === options.screen);
    if (!screen) throw new Error(`No screen "${options.screen}" in ${dir}.`);
    return { dir, manifest, screen };
  };
  try {
    const dir = await fs.realpath(options.dir);
    root = (await git(dir, 'rev-parse', '--show-toplevel')).replace(/\r?\n$/, '');
    const relative = path.relative(root, dir);
    const from = await commitId(root, options.from);
    const to = options.to === 'working' ? 'working' : await commitId(root, options.to);
    const working = to === 'working' ? await readProject(dir) : null;
    signal.throwIfAborted();
    temp = await fs.mkdtemp(path.join(await fs.realpath(os.tmpdir()), 'flowstage-diff-'));
    async function checkout(commit, name) {
      signal.throwIfAborted();
      const tree = path.join(temp, name);
      worktrees.push(tree);
      // Let git finish before cleanup. A signal can arrive during checkout.
      await git(root, 'worktree', 'add', '--detach', tree, commit);
      signal.throwIfAborted();
      return readProject(path.join(tree, relative));
    }

    const before = await checkout(from, 'before');
    const after = working || await checkout(to, 'after');
    const devices = deviceTable(before.manifest);
    const device = devices[before.screen.device] || devices[before.manifest.defaults?.device] || devices['iphone-16'];
    const afterDevice = deviceTable(after.manifest)[device.id];
    if (!afterDevice || afterDevice.w !== device.w || afterDevice.h !== device.h) {
      throw new Error(`Device "${device.id}" must have the same dimensions in both versions.`);
    }
    const settings = {
      device: device.id,
      theme: before.manifest.defaults?.theme || before.manifest.themes?.[0] || 'light',
      tweaks: { ...tweakDefaults(before.manifest), ...before.screen.tweaks },
    };
    const a = await takePicture(before.dir, path.join(temp, 'shots-before'), options.screen, settings, signal);
    const b = await takePicture(after.dir, path.join(temp, 'shots-after'), options.screen, settings, signal);
    signal.throwIfAborted();
    const first = decodePng(a), second = decodePng(b);
    const { width, height } = first;
    if (second.width !== width || second.height !== height) throw new Error('The pictures have different dimensions.');
    const { highlight, ...result } = diffPixels(first.pixels, second.pixels, width, height);
    const summary = { screen: options.screen, from, to, ...settings, width, height, tolerance: DIFF_TOLERANCE, ...result };
    const diff = encodePng({ width, height, pixels: highlight });
    await fs.mkdir(options.out, { recursive: true });
    for (const [name, bytes] of [['before.png', a], ['after.png', b], ['diff.png', diff], ['summary.json', JSON.stringify(summary, null, 2) + '\n']]) {
      signal.throwIfAborted();
      await writeOutput(options.out, name, bytes);
    }
    console.log(`${formatDiffPercent(result.percentChanged)} of pixels changed · ${result.boxes.length} changed regions`);
    console.log(options.out);
  } catch (error) {
    throw signal.aborted ? signal.reason : error;
  } finally {
    try {
      if (temp) {
        // Check registrations after add (including an interrupted checkout). Never prune other trees.
        const registered = worktrees.length ? (await git(root, 'worktree', 'list', '--porcelain', '-z')).split('\0') : [];
        const removal = await Promise.allSettled(worktrees.filter((tree) => registered.includes('worktree ' + tree))
          .map((tree) => git(root, 'worktree', 'remove', '--force', tree)));
        const error = removal.find((entry) => entry.status === 'rejected');
        if (error) throw new Error(`Could not remove the temporary worktrees in ${temp}. ${error.reason.message}`);
        await fs.rm(temp, { recursive: true, force: true });
      }
    } finally {
      process.removeListener('SIGINT', interrupt);
      process.removeListener('SIGTERM', terminate);
    }
  }
  signal.throwIfAborted();
}
