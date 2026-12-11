// Phase C1: one token model from token files (W3C DTCG, Tokens Studio, Style Dictionary) and the app's live CSS
// custom properties. Pure: no files, no DOM, so scripts/tokens.test.mjs tests it directly.
//
// A token: { path: 'color.brand.primary', type, value, modes: { light: …, dark: … }, aliasOf?, description?, source, file? }
// value and modes[*] are resolved display values ('#6b3f1d', '16px', a typography object…); aliasOf keeps the chain.

export const TOKEN_TYPES = ['color', 'dimension', 'fontFamily', 'fontWeight', 'duration', 'cubicBezier', 'number',
  'typography', 'shadow', 'border', 'gradient', 'strokeStyle', 'transition'];
export const TOKEN_FORMATS = ['auto', 'dtcg', 'tokens-studio', 'style-dictionary'];

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const ALIAS = /^\{([^{}]+)\}$/;
const REFS = /\{([^{}]+)\}/g;

// Tokens Studio and Style Dictionary type names → DTCG.
const TYPE_MAP = {
  color: 'color', spacing: 'dimension', sizing: 'dimension', dimension: 'dimension', borderRadius: 'dimension', borderWidth: 'dimension',
  fontSizes: 'dimension', fontSize: 'dimension', letterSpacing: 'dimension', paragraphSpacing: 'dimension', lineHeights: 'number', lineHeight: 'number',
  fontFamilies: 'fontFamily', fontFamily: 'fontFamily', fontWeights: 'fontWeight', fontWeight: 'fontWeight', opacity: 'number', number: 'number',
  boxShadow: 'shadow', shadow: 'shadow', typography: 'typography', border: 'border', duration: 'duration', cubicBezier: 'cubicBezier',
  gradient: 'gradient', other: null, text: null, asset: null, composition: null,
};

/** A "value"-style leaf (Tokens Studio, Style Dictionary): has value, and the value isn't itself a group of tokens. */
const plainLeaf = (o) => isObj(o) && 'value' in o && !(isObj(o.value) && Object.values(o.value).some((v) => isObj(v) && 'value' in v));

/** Which format a parsed token file is in. */
export function detectFormat(json) {
  if (!isObj(json)) return null;
  if (isObj(json.$themes) || Array.isArray(json.$themes) || isObj(json.$metadata)) return 'tokens-studio';
  let dtcg = 0, plain = 0, typed = 0;
  (function walk(o, depth) {
    if (depth > 12 || !isObj(o)) return;
    if ('$value' in o) { dtcg++; return; }
    if (plainLeaf(o)) { plain++; if (typeof o.type === 'string') typed++; return; }
    for (const [k, v] of Object.entries(o)) if (!k.startsWith('$')) walk(v, depth + 1);
  })(json, 0);
  if (dtcg && dtcg >= plain) return 'dtcg';
  if (plain) return typed * 2 >= plain ? 'tokens-studio' : 'style-dictionary';
  return null;
}

/** Leaves of one token tree: [{ path, value, type, description }]. Group-level $type is inherited (DTCG). */
function leaves(tree, format, prefix = [], inherited = null, out = []) {
  if (!isObj(tree)) return out;
  const groupType = format === 'dtcg' ? (tree.$type ?? inherited) : inherited;
  const isLeaf = format === 'dtcg' ? '$value' in tree : plainLeaf(tree);
  if (isLeaf && prefix.length) {
    const raw = format === 'dtcg' ? tree.$value : tree.value;
    const type = format === 'dtcg' ? (tree.$type ?? groupType) : (tree.type ?? null);
    out.push({ path: prefix.join('.'), value: raw, type: type ? (TYPE_MAP[type] ?? type) : null,
      description: format === 'dtcg' ? tree.$description : tree.description ?? tree.comment });
    return out;
  }
  for (const [k, v] of Object.entries(tree)) {
    if (k.startsWith('$') || (format !== 'dtcg' && ['attributes', 'description', 'comment', 'type'].includes(k) && !isObj(v))) continue;
    leaves(v, format, [...prefix, k], groupType, out);
  }
  return out;
}

