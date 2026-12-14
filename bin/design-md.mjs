// DESIGN.md next to the token files. Token files stay canonical: Export (and an automatic refresh on token changes,
// while nobody has edited the file) writes DESIGN.md from them; Import reads edits back as a diff the owner accepts.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { projectTokens } from './tokens.mjs';
import { dtcgLeaves } from '../host/library-core.js';
import { designMdToDtcg, diffDesignMd, exportEntries, GROUPS, parseDesignMd, writeDesignMd } from '../host/design-md-core.js';

const NEW_FILE = 'tokens/design-md.tokens.json';
const stateFile = (dir) => path.join(dir, '.flowstage', 'design-md.json');
const sha = (s) => crypto.createHash('sha1').update(s).digest('hex');
const readText = (f) => { try { return fs.readFileSync(f, 'utf8'); } catch { return null; } };
const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
export const designMdFile = (dir, manifest) => path.join(dir, manifest?.designMd?.file || 'DESIGN.md');

function current(dir, manifest) {
  const model = projectTokens(dir, manifest);
  return { model, entries: exportEntries([...model.tokens.values()], model.collections) };
}
function remember(dir, text) {
  fs.mkdirSync(path.dirname(stateFile(dir)), { recursive: true });
  const ig = path.join(dir, '.flowstage', '.gitignore');
  if (!fs.existsSync(ig)) fs.writeFileSync(ig, '*\n');
  fs.writeFileSync(stateFile(dir), JSON.stringify({ hash: sha(text) }) + '\n');
}

/** Where DESIGN.md stands: missing, in sync, or edited (with the diff Import would apply). */
export function designMdStatus(dir, manifest) {
  const file = designMdFile(dir, manifest);
  const text = readText(file);
  const { entries } = current(dir, manifest);
  if (text == null) return { exists: false, file: path.relative(dir, file), tokens: entries.length };
  const parsed = parseDesignMd(text);
  const diff = diffDesignMd(parsed, entries);
  const ours = readJson(stateFile(dir))?.hash === sha(text);
  return { exists: true, file: path.relative(dir, file), tokens: entries.length, diff, inSync: diff.empty, edited: !ours && !diff.empty, problems: parsed.problems };
}

/** Write DESIGN.md from the tokens. `force: false` refuses when the file has edits that Import has not taken in. */
export function exportDesignMd(dir, manifest, { force = true } = {}) {
  const file = designMdFile(dir, manifest);
  const existing = readText(file);
  if (!force && existing != null && readJson(stateFile(dir))?.hash !== sha(existing) && !diffDesignMd(parseDesignMd(existing), current(dir, manifest).entries).empty) return { skipped: true };
  const { entries } = current(dir, manifest);
  const text = writeDesignMd(entries, { name: manifest?.name || '', existing });
  if (text !== existing) fs.writeFileSync(file, text);
  remember(dir, text);
  return { ok: true, file: path.relative(dir, file), tokens: entries.length, changed: text !== existing };
}

/** Apply the chosen changes (keys like "colors:primary") from DESIGN.md to the token files. */
export function importDesignMd(dir, manifest, keys) {
  const file = designMdFile(dir, manifest);
  const text = readText(file);
  if (text == null) throw new Error('There is no DESIGN.md to import.');
  const parsed = parseDesignMd(text);
  const { model, entries } = current(dir, manifest);
  const diff = diffDesignMd(parsed, entries);
  const pick = new Set(keys);
  const take = (x) => pick.has(`${x.group}:${x.key}`);
  const touched = new Set(), skipped = [];
  let changed = 0, added = 0;
  for (const c of diff.changed.filter(take)) {
    const token = model.tokens.get(c.path);
    const rel = token?.source?.find((s) => s.kind === 'file' && /\.json$/.test(s.file))?.file;
    const f = rel && path.join(dir, rel);
    const json = f && readJson(f);
    const leaf = json && dtcgLeaves(json).find((l) => l.path === c.path);
    if (!leaf) { skipped.push(`${c.path}: it is not defined in a W3C token file, so change it where it lives.`); continue; }
    leaf.node.$value = c.to;
    fs.writeFileSync(f, JSON.stringify(json, null, 2) + '\n');
    touched.add(rel);
    changed++;
  }
  const fresh = diff.added.filter(take);
  if (fresh.length) {
    const f = path.join(dir, NEW_FILE);
    const json = readJson(f) || {};
    const wanted = designMdToDtcg({ groups: Object.fromEntries(Object.keys(GROUPS).map((g) => [g, Object.fromEntries(fresh.filter((a) => a.group === g).map((a) => [a.key, a.to]))])) });
    for (const [top, group] of Object.entries(wanted)) json[top] = { ...(json[top] || {}), ...group };
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, JSON.stringify(json, null, 2) + '\n');
    touched.add(NEW_FILE);
    added = fresh.length;
    const files = manifest?.tokens?.files;
    if (files?.length && !files.some((g) => new RegExp('^' + g.split('*').map((s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*') + '$').test(NEW_FILE))) {
      const mf = path.join(dir, 'flowstage.json');
      const m = readJson(mf);
      if (m?.tokens?.files) { m.tokens.files.push(NEW_FILE); fs.writeFileSync(mf, JSON.stringify(m, null, 2) + '\n'); }
    }
  }
  // The file now says what the tokens say for what was taken; whatever was left stays a diff.
  if (diffDesignMd(parsed, current(dir, manifest).entries).empty) remember(dir, text);
  return { ok: true, changed, added, skipped, files: [...touched] };
}
