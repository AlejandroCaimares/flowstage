// What differs between two versions of a project, as a person sees it: design tokens by value, the steps of a flow side by side,
// and where in two pictures the difference is. Pure: bin/versions.mjs gives it the files and the pictures.
import { cssName, tokenSection } from '../host/tokens-core.js';
import { DIFF_TOLERANCE } from '../host/diff-core.js';
import { decodePng } from './png.mjs';
import { projectTokens } from './tokens.mjs';

/**
 * Where two pictures of one thing differ: null when they look the same, or a few boxes as parts of the picture (0 to 1); no boxes
 * when it is most of the picture, or its size. A turning spinner leaves a few faint pixels behind: that is no change.
 * A paler background is as faint, but it is everywhere: that is one.
 */
export function difference(a, b) {
  if (a.equals(b)) return null;
  const [x, y] = [decodePng(a), decodePng(b)], { width, height } = x;
  if (width !== y.width || height !== y.height) return [];
  const cell = Math.max(8, Math.round(width / 40)), cols = Math.ceil(width / cell), rows = Math.ceil(height / cell), hit = new Uint8Array(cols * rows);
  let faint = 0, clear = false;
  for (let py = 0, i = 0; py < height; py++) for (let px = 0; px < width; px++, i += 4) {
    const most = Math.max(Math.abs(x.pixels[i] - y.pixels[i]), Math.abs(x.pixels[i + 1] - y.pixels[i + 1]), Math.abs(x.pixels[i + 2] - y.pixels[i + 2]), Math.abs(x.pixels[i + 3] - y.pixels[i + 3]));
    if (most > DIFF_TOLERANCE) { clear = true; hit[Math.floor(py / cell) * cols + Math.floor(px / cell)] = 1; } else if (most) faint++;
  }
  if (!clear) return faint > width * height / 2000 ? [] : null;
  if (faint > width * height / 3) return [];
  const boxes = [];
  for (let start = 0; start < hit.length; start++) {
    if (!hit[start]) continue;
    let [left, top, right, bottom] = [cols, rows, 0, 0];
    const todo = [start]; hit[start] = 0;
    while (todo.length) {
      const at = todo.pop(), cx = at % cols, cy = (at - cx) / cols;
      left = Math.min(left, cx); right = Math.max(right, cx + 1); top = Math.min(top, cy); bottom = Math.max(bottom, cy + 1);
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) { // words of one line belong together
        const nx = cx + dx, ny = cy + dy, next = ny * cols + nx;
        if (nx >= 0 && nx < cols && ny >= 0 && ny < rows && hit[next]) { hit[next] = 0; todo.push(next); }
      }
    }
    boxes.push({ x: left * cell / width, y: top * cell / height, w: Math.min(1, right * cell / width) - left * cell / width, h: Math.min(1, bottom * cell / height) - top * cell / height });
  }
  return boxes.length > 6 || boxes.reduce((sum, r) => sum + r.w * r.h, 0) > 0.5 ? [] : boxes;
}

/**
 * Is the difference more than a grain? Blurred glass comes out a little different in every picture of one and the same screen, and
 * a line of words may sit a pixel lower, which is two in a picture. For two pictures where nothing else says that something changed: only what a person
 * could point at counts.
 */
export function plain(a, b) {
  const [x, y] = [decodePng(a), decodePng(b)], { width, height } = x, all = width * height;
  if (width !== y.width || height !== y.height) return true;
  const apart = (p, i, q, j) => Math.max(Math.abs(p[i] - q[j]), Math.abs(p[i + 1] - q[j + 1]), Math.abs(p[i + 2] - q[j + 2]), Math.abs(p[i + 3] - q[j + 3]));
  /** How far a pixel is from the nearest like it in the other picture, two steps around. */
  const nearest = (p, q, px, py) => {
    let least = 255;
    for (let ny = Math.max(0, py - 2); ny <= Math.min(height - 1, py + 2); ny++) for (let nx = Math.max(0, px - 2); nx <= Math.min(width - 1, px + 2); nx++) least = Math.min(least, apart(p, (py * width + px) * 4, q, (ny * width + nx) * 4));
    return least;
  };
  let strong = 0, clear = 0, slight = 0;
  for (let py = 0, i = 0; py < height; py++) for (let px = 0; px < width; px++, i += 4) {
    if (apart(x.pixels, i, y.pixels, i) <= 4) continue;
    const most = Math.max(nearest(x.pixels, y.pixels, px, py), nearest(y.pixels, x.pixels, px, py));
    if (most > 4) slight++;
    if (most > DIFF_TOLERANCE) clear++;
    if (most > 64) strong++;
  }
  return strong > all / 9000 || clear > all / 800 || slight > all / 150;
}

/** The tokens of the project in a folder: its token files, and the custom properties in its CSS. */
export function tokensIn(dir, manifest) {
  const all = (cfg) => { const t = projectTokens(dir, { tokens: { ...cfg, icons: false } }); return t.brands.length ? t.brands : [{ tokens: [...t.tokens.values()] }]; };
  const list = (cfg, css) => all(cfg).flatMap((b) => b.tokens.map((t) => ({ path: t.path, type: t.type, value: t.value, modes: t.modes || {}, description: t.description, brand: b.name || '', css })));
  const cfg = manifest?.tokens || {};
  return [...list(cfg, false), ...list({ files: ['**/*.css'], cssPrefix: cfg.cssPrefix }, true)];
}
/** → [{ path, section, is: 'changed' | 'new' | 'gone', values: [{ modes, every: in all its modes, before, after }] }]. A token in a file and in the CSS is told once. */
export function tokenChanges(before, after) {
  const key = (t) => `${t.css}\0${t.brand}\0${t.path}`, was = new Map(before.map((t) => [key(t), t])), now = new Map(after.map((t) => [key(t), t])), told = new Set(), out = [];
  for (const k of new Set([...now.keys(), ...was.keys()])) {
    const a = was.get(k), b = now.get(k), t = b || a, name = `${t.brand}\0${cssName(t.path)}`, values = new Map();
    for (const mode of new Set([...Object.keys(b?.modes || {}), ...Object.keys(a?.modes || {}), ...(Object.keys(t.modes).length ? [] : [''])])) {
      const [x, y] = [a, b].map((s) => s && (s.modes[mode] ?? s.value));
      const same = JSON.stringify(x) === JSON.stringify(y), id = JSON.stringify([x, y]);
      if (!same) values.set(id, { modes: [...(values.get(id)?.modes || []), ...(mode ? [mode] : [])], before: x, after: y });
    }
    // The same change under a longer name in the token file (color.accent) and a shorter one in the CSS (--accent).
    const again = t.css && out.some((x) => cssName(x.path).endsWith(cssName(t.path).slice(1)) && JSON.stringify(x.values.map((v) => [v.before, v.after])) === JSON.stringify([...values.values()].map((v) => [v.before, v.after])));
    if (!values.size || told.has(name) || again) continue;
    told.add(name);
    out.push({ path: t.path, type: t.type, section: tokenSection(t), description: t.description || '', brand: t.brand, is: !a ? 'new' : !b ? 'gone' : 'changed', values: [...values.values()].map((v) => ({ ...v, every: v.modes.length >= Object.keys(t.modes).length })) });
  }
  return out;
}
