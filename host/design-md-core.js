// DESIGN.md (Google Stitch): a design-system document with YAML front matter (tokens) and a Markdown body (rationale).
// Format as published: front matter keys `name`, `colors`, `typography`, `rounded` (and more: `spacing`, `components`…);
// unknown sections and custom tokens are accepted, so everything this file does not map is kept byte for byte.
// Pure: no file access. Token files stay canonical; DESIGN.md is generated from them and read back on Import.

export const GROUPS = { colors: 'color', typography: 'typography', rounded: 'rounded', spacing: 'spacing' };
const GROUP_OF_PREFIX = Object.fromEntries(Object.entries(GROUPS).map(([g, p]) => [p, g]));

// ---------- a YAML subset: nested maps of scalars (what the token groups use) ----------
function scalar(raw) {
  const s = raw.trim();
  if (s.startsWith('"') && s.endsWith('"') && s.length > 1) { try { return JSON.parse(s); } catch { return s.slice(1, -1); } }
  if (s.startsWith("'") && s.endsWith("'") && s.length > 1) return s.slice(1, -1).replace(/''/g, "'");
  if (/^-?\d+(\.\d+)?$/.test(s)) return Number(s);
  if (s === 'true') return true;
  if (s === 'false') return false;
  return s;
}
const stripComment = (line) => {
  let q = null;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (q) { if (ch === q) q = null; } else if (ch === '"' || ch === "'") q = ch;
    else if (ch === '#' && (i === 0 || /\s/.test(line[i - 1]))) return line.slice(0, i);
  }
  return line;
};

