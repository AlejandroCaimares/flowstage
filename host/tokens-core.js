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
  if (Array.isArray(v)) {
    if (type === 'cubicBezier' || (v.length === 4 && v.every((x) => typeof x === 'number'))) return `cubic-bezier(${v.join(', ')})`;
    // Layers (a shadow's list, a gradient's stops) stay a list; plain lists (font stacks) become one string.
    return v.some(isObj) ? v.map((x) => displayValue(x, null)) : v.map((x) => displayValue(x, type)).join(', ');
  }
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
    // Pre-flattened leaves (CSS files, Material Theme Builder, the app's own custom properties) skip the readers.
    const read = f.leaves ? { format: 'flat', sets: { [f.name]: f.leaves }, order: [f.name], themes: [], problems: [] } : readTokenFile(f.json, format, f.name);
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
      for (const [s, list] of sets) for (const leaf of list) put(target, leaf, { kind: f.kind || 'file', file: f.name, ...(read.order.length > 1 && { set: s }) });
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
    if (Array.isArray(v) && v.some(isObj)) {
      // A list of composite layers (shadows): resolve each layer's aliases.
      const layers = [];
      for (const layer of v) {
        if (!isObj(layer)) { layers.push(displayValue(layer, null)); continue; }
        const out = {};
        for (const [k, part] of Object.entries(layer)) {
          if (typeof part === 'string' && ALIAS.test(part.trim())) {
            const r = resolve(ALIAS.exec(part.trim())[1], mode, [...seen, path]);
            if (r.error) return r;
            out[k] = r.value;
          } else out[k] = displayValue(part, null);
        }
        layers.push(out);
      }
      return { value: layers, type: leaf.type };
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
  for (const path of paths) { // file order: designers order their tokens (xs, sm, md, lg) on purpose
    const leaf = raw(path, null);
    const r = resolve(path, null);
    if (r.error) problems.push(`${path}: ${r.error}`);
    if (r.warning) problems.push(`${path}: ${r.warning}`);
    const token = { path, type: r.type || leaf.type || inferType(path, r.value), value: r.error ? null : r.value, modes: {}, source: [leaf.source], ...(leaf.description && { description: leaf.description }), ...(leaf.css && { css: leaf.css }), ...(r.chain && { aliasOf: r.chain }), ...(r.error && { error: r.error }) };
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

// ---------- more sources: CSS files, Material Theme Builder, the app's own custom properties ----------

/** A CSS custom property name → a token path: --color-brand-primary → color.brand.primary (prefix stripped). */
export function pathFromCss(name, prefix = '') {
  let n = name.replace(/^--/, '');
  if (prefix && n.startsWith(prefix.replace(/^-+|-+$/g, '') + '-')) n = n.slice(prefix.replace(/^-+|-+$/g, '').length + 1);
  return n.split(/-+/).filter(Boolean).join('.') || n;
}

/** Which mode a CSS selector or at-rule is for: 'dark', 'light', a named theme, or null for the base. */
export function cssMode(selector) {
  const s = selector.toLowerCase();
  let m = /prefers-color-scheme\s*:\s*(dark|light)/.exec(s);
  if (m) return m[1];
  m = /\[data-(?:[\w-]*-)?(?:theme|mode|color-scheme|appearance)\s*=\s*["']?([\w-]+)["']?\s*\]/.exec(s);
  if (m) return m[1];
  m = /(?:^|[\s,])\.(?:theme-)?(dark|light)(?:-theme|-mode)?\b/.exec(s);
  if (m) return m[1];
  return null;
}

/**
 * Custom properties declared in a CSS file → token files: [{ name, leaves, mode?, kind: 'file' }]. Reads :root, html, :host,
 * Tailwind v4 @theme, theme selectors ([data-theme=dark], .dark) and @media (prefers-color-scheme: dark). var(--x) is an alias.
 */
export function cssTokenFiles(text, name, { prefix = '' } = {}) {
  const css = String(text).replace(/\/\*[\s\S]*?\*\//g, '');
  const byMode = new Map();
  const add = (mode, decls) => {
    const list = byMode.get(mode) || byMode.set(mode, []).get(mode);
    for (const [, prop, raw] of decls.matchAll(/(--[\w-]+)\s*:\s*([^;}]+)/g)) {
      const value = raw.trim();
      const alias = /^var\(\s*(--[\w-]+)\s*(?:,[^)]*)?\)$/.exec(value);
      list.push({ path: pathFromCss(prop, prefix), css: prop, value: alias ? `{${pathFromCss(alias[1], prefix)}}` : value, type: null });
    }
  };
  // Walk blocks with a small brace matcher (nested @media / @theme / @layer).
  (function walk(src, outer) {
    let i = 0;
    while (i < src.length) {
      const open = src.indexOf('{', i);
      if (open < 0) break;
      const head = src.slice(i, open).trim().split(/[;}]/).pop().trim();
      let depth = 1, j = open + 1;
      while (j < src.length && depth) { if (src[j] === '{') depth++; else if (src[j] === '}') depth--; j++; }
      const body = src.slice(open + 1, j - 1);
      const sel = head;
      if (/^@(media|supports|layer|container)/i.test(sel)) walk(body, cssMode(sel) ?? outer);
      else if (/^@theme\b/i.test(sel) || /(^|,)\s*(:root|html|:host|\*)\b/.test(sel) || cssMode(sel)) {
        const mode = cssMode(sel) ?? outer;
        // Only the declarations directly in this block (nested rules are walked separately).
        add(mode, body.replace(/\{[^{}]*\}/g, ''));
        if (/\{/.test(body)) walk(body, mode);
      }
      i = j;
    }
  })(css, null);
  const files = [];
  for (const [mode, leaves] of byMode) if (leaves.length) files.push({ name, leaves, kind: 'file', ...(mode && { mode }) });
  return files;
}

/** Material Theme Builder export ({ schemes: { light, dark, … }, palettes }) → token files with one mode per scheme. */
export function isMaterialTheme(json) {
  return isObj(json) && isObj(json.schemes) && isObj(json.schemes.light) && Object.values(json.schemes.light).every((v) => typeof v === 'string');
}
export function materialFiles(json, name) {
  const kebab = (k) => k.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase();
  const files = [];
  for (const [scheme, colors] of Object.entries(json.schemes)) {
    if (!isObj(colors)) continue;
    const leaves = Object.entries(colors).map(([k, v]) => ({ path: `color.scheme.${kebab(k)}`, value: v, type: 'color' }));
    files.push({ name: `${name} (${scheme})`, leaves, kind: 'file', mode: scheme });
  }
  // The light scheme is also the base, so tokens have a value without picking a mode.
  if (isObj(json.schemes.light)) files.unshift({ name, leaves: Object.entries(json.schemes.light).map(([k, v]) => ({ path: `color.scheme.${kebab(k)}`, value: v, type: 'color' })), kind: 'file' });
  if (isObj(json.palettes)) {
    const leaves = [];
    for (const [pal, tones] of Object.entries(json.palettes)) if (isObj(tones)) for (const [tone, v] of Object.entries(tones)) leaves.push({ path: `color.palette.${kebab(pal)}.${tone}`, value: v, type: 'color' });
    files.push({ name: `${name} (palettes)`, leaves, kind: 'file' });
  }
  return files;
}

/**
 * The app's own custom properties as token files, for the ones no token claims (design systems that ship only CSS
 * variables: Polaris, Primer, Radix, Open Props, Tailwind v4…). live: { '--name': { theme: value } }; skip: names already matched.
 */
export function liveTokenFiles(live, { skip = new Set(), prefix = '', base = 'light' } = {}) {
  const themes = [...new Set(Object.values(live).flatMap((v) => Object.keys(v)))];
  const baseTheme = themes.includes(base) ? base : themes[0];
  const leafOf = (name, value) => {
    const alias = /^var\(\s*(--[\w-]+)\s*(?:,[^)]*)?\)$/.exec(value);
    return { path: pathFromCss(name, prefix), css: name, value: alias ? `{${pathFromCss(alias[1], prefix)}}` : value, type: null };
  };
  const names = Object.keys(live).filter((n) => !skip.has(n) && !n.startsWith('--fs-'));
  const files = [{ name: 'app CSS', kind: 'code', leaves: names.map((n) => leafOf(n, live[n][baseTheme] ?? Object.values(live[n])[0])) }];
  for (const theme of themes) files.push({ name: 'app CSS', kind: 'code', mode: theme, leaves: names.filter((n) => live[n][theme] != null).map((n) => leafOf(n, live[n][theme])) });
  return files;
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
  const tokenByName = new Map([...model.tokens.values()].map((t) => [t.css || cssName(t.path, prefix), t]));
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

// ---------- the Tokens page: sections and groups (pure, tested) ----------

export const TOKEN_SECTIONS = [
  ['color', 'Colours'], ['type', 'Typography'], ['spacing', 'Spacing & sizes'], ['radius', 'Radius'],
  ['border', 'Borders'], ['shadow', 'Shadows'], ['motion', 'Motion'], ['other', 'Other'],
];

/** Which section of the Tokens page a token belongs in. */
export function tokenSection(t) {
  const p = t.path.toLowerCase(), type = t.type, v = typeof t.value === 'string' ? t.value : '';
  if (type === 'color' || (!type && parseColor(v))) return 'color';
  if (['typography', 'fontFamily', 'fontWeight'].includes(type) || /(^|\.)(font|fonts|text|type|typography|leading|line-?height|letter-?spacing|tracking|font-?size)(\.|$)/.test(p)) return 'type';
  if (type === 'shadow' || /(^|\.)(shadow|shadows|elevation)(\.|$)/.test(p)) return 'shadow';
  if (/(^|\.)(radius|radii|rounded|corner|corners)(\.|$)/.test(p)) return 'radius';
  if (type === 'border' || type === 'strokeStyle' || /(^|\.)(border|stroke)(\.|$)/.test(p)) return 'border';
  if (['duration', 'cubicBezier', 'transition'].includes(type) || /(^|\.)(duration|easing|ease|motion|animation|transition)(\.|$)/.test(p)) return 'motion';
  if (type === 'dimension' || /^-?\d*\.?\d+(px|rem|em|%)?$/.test(v.trim()) && /(^|\.)(space|spacing|gap|gutter|inset|padding|margin|size|sizing|width|height)(\.|$)/.test(p)) return 'spacing';
  return 'other';
}

/**
 * Group a section's tokens for display, in file order: { key, title, tokens, ramp }. Siblings under one parent with at
 * least three numeric last segments (50, 100 … 900; 1 … 12) form a ramp, sorted by number.
 */
export function groupTokens(tokens) {
  const groups = new Map();
  for (const t of tokens) {
    const parts = t.path.split('.');
    const parent = parts.length > 1 ? parts.slice(0, -1).join('.') : '';
    if (!groups.has(parent)) groups.set(parent, []);
    groups.get(parent).push(t);
  }
  return [...groups].map(([key, list]) => {
    const numeric = list.filter((t) => /^\d+(\.\d+)?$/.test(t.path.split('.').at(-1)));
    const ramp = numeric.length >= 3 && numeric.length >= list.length * 0.6;
    const sorted = ramp ? [...list].sort((a, b) => parseFloat(a.path.split('.').at(-1)) - parseFloat(b.path.split('.').at(-1))) : list;
    const title = key ? key.split('.').slice(-1)[0].replace(/[-_]/g, ' ').replace(/^\w/, (c) => c.toUpperCase()) : 'General';
    return { key, title, tokens: sorted, ramp };
  });
}

/** A CSS length from a token value, in px for drawing (rem/em at 16px), or null. */
export function lengthPx(v) {
  const m = /^(-?\d*\.?\d+)(px|rem|em)?$/.exec(String(v ?? '').trim());
  if (!m) return null;
  return parseFloat(m[1]) * (m[2] === 'rem' || m[2] === 'em' ? 16 : 1);
}

/** A shadow token value (DTCG object, a list of them, or a CSS string) → CSS box-shadow. */
export function shadowCss(v) {
  if (typeof v === 'string') return v;
  const one = (s) => (s && typeof s === 'object' ? `${s.inset === true || s.inset === 'true' ? 'inset ' : ''}${s.offsetX ?? s.x ?? 0} ${s.offsetY ?? s.y ?? 0} ${s.blur ?? 0} ${s.spread ?? 0} ${s.color ?? 'rgba(0,0,0,.2)'}` : '');
  return Array.isArray(v) ? v.map(one).join(', ') : one(v);
}

/** A typography value (composite object) → CSS properties for a specimen. */
export function typographyCss(v) {
  if (!v || typeof v !== 'object') return {};
  const pick = (...keys) => keys.map((k) => v[k]).find((x) => x != null);
  return {
    fontFamily: pick('fontFamily', 'fontFamilies'), fontSize: pick('fontSize', 'fontSizes'), fontWeight: pick('fontWeight', 'fontWeights'),
    lineHeight: pick('lineHeight', 'lineHeights'), letterSpacing: pick('letterSpacing'), textTransform: pick('textCase', 'textTransform'),
  };
}

/** WCAG contrast ratio between two colours (for a colour's "on" text hint), or null. */
export function contrast(a, b) {
  const ca = parseColor(a), cb = parseColor(b);
  if (!ca || !cb) return null;
  const lum = ([r, g, bl]) => [r, g, bl].map((c) => { c /= 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; })
    .reduce((s, c, i) => s + c * [0.2126, 0.7152, 0.0722][i], 0);
  const [x, y] = [lum(ca), lum(cb)].sort((p, q) => q - p);
  return +((x + 0.05) / (y + 0.05)).toFixed(2);
}

// ---------- suggested token changes (create, edit, rename, delete → one agent task) ----------
//
// An edit: { path, op: 'create'|'update'|'delete', to?: { path?, type?, value?, modes?, description? }, from?: {…}, file?, task?, by?, at? }
// One edit per token path (the latest suggestion wins). to.path ≠ path is a rename. Nothing here writes token files: the
// edits are a preview on the Tokens page until an agent makes them in the source.

export const TOKEN_PATH = /^[A-Za-z0-9_$-]+(\.[A-Za-z0-9_$-]+)*$/;

/** Problems with an edit before it is saved: a bad or taken name, a missing value, a colour that isn't one. */
export function checkTokenEdit(edit, tokens) {
  const errs = [];
  const to = edit.to || {};
  const target = to.path ?? edit.path;
  if (edit.op !== 'delete') {
    if (!TOKEN_PATH.test(target || '')) errs.push('Use a dotted name like color.brand.primary (letters, numbers, - and _).');
    const taken = tokens.some((t) => t.path === target && (edit.op === 'create' || t.path !== edit.path));
    if (taken) errs.push(`${target} already exists.`);
    const values = [to.value, ...Object.values(to.modes || {})].filter((v) => v != null && v !== '');
    if (edit.op === 'create' && !values.length) errs.push('Give it a value.');
    const type = to.type ?? tokens.find((t) => t.path === edit.path)?.type;
    if (type === 'color') for (const v of values) if (typeof v === 'string' && !/^\{.+\}$/.test(v) && !parseColor(v) && !/^(oklch|oklab|lab|lch|color|hwb|color-mix)\(/i.test(v.trim()) && !/^(transparent|currentcolor|inherit)$/i.test(v.trim())) errs.push(`${v} isn’t a colour (use #hex, rgb(), hsl(), oklch() or an alias like {color.base.blue}).`);
  }
  return [...new Set(errs)];
}

/** Add or replace a suggestion. A create then deleted disappears; an update back to the original disappears. */
export function upsertTokenEdit(edits, edit) {
  const rest = edits.filter((e) => e.path !== edit.path);
  const prior = edits.find((e) => e.path === edit.path);
  if (edit.op === 'delete' && prior?.op === 'create') return rest;
  const merged = prior && prior.op === 'create' && edit.op === 'update' ? { ...prior, to: { ...prior.to, ...edit.to } } : edit;
  if (merged.op === 'update') {
    const f = merged.from || {}, t = merged.to || {};
    const same = (t.path == null || t.path === merged.path) && (t.value == null || t.value === f.value) && (t.type == null || t.type === f.type) &&
      (t.description == null || t.description === (f.description || '')) &&
      Object.entries(t.modes || {}).every(([m, v]) => v == null || v === f.modes?.[m]);
    if (same) return rest;
  }
  return [...rest, merged];
}

/**
 * The token list with suggestions applied, for display: each token gets `edit` ('create'|'update'|'delete'|'rename'),
 * `was` (its values before) and the suggested values; created tokens are added. Tokens stay in their order; new ones go last.
 */
export function applyTokenEdits(tokens, edits) {
  const byPath = new Map(edits.map((e) => [e.path, e]));
  const out = tokens.map((t) => {
    const e = byPath.get(t.path);
    if (!e || e.op === 'create') return t;
    const was = { path: t.path, value: t.value, modes: t.modes, description: t.description, type: t.type };
    if (e.op === 'delete') return { ...t, edit: 'delete', was, pending: e };
    const to = e.to || {};
    const renamed = to.path && to.path !== t.path;
    return {
      ...t, ...(renamed && { path: to.path }), ...(to.type && { type: to.type }),
      ...(to.value != null && { value: to.value }), modes: { ...t.modes, ...(to.modes || {}) },
      ...(to.description != null && { description: to.description }),
      edit: renamed && to.value == null && !to.modes && to.description == null ? 'rename' : 'update', was, pending: e,
    };
  });
  for (const e of edits) {
    if (e.op !== 'create' || tokens.some((t) => t.path === e.path)) continue;
    const to = e.to || {};
    out.push({ path: to.path || e.path, type: to.type || inferType(e.path, to.value), value: to.value ?? Object.values(to.modes || {})[0] ?? null,
      modes: to.modes || {}, ...(to.description && { description: to.description }), source: [], origin: 'suggested', edit: 'create', pending: e });
  }
  return out;
}

/** One line per suggestion, for the agent's task (and the tray). */
export function describeTokenEdit(e) {
  const v = (x) => (x && typeof x === 'object' ? JSON.stringify(x) : String(x));
  const to = e.to || {}, from = e.from || {};
  const where = e.file ? ` in ${e.file}` : e.css ? ` (CSS ${e.css})` : '';
  if (e.op === 'create') {
    const modes = Object.entries(to.modes || {}).filter(([, x]) => x != null);
    const vals = modes.length ? modes.map(([m, x]) => `${m} ${v(x)}`).join(', ') : v(to.value);
    return `Add ${to.path || e.path}${to.type ? ` (${to.type})` : ''} = ${vals}${to.description ? ` — “${to.description}”` : ''}`;
  }
  if (e.op === 'delete') return `Remove ${e.path}${where}${e.usedOn?.length ? ` (used on ${e.usedOn.length} screen${e.usedOn.length === 1 ? '' : 's'}: replace those uses)` : ''}`;
  const parts = [];
  if (to.path && to.path !== e.path) parts.push(`rename to ${to.path} and update every reference ({${e.path}} aliases${e.css ? `, var(${e.css})` : ''})`);
  if (to.type && to.type !== from.type) parts.push(`type ${from.type || '—'} → ${to.type}`);
  if (to.value != null && to.value !== from.value) parts.push(`value ${v(from.value)} → ${v(to.value)}`);
  for (const [m, x] of Object.entries(to.modes || {})) if (x != null && x !== from.modes?.[m]) parts.push(`${m} ${v(from.modes?.[m])} → ${v(x)}`);
  if (to.description != null && to.description !== (from.description || '')) parts.push(`description “${to.description}”`);
  return `Change ${e.path}${where}: ${parts.join('; ')}`;
}

/** The text of the agent task for a batch of suggestions. */
export function tokenTaskText(edits, note = '') {
  const n = edits.length;
  return [
    note.trim() || `Make ${n === 1 ? 'this token change' : `these ${n} token changes`} I suggested on the Tokens page.`,
    '',
    ...edits.map((e, i) => `${i + 1}. ${describeTokenEdit(e)}`),
    '',
    'Edit the token source files in their own format (DTCG, Tokens Studio, Style Dictionary, CSS…), keeping aliases as aliases. For a token that only exists in the app\'s CSS, change the CSS custom property. For a rename, update every alias and var() that uses the old name. Run flowstage tokens --live and flowstage check, then mark the task done.',
  ].join('\n');
}
