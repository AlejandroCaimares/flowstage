// State grid: one screen across the values of one or two tweaks. Shared by the host (browser) and the CLI (check). No DOM.
//
// Route: #/grid?screen=<id>&x=<key>&y=<key>[&xv=a,b,c][&yv=a,b]
// An axis is a tweak key, or "theme" (the host's themes, unless a tweak is itself keyed "theme").
// Values per axis: toggle → off, on · segmented / select → its options · range → min, default, max ·
// number / text / color → only with explicit values (xv / yv). A button is never an axis.
// Saved grids live in flowstage.json: "grids": [{ "screen": "cart", "x": "soldOut", "y": "theme", "xv"?: […], "title"?: "…" }]

/** Chrome keeps about 16 WebGL contexts; live frames past ~24 also get slow. More than this and the grid asks to narrow it. */
export const MAX_CELLS = 24;

export const optValue = (o) => (o && typeof o === 'object' ? o.value : o);
const optLabel = (o) => (o && typeof o === 'object' ? o.label ?? String(o.value) : String(o));

/** "theme" is the host theme unless the manifest has a tweak with that key. */
export const isThemeAxis = (m, key) => key === 'theme' && !(m.tweaks || []).some((t) => t.key === 'theme');

/** The keys that can be an axis without explicit values, and those that can with them. For the axis pickers. */
export function axisChoices(m) {
  const out = [];
  if ((m.themes || []).length > 1 && !(m.tweaks || []).some((t) => t.key === 'theme')) out.push({ key: 'theme', label: 'Theme', needsValues: false });
  for (const t of m.tweaks || []) {
    if (!t.key || t.type === 'button') continue;
    out.push({ key: t.key, label: t.label || t.key, needsValues: ['number', 'text', 'color'].includes(t.type) });
  }
  return out;
}

/** A typed-in value read the way the tweak stores it ("true" → true for a toggle, "3" → 3 for a number). */
function coerce(t, raw) {
  const s = String(raw).trim();
  if (t && t.type === 'toggle') return /^(true|on|1|yes)$/i.test(s);
  if (t && (t.type === 'number' || t.type === 'range')) { const n = Number(s); return Number.isFinite(n) ? n : s; }
  if (t && t.options) { const hit = t.options.find((o) => String(optValue(o)) === s); if (hit) return optValue(hit); }
  return s;
}

/** Split "a,b,c" (or a list) into values; empty = none. */
export function parseValues(v) {
  if (v == null || v === '') return null;
  const list = Array.isArray(v) ? v : String(v).split(',');
  const out = list.map((x) => (typeof x === 'string' ? x.trim() : x)).filter((x) => x !== '');
  return out.length ? out : null;
}

/**
 * The values of one axis: [{ value, label }], or { error }.
 * explicit: values given in the URL or the saved grid (strings, or the real values).
 */
export function axisValues(m, key, explicit) {
  if (!key) return { error: 'no tweak chosen' };
  const given = parseValues(explicit);
  if (isThemeAxis(m, key)) {
    const themes = m.themes && m.themes.length ? m.themes : ['light'];
    const list = given ? given.map(String) : themes;
    const bad = list.filter((x) => !themes.includes(x));
    if (bad.length) return { error: `theme has no value ${bad.map((x) => JSON.stringify(x)).join(', ')} (themes: ${themes.join(', ')})` };
    return { values: list.map((x) => ({ value: x, label: cap(x) })), theme: true };
  }
  const t = (m.tweaks || []).find((x) => x.key === key);
  if (!t) return { error: `unknown tweak "${key}"` };
  if (t.type === 'button') return { error: `"${key}" is a button, not a value to compare` };
  if (given) {
    const values = given.map((x) => coerce(t, x));
    return { values: values.map((v) => ({ value: v, label: labelOf(t, v) })) };
  }
  if (t.type === 'toggle') return { values: [{ value: false, label: 'Off' }, { value: true, label: 'On' }] };
  if (t.options && t.options.length) return { values: t.options.map((o) => ({ value: optValue(o), label: optLabel(o) })) };
  if (t.type === 'range') {
    const lo = t.min ?? 0, hi = t.max ?? 100;
    const vals = [...new Set([lo, t.default, hi].filter((x) => typeof x === 'number'))].sort((a, b) => a - b);
    return { values: vals.map((v) => ({ value: v, label: String(v) })) };
  }
  return { error: `"${key}" is a ${t.type || 'value'} tweak: give the values to compare (xv=a,b,c)` };
}