/** Parse the indented lines of one block into nested objects. Lists and anything unrecognised yield null. */
export function parseBlock(lines) {
  const rows = lines.map(stripComment).filter((l) => l.trim());
  const root = {};
  const stack = [{ indent: -1, node: root }];
  for (const line of rows) {
    const m = /^(\s*)([^\s:#][^:]*?):(?:\s+(.*))?$/.exec(line);
    if (!m) return null;
    const indent = m[1].length;
    const key = m[2].replace(/^["']|["']$/g, '');
    while (stack.length > 1 && stack.at(-1).indent >= indent) stack.pop();
    const parent = stack.at(-1).node;
    if (m[3] === undefined || m[3] === '') { const child = {}; parent[key] = child; stack.push({ indent, node: child }); }
    else if (/^[[{|>&*!]/.test(m[3].trim())) return null;
    else parent[key] = scalar(m[3]);
  }
  return root;
}

const needsQuote = (s) => s === '' || /^[\s#@&*!|>'"%`{[\]},?:-]|[:#]\s|\s$|^(true|false|null|~|-?\d+(\.\d+)?)$/i.test(s);
const out = (v) => (typeof v === 'number' || typeof v === 'boolean' ? String(v) : needsQuote(String(v)) ? JSON.stringify(String(v)) : String(v));
export function stringifyBlock(key, obj, indent = 0) {
  const pad = ' '.repeat(indent);
  const lines = [`${pad}${key}:`];
  for (const [k, v] of Object.entries(obj)) {
    if (v && typeof v === 'object') lines.push(...stringifyBlock(k, v, indent + 2));
    else lines.push(`${pad}  ${k}: ${out(v)}`);
  }
  return lines;
}

// ---------- the file ----------

/** { name, groups: { colors: {…}, … }, order, blocks: Map key → raw lines, body, hasFrontMatter }. */
export function parseDesignMd(text) {
  const src = String(text ?? '').replace(/^﻿/, '').replace(/\r\n/g, '\n');
  const m = /^---\n([\s\S]*?)\n---[ \t]*(?:\n|$)([\s\S]*)$/.exec(src);
  if (!m) return { name: '', groups: {}, order: [], blocks: new Map(), body: src, hasFrontMatter: false, problems: [] };
  const blocks = new Map(), order = [], problems = [];
  let cur = null;
  for (const line of m[1].split('\n')) {
    const top = /^([A-Za-z0-9_-]+):(?:\s+(.*))?$/.exec(line);
    if (top) { cur = top[1]; order.push(cur); blocks.set(cur, { head: top[2] ?? '', lines: [] }); }
    else if (cur) blocks.get(cur).lines.push(line);
  }
  const groups = {};
  let name = '';
  for (const [key, b] of blocks) {
    if (key === 'name') { name = String(scalar(b.head)); continue; }
    if (!(key in GROUPS)) continue;
    const parsed = parseBlock(b.lines);
    if (parsed) groups[key] = parsed; else problems.push(`${key}: could not be read; left as it is.`);
  }
  return { name, groups, order, blocks, body: m[2], hasFrontMatter: true, problems };
}

/** Token entries from a parsed file: [{ group, key, value }]. Typography values are objects; the rest are strings. */
export function designMdTokens(parsed) {
  const list = [];
  for (const group of Object.keys(GROUPS)) for (const [key, value] of Object.entries(parsed.groups[group] || {})) list.push({ group, key, value });
  return list;
}

/** The file's tokens as one DTCG file: color.<key>, typography.<key>, rounded.<key>, spacing.<key>. */
export function designMdToDtcg(parsed) {
  const root = {};
  for (const { group, key, value } of designMdTokens(parsed)) {
    const type = group === 'colors' ? 'color' : group === 'typography' ? 'typography' : 'dimension';
    (root[GROUPS[group]] ??= {})[key] = { $value: value, $type: type };
  }
  return root;
}

// ---------- tokens -> DESIGN.md ----------
const dashed = (s) => s.replace(/\./g, '-');

/**
 * Which tokens a DESIGN.md carries, and under which keys: { group, key, path, value }. Colours skip primitive
 * collections when the project also has a semantic one (raw palettes are not design intent); everything else uses all tokens.
 * Aliases are written as the value they resolve to (DESIGN.md has no references). One mode only: the base value.
 */
export function exportEntries(tokens, collections = []) {
  const primitive = new Set(collections.filter((c) => c.kind === 'primitive').map((c) => c.name));
  const hasSemantic = collections.some((c) => c.kind === 'semantic');
  const out = [];
  for (const t of tokens) {
    const p = t.path;
    const type = t.type;
    if (type === 'color' || /^color\./.test(p)) {
      if (hasSemantic && primitive.has(t.collection)) continue;
      if (typeof t.value !== 'string') continue;
      out.push({ group: 'colors', key: dashed(p.replace(/^color\./, '')), path: p, value: t.value });
    } else if (type === 'typography' && t.value && typeof t.value === 'object') {
      out.push({ group: 'typography', key: dashed(p.replace(/^(typography|type|text)\./, '')), path: p, value: t.value });
    } else if (/^(rounded|radius|radii)\./.test(p) && type !== 'color') {
      out.push({ group: 'rounded', key: dashed(p.replace(/^(rounded|radius|radii)\./, '')), path: p, value: dimension(t.value) });
    } else if (/^(spacing|space)\./.test(p) && type !== 'color') {
      out.push({ group: 'spacing', key: dashed(p.replace(/^(spacing|space)\./, '')), path: p, value: dimension(t.value) });
    }
  }
  return out;
}
const dimension = (v) => (typeof v === 'number' ? `${v}px` : v);

const sentence = (s) => s.replace(/-/g, ' ').replace(/^./, (c) => c.toUpperCase());
function starterBody(name, entries) {
  const colors = entries.filter((e) => e.group === 'colors');
  return [`\n# ${name || 'Design System'}`, '', '## Overview', `Design tokens for ${name || 'this project'}, generated by Flowstage from the project's token files. Describe the intent here; Flowstage only rewrites the tokens above.`,
    ...(colors.length ? ['', '## Colors', ...colors.map((c) => `- **${sentence(c.key)}** (${c.value})`)] : []), ''].join('\n');
}

/**
 * Write DESIGN.md text from the project's tokens. With an existing file, only the token groups it maps are replaced:
 * `name`, unknown front-matter sections and the whole Markdown body stay as they are.
 */
export function writeDesignMd(entries, { name = '', existing = null } = {}) {
  const prev = existing ? parseDesignMd(existing) : null;
  const byGroup = {};
  for (const e of entries) (byGroup[e.group] ??= {})[e.key] = e.value;
  const order = prev?.hasFrontMatter ? [...prev.order] : ['name'];
  for (const g of Object.keys(GROUPS)) if (byGroup[g] && !order.includes(g)) order.push(g);
  const lines = [];
  for (const key of order) {
    if (key === 'name') { const n = prev?.name || name; if (n) lines.push(`name: ${out(n)}`); continue; }
    if (key in GROUPS) {
      if (prev?.groups[key] === undefined && prev?.blocks.has(key)) { const b = prev.blocks.get(key); lines.push(`${key}:${b.head ? ' ' + b.head : ''}`, ...b.lines); continue; } // unreadable: untouched
      if (byGroup[key]) lines.push(...stringifyBlock(key, byGroup[key]));
      continue;
    }
    const b = prev.blocks.get(key);
    lines.push(`${key}:${b.head ? ' ' + b.head : ''}`, ...b.lines);
  }
  const body = prev?.hasFrontMatter ? prev.body : prev ? '\n' + prev.body : starterBody(name, entries);
  return `---\n${lines.join('\n')}\n---\n${body.startsWith('\n') ? body : '\n' + body}`.replace(/\n*$/, '\n');
}

// ---------- the diff between DESIGN.md and the tokens ----------
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const norm = (v) => (typeof v === 'string' ? v.trim().toLowerCase() : v);

/**
 * What importing the file would change: { added, changed, unchanged }. `current` is exportEntries() of the tokens.
 * added: a key the tokens do not have (becomes a new token); changed: a different value for a token that exists.
 */
export function diffDesignMd(parsed, current) {
  const have = new Map(current.map((e) => [`${e.group}:${e.key}`, e]));
  const added = [], changed = [];
  let unchanged = 0;
  for (const { group, key, value } of designMdTokens(parsed)) {
    const cur = have.get(`${group}:${key}`);
    if (!cur) added.push({ group, key, to: value, path: `${GROUPS[group]}.${key}` });
    else if (same(typeof value === 'object' ? value : norm(value), typeof cur.value === 'object' ? cur.value : norm(cur.value))) unchanged++;
    else changed.push({ group, key, from: cur.value, to: value, path: cur.path });
  }
  return { added, changed, unchanged, empty: !added.length && !changed.length };
}

export const designMdPrefix = (path) => GROUP_OF_PREFIX[path.split('.')[0]] || null;
