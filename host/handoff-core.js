// Developer handoff (#33): redline measurements between two layers, and CSS for a layer with its tokens.
// Pure: rects in, line segments out; a Design-mode snapshot in, CSS text out.

const r1 = (n) => Math.round(n * 10) / 10;
const right = (r) => r.x + r.w, bottom = (r) => r.y + r.h;
const contains = (o, i) => i.x >= o.x - 0.5 && i.y >= o.y - 0.5 && right(i) <= right(o) + 0.5 && bottom(i) <= bottom(o) + 0.5;

/**
 * Figma-style redlines from the selected rect `a` to the hovered rect `b`.
 * Returns [{ x1, y1, x2, y2, d, axis: 'x'|'y' }] in the same coordinates; zero distances are left out.
 * - one inside the other: the four gaps between their edges;
 * - apart: the horizontal and/or vertical gap between the nearest edges;
 * - overlapping: how far the left edges and the top edges are apart.
 */
export function measure(a, b) {
  if (!a || !b) return [];
  const out = [];
  const seg = (x1, y1, x2, y2, axis) => {
    const d = r1(axis === 'x' ? Math.abs(x2 - x1) : Math.abs(y2 - y1));
    if (d > 0) out.push({ x1: r1(x1), y1: r1(y1), x2: r1(x2), y2: r1(y2), d, axis });
  };
  const inner = contains(b, a) ? a : contains(a, b) ? b : null;
  if (inner) {
    const outer = inner === a ? b : a;
    const cy = inner.y + inner.h / 2, cx = inner.x + inner.w / 2;
    seg(outer.x, cy, inner.x, cy, 'x');
    seg(right(inner), cy, right(outer), cy, 'x');
    seg(cx, outer.y, cx, inner.y, 'y');
    seg(cx, bottom(inner), cx, bottom(outer), 'y');
    return out;
  }
  const apartX = right(a) <= b.x || right(b) <= a.x;
  const apartY = bottom(a) <= b.y || bottom(b) <= a.y;
  if (apartX || apartY) {
    if (apartX) {
      const [l, r] = right(a) <= b.x ? [a, b] : [b, a];
      const top = Math.max(a.y, b.y), bot = Math.min(bottom(a), bottom(b));
      const y = top < bot ? (top + bot) / 2 : a.y + a.h / 2;
      seg(right(l), y, r.x, y, 'x');
    }
    if (apartY) {
      const [t, u] = bottom(a) <= b.y ? [a, b] : [b, a];
      const lft = Math.max(a.x, b.x), rgt = Math.min(right(a), right(b));
      const x = lft < rgt ? (lft + rgt) / 2 : a.x + a.w / 2;
      seg(x, bottom(t), x, u.y, 'y');
    }
    return out;
  }
  // Overlapping, neither inside the other.
  const y = Math.max(a.y, b.y) + 4, x = Math.max(a.x, b.x) + 4;
  seg(Math.min(a.x, b.x), y, Math.max(a.x, b.x), y, 'x');
  seg(x, Math.min(a.y, b.y), x, Math.max(a.y, b.y), 'y');
  return out;
}

/** "16" or "12.5", plus the spacing token when one matches exactly: "16 · space.md". */
export function measureLabel(d, spacingToken) {
  const n = Number.isInteger(d) ? String(d) : d.toFixed(1);
  return spacingToken ? `${n} · ${spacingToken}` : n;
}

// Values a property has when nobody set it: left out of the copied CSS.
const DEFAULTS = {
  opacity: ['1'], 'flex-grow': ['0'], 'flex-shrink': ['1'], 'flex-basis': ['auto'], 'align-self': ['auto'],
  overflow: ['visible'], 'background-image': ['none'], 'letter-spacing': ['normal', '0px'], 'text-transform': ['none'],
  'text-align': ['start', 'left'], 'box-shadow': ['none'], '--glass': ['none', ''], 'border-radius': ['0px'], 'flex-wrap': ['nowrap'],
  'background-color': ['rgba(0, 0, 0, 0)', 'transparent'], gap: ['normal', '0px'], display: ['block', 'inline'],
  'align-items': ['normal', 'stretch'], 'justify-content': ['normal', 'flex-start'], 'flex-direction': ['row'],
};
const FLEX_ONLY = ['flex-direction', 'flex-wrap', 'gap', 'align-items', 'justify-content'];
const ITEM_ONLY = ['flex-grow', 'flex-shrink', 'flex-basis', 'align-self'];
const ORDER = ['display', 'flex-direction', 'flex-wrap', 'align-items', 'justify-content', 'gap', 'flex-grow', 'flex-shrink', 'flex-basis', 'align-self',
  'width', 'height', 'padding', 'overflow', 'background-color', 'background-image', 'border', 'border-radius', 'box-shadow', '--glass', 'opacity',
  'color', 'font-family', 'font-size', 'font-weight', 'line-height', 'letter-spacing', 'text-align', 'text-transform'];

