// The CLI and the Design inspector use the same property-aware matcher.
import { displayValue, lengthPx, parseColor, shadowCss, tokenSection } from './tokens-core.js';

const LENGTH = /^[+-]?(?:\d*\.\d+|\d+)(px|rem)$/i;
const ZERO = /^[+-]?0(?:\.0+)?$/;
const COLOR_FUNCTION = /^(?:rgb|hsl)a?\(/i;

// Split a CSS value at top-level whitespace, commas and slashes, leaving whole functions intact.
function cssParts(value) {
  const parts = [];
  let depth = 0, start = 0;
  // A plain scan also handles nested functions of arbitrary depth, such as var() inside calc().
  for (const m of value.matchAll(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|[()\s,/]/g)) {
    const ch = m[0];
    if (ch === '(') depth++;
    else if (ch === ')') depth--;
    else if (!depth && ch.length === 1 && /^[\s,/]$/.test(ch)) {
      if (m.index > start) parts.push({ value: value.slice(start, m.index), offset: start });
      start = m.index + 1;
    }
  }
  if (start < value.length) parts.push({ value: value.slice(start), offset: start });
  return depth === 0 ? parts : [];
}

function propertyKind(prop) {
  if (/^(?:box|text)-shadow$/.test(prop)) return prop;
  if (prop === 'font-size' || prop === 'font') return 'font-size';
  if (/^border(?:-[a-z]+){0,2}-radius$/.test(prop)) return 'radius';
  if (/^(?:(?:padding|margin|inset)(?:-[a-z]+){0,2}|(?:row-|column-)?gap|(?:min-|max-)?(?:width|height|inline-size|block-size)|top|right|bottom|left)$/.test(prop)) return 'spacing';
  if (/^(?:.*-color|color|background(?:-image)?|fill|stroke|caret|(?:border|outline)(?:-(?:top|left|right|bottom|block|inline)(?:-start|-end)?)?|text-decoration|column-rule)$/.test(prop)) return 'color';
  return null;
}

function length(value, token = false) {
  const text = String(value).trim().toLowerCase().replace(/^\+/, '');
  return LENGTH.test(text) || ZERO.test(text) || (token && /^[+-]?(?:\d*\.\d+|\d+)$/.test(text)) ? lengthPx(text) : null;
}

function color(value) {
  const channels = parseColor(value);
  return channels?.every(Number.isFinite) ? channels : null;
}

function colorMatch(a, b) {
  if (!a || !b) return null;
  const diffs = a.map((n, i) => Math.abs(n - b[i]));
  if (diffs.slice(0, 3).every((d) => d === 0) && diffs[3] <= 0.0005) return 'exact';
  return diffs.slice(0, 3).every((d) => d <= 2) && diffs[3] <= 0.01 ? 'near' : null;
}

function shadow(value, kind, token) {
  // Commas between layers only. Each layer can put the color before or after the lengths.
  const layers = String(value).toLowerCase().split(/,(?![^()]*\))/);
  const parsed = [];
  for (const layer of layers) {
    const sizes = [];
    let rgba = null, named = null, inset = false;
    for (const { value: part } of cssParts(layer)) {
      const px = length(part, token);
      if (px != null) sizes.push(px);
      else if (part === 'inset' && !inset && kind === 'box-shadow') inset = true;
      else if (!rgba && !named) {
        rgba = color(part);
        if (!rgba && /^[a-z]+$/.test(part)) named = part;
        if (!rgba && !named) return null;
      } else return null;
    }
    const count = kind === 'box-shadow' ? 4 : 3;
    if (sizes.length < 2 || sizes.length > count) return null;
    while (sizes.length < count) sizes.push(0);
    parsed.push({ sizes, rgba, named: named || 'currentcolor', inset });
  }
  return parsed;
}

function shadowMatch(a, b) {
  if (!a || !b || a.length !== b.length) return null;
  let result = 'exact';
  for (const [i, x] of a.entries()) {
    const y = b[i];
    if (x.inset !== y.inset || x.sizes.some((v, j) => Math.abs(v - y.sizes[j]) > 1e-6)) return null;
    const match = x.rgba || y.rgba ? colorMatch(x.rgba, y.rgba) : x.named === y.named && 'exact';
    if (!match) return null;
    if (match === 'near') result = match;
  }
  return result;
}