/**
 * The token sets in one file: { sets: { name: leaves[] }, order: [names], themes: [{ name, sets: {name: 'enabled'|'source'|'disabled'} }] }.
 * Tokens Studio single files keep sets as top-level keys with $metadata.tokenSetOrder; other formats are one set.
 */
export function readTokenFile(json, format = 'auto', name = 'tokens') {
  const fmt = format === 'auto' || !format ? detectFormat(json) : format;
  if (!fmt) return { format: null, sets: {}, order: [], themes: [], problems: [`${name}: not a token file (no $value or value leaves)`] };
  if (fmt === 'tokens-studio') {
    const order = Array.isArray(json.$metadata?.tokenSetOrder) ? json.$metadata.tokenSetOrder.filter((s) => isObj(json[s])) : null;
    const themes = (Array.isArray(json.$themes) ? json.$themes : []).filter((t) => isObj(t) && typeof t.name === 'string')
      .map((t) => ({ name: t.name, sets: isObj(t.selectedTokenSets) ? t.selectedTokenSets : {} }));
    // With $metadata (or sets that look like sets), each top-level key is a set; otherwise the file is one set.
    const setNames = order || (Object.values(json).every((v) => isObj(v)) && themes.length ? Object.keys(json).filter((k) => !k.startsWith('$')) : null);
    if (setNames) {
      const sets = Object.fromEntries(setNames.map((s) => [s, leaves(json[s], fmt)]));
      return { format: fmt, sets, order: setNames, themes, problems: [] };
    }
    return { format: fmt, sets: { [name]: leaves(json, fmt) }, order: [name], themes, problems: [] };
  }
  return { format: fmt, sets: { [name]: leaves(json, fmt) }, order: [name], themes: [], problems: [] };
}

// ---------- values ----------

/** A display string for a raw DTCG/TS/SD value (before aliases are resolved, references stay as {…}). */
export function displayValue(v, type) {
  if (v == null) return '';
  if (typeof v === 'number') return type === 'dimension' ? v + 'px' : String(v);
  if (typeof v === 'string') return v.trim();
  if (Array.isArray(v)) return type === 'cubicBezier' ? `cubic-bezier(${v.join(', ')})` : v.map((x) => displayValue(x, type)).join(', ');
  if (isObj(v)) {
    // DTCG 2025 colour object and dimension object.
    if (typeof v.hex === 'string') return v.hex.toLowerCase();
    if ('colorSpace' in v && Array.isArray(v.components)) {
      const [r, g, b] = v.components.map((c) => Math.round(Math.max(0, Math.min(1, Number(c))) * 255));
      const a = v.alpha ?? 1;
      return a < 1 ? `rgba(${r}, ${g}, ${b}, ${+a.toFixed(3)})` : '#' + [r, g, b].map((c) => c.toString(16).padStart(2, '0')).join('');
    }
    if ('value' in v && 'unit' in v) return `${v.value}${v.unit}`;
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, displayValue(x, null)]));
  }
  return String(v);
}

/** Colour strings → [r, g, b, a] (0–255, a 0–1), or null. Hex (3/4/6/8), rgb(a), hsl(a). */
export function parseColor(s) {
  if (typeof s !== 'string') return null;
  const t = s.trim().toLowerCase();
  let m = /^#([0-9a-f]{3,8})$/.exec(t);
  if (m && [3, 4, 6, 8].includes(m[1].length)) {
    const h = m[1].length <= 4 ? [...m[1]].map((c) => c + c).join('') : m[1];
    return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16), h.length === 8 ? +(parseInt(h.slice(6, 8), 16) / 255).toFixed(3) : 1];
  }
  m = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:[\s,/]+([\d.]+%?))?\s*\)$/.exec(t);
  if (m) return [+m[1], +m[2], +m[3], m[4] == null ? 1 : m[4].endsWith('%') ? parseFloat(m[4]) / 100 : +m[4]].map((x, i) => (i < 3 ? Math.round(x) : x));
  m = /^hsla?\(\s*([\d.]+)(?:deg)?[\s,]+([\d.]+)%[\s,]+([\d.]+)%(?:[\s,/]+([\d.]+%?))?\s*\)$/.exec(t);
  if (m) {
    const h = (+m[1] % 360) / 360, sat = +m[2] / 100, l = +m[3] / 100;
    const f = (n) => { const k = (n + h * 12) % 12; return l - sat * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1)); };
    return [f(0), f(8), f(4)].map((x) => Math.round(x * 255)).concat(m[4] == null ? 1 : m[4].endsWith('%') ? parseFloat(m[4]) / 100 : +m[4]);
  }
  return null;
}

