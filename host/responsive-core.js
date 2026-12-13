import { DEVICES } from './devices.js';

export const RESPONSIVE_PRESETS = [
  ['iphone-16', 'Phone'], ['ipad-11', 'Tablet'], ['laptop', 'Laptop'], ['desktop', 'Desktop'],
];

export const validDeviceOverride = (value) => typeof value === 'string' ? Object.hasOwn(DEVICES, value)
  : !!value && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === 1 && Number.isInteger(value.width) && value.width >= 240 && value.width <= 3840;

export const responsiveKey = (override) => typeof override === 'string' ? override : override?.width ? 'width-' + override.width : '';

export function responsiveDevice(override) {
  if (typeof override === 'string') {
    const preset = DEVICES[override];
    return { ...preset, id: override };
  }
  const w = override.width;
  const kind = w < 600 ? 'phone' : w < 1024 ? 'tablet' : 'desktop';
  return { id: responsiveKey(override), label: `${w} px`, w, h: kind === 'phone' ? 852 : 900, kind, os: 'web' };
}

export function responsiveDrafts(screen, title, overrides, { x, y }, makeId) {
  if (!overrides.length || overrides.length > 8 || !overrides.every(validDeviceOverride)) throw new Error('Choose up to eight devices or custom widths from 240 to 3840 px.');
  const unique = [...new Map(overrides.map((override) => [responsiveKey(override), override])).values()];
  const id = makeId('sec', 'responsive-' + screen);
  const inset = 32, gap = 64;
  let left = x + inset, height = 0;
  const screens = unique.map((device) => {
    const d = responsiveDevice(device);
    const item = { id: makeId('s', screen), type: 'screen', screen, parent: id, x: left, y: y + inset, device };
    left += d.w + gap;
    height = Math.max(height, d.h);
    return item;
  });
  const section = { id, type: 'section', color: 'gray', title: `${title} · Responsive set`,
    x, y, w: left - x - gap + inset, h: height + 230 };
  return { section, screens };
}