function role(token) {
  if (token.type === 'typography') return 'font-size';
  if (token.type === 'shadow') return 'shadow';
  const section = tokenSection(token);
  if (token.type === 'dimension' && section === 'type' && !/line[-._]?height|leading|letter[-._]?spacing|tracking/i.test(token.path)) return 'font-size';
  return section;
}

// What a colour is for, from the property: text, background, border or icon.
function colorJob(prop) {
  if (/^(?:color|caret-color|text-decoration(?:-color)?|-webkit-text-fill-color|text-emphasis-color)$/.test(prop)) return 'text';
  if (/^background/.test(prop)) return 'bg';
  if (/^(?:border|outline|column-rule)/.test(prop)) return 'border';
  if (prop === 'fill' || prop === 'stroke') return 'icon';
  return null;
}
const JOB_WORDS = {
  text: ['text', 'fg', 'foreground', 'ink', 'on', 'content', 'label', 'heading', 'body', 'copy', 'link', 'title', 'caption'],
  bg: ['bg', 'background', 'surface', 'card', 'canvas', 'page', 'panel', 'backdrop', 'overlay', 'base', 'sheet', 'container', 'paper', 'layer', 'well'],
  border: ['border', 'stroke', 'outline', 'divider', 'separator', 'rule', 'ring', 'line', 'hairline', 'edge'],
  icon: ['icon', 'fill', 'stroke', 'glyph', 'symbol'],
};
/** +1 when the token's name says it is for this job, -1 when it only names another job, 0 when it says neither. */
function jobFit(job, path) {
  const words = new Set(String(path).toLowerCase().split(/[^a-z0-9]+/).filter(Boolean));
  const says = (j) => JOB_WORDS[j].some((w) => words.has(w));
  if (says(job)) return 1;
  return Object.keys(JOB_WORDS).some((j) => j !== job && says(j)) ? -1 : 0;
}

function normalized(value, kind, token = false) {
  if (kind === 'color') return color(value);
  if (kind.endsWith('-shadow')) return shadow(value, kind, token);
  return length(value, token);
}

/** Compile one brand's model. The source scan accepts every theme; the inspector supplies the active theme. */
export function createTokenMatcher(tokens, { mode } = {}) {
  const index = new Map();
  for (const token of tokens) {
    const kind = role(token);
    const kinds = kind === 'shadow' ? ['box-shadow', 'text-shadow'] : [kind];
    const values = mode ? [token.modes?.[mode] ?? token.value] : [token.value, ...Object.values(token.modes || {})];
    for (const k of kinds) {
      if (!['color', 'spacing', 'radius', 'font-size', 'box-shadow', 'text-shadow'].includes(k)) continue;
      const candidates = values.map((v) => {
        const raw = token.type === 'typography' ? v?.fontSize : v;
        const css = displayValue(raw, token.type === 'typography' ? 'dimension' : token.type);
        return normalized(k.endsWith('-shadow') ? shadowCss(css) : css, k, true);
      }).filter((v) => v != null);
      if (!candidates.length) continue;
      if (!index.has(k)) index.set(k, []);
      index.get(k).push({ path: token.path, values: candidates });
    }
  }
  return (property, value) => {
    const kind = propertyKind(property);
    if (!index.has(kind)) return null;
    const input = normalized(value, kind);
    if (input == null) return null;
    const compare = kind === 'color' ? colorMatch : kind.endsWith('-shadow') ? shadowMatch
      : (a, b) => Math.abs(a - b) <= 1e-6 ? 'exact' : null;
    const matches = [];
    for (const token of index.get(kind)) {
      const levels = token.values.map((v) => compare(input, v));
      const confidence = levels.includes('exact') ? 'exact' : levels.includes('near') ? 'near' : null;
      if (confidence) matches.push({ path: token.path, confidence });
    }
    // A colour token named for another job (a background token for text) only counts when nothing named for this job matches.
    const job = kind === 'color' ? colorJob(property) : null;
    for (const m of matches) m.fit = job ? jobFit(job, m.path) : 0;
    const kept = matches.some((m) => m.fit > 0) ? matches.filter((m) => m.fit >= 0) : matches;
    kept.sort((a, b) => Number(a.confidence === 'near') - Number(b.confidence === 'near') || b.fit - a.fit || a.path.localeCompare(b.path));
    if (!kept.length) return null;
    const out = { confidence: kept.length > 1 ? 'ambiguous' : kept[0].confidence, tokens: kept.map((m) => m.path) };
    if (kept.every((m) => m.fit < 0)) out.otherUse = true;
    return out;
  };
}

