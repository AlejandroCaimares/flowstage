import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { emptyStore, readStore } from '../host/comments-core.js';

export const MANIFEST = 'flowstage.json';
export const COMMENTS = 'comments.json';
export const screenIds = (manifest) => (manifest.screens || []).map((screen) => screen.id);

export const c = {
  dim: (s) => `\x1b[2m${s}\x1b[0m`, bold: (s) => `\x1b[1m${s}\x1b[0m`, green: (s) => `\x1b[32m${s}\x1b[0m`,
  red: (s) => `\x1b[31m${s}\x1b[0m`, yellow: (s) => `\x1b[33m${s}\x1b[0m`, cyan: (s) => `\x1b[36m${s}\x1b[0m`,
  magenta: (s) => `\x1b[35m${s}\x1b[0m`,
};

// ---------- manifest ----------
export async function readManifest(dir) {
  const file = path.join(dir, MANIFEST);
  const text = await fsp.readFile(file, 'utf8');
  try { return JSON.parse(text); }
  catch (e) { throw new Error(`${file} is not valid JSON: ${e.message}`); }
}

// ---------- comments (comments.json next to flowstage.json) ----------
export async function readComments(dir) {
  const file = path.join(dir, COMMENTS);
  let text;
  try { text = await fsp.readFile(file, 'utf8'); } catch { return emptyStore(); }
  try { return readStore(text); } catch (e) { throw new Error(`${file} is not valid JSON: ${e.message}`); }
}
/** All or nothing: an agent or another command reading it at this moment never sees half a file. */
export async function writeComments(dir, store) {
  const named = path.join(dir, COMMENTS), file = await fsp.realpath(named).catch(() => named);
  const temp = path.join(path.dirname(file), `.${COMMENTS}.${randomUUID()}.tmp`);
  try { await fsp.writeFile(temp, JSON.stringify(store, null, 2) + '\n', { flag: 'wx' }); await fsp.rename(temp, file); }
  finally { await fsp.rm(temp, { force: true }); }
}

/** The tweak values a fresh browser starts with (as the host computes them). */
export function tweakDefaults(m) {
  const first = (t) => { const o = t.options && t.options[0]; return o && typeof o === 'object' ? o.value : o; };
  return Object.fromEntries((m.tweaks || []).filter((t) => t.key && t.type !== 'button').map((t) => [t.key,
    t.default ?? (t.type === 'toggle' ? false : t.options && t.options.length ? first(t) : t.type === 'number' || t.type === 'range' ? t.min ?? 0 : '')]));
}

/** The port this project's dev server is on, if it is running (.flowstage/server.json, written by flowstage dev). */
export function runningPort(dir) {
  try {
    const { port, pid } = JSON.parse(fs.readFileSync(path.join(dir, '.flowstage', 'server.json'), 'utf8'));
    process.kill(pid, 0); // throws when that process is gone
    return Number(port) || null;
  } catch { return null; }
}
