// Device presets. Sizes are CSS px (what the app sees as its viewport).
// kind: phone | tablet | desktop picks the frame, finger vs cursor and the device picker groups.
// os: ios | ipados | android picks the status bar, navigation and keyboard.
// cutout: island | punch | none. nav: indicator (iOS home indicator) | gesture (Android pill) | buttons (Android 3-button) | home-button (iPhone SE).
// bezel: {t,r,b,l} body thickness around the screen. buttons: side keys drawn on the body.
const IPHONE_BUTTONS = [
  { side: 'l', y: 0.13, h: 0.035 }, // action button
  { side: 'l', y: 0.21, h: 0.075 }, // volume up
  { side: 'l', y: 0.30, h: 0.075 }, // volume down
  { side: 'r', y: 0.24, h: 0.11 },  // side button
];
const IPHONE_PRO_BUTTONS = [ // iPhone 16 Pro
  { side: 'l', y: 0.1425, h: 0.038 }, // action button
  { side: 'l', y: 0.2116, h: 0.069 }, // volume up
  { side: 'l', y: 0.294, h: 0.069 },  // volume down
  { side: 'r', y: 0.238, h: 0.111 },  // side button
];
const PIXEL_BUTTONS = [
  { side: 'r', y: 0.207, h: 0.061 },  // power
  { side: 'r', y: 0.307, h: 0.118 },  // volume rocker
];

export const DEVICES = {
  'iphone-16':      { label: 'iPhone 16',        w: 393,  h: 852,  kind: 'phone', os: 'ios', cutout: 'island', nav: 'indicator', radius: 55, safeTop: 59, safeBottom: 34, bezel: 12, finish: 'titanium', buttons: IPHONE_BUTTONS },
  'iphone-16-pro':  { label: 'iPhone 16 Pro',    w: 402,  h: 874,  kind: 'phone', os: 'ios', cutout: 'island', nav: 'indicator', radius: 62, safeTop: 62, safeBottom: 34, bezel: 12, finish: 'titanium', buttons: IPHONE_PRO_BUTTONS },
  'iphone-16-pro-max': { label: 'iPhone 16 Pro Max', w: 440, h: 956, kind: 'phone', os: 'ios', cutout: 'island', nav: 'indicator', radius: 62, safeTop: 62, safeBottom: 34, bezel: 12, finish: 'titanium', buttons: IPHONE_BUTTONS },
  'iphone-se':      { label: 'iPhone SE',        w: 375,  h: 667,  kind: 'phone', os: 'ios', cutout: 'none', nav: 'home-button', radius: 0, safeTop: 20, safeBottom: 0, bezel: { t: 96, r: 18, b: 96, l: 18 }, bodyRadius: 56, finish: 'black', buttons: [{ side: 'l', y: 0.17, h: 0.035 }, { side: 'l', y: 0.25, h: 0.06 }, { side: 'l', y: 0.33, h: 0.06 }, { side: 'r', y: 0.25, h: 0.07 }] },
  'pixel-9':        { label: 'Pixel 9',          w: 412,  h: 923,  kind: 'phone', os: 'android', cutout: 'punch', nav: 'gesture', radius: 46, safeTop: 40, safeBottom: 24, bezel: 11, finish: 'pixel', buttons: PIXEL_BUTTONS },
  'galaxy-s24':     { label: 'Galaxy S24',       w: 360,  h: 780,  kind: 'phone', os: 'android', cutout: 'punch', nav: 'buttons', radius: 36, safeTop: 36, safeBottom: 48, bezel: 9, finish: 'galaxy', buttons: PIXEL_BUTTONS },
  'ipad-11':        { label: 'iPad 11″',         w: 834,  h: 1194, kind: 'tablet', os: 'ipados', cutout: 'none', nav: 'indicator', radius: 26, safeTop: 24, safeBottom: 20, bezel: 20, finish: 'silver', buttons: [{ side: 't', x: 0.82, w: 0.07 }, { side: 'r', y: 0.08, h: 0.05 }, { side: 'r', y: 0.14, h: 0.05 }] },
  'ipad-11-land':   { label: 'iPad 11″ landscape', w: 1194, h: 834, kind: 'tablet', os: 'ipados', cutout: 'none', nav: 'indicator', radius: 26, safeTop: 24, safeBottom: 20, bezel: 20, finish: 'silver', buttons: [{ side: 'r', y: 0.12, h: 0.07 }, { side: 't', x: 0.86, w: 0.05 }, { side: 't', x: 0.79, w: 0.05 }] },
  'ipad-mini':      { label: 'iPad mini',        w: 744,  h: 1133, kind: 'tablet', os: 'ipados', cutout: 'none', nav: 'indicator', radius: 24, safeTop: 24, safeBottom: 20, bezel: 18, finish: 'silver', buttons: [{ side: 't', x: 0.8, w: 0.08 }, { side: 'r', y: 0.08, h: 0.05 }, { side: 'r', y: 0.14, h: 0.05 }] },
  'pixel-tablet':   { label: 'Pixel Tablet',     w: 1280, h: 800,  kind: 'tablet', os: 'android', cutout: 'none', nav: 'gesture', radius: 22, safeTop: 32, safeBottom: 24, bezel: 26, finish: 'pixel', buttons: [{ side: 't', x: 0.1, w: 0.05 }, { side: 't', x: 0.17, w: 0.08 }] },
  'laptop':         { label: 'Laptop 1280',      w: 1280, h: 800,  kind: 'desktop' },
  'desktop':        { label: 'Desktop 1440',     w: 1440, h: 900,  kind: 'desktop' },
  'desktop-wide':   { label: 'Desktop 1920',     w: 1920, h: 1080, kind: 'desktop' },
};

/** How far layers reach past a frame, in px: left, top, right, bottom. */
export const isBleed = (v) => Array.isArray(v) && v.length === 4 && v.every((n) => Number.isFinite(n) && n >= 0 && n <= 2000);

/** A device's place in a layout: its frame, without what reaches past it. */
export const frameSize = ({ w, h, over: [l, t, r, b] = [0, 0, 0, 0] }) => ({ w: w - l - r, h: h - t - b });

/** Presets plus the manifest's own devices; a manifest device may extend a preset ({"extends": "ipad-11"}). */
export function deviceTable(manifest) {
  const out = { ...DEVICES };
  const own = (manifest && manifest.devices) || {};
  for (const [id, d] of Object.entries(own)) {
    const base = d.extends ? out[d.extends] || {} : {};
    out[id] = { label: id, kind: 'phone', safeTop: 0, safeBottom: 0, radius: 0, ...base, ...d };
  }
  // A screen that doesn't clip its content: the app's window grows by what reaches past the frame, on each side.
  for (const s of manifest?.screens || []) {
    const d = own[s.device] && out[s.device], over = d?.bleed;
    if (s.clip !== false || d?.over || !isBleed(over)) continue;
    const [l, t, r, b] = over;
    Object.assign(d, { over, w: d.w + l + r, h: d.h + t + b });
  }
  for (const [id, d] of Object.entries(out)) {
    d.id = id;
    if (!d.os) d.os = d.kind === 'desktop' ? 'web' : d.android ? 'android' : d.kind === 'tablet' ? 'ipados' : 'ios';
    if (!d.cutout) d.cutout = d.island ? 'island' : 'none';
    if (!d.nav) d.nav = d.os === 'android' ? 'gesture' : d.safeBottom ? 'indicator' : 'none';
  }
  return out;
}
