// Glass: an effect of its own, with Figma's settings. One text value holds them all, so a token, a stylesheet, the
// Design panel and an imported layer say the same thing:
//   --glass: glass(light 315deg 67%, refraction 80, depth 40, dispersion 50, frost 20, splay 0)
export const GLASS_FIELDS = [
  ['angle', 'Light angle', 'deg', 0, 360, 315, 'Where the light comes from'],
  ['light', 'Light', '%', 0, 100, 60, 'How bright the edge is'],
  ['refraction', 'Refraction', '', 0, 100, 80, 'How strongly it bends what is behind'],
  ['depth', 'Depth', '', 0, 100, 30, 'How far in from the edge it bends'],
  ['dispersion', 'Dispersion', '', 0, 100, 20, 'How far colors split at the edge'],
  ['frost', 'Frost', '', 0, 100, 12, 'How much it blurs what is behind'],
  ['splay', 'Splay', '', 0, 100, 0, 'How softly the bend fades toward the middle'],
];
export const GLASS_DEFAULT = Object.fromEntries(GLASS_FIELDS.map((f) => [f[0], f[5]]));

const clamp = (n, [, , , low, high]) => Math.round(Math.min(high, Math.max(low, n)) * 100) / 100;

export const isGlass = (v) => /^\s*glass\(/i.test(String(v ?? '')) || (!!v && typeof v === 'object' && !Array.isArray(v) && ('refraction' in v || 'frost' in v));

/** A glass value (text or an object) → every setting as a number, or null. Settings left out are 0. */
export function parseGlass(v) {
  if (!isGlass(v)) return null;
  const read = {};
  if (typeof v === 'object') Object.assign(read, v);
  else {
    for (const part of String(v).trim().replace(/^glass\(/i, '').replace(/\)\s*$/, '').split(',')) {
      const [name, ...values] = part.trim().toLowerCase().split(/\s+/);
      if (name === 'light') for (const x of values) read[/deg$/.test(x) ? 'angle' : 'light'] = x;
      else read[name] = values[0];
    }
  }
  return Object.fromEntries(GLASS_FIELDS.map((f) => { const n = parseFloat(read[f[0]]); return [f[0], Number.isFinite(n) ? clamp(f[0] === 'angle' ? ((n % 360) + 360) % 360 : n, f) : 0]; }));
}

export function glassCss(v) {
  const g = parseGlass(v);
  return g ? `glass(light ${g.angle}deg ${g.light}%, refraction ${g.refraction}, depth ${g.depth}, dispersion ${g.dispersion}, frost ${g.frost}, splay ${g.splay})` : null;
}