function literalParts(prop, value) {
  const kind = propertyKind(prop);
  if (!kind || !value) return [];
  if (kind.endsWith('-shadow')) return [{ value, offset: 0 }];
  const parts = cssParts(value);
  if (kind !== 'color') {
    const lengths = parts.filter((p) => LENGTH.test(p.value));
    return prop === 'font' ? lengths.slice(0, 1) : lengths;
  }
  return parts.flatMap((part) => {
    const gradient = /^(?:repeating-)?(?:linear|radial|conic)-gradient\(/i.exec(part.value);
    if (!gradient) return [part];
    return cssParts(part.value.slice(gradient[0].length, -1))
      .map((p) => ({ value: p.value, offset: part.offset + gradient[0].length + p.offset }));
  }).filter((p) => p.value.startsWith('#') || COLOR_FUNCTION.test(p.value));
}

/** A shorthand has several literals. Only show a hint for the one that matches the displayed property. */
export function matchTokenRow(match, prop, displayed, declared) {
  if (!declared || /\bvar\(/i.test(declared)) return null;
  const direct = match(prop, declared);
  if (direct) return direct;
  const computed = match(prop, displayed);
  if (!computed) return null;
  for (const part of literalParts(prop, declared)) {
    const candidate = match(prop, part.value);
    if (candidate?.tokens.some((t) => computed.tokens.includes(t))) return computed;
  }
  return null;
}

// Preserve offsets when hiding comments and dynamic values so findings point to the original file.
const blank = (s) => s.replace(/[^\r\n]/g, ' ');
const IGNORE = /\bflowstage-lint-ignore\b/;
const CSS_LEX = /\/\*[\s\S]*?(?:\*\/|$)|url\(\s*(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|(?:\\.|[^)])*)\)|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\/\/[^\r\n]*|[{}();\[\]]/gi;

function scanCss(source, offset, emit, ignore, { scss = false, bare = false } = {}) {
  let start = 0, depth = 0, blocks = bare ? 1 : 0;
  const comments = [];
  const declaration = (end) => {
    if (!blocks) return;
    let text = source.slice(start, end);
    for (const { index, 0: comment } of comments) {
      const at = index - start;
      text = text.slice(0, at) + blank(comment) + text.slice(at + comment.length);
    }
    const head = /^\s*([a-z][\w-]*)\s*:\s*/i.exec(text);
    if (!head || text.includes('\0')) return;
    const value = text.slice(head[0].length).replace(/\s*!important\s*$/i, '').trimEnd();
    emit(head[1].toLowerCase(), value, offset + start + head[0].length, offset + start + text.indexOf(head[1]));
  };
  for (const token of source.matchAll(CSS_LEX)) {
    const ch = token[0];
    if (ch.startsWith('/*') || (ch.startsWith('//') && !depth && (scss || /^\/\/\s*flowstage-lint-ignore\b/.test(ch)))) {
      if (IGNORE.test(ch)) ignore(offset + token.index);
      comments.push(token);
      continue;
    }
    if (ch === '(' || ch === '[') depth++;
    else if (ch === ')' || ch === ']') depth = Math.max(0, depth - 1);
    if (depth || !'{};'.includes(ch) || ch.length !== 1) continue;
    if (ch !== '{') declaration(token.index);
    if (ch === '{') blocks++;
    if (ch === '}') blocks--;
    start = token.index + 1;
    comments.length = 0;
  }
  if (bare) declaration(source.length);
}

const JS_NUMBER = /^[+-]?(?:\d*\.\d+|\d+)$/;
const JS_LEX = /\/\*[\s\S]*?(?:\*\/|$)|\/\/[^\r\n]*|"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'|`|[+-]?(?:\d*\.\d+|\d+)(?![\w$])|[\w$-]+|[^\s]/g;
const TEMPLATE_PART = /\\[\s\S]|\x24\{|\x60/g;
const STYLE_TAG = /(?:\b(?:css|keyframes|createGlobalStyle|css\.global)|\bstyled(?:\.[\w$]+|\([^;`]*\))(?:\.[\w$]+\([^;`]*\))*)(?:<[^;`]*>)?\s*$/;

function scanJs(source, emit, ignore) {
  const lexer = new RegExp(JS_LEX);
  const template = new RegExp(TEMPLATE_PART);
  function readTemplate(start) {
    let cooked = '', pos = start;
    template.lastIndex = start;
    for (let m; (m = template.exec(source));) {
      if (m[0][0] === '\\') continue;
      cooked += source.slice(pos, m.index);
      if (m[0] === '`') return { cooked, end: template.lastIndex };
      lexer.lastIndex = template.lastIndex;
      readCode(true);
      pos = lexer.lastIndex || source.length;
      const masked = '\0' + blank(source.slice(m.index + 1, pos));
      cooked += masked;
      template.lastIndex = pos;
    }
    return { cooked: cooked + source.slice(pos), end: source.length };
  }
  function readCode(interpolation = false) {
    const recent = [];
    let braces = 0;
    for (let m; (m = lexer.exec(source));) {
      const s = m[0];
      if (s.startsWith('//') || s.startsWith('/*')) {
        if (IGNORE.test(s)) ignore(m.index);
        continue;
      }
      if (s === '{') braces++;
      if (s === '}') {
        if (!braces && interpolation) return;
        braces = Math.max(0, braces - 1);
      }
      let literal = null, valueStart = m.index + 1;
      const numeric = JS_NUMBER.test(s);
      if (s === '`') {
        const css = STYLE_TAG.test(source.slice(Math.max(0, m.index - 500), m.index));
        const { cooked, end } = readTemplate(lexer.lastIndex);
        if (css) scanCss(cooked, m.index + 1, emit, ignore, { bare: true, scss: true });
        else if (!cooked.includes('\0')) literal = cooked;
        lexer.lastIndex = end;
      } else if (s[0] === '"' || s[0] === "'") literal = s.slice(1, -1);
      else if (numeric) { literal = s; valueStart = m.index; }
      const [before, key, colon] = recent;
      if (literal != null && ['{', ','].includes(before?.[0]) && colon?.[0] === ':') {
        const prop = key[0].replace(/^['"]|['"]$/g, '').replace(/[A-Z]/g, (c) => '-' + c.toLowerCase());
        // Require a complete static value, not the first string in a concatenation.
        if (/^\s*(?:(?:\/\*[\s\S]*?\*\/|\/\/[^\r\n]*)\s*)*[,}]/.test(source.slice(lexer.lastIndex))) {
          const value = literal.trim();
          if (!value.includes('\\')) emit(prop, value, valueStart + literal.indexOf(value), key.index, numeric);
        }
      }
      recent.push(m);
      if (recent.length > 3) recent.shift();
    }
  }
  readCode();
}

/** Scan one source file. Findings use 1-based lines and the original spelling of each literal. */
export function lintSource(file, source, match) {
  const starts = [0];
  for (const m of source.matchAll(/\r\n?|\n/g)) starts.push(m.index + m[0].length);
  const lineAt = (offset) => {
    let lo = 0, hi = starts.length;
    while (hi - lo > 1) {
      const mid = (lo + hi) >>> 1;
      if (starts[mid] <= offset) lo = mid;
      else hi = mid;
    }
    return lo + 1;
  };
  const ignored = new Set(), found = [];
  const ignore = (offset) => ignored.add(lineAt(offset));
  const emit = (prop, value, offset, declaration, implicitPx = false) => {
    const parts = literalParts(prop, implicitPx ? value + 'px' : value);
    for (const part of parts) {
      const hit = match(prop, part.value);
      if (!hit) continue;
      const at = offset + part.offset;
      const end = at + part.value.length - (implicitPx ? 2 : 0);
      const line = lineAt(at), startLine = lineAt(declaration), endLine = lineAt(end - 1);
      found.push({ at, startLine, endLine, finding: { file, line, property: prop, value: source.slice(at, end), ...hit } });
    }
  };
  if (/\.(vue|svelte)$/i.test(file)) {
    for (const m of source.matchAll(/<!--[\s\S]*?(?:-->|$)|<script\b[^>]*>[\s\S]*?<\/script\s*>|<style\b([^>]*)>([\s\S]*?)<\/style\s*>/gi)) {
      if (m[2] != null) scanCss(m[2], m.index + m[0].indexOf('>') + 1, emit, ignore, { scss: /\blang\s*=\s*['"]?scss\b/i.test(m[1]) });
    }
  } else if (/\.[jt]sx?$/i.test(file)) scanJs(source, emit, ignore);
  else scanCss(source, 0, emit, ignore, { scss: /\.scss$/i.test(file) });
  return found.sort((a, b) => a.at - b.at).filter(({ startLine, endLine }) => {
    for (let line = startLine; line <= endLine; line++) if (ignored.has(line)) return false;
    return true;
  }).map(({ finding }) => finding);
}
