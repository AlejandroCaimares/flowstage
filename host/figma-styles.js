// Validate incoming CSS before creating screen-scoped design drafts.
import { parseColor } from './tokens-core.js';

const edges = ['padding-top','padding-right','padding-bottom','padding-left'];
const lengths = [...edges, 'gap','border-radius','font-size','line-height','letter-spacing'];
export function validFigmaStyle(prop, value) {
  if (typeof value !== 'string') return false;
  if (prop === 'text') return true;
  if (prop === 'color' || prop === 'background-color') return !!parseColor(value);
  if (prop === 'opacity') return /^(?:0|1)(?:\.\d+)?$/.test(value) && +value > 0 && +value <= 1;
  if (!lengths.includes(prop) || !/^-?\d+(?:\.\d+)?px$/.test(value)) return false;
  const px = parseFloat(value);
  return Number.isFinite(px) && (prop === 'letter-spacing' || (['font-size','line-height'].includes(prop) ? px > 0 : px >= 0));
}

export function figmaStyleValue(node, prop) {
  if (!node) return;
  const text = node.children?.find(x => x.editable);
  const css = v => Number.isFinite(v) ? Math.round(v * 100) / 100 + 'px' : undefined;
  const geometry = node.geometry, layout = geometry?.layout;
  const index = edges.indexOf(prop);
  if (index >= 0) return css(layout?.padding[index] - (geometry?.widths?.[index] || 0));
  switch (prop) {
    case 'gap': return css(layout?.gap);
    case 'opacity': return String(Math.round(node.opacity * 100) / 100);
    case 'font-size': return css(text?.size);
    case 'line-height': return css(text?.line);
    case 'letter-spacing': return css(text?.spacing);
    case 'text': return text?.text;
    case 'color': return text?.fill;
    case 'border-radius': return css(node.radius);
    case 'background-color': return node.fill;
  }
}

// A draft may change values of authored axes, never add an attribute or
// reinterpret an instance as a different component.
export function variantDraft(node, change) {
  if (!node?.component || node.component !== change.component || !node.variant) return;
  function axes(value) {
    if (typeof value !== 'string' || value.length > 2048 || /[\r\n]/.test(value)) return;
    const result = new Map();
    for (const part of value.split(',')) {
      const [key, option, extra] = part.split('=').map(s => s.trim());
      if (!key || !option || extra !== undefined || result.has(key) || key === '__proto__') return;
      result.set(key, option);
    }
    return result;
  }
  const source = axes(node.variant), expected = axes(change.resolveFrom ?? change.from), next = axes(change.to);
  if (!source || !expected || !next || source.size !== next.size || expected.size !== next.size ||
      [...source.keys()].some(k => !next.has(k) || !expected.has(k))) return;
  const matches = other => [...source].every(([k,v]) => other.get(k) === v);
  if (matches(next)) return;
  return {from: node.variant, to: node.variant.split(',').map(part => {
    const i = part.indexOf('=');
    return part.slice(0, i+1) + part.slice(i+1).replace(/^(\s*).*?(\s*)$/, (_,l,r) => l + next.get(part.slice(0,i).trim()) + r);
  }).join(','), conflict: !matches(expected)};
}