/** Two values are the same token value (colours compared as RGBA within `tolerance` per channel). */
export function sameValue(a, b, tolerance = 0) {
  if (typeof a !== 'string' || typeof b !== 'string') return JSON.stringify(a) === JSON.stringify(b);
  const ca = parseColor(a), cb = parseColor(b);
  if (ca && cb) return ca.every((x, i) => Math.abs(x - cb[i]) <= (i < 3 ? tolerance : 0.01));
  const norm = (s) => s.trim().toLowerCase().replace(/\s+/g, ' ').replace(/^0(px|rem|em)$/, '0');
  return norm(a) === norm(b);
}

// ---------- the model ----------

/** Simple Tokens Studio math once references are numbers: "16px * 2" → "32px". Returns null when it isn't simple. */
function evaluate(expr) {
  const units = new Set();
  const js = expr.replace(/(-?\d*\.?\d+)(px|rem|em|%)?/g, (_, n, u) => { if (u) units.add(u); return n; });
  if (units.size > 1 || !/^[\d.\s+\-*/()]+$/.test(js)) return null;
  try {
    // eslint-disable-next-line no-new-func
    const n = Function(`"use strict"; return (${js});`)();
    return Number.isFinite(n) ? `${+n.toFixed(4)}${[...units][0] || ''}` : null;
  } catch { return null; }
}

/**
 * Build the model from file contents. files: [{ name, json, mode? }]. format: 'auto' or one of TOKEN_FORMATS.
 * A file with mode set ('light', 'dark') gives that mode's values; others give the base. Tokens Studio $themes become modes.
 * Returns { tokens: Map(path → token), modes: [names], problems: [text] }.
 */
