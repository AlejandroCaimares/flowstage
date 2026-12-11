// Present and the video command share the same accepted values and title-card contrast.
export const PRESENT_BACKGROUNDS = Object.freeze({
  dark: '#0d0d10',
  light: '#f4f4f6',
  gray: '#2a2a30',
  dawn: '#f1e0e2',
  mist: '#dce8f2',
  dusk: '#2d2440',
  lagoon: '#1e3942',
});

const hex = /^[\da-f]{3}(?:[\da-f]{3})?$/;

export function parseBackground(value, { bareHex = false } = {}) {
  if (typeof value !== 'string') return null;
  const s = value.trim().toLowerCase();
  if (Object.hasOwn(PRESENT_BACKGROUNDS, s)) return s;
  const digits = s.startsWith('#') ? s.slice(1) : bareHex ? s : '';
  if (!hex.test(digits)) return null;
  return '#' + (digits.length === 3 ? [...digits].map((d) => d + d).join('') : digits);
}

export function checkPresent(present) {
  if (present === undefined) return [];
  if (!present || typeof present !== 'object' || Array.isArray(present)) return ['present must be an object'];
  if (present.background === undefined || parseBackground(present.background)) return [];
  return [`present.background must be a hex color (#rgb or #rrggbb) or one of ${Object.keys(PRESENT_BACKGROUNDS).join(', ')}`];
}

export function presentBackground({ link, preferred, project, brand }) {
  const projectValue = parseBackground(project);
  // Brand is a colour: the `brand` tweak, else a hex project default. A preset project default is never "Brand".
  const projectHex = projectValue?.startsWith('#') ? projectValue : null;
  const tweakBrand = parseBackground(brand);
  const brandValue = tweakBrand?.startsWith('#') ? tweakBrand : projectHex;
  const linked = parseBackground(link, { bareHex: true });
  const preference = preferred === 'brand' && brandValue ? 'brand' : parseBackground(preferred);
  const projectChoice = projectHex && projectHex === brandValue ? 'brand' : projectValue;
  const choice = linked || preference || projectChoice || 'dark';
  return { choice, value: choice === 'brand' ? brandValue : choice, brand: brandValue };
}

export function backgroundCss(value) {
  const parsed = parseBackground(value) || 'dark';
  return Object.hasOwn(PRESENT_BACKGROUNDS, parsed) ? `var(--present-bg-${parsed})` : parsed;
}

export function backgroundSample(value) {
  const parsed = parseBackground(value) || 'dark';
  return PRESENT_BACKGROUNDS[parsed] || parsed;
}

function luminance(color) {
  const channels = color.slice(1).match(/../g).map((s) => parseInt(s, 16) / 255);
  const [r, g, b] = channels.map((c) => c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return r * .2126 + g * .7152 + b * .0722;
}

export function backgroundTextColor(value) {
  const background = luminance(backgroundSample(value));
  const dark = '#000000', light = '#ffffff';
  const ratio = (ink) => {
    const l = luminance(ink);
    return (Math.max(background, l) + .05) / (Math.min(background, l) + .05);
  };
  return ratio(dark) > ratio(light) ? dark : light;
}