function sides(t, r, b, l) {
  if (t === r && r === b && b === l) return t;
  if (t === b && r === l) return `${t} ${r}`;
  if (r === l) return `${t} ${r} ${b}`;
  return `${t} ${r} ${b} ${l}`;
}

/**
 * CSS for a Design-mode snapshot ({ styles, declared, tokens, parent, name, target }).
 * Token-backed values are written as var(--name) with the resolved value in a comment, so a developer copies
 * the intent, not a hex code. `sizes`: 'fixed' writes width/height in px, anything else leaves them out.
 */
export function cssFor(snap, { sizes = 'fixed', selector } = {}) {
  const st = snap?.styles || {}, tok = snap?.tokens || {};
  const flex = /flex|grid/.test(st.display || ''), inFlex = /flex|grid/.test(snap?.parent?.display || '');
  const decl = new Map();
  const put = (p, v, viaToken) => {
    if (v == null || v === '') return;
    if (!viaToken && DEFAULTS[p]?.includes(String(v).trim())) return;
    decl.set(p, viaToken ? `var(${viaToken}) /* ${v} */` : v);
  };
  for (const [p, v] of Object.entries(st)) {
    if (/^padding-|^border-|^width$|^height$/.test(p) && p !== 'border-radius') continue;
    if (FLEX_ONLY.includes(p) && !flex) continue;
    if (ITEM_ONLY.includes(p) && !inFlex) continue;
    put(p, v, tok[p]);
  }
  const pad = ['top', 'right', 'bottom', 'left'].map((s) => st[`padding-${s}`] || '0px');
  if (pad.some((v) => v !== '0px')) put('padding', sides(...pad), tok['padding-top'] && ['right', 'bottom', 'left'].every((s) => tok[`padding-${s}`] === tok['padding-top']) ? tok['padding-top'] : null);
  const bw = st['border-width'];
  if (bw && !/^0(px)?( 0(px)?)*$/.test(bw) && st['border-style'] && st['border-style'] !== 'none') {
    const color = tok['border-color'] ? `var(${tok['border-color']})` : st['border-color'];
    decl.set('border', `${bw} ${st['border-style']} ${color}${tok['border-color'] ? ` /* ${st['border-color']} */` : ''}`);
  }
  // Sizes: what the code declared (a token, %, px), else the measured box as a comment, never a fake fixed size.
  const declared = snap?.declared || {};
  let measured = null;
  if (sizes === 'fixed') {
    for (const p of ['width', 'height']) {
      const d = declared[p];
      if (d && d !== 'auto') decl.set(p, tok[p] ? `var(${tok[p]})` : d);
    }
    const w = parseFloat(st.width), hgt = parseFloat(st.height);
    if (!declared.width && !declared.height && Number.isFinite(w) && Number.isFinite(hgt)) measured = `${Math.round(w)} × ${Math.round(hgt)}`;
  }
  const keys = [...decl.keys()].sort((x, y) => (ORDER.indexOf(x) + 1 || 99) - (ORDER.indexOf(y) + 1 || 99));
  const body = [...(measured ? [`  /* ${measured} on this screen */`] : []), ...keys.map((k) => `  ${k}: ${decl.get(k)};`)].join('\n');
  const slug = String(snap?.name || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40);
  const sel = selector || (snap?.target ? `[data-fs="${snap.target}"]` : slug ? '.' + slug : '.layer');
  return `${sel} {\n${body}\n}\n`;
}