export function buildModel(files, { format = 'auto' } = {}) {
  const problems = [];
  const base = new Map(), byMode = new Map();
  const put = (target, leaf, source) => target.set(leaf.path, { ...leaf, source });
  for (const f of files) {
    const read = readTokenFile(f.json, format, f.name);
    problems.push(...read.problems);
    const sets = read.order.map((s) => [s, read.sets[s]]);
    if (read.themes.length) {
      for (const theme of read.themes) {
        const target = byMode.get(theme.name) || new Map();
        byMode.set(theme.name, target);
        for (const [s, list] of sets) if (theme.sets[s] && theme.sets[s] !== 'disabled') for (const leaf of list) put(target, leaf, { kind: 'file', file: f.name, set: s });
      }
      // Sets no theme disables, in order, also make the base (so tokens show without picking a theme).
      for (const [s, list] of sets) if (read.themes.some((t) => t.sets[s] && t.sets[s] !== 'disabled')) for (const leaf of list) if (!base.has(leaf.path)) put(base, leaf, { kind: 'file', file: f.name, set: s });
    } else {
      const target = f.mode ? (byMode.get(f.mode) || byMode.set(f.mode, new Map()).get(f.mode)) : base;
      for (const [s, list] of sets) for (const leaf of list) put(target, leaf, { kind: 'file', file: f.name, ...(read.order.length > 1 && { set: s }) });
    }
  }
  // Every path known anywhere; types and descriptions from the first place that says.
  const paths = new Set([...base.keys(), ...[...byMode.values()].flatMap((m) => [...m.keys()])]);
  const modes = [...byMode.keys()];
  const raw = (path, mode) => (mode && byMode.get(mode)?.get(path)) || base.get(path) || [...byMode.values()].find((m) => m.has(path))?.get(path);

  function resolve(path, mode, seen = []) {
    const leaf = raw(path, mode);
    if (!leaf) return { error: `unknown reference {${path}}` };
    if (seen.includes(path)) return { error: `alias cycle: ${[...seen, path].join(' → ')}` };
    const v = leaf.value;
    if (typeof v === 'string') {
      const whole = ALIAS.exec(v.trim());
      if (whole) {
        const r = resolve(whole[1], mode, [...seen, path]);
        return r.error ? r : { value: r.value, type: leaf.type || r.type, chain: [whole[1], ...(r.chain || [])] };
      }
      if (REFS.test(v)) {
        REFS.lastIndex = 0;
        let error = null;
        const filled = v.replace(REFS, (_, ref) => { const r = resolve(ref, mode, [...seen, path]); if (r.error) error = r.error; return typeof r.value === 'string' ? r.value : JSON.stringify(r.value); });
        if (error) return { error };
        const n = evaluate(filled);
        return { value: n ?? filled, type: leaf.type, expression: v, ...(n == null && /[*/+]/.test(filled) && { warning: `couldn't evaluate ${v}` }) };
      }
    }
    if (isObj(v) && !('hex' in v) && !('colorSpace' in v) && !('unit' in v)) {
      // Composite (typography, shadow…): resolve each part.
      const out = {};
      for (const [k, part] of Object.entries(v)) {
        if (typeof part === 'string' && ALIAS.test(part.trim())) {
          const r = resolve(ALIAS.exec(part.trim())[1], mode, [...seen, path]);
          if (r.error) return r;
          out[k] = r.value;
        } else out[k] = displayValue(part, null);
      }
      return { value: out, type: leaf.type };
    }
    return { value: displayValue(v, leaf.type), type: leaf.type };
  }

  const tokens = new Map();
  for (const path of [...paths].sort()) {
    const leaf = raw(path, null);
    const r = resolve(path, null);
    if (r.error) problems.push(`${path}: ${r.error}`);
    if (r.warning) problems.push(`${path}: ${r.warning}`);
    const token = { path, type: r.type || leaf.type || inferType(path, r.value), value: r.error ? null : r.value, modes: {}, source: [leaf.source], ...(leaf.description && { description: leaf.description }), ...(r.chain && { aliasOf: r.chain }), ...(r.error && { error: r.error }) };
    for (const mode of modes) {
      const m = resolve(path, mode);
      token.modes[mode] = m.error ? null : m.value;
      const src = byMode.get(mode)?.get(path)?.source;
      if (src && !token.source.some((s) => s.file === src.file && s.set === src.set)) token.source.push(src);
    }
    tokens.set(path, token);
  }
  return { tokens, modes, problems: [...new Set(problems)] };
}

/** A type for an untyped token (Style Dictionary), from its path or value. */
export function inferType(path, value) {
  const p = path.toLowerCase();
  if (typeof value === 'string' && parseColor(value)) return 'color';
  if (/(^|\.)(color|colour|bg|background|fg|text-color|border-color)(\.|$)/.test(p)) return 'color';
  if (/(^|\.)(font[.-]?family|families)(\.|$)/.test(p)) return 'fontFamily';
  if (/(^|\.)(font[.-]?weight|weights)(\.|$)/.test(p)) return 'fontWeight';
  if (/(^|\.)(shadow|elevation)(\.|$)/.test(p)) return 'shadow';
  if (/(^|\.)(duration|motion)(\.|$)/.test(p)) return 'duration';
  if (typeof value === 'string' && /^-?\d*\.?\d+(px|rem|em)$/.test(value.trim())) return 'dimension';
  if (/(^|\.)(size|space|spacing|radius|radii|gap|width)(\.|$)/.test(p)) return 'dimension';
  return null;
}

