// Pictures for the tokens that are not colours or type: the small preview beside a token in the "Other" section (opacity, z-index
// layers, breakpoints, aspect ratios), and the worked Examples a section can show when its chip is on. Pure DOM builders: the Tokens
// page decides when to call them.
import { h } from './util.js';
import { lengthPx, shadowCss } from './tokens-core.js';

const num = (t) => parseFloat(String(t.value));
const leaf = (t) => t.path.split('.').at(-1);
const label = (s) => String(s).replace(/[-_]/g, ' ');

/** Which kind of "Other" token this is, by what a design system calls it: opacity, z (layers), breakpoint, ratio. */
export function otherKind(t) {
  const p = t.path.toLowerCase();
  if (/(^|\.)opacity(\.|$)/.test(p)) return 'opacity';
  if (/(^|\.)(z|z-?index|layers?)(\.|$)/.test(p)) return 'z';
  if (/(^|\.)(breakpoints?|screens?|viewports?)(\.|$)/.test(p)) return 'breakpoint';
  if (/(^|\.)(ratio|aspect)(\.|$)/.test(p)) return 'ratio';
  return null;
}
const device = (px) => (px <= 640 ? 'large phones' : px <= 900 ? 'tablets' : px <= 1200 ? 'laptops' : 'desktops');
const byValue = (g) => [...g.tokens].sort((a, b) => num(a) - num(b));

/** The small picture beside a token: opacity over a checkerboard, its layer in the z stack, a bar as wide as the breakpoint, a box of the ratio. */
export function otherPreview(t, g) {
  switch (otherKind(t)) {
    case 'opacity': return h('span', { class: 'tk-op', title: `${Math.round(num(t) * 100)}%` }, h('i', { style: `opacity:${num(t)}` }));
    case 'z': {
      const list = byValue(g), n = list.length, rank = list.findIndex((x) => x.path === t.path);
      const layers = list.map((_, i) => h('i', { class: i === rank ? 'on' : i < rank ? 'below' : '', style: `left:${Math.round(i * (46 / Math.max(1, n - 1)))}px;bottom:${Math.round(i * (14 / Math.max(1, n - 1)))}px;z-index:${i}` }));
      return h('span', { class: 'tk-zmini', title: `layer ${rank + 1} of ${n}` }, ...layers);
    }
    case 'breakpoint': {
      const px = lengthPx(t.value) || 0, max = Math.max(1, ...g.tokens.map((x) => lengthPx(x.value) || 0));
      return h('span', { class: 'tk-bp' }, h('i', { style: `width:${Math.max(6, Math.round((px / max) * 180))}px` }), h('small', null, device(px)));
    }
    case 'ratio': return h('span', { class: 'tk-ratio', style: `aspect-ratio:${String(t.value)}` });
  }
  return null;
}

const tile = (visual, name, value) => h('figure', { class: 'tk-ex-tile' }, visual, h('figcaption', null, h('b', null, name), value ? h('small', null, value) : null));

/** A worked example for a group of tokens: the same tokens used in a small piece of interface. Null when there is nothing to draw. */
export function exampleOf(section, g) {
  const list = g.tokens;
  let body = null;
  if (section === 'radius') {
    body = list.map((t) => tile(h('span', { class: 'tk-ex-shape', style: `border-radius:${t.value}` }), leaf(t), String(t.value)));
  } else if (section === 'spacing') {
    body = list.flatMap((t) => {
      const px = lengthPx(t.value);
      if (px == null) return [];
      const isGap = /(^|\.)(space|spacing|gap|gutter)(\.|$)/.test(t.path);
      return [tile(isGap ? h('span', { class: 'tk-ex-gap', style: `gap:${Math.min(px, 96)}px` }, h('i'), h('i')) : h('span', { class: 'tk-ex-size', style: `width:${Math.min(px, 160)}px;height:${Math.min(px, 160)}px` }), leaf(t), String(t.value))];
    });
  } else if (section === 'effect') {
    body = list.filter((t) => t.type === 'shadow' || /shadow|elevation/.test(t.path)).map((t) => tile(h('span', { class: 'tk-ex-card', style: `box-shadow:${shadowCss(t.value)}` }), leaf(t)));
  } else if (section === 'border') {
    body = list.map((t) => {
      const v = t.value, box = h('span', { class: 'tk-ex-box' });
      if (v && typeof v === 'object') box.style.border = `${v.width ?? '1px'} ${v.style ?? 'solid'} ${v.color ?? 'currentColor'}`;
      else if (lengthPx(v) != null) box.style.border = `${v} solid var(--text)`;
      return tile(box, leaf(t), typeof v === 'object' ? `${v.width ?? ''} ${v.style ?? ''}`.trim() : String(v));
    });
  } else if (section === 'other') {
    const kind = list[0] && otherKind(list[0]);
    if (kind === 'opacity') {
      body = [h('div', { class: 'tk-ex-opacity' }, ...byValue(g).map((t) => h('figure', null, h('span', { class: 'tk-ex-sheet' }, h('i', { style: `opacity:${num(t)}` })), h('figcaption', null, h('b', null, leaf(t)), h('small', null, Math.round(num(t) * 100) + '%')))))];
    } else if (kind === 'z') {
      const sorted = byValue(g), n = sorted.length;
      body = [h('div', { class: 'tk-ex-stack', style: `height:${70 + n * 30}px` }, ...sorted.map((t, i) => h('div', { class: 'tk-ex-layer', style: `left:${i * 26}px;bottom:${i * 30}px;z-index:${i}` }, h('b', null, leaf(t)), h('small', null, String(t.value)))))];
    } else if (kind === 'breakpoint') {
      const max = Math.max(1, ...list.map((t) => lengthPx(t.value) || 0));
      body = [h('div', { class: 'tk-ex-viewports' }, ...byValue(g).map((t) => { const px = lengthPx(t.value) || 0; return h('div', { class: 'tk-ex-viewport' }, h('span', { style: `width:${Math.round((px / max) * 100)}%` }, h('b', null, leaf(t)), h('small', null, `${t.value} · ${device(px)}`))); }))];
    } else if (kind === 'ratio') {
      body = list.map((t) => tile(h('span', { class: 'tk-ex-ratio', style: `aspect-ratio:${String(t.value)}` }), leaf(t), String(t.value)));
    }
  }
  if (!body || (Array.isArray(body) && !body.length)) return null;
  return h('div', { class: 'tk-example' }, h('span', { class: 'tk-example-title' }, 'Example'), h('div', { class: 'tk-ex-row' }, ...body));
}
