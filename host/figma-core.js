// Phase C6: Figma variables, drift and Code Connect. Pure: no files, no network, no token, so scripts/figma.test.mjs
// can run the whole conversion from recorded fixtures.
//
// Three ways in end in the same C1 model, with source.kind 'figma':
//   REST variables JSON → figmaVariablesFiles() → buildModel();
//   an exported DTCG file → readTokenFile() (bin/figma.mjs tags the source);
//   the agent → figmaSyncTaskText(), which names the MCP tool and the output file.
import { buildModel, displayValue, lengthPx, sameValue } from './tokens-core.js';

export const FIGMA_API = 'https://api.figma.com';
// C3's colour tolerance: the same per-channel slack the token lint uses.
export const FIGMA_TOLERANCE = 2;
export const FIGMA_DEFAULT_TOKEN_FILE = 'tokens/figma.tokens.json';

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const list = (v) => (Array.isArray(v) ? v : []);
const clean = (name) => String(name ?? '').trim();

/** "color/bg" → "color.bg"; spaces inside a segment become dashes so a path stays one DTCG name. */
export function figmaPath(name) {
  return clean(name).split('/').map((s) => s.trim().replace(/\s+/g, '-')).filter(Boolean).join('.');
}

/** The file key in "https://www.figma.com/design/<key>/Name?node-id=12-34" or a bare key. */
export function figmaFileKey(input) {
  const text = clean(input);
  if (!text) return null;
  const url = /\bfigma\.com\/(?:design|file|board|proto)\/([^/?#\s]+)/i.exec(text);
  if (url) return url[1];
  return /^[A-Za-z0-9]{6,}$/.test(text) ? text : null;
}

/** A Figma node id as "12:34" (URLs use "12-34"). */
export function figmaNodeId(input) {
  if (isObj(input)) input = input.nodeId ?? input.node ?? input.id;
  const text = clean(input);
  if (!text) return null;
  const url = /[?&]node-id=([^&#\s]+)/i.exec(text);
  const raw = url ? decodeURIComponent(url[1]) : text;
  const m = /^(\d+)[:-](\d+)$/.exec(raw);
  if (m) return `${m[1]}:${m[2]}`;
  return /^[\w-]+$/.test(raw) && /\d/.test(raw) && !/figma\.com/i.test(text) ? raw : null;
}

/** A link to a node in a Figma file; the file key wins over one embedded in the reference. */
export function figmaUrl(reference, { file } = {}) {
  if (isObj(reference)) reference = reference.url ?? reference.nodeId ?? reference.node;
  const text = clean(reference);
  if (!text) return null;
  if (/\bfigma\.com\//i.test(text)) {
    const node = figmaNodeId(text);
    const key = figmaFileKey(text) || figmaFileKey(file);
    if (!key) return null;
    const url = new URL(`https://www.figma.com/design/${key}/`);
    if (node) url.searchParams.set('node-id', node);
    return url.href;
  }
  const node = figmaNodeId(text), key = figmaFileKey(file);
  if (!node || !key) return null;
  return `https://www.figma.com/design/${key}/?node-id=${encodeURIComponent(node)}`;
}

/** flowstage.json "figma" check. Free of side effects; `check` runs it on every project. */
export function checkFigmaConfig(cfg) {
  if (cfg === undefined) return [];
  if (!isObj(cfg)) return ['figma must be an object'];
  const errs = [];
  if (cfg.file !== undefined) {
    if (typeof cfg.file !== 'string' || !figmaFileKey(cfg.file)) errs.push('figma.file must be a Figma file key or a figma.com/design URL');
  }
  if (cfg.tokens !== undefined) {
    const t = cfg.tokens;
    if (!isObj(t)) errs.push('figma.tokens must be an object');
    else {
      if (t.file !== undefined) {
        if (typeof t.file !== 'string' || !t.file.trim() || /^(?:\/|\\|[A-Za-z]:)/.test(t.file) || t.file.split(/[\\/]/).includes('..'))
          errs.push('figma.tokens.file must be a path inside the project');
        else if (!/\.(?:json|tokens)$/i.test(t.file)) errs.push('figma.tokens.file must be a JSON token file');
      }
      if (t.collections !== undefined && (!Array.isArray(t.collections) || t.collections.some((c) => typeof c !== 'string' || !c.trim())))
        errs.push('figma.tokens.collections must be a list of Figma collection names');
      if (t.modes !== undefined && (!isObj(t.modes) || Object.entries(t.modes).some(([k, v]) => !k.trim() || typeof v !== 'string' || !v.trim())))
        errs.push('figma.tokens.modes must map a Figma mode name to a theme name');
      if (t.kinds !== undefined && (!isObj(t.kinds) || Object.values(t.kinds).some((k) => !['primitive', 'semantic', 'component'].includes(k))))
        errs.push('figma.tokens.kinds must map a collection name to primitive, semantic or component');
    }
  }
  if (cfg.library !== undefined) {
    if (!isObj(cfg.library) || Object.entries(cfg.library).some(([name,v])=>!name.trim() || !isObj(v) ||
        !['component','set'].includes(v.kind) || typeof v.key!=='string' || !/^[a-zA-Z0-9_-]{6,128}$/.test(v.key) ||
        (v.properties!==undefined && (!isObj(v.properties) || Object.entries(v.properties).some(([k,p])=>!k.trim() || typeof p!=='string' || !p.trim())))))
      errs.push('figma.library must map component names to a published key, kind (component or set) and optional property names');
  }
  if (cfg.components !== undefined) {
    if (!isObj(cfg.components) || Object.values(cfg.components).some((v) => typeof v !== 'string' || !v.trim()))
      errs.push('figma.components must map a component name to a Figma node URL or node id');
  }
  if (cfg.codeConnect !== undefined && cfg.codeConnect !== false && typeof cfg.codeConnect !== 'string' && !Array.isArray(cfg.codeConnect))
    errs.push('figma.codeConnect must be a figma.config.json path, a list of globs, or false');
  if (cfg.cache !== undefined && (!isObj(cfg.cache) || (cfg.cache.folder !== undefined && (typeof cfg.cache.folder !== 'string' || !cfg.cache.folder.trim()))))
    errs.push('figma.cache.folder must be a folder path');
  return errs;
}

// ---------- variables JSON → the model ----------

function collectionList(json) {
  return Object.values(json?.meta?.variableCollections || {})
    .filter((c) => isObj(c) && typeof c.id === 'string')
    .map((c) => ({
      id: c.id, name: clean(c.name) || c.id,
      modes: list(c.modes).filter((m) => isObj(m) && typeof m.modeId === 'string').map((m) => ({ id: m.modeId, name: clean(m.name) || m.modeId })),
      defaultModeId: c.defaultModeId || list(c.modes)[0]?.modeId || null,
      variableIds: list(c.variableIds),
    }));
}

function variableList(json) {
  return Object.values(json?.meta?.variables || {}).filter((v) => isObj(v) && typeof v.id === 'string');
}

function modeTheme(name, modes) {
  const wanted = clean(name);
  const mapped = Object.entries(modes || {}).find(([k]) => k.toLowerCase() === wanted.toLowerCase())?.[1];
  if (mapped) return clean(mapped);
  const theme = wanted.toLowerCase().replace(/\s+/g, '-');
  return /^(?:value|mode-?1|default|base)$/.test(theme) ? null : theme;
}

function floatType(path) {
  const p = String(path).toLowerCase();
  if (/(^|\.)(opacity|alpha|ratio|count|scale|z-?index)(\.|$)/.test(p)) return 'number';
  if (/(^|\.)(line-?height|letter-?spacing|tracking)(\.|$)/.test(p)) return 'number';
  if (/(^|\.)(font-?weight|weight)(\.|$)/.test(p)) return 'fontWeight';
  if (/(^|\.)(duration|motion)(\.|$)/.test(p)) return 'duration';
  return 'dimension';
}

function stringType(path) {
  return /(^|\.)(font.*family|families|family)(\.|$)/i.test(path) ? 'fontFamily' : null;
}

/** RGBA floats (0–1) → hex, or rgba() when translucent. */
export function figmaColor(value) {
  if (!isObj(value)) return typeof value === 'string' ? value : null;
  const c = (n) => Math.max(0, Math.min(255, Math.round(Number(n) * 255)));
  const a = value.a == null ? 1 : Math.max(0, Math.min(1, Number(value.a)));
  const [r, g, b] = ['r', 'g', 'b'].map((k) => c(value[k]));
  if (![r, g, b, a].every(Number.isFinite)) return null;
  if (a >= 1) return '#' + [r, g, b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `rgba(${r}, ${g}, ${b}, ${+a.toFixed(3)})`;
}

function convert(raw, type, path) {
  if (type === 'COLOR') return figmaColor(raw);
  if (type === 'FLOAT') {
    const n = Number(raw);
    return Number.isFinite(n) ? (floatType(path) === 'dimension' ? `${+n.toFixed(4)}px` : +n.toFixed(4)) : null;
  }
  if (type === 'STRING') return raw == null ? null : String(raw);
  if (type === 'BOOLEAN') return !!raw;
  return raw == null ? null : String(raw);
}

function dtcgType(type, path) {
  if (type === 'COLOR') return 'color';
  if (type === 'FLOAT') return floatType(path);
  if (type === 'STRING') return stringType(path);
  if (type === 'BOOLEAN') return 'boolean';
  return null;
}

const selectedCollection = (c, names) => !names?.length || names.some((n) => n === c.name || n.toLowerCase() === c.name.toLowerCase());

/**
 * The Figma variables in a REST response as pre-flattened C1 files: one per collection and theme, mode names mapped
 * to Flowstage themes. Aliases inside the selection stay aliases; aliases to a collection that is filtered out are
 * resolved to values so a partial export has no unknown references.
 */
export function figmaVariablesFiles(json, { collections = null, modes = {}, file = 'Figma', kinds = {} } = {}) {
  const colls = collectionList(json), vars = variableList(json);
  const byId = new Map(vars.map((v) => [v.id, v]));
  const collById = new Map(colls.map((c) => [c.id, c]));
  const used = colls.filter((c) => selectedCollection(c, collections));
  const allowed = new Set(used.map((c) => c.id));
  const pathOf = new Map(vars.map((v) => [v.id, figmaPath(v.name)]));
  const problems = [], files = [];
  const claimed = new Map(); // path → collection name, to report cross-collection collisions

  const modeOf = (v, wanted) => {
    const values = isObj(v.valuesByMode) ? v.valuesByMode : {};
    if (wanted && values[wanted] != null) return wanted;
    const coll = collById.get(v.variableCollectionId);
    if (coll && values[coll.defaultModeId] != null) return coll.defaultModeId;
    return Object.keys(values)[0] ?? null;
  };

  function resolve(variable, wanted, seen = []) {
    if (seen.includes(variable.id)) return { error: `alias cycle: ${[...seen, variable.id].join(' → ')}` };
    const modeId = modeOf(variable, wanted);
    const raw = modeId ? variable.valuesByMode?.[modeId] : undefined;
    const path = pathOf.get(variable.id) || figmaPath(variable.name);
    if (raw == null) return { error: `${path}: no value in mode ${wanted || modeId || '(none)'}` };
    if (isObj(raw) && raw.type === 'VARIABLE_ALIAS') {
      const target = byId.get(raw.id);
      if (!target) return { error: `${path}: alias to a variable that isn't in the response` };
      const targetPath = pathOf.get(target.id) || figmaPath(target.name);
      if (allowed.has(target.variableCollectionId) && raw.id !== variable.id) {
        return { value: `{${targetPath}}`, type: dtcgType(variable.resolvedType || target.resolvedType, path), alias: targetPath };
      }
      return resolve(target, modeOf(target, null), [...seen, variable.id]);
    }
    return { value: convert(raw, variable.resolvedType, path), type: dtcgType(variable.resolvedType, path) };
  }

  for (const coll of used) {
    const collVars = vars.filter((v) => v.variableCollectionId === coll.id);
    if (!collVars.length) continue;
    const baseMode = coll.modes.find((m) => m.id === coll.defaultModeId) || coll.modes[0];
    if (!baseMode) { problems.push(`${coll.name}: has no modes`); continue; }
    const baseTheme = modeTheme(baseMode.name, modes);
    const label = `${file} · ${coll.name}`;
    const build = (mode, theme, name) => {
      const leaves = [];
      for (const v of collVars) {
        const path = pathOf.get(v.id);
        if (!path) continue;
        if (!claimed.has(path)) claimed.set(path, coll.name);
        else if (claimed.get(path) !== coll.name) problems.push(`${path}: a variable with this name is in both ${claimed.get(path)} and ${coll.name}`);
        const r = resolve(v, mode.id);
        if (r.error) { problems.push(`${coll.name}: ${r.error}`); continue; }
        if (r.value == null) continue;
        leaves.push({ path, value: r.value, type: r.type, ...(v.description && { description: String(v.description) }) });
      }
      return { name, leaves, collection: coll.name, kind: 'figma', ...(kinds[coll.name] && { collectionKind: kinds[coll.name] }), ...(theme && { mode: theme }) };
    };
    files.push(build(baseMode, baseTheme, label));
    for (const mode of coll.modes) {
      if (mode.id === baseMode.id) continue;
      const theme = modeTheme(mode.name, modes);
      if (theme && theme === baseTheme) continue;
      files.push(build(mode, theme, label));
    }
  }
  return { files, problems, collections: used.map((c) => c.name) };
}

/**
 * The Figma variables as one DTCG tree. Modes beyond the default go in $extensions so the result round-trips through
 * tokens-core's modeFilesFromDTCG, matching tokens-core's own toDTCG export.
 */
export function figmaToDTCG(json, { collections = null, modes = {} } = {}) {
  const root = {};
  const { files } = figmaVariablesFiles(json, { collections, modes });
  // Base files carry the values; theme files carry only the modes that differ.
  const baseFiles = files.filter((f) => !f.mode || f.mode === files.find((x) => x.collection === f.collection)?.mode);
  const modeFiles = files.filter((f) => f.mode && !baseFiles.includes(f));
  for (const f of baseFiles) for (const leaf of f.leaves) setLeaf(root, leaf, f.mode);
  for (const f of modeFiles) for (const leaf of f.leaves) setLeaf(root, leaf, f.mode, true);
  return root;
}

function setLeaf(root, leaf, mode, onlyMode = false) {
  const parts = leaf.path.split('.');
  if (parts.some((part) => ['__proto__', 'constructor', 'prototype', '$extensions'].includes(part)) ||
      (mode && ['__proto__', 'constructor', 'prototype'].includes(mode))) return;
  let node = root;
  for (const p of parts.slice(0, -1)) node = node[p] ??= {};
  const existing = node[parts.at(-1)];
  if (!onlyMode && !existing?.$value) {
    node[parts.at(-1)] = { $value: leaf.value, ...(leaf.type && { $type: leaf.type }), ...(leaf.description && { $description: leaf.description }) };
    return;
  }
  if (!node[parts.at(-1)]) node[parts.at(-1)] = { $value: leaf.value, ...(leaf.type && { $type: leaf.type }) };
  if (mode) (node[parts.at(-1)].$extensions ??= { 'dev.flowstage.modes': {} })['dev.flowstage.modes'][mode] = leaf.value;
}

/** The C1 model for the Figma side, tagged source.kind 'figma'. */
export function figmaModel(json, opts = {}) {
  const r = figmaVariablesFiles(json, opts);
  const model = buildModel(r.files, { format: 'dtcg', collectionKinds: opts.kinds || {} });
  return { ...model, source: 'figma', file: opts.file || 'Figma', collections: r.collections, problems: [...r.problems, ...model.problems] };
}

// ---------- drift ----------

const driftKey = (path) => String(path || '').toLowerCase().replace(/[\s_/]+/g, '-').replace(/-*\.-*/g, '.');

/** Two token values that mean the same thing. Colours use C3's tolerance; dimensions compare in px. */
export function figmaValueEqual(a, b, tolerance = FIGMA_TOLERANCE) {
  if (a == null || b == null) return a === b;
  const str = (v) => (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean'
    ? displayValue(v, null) : JSON.stringify(displayValue(v, null)));
  const as = str(a), bs = str(b);
  if (sameValue(as, bs, tolerance)) return true;
  const la = lengthPx(as), lb = lengthPx(bs);
  return la != null && lb != null && Math.abs(la - lb) < 1e-6;
}

/** Code model vs Figma model, one row per difference and mode. Rows: { path, mode, status, code, figma, type }. */
export function figmaDrift(codeModel, figmaModel, { tolerance = FIGMA_TOLERANCE } = {}) {
  const code = codeModel?.tokens instanceof Map ? codeModel.tokens : new Map((codeModel?.tokens || []).map((t) => [t.path, t]));
  const fig = figmaModel?.tokens instanceof Map ? figmaModel.tokens : new Map((figmaModel?.tokens || []).map((t) => [t.path, t]));
  const codeByKey = new Map([...code.values()].map((t) => [driftKey(t.path), t]));
  const figByKey = new Map([...fig.values()].map((t) => [driftKey(t.path), t]));
  const modes = [...new Set([...(codeModel?.modes || []), ...(figmaModel?.modes || [])])]
    .sort((a, b) => (a === 'light' ? -1 : b === 'light' ? 1 : a.localeCompare(b)));
  const at = (t, mode) => (t ? (mode && t.modes?.[mode] != null ? t.modes[mode] : t.value) : undefined);
  const rows = [];
  for (const key of new Set([...codeByKey.keys(), ...figByKey.keys()])) {
    const c = codeByKey.get(key), f = figByKey.get(key);
    const path = c?.path || f?.path;
    const type = c?.type || f?.type || null;
    if (!c || !f) {
      // A token on one side only: one row when its value is the same in every mode, otherwise one per mode.
      const pairs = (modes.length ? modes : [null]).map((mode) => [mode, at(c || f, mode)]);
      const same = new Set(pairs.map(([, v]) => JSON.stringify(v))).size <= 1;
      for (const [mode, v] of same ? [[null, pairs[0][1]]] : pairs) {
        if (c) rows.push({ path, mode, status: 'code-only', code: v ?? null, figma: null, type });
        else rows.push({ path, mode, status: 'figma-only', code: null, figma: v ?? null, type });
      }
      continue;
    }
    for (const mode of modes.length ? modes : [null]) {
      const cv = at(c, mode), fv = at(f, mode);
      if (!figmaValueEqual(cv, fv, tolerance)) rows.push({ path, mode, status: 'differs', code: cv ?? null, figma: fv ?? null, type });
    }
  }
  const rank = (mode) => (mode == null ? -1 : mode === 'light' ? 0 : mode === 'dark' ? 1 : 2);
  return rows.sort((a, b) => a.path.localeCompare(b.path) || rank(a.mode) - rank(b.mode) || String(a.mode || '').localeCompare(String(b.mode || '')));
}

/**
 * Merge the Figma model into tokensPayload's JSON: mark matched tokens with a Figma source, append Figma-only
 * tokens, and add the per-mode drift (top level and per brand). Mutates and returns `payload`.
 */
export function attachFigma(payload, model, { file, source = 'rest', fetchedAt = null, lastModified = null, stale = null } = {}) {
  const figTokens = [...(model?.tokens instanceof Map ? model.tokens.values() : model?.tokens || [])];
  const figByKey = new Map(figTokens.map((t) => [driftKey(t.path), t]));
  const label = file || model?.file || 'Figma';
  const decorate = (tokens) => {
    const present = new Set(tokens.map((t) => driftKey(t.path)));
    for (const t of tokens) {
      const f = figByKey.get(driftKey(t.path));
      if (!f) continue;
      t.figma = true;
      if (!(t.source || []).some((s) => s.kind === 'figma' || (s.kind === 'file' && s.figma))) {
        (t.source ??= []).push({ kind: 'figma', file: label, ...(f.collection && { collection: f.collection }) });
      }
      t.figmaValue = f.value;
      t.figmaModes = f.modes;
    }
    for (const f of figTokens) {
      if (present.has(driftKey(f.path))) continue;
      present.add(driftKey(f.path));
      tokens.push({ ...f, origin: 'figma', figma: true, source: [{ kind: 'figma', file: label, ...(f.collection && { collection: f.collection }) }] });
    }
    return tokens;
  };
  const drift = figmaDrift({ tokens: payload.tokens || [], modes: payload.modes || [] }, model);
  decorate(payload.tokens || []);
  for (const brand of payload.brands || []) {
    const brandDrift = figmaDrift({ tokens: brand.tokens || [], modes: brand.modes || [] }, model);
    decorate(brand.tokens || []);
    brand.figma = { drift: brandDrift };
  }
  const paths = new Set(drift.map((d) => d.path));
  payload.figma = {
    file: label, source, fetchedAt, lastModified, stale: !!stale,
    modes: model?.modes || [], collections: model?.collections || [], problems: model?.problems || [],
    drift, counts: { tokens: figTokens.length, paths: paths.size, differences: drift.length },
  };
  return payload;
}

/** One task for every drift difference. Colours stay as printed; both sides are named so an agent can choose. */
export function figmaDriftTaskText(rows, { file } = {}) {
  const list = Array.isArray(rows) ? rows : [];
  const head = `Figma drift${file ? ` in ${file}` : ''}: bring the code tokens in line with Figma, or say which side is right where you can't tell.`;
  const line = (row) => {
    const where = row.mode ? ` [${row.mode}]` : '';
    if (row.status === 'figma-only') return `- ${row.path}${where}: only in Figma (${displayValue(row.figma, row.type)}) — add it to the code token files with source "figma".`;
    if (row.status === 'code-only') return `- ${row.path}${where}: only in code (${displayValue(row.code, row.type)}) — add it to Figma, or remove it from the token files.`;
    return `- ${row.path}${where}: code ${displayValue(row.code, row.type)} · Figma ${displayValue(row.figma, row.type)}`;
  };
  return [head, ...list.map(line), 'Then run `flowstage check` and look at the Tokens page.'].join('\n');
}

/** The agent route: a task that names the Figma MCP tool, the output path and DTCG. */
export function pendingFigmaSync(comments, config = {}) {
  const output = config.tokens?.file || FIGMA_DEFAULT_TOKEN_FILE;
  return comments.find((c) => !c.resolved && c.task && c.task.status !== 'done' && c.context?.figmaSync &&
    c.context.output === output && c.context.figmaFile === config.file);
}

export function figmaSyncTaskText({ file, output = FIGMA_DEFAULT_TOKEN_FILE, collections = [], modes = {} } = {}) {
  const scope = collections.length ? ` Collections: ${collections.join(', ')}.` : '';
  const modeList = Object.entries(modes || {}).filter(([, v]) => v);
  const modeText = modeList.length ? ` Map Figma modes to themes: ${modeList.map(([k, v]) => `${k} → ${v}`).join(', ')}.` : '';
  return [
    `Sync design tokens from Figma${file ? ` (file ${file})` : ''} into ${output}.`,
    `Use the Figma MCP tool get_variable_defs to read the variables and their modes.${scope}`,
    `Write the result as a W3C DTCG token file at ${output}: $value and $type leaves, aliases as {path.to.token}, colours as hex or rgba(), dimensions as px numbers.${modeText}`,
    'Then run `flowstage check`. Do not write a Figma token to any file.',
  ].join('\n');
}

// ---------- Code Connect ----------

/** figma.config.json → { include, parser, label }; tolerant of Figma's wrapped and flat shapes. */
export function readFigmaConfig(json) {
  const c = isObj(json?.codeConnect) ? json.codeConnect : isObj(json) ? json : {};
  return {
    include: list(c.include).filter((x) => typeof x === 'string' && x.trim()),
    exclude: list(c.exclude).filter((x) => typeof x === 'string' && x.trim()),
    parser: typeof c.parser === 'string' ? c.parser : null,
    label: typeof c.label === 'string' ? c.label : null,
  };
}

const CONNECT = /\bfigma\.connect\s*\(\s*([A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*)\s*,\s*(['"`])([^'"`]+)\2/g;

/** The component ↔ node links in one *.figma.tsx file. */
export function parseCodeConnect(source, file = '') {
  const out = [];
  for (const m of String(source).matchAll(CONNECT)) {
    const url = m[3].trim();
    const figmaFile = figmaFileKey(url), nodeId = figmaNodeId(url);
    if (!figmaFile || !nodeId) continue;
    out.push({ component: m[1], file, url: figmaUrl(url), figmaFile, nodeId });
  }
  return out;
}

/**
 * All Code Connect links: files are [{ name, source }]; config is readFigmaConfig's result. Manifest
 * figma.components wins only when Code Connect has no link for that component.
 */
export function codeConnectLinks(files, { config = null, components = {}, file = null } = {}) {
  const include = config?.include?.length ? config.include : null;
  const links = [];
  for (const f of files || []) {
    if (include && !include.some((glob) => codeConnectGlob(glob).test(f.name))) continue;
    links.push(...parseCodeConnect(f.source, f.name));
  }
  for (const [component, reference] of Object.entries(components || {})) {
    const url = figmaUrl(reference, { file });
    if (!url) continue;
    links.push({ component, file: 'flowstage.json', url, figmaFile: figmaFileKey(url), nodeId: figmaNodeId(url), configured: true });
  }
  const byComponent = new Map();
  for (const link of links) {
    const key = link.component.toLowerCase();
    if (!byComponent.has(key) || (byComponent.get(key).configured && !link.configured)) byComponent.set(key, link);
  }
  return { links, byComponent };
}

/** A tiny glob matcher for Code Connect's include globs (no dependencies). */
export function codeConnectGlob(glob) {
  let re = '';
  for (let i = 0; i < glob.length; i++) {
    const ch = glob[i];
    if (ch === '*' && glob[i + 1] === '*') { re += glob[i + 2] === '/' ? '(?:.*/)?' : '.*'; i += glob[i + 2] === '/' ? 2 : 1; }
    else if (ch === '*') re += '[^/]*';
    else if (ch === '?') re += '[^/]';
    else re += ch.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp('^' + re + '$');
}

/** The last path of a Storybook title ("Example/Button" → "Button"). */
const storyComponent = (story) => String(story?.group || '').split('/').filter(Boolean).at(-1)?.trim() || '';

/**
 * Give stories their Figma link: `parameters.design.url` / a `figma` field, then Code Connect by component name.
 * Returns new objects with `figma` (URL), `figmaNodeId` and `figmaVia`; stories without one are unchanged.
 */
export function decorateStories(stories, { links = { byComponent: new Map() }, components = {}, file = null } = {}) {
  const byComponent = links?.byComponent instanceof Map ? links.byComponent : new Map(Object.entries(links?.byComponent || {}));
  return (stories || []).map((story) => {
    let reference = story.figma ?? story.design ?? null, via = reference ? 'story' : null;
    if (!reference) {
      const component = storyComponent(story);
      const link = byComponent.get(component.toLowerCase());
      if (link) { reference = link.url; via = link.configured ? 'config' : 'code-connect'; }
    }
    if (!reference) {
      const configured = Object.entries(components || {}).find(([name]) => name.toLowerCase() === storyComponent(story).toLowerCase());
      if (configured) { reference = configured[1]; via = 'config'; }
    }
    const url = figmaUrl(reference, { file });
    if (!url) return story;
    return { ...story, figma: url, figmaNodeId: figmaNodeId(url), figmaVia: via };
  });
}

/** A story's design reference from a Storybook index entry: parameters.design.url, or a figma field. */
export function storyFigmaReference(entry) {
  const design = entry?.parameters?.design;
  if (typeof design === 'string' && design.trim()) return design;
  if (isObj(design) && typeof design.url === 'string' && design.url.trim()) return design.url;
  if (typeof entry?.figma === 'string' && entry.figma.trim()) return entry.figma;
  if (isObj(entry?.figma)) return entry.figma.url ?? entry.figma.nodeId ?? entry.figma.node ?? null;
  return null;
}