// ---------- live CSS custom properties ----------

/** The CSS custom property a token path is expected as: color.brand.primary → --color-brand-primary (with prefix). */
export const cssName = (path, prefix = '') => '--' + (prefix ? prefix.replace(/^-+|-+$/g, '') + '-' : '') + path.replace(/[.\s/]+/g, '-').replace(/[A-Z]/g, (c) => '-' + c.toLowerCase()).replace(/-+/g, '-');

/**
 * Match the app's live custom properties to the model. live: { '--name': { light: value, dark: value } } (a theme → value
 * map; one key is enough). Returns { matched: [{ path, name, by: 'name'|'value', same }], codeOnly: [names], filesOnly: [paths] }.
 * By name first (with tokens.cssPrefix), then by value for colours (only when exactly one token has that value).
 */
export function matchLive(model, live, { prefix = '', tolerance = 1 } = {}) {
  const names = Object.keys(live || {}).filter((n) => !n.startsWith('--fs-')); // --fs-*: Flowstage's own (the bridge)
  const tokenByName = new Map([...model.tokens.values()].map((t) => [cssName(t.path, prefix), t]));
  // Also the name without its group (color.bg → --bg), when only one token would claim it.
  const short = new Map();
  for (const t of model.tokens.values()) {
    const parts = t.path.split('.');
    if (parts.length < 2) continue;
    const n = cssName(parts.slice(1).join('.'), prefix);
    short.set(n, short.has(n) ? null : t);
  }
  for (const [n, t] of short) if (t && !tokenByName.has(n)) tokenByName.set(n, t);
  const matched = [], usedTokens = new Set(), usedNames = new Set();
  const valueIn = (t, theme) => (theme && t.modes[theme] != null ? t.modes[theme] : t.value);
  for (const name of names) {
    const t = tokenByName.get(name);
    if (!t) continue;
    const themes = Object.entries(live[name]);
    const same = themes.every(([theme, v]) => sameValue(String(valueIn(t, theme) ?? ''), String(v), tolerance));
    matched.push({ path: t.path, name, by: 'name', same });
    usedTokens.add(t.path); usedNames.add(name);
  }
  for (const name of names) {
    if (usedNames.has(name)) continue;
    const [theme, v] = Object.entries(live[name])[0] || [];
    if (!parseColor(String(v))) continue;
    const hits = [...model.tokens.values()].filter((t) => !usedTokens.has(t.path) && t.type === 'color' && sameValue(String(valueIn(t, theme) ?? ''), String(v), tolerance));
    if (hits.length !== 1) continue;
    matched.push({ path: hits[0].path, name, by: 'value', same: true });
    usedTokens.add(hits[0].path); usedNames.add(name);
  }
  return {
    matched,
    codeOnly: names.filter((n) => !usedNames.has(n)),
    filesOnly: [...model.tokens.keys()].filter((p) => !usedTokens.has(p)),
  };
}

// ---------- export ----------

/** The model as a DTCG tree (modes: { light, dark } go in $extensions so one file round-trips). */
export function toDTCG(model) {
  const root = {};
  for (const t of model.tokens.values()) {
    const parts = t.path.split('.');
    let node = root;
    for (const p of parts.slice(0, -1)) node = node[p] ??= {};
    const leaf = { $value: t.aliasOf ? `{${t.aliasOf[0]}}` : t.value };
    if (t.type) leaf.$type = t.type;
    if (t.description) leaf.$description = t.description;
    const modes = Object.entries(t.modes).filter(([, v]) => v != null && !sameValue(String(v), String(t.value)));
    if (modes.length) leaf.$extensions = { 'dev.flowstage.modes': Object.fromEntries(modes) };
    node[parts.at(-1)] = leaf;
  }
  return root;
}

