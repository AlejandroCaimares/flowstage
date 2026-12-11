import { h } from './util.js';
import { menu } from './menu.js';
import { compareFamily, compareHash, compareScreens } from './compare-core.js';

const ICON = '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"><rect x="1.5" y="3" width="13" height="10" rx="1.8"/><path d="M8 3v10"/></svg>';

export function screenCompareMenu(ctx, screen, page) {
  const family = compareFamily(ctx.manifest.screens || [], screen);
  const others = family.filter((candidate) => candidate.id !== screen.id);
  if (!others.length) return null;
  const items = others.map((candidate) => ({ label: candidate.title || candidate.id, value: [screen.id, candidate.id] }));
  if (family.length >= 3 && family.length <= 4) items.push({ label: 'Compare all versions', action: true, value: family.map((candidate) => candidate.id) });
  const title = `Compare versions of ${screen.title || screen.id}`;
  const button = menu({ title, class: 'compare-screen-menu', items, onPick: (ids) => ctx.go(compareHash(ids, page())) });
  button.setAttribute('aria-label', title);
  button.replaceChildren(h('span', { html: ICON, 'aria-hidden': 'true' }));
  return button;
}

export function compareSelectionButton(ctx, getPage, entries, selected) {
  const button = h('button', { class: 'btn ghost', 'data-fs': 'compare-selection', onclick: () => {
    ctx.go(compareHash(ids(), getPage()?.id));
  } }, 'Compare');
  const el = h('div', { class: 'float compare-selection', hidden: true }, button);
  function ids() {
    const chosen = selected();
    const items = entries().filter(([item]) => chosen.has(item.id)).map(([item]) => item);
    if (!getPage()?.iteration || items.some((item) => item.type !== 'screen')) return [];
    return compareScreens(ctx.manifest.screens || [], items.map((item) => item.screen)).map((screen) => screen.id);
  }
  return { el, paint: () => { el.hidden = !ids().length; } };
}