function labelOf(t, v) {
  if (t.type === 'toggle') return v ? 'On' : 'Off';
  const o = (t.options || []).find((x) => optValue(x) === v);
  if (o) return optLabel(o);
  return String(v);
}

/**
 * Every cell of a grid: { screen, x: axis, y: axis|null, rows, cols, cells: [{ row, col, tweaks, theme }], error? }.
 * A cell's tweaks are the screen's own tweaks with the cell's values on top; theme is set when an axis is the theme.
 */
export function gridCells(m, g) {
  const sc = (m.screens || []).find((s) => s.id === g.screen);
  if (!sc) return { error: g.screen ? `unknown screen "${g.screen}"` : 'no screen chosen' };
  const X = axisValues(m, g.x, g.xv);
  if (X.error) return { screen: sc, error: `x: ${X.error}` };
  let Y = null;
  if (g.y) {
    if (g.y === g.x) return { screen: sc, error: 'x and y are the same tweak' };
    Y = axisValues(m, g.y, g.yv);
    if (Y.error) return { screen: sc, error: `y: ${Y.error}` };
  }
  const xAxis = { key: g.x, label: axisLabel(m, g.x), values: X.values, theme: !!X.theme };
  const yAxis = Y ? { key: g.y, label: axisLabel(m, g.y), values: Y.values, theme: !!Y.theme } : null;
  const rows = yAxis ? yAxis.values.length : 1;
  const cols = xAxis.values.length;
  const n = rows * cols;
  const base = { screen: sc, x: xAxis, y: yAxis, rows, cols, count: n };
  if (n > MAX_CELLS) return { ...base, error: `${n} cells is more than ${MAX_CELLS}. Pick fewer values (xv=a,b · yv=a,b) or one axis.` };
  const cells = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const tweaks = { ...(sc.tweaks || {}) };
      let theme = null;
      const put = (ax, v) => { if (ax.theme) theme = v.value; else tweaks[ax.key] = v.value; };
      put(xAxis, xAxis.values[c]);
      if (yAxis) put(yAxis, yAxis.values[r]);
      cells.push({ row: r, col: c, tweaks, theme, set: { [xAxis.key]: xAxis.values[c].value, ...(yAxis ? { [yAxis.key]: yAxis.values[r].value } : {}) } });
    }
  }
  return { ...base, cells };
}

export function axisLabel(m, key) {
  if (isThemeAxis(m, key)) return 'Theme';
  const t = (m.tweaks || []).find((x) => x.key === key);
  return t ? t.label || t.key : key;
}

/** The host route for a grid. */
export function gridHash(g) {
  const q = new URLSearchParams();
  q.set('screen', g.screen);
  if (g.x) q.set('x', g.x);
  if (g.y) q.set('y', g.y);
  const xv = parseValues(g.xv), yv = parseValues(g.yv);
  if (xv) q.set('xv', xv.join(','));
  if (yv) q.set('yv', yv.join(','));
  return '#/grid?' + q.toString();
}

/** flowstage.json "grids": problems as strings (check). */
export function checkGrids(m) {
  const errs = [];
  if (m.grids == null) return errs;
  if (!Array.isArray(m.grids)) return ['grids must be a list'];
  m.grids.forEach((g, i) => {
    const where = `grids[${i}]${g && g.title ? ` "${g.title}"` : ''}`;
    if (!g || typeof g !== 'object') { errs.push(`${where} is not an object`); return; }
    if (!(m.screens || []).some((s) => s.id === g.screen)) errs.push(`${where}: ${g.screen ? `unknown screen "${g.screen}"` : 'no screen'}`);
    else if (!g.x) errs.push(`${where} has no x (a tweak key, or "theme")`);
    else { const r = gridCells(m, g); if (r.error) errs.push(`${where}: ${r.error}`); }
  });
  return errs;
}

const cap = (s) => String(s).charAt(0).toUpperCase() + String(s).slice(1);