/** Read back the modes that toDTCG put in $extensions (so export → read gives the same model). */
export function modeFilesFromDTCG(json) {
  const modes = new Map();
  (function walk(o, prefix) {
    if (!isObj(o)) return;
    if ('$value' in o) {
      for (const [mode, v] of Object.entries(o.$extensions?.['dev.flowstage.modes'] || {})) {
        const tree = modes.get(mode) || modes.set(mode, {}).get(mode);
        let node = tree;
        for (const p of prefix.slice(0, -1)) node = node[p] ??= {};
        node[prefix.at(-1)] = { $value: v, ...(o.$type && { $type: o.$type }) };
      }
      return;
    }
    for (const [k, v] of Object.entries(o)) if (!k.startsWith('$')) walk(v, [...prefix, k]);
  })(json, []);
  return [...modes].map(([mode, tree]) => ({ name: `${mode} (from $extensions)`, json: tree, mode }));
}

/** CSS custom properties: :root for the base, [data-fs-theme="<mode>"] for each mode that differs. */
export function toCSS(model, { prefix = '' } = {}) {
  const val = (v) => (isObj(v) ? null : String(v));
  const lines = [':root {'];
  for (const t of model.tokens.values()) if (val(t.value) != null) lines.push(`  ${cssName(t.path, prefix)}: ${val(t.value)};`);
  lines.push('}');
  for (const mode of model.modes) {
    const diff = [...model.tokens.values()].filter((t) => t.modes[mode] != null && val(t.modes[mode]) != null && !sameValue(String(t.modes[mode]), String(t.value)));
    if (!diff.length) continue;
    lines.push('', `[data-fs-theme="${mode}"] {`, ...diff.map((t) => `  ${cssName(t.path, prefix)}: ${val(t.modes[mode])};`), '}');
  }
  return lines.join('\n') + '\n';
}

/** flowstage.json "tokens" check. */
export function checkTokensConfig(cfg) {
  if (cfg === undefined) return [];
  if (!isObj(cfg)) return ['tokens must be an object'];
  const errs = [];
  if (cfg.files !== undefined && (!Array.isArray(cfg.files) || cfg.files.some((f) => typeof f !== 'string' || !f))) errs.push('tokens.files must be a list of paths or globs');
  if (cfg.format !== undefined && !TOKEN_FORMATS.includes(cfg.format)) errs.push(`tokens.format must be one of ${TOKEN_FORMATS.join(', ')}`);
  if (cfg.modes !== undefined && (!isObj(cfg.modes) || Object.values(cfg.modes).some((f) => typeof f !== 'string'))) errs.push('tokens.modes must map a theme name to a token file');
  if (cfg.cssPrefix !== undefined && (typeof cfg.cssPrefix !== 'string' || !/^[a-z0-9-]*$/i.test(cfg.cssPrefix))) errs.push('tokens.cssPrefix must be letters, digits and dashes');
  return errs;
}

/** The browser-side reader for live custom properties (the bridge has the same function; the CLI evaluates this). */
export const READ_CSS_VARS = `(function () {
  var names = {}, pick = /(^|,)\\s*(:root|html|body|:host|\\[data-[\\w-]*theme[^\\]]*\\]|\\.(dark|light)\\b)/;
  function scan(rules) {
    for (var i = 0; i < rules.length; i++) {
      var r = rules[i];
      if (r.cssRules && !r.selectorText) { try { scan(r.cssRules); } catch (e) {} continue; }
      if (!r.style || !r.selectorText || !pick.test(r.selectorText)) continue;
      for (var j = 0; j < r.style.length; j++) if (r.style[j].indexOf('--') === 0) names[r.style[j]] = 1;
    }
  }
  for (var s = 0; s < document.styleSheets.length; s++) { try { scan(document.styleSheets[s].cssRules); } catch (e) {} }
  var st = document.documentElement.style;
  for (var k = 0; k < st.length; k++) if (st[k].indexOf('--') === 0) names[st[k]] = 1;
  var cs = getComputedStyle(document.documentElement), out = {};
  Object.keys(names).sort().forEach(function (n) { out[n] = cs.getPropertyValue(n).trim(); });
  return out;
})()`;
