import { figmaUrl } from './figma-core.js';
import { h } from './util.js';
import { menu } from './menu.js';
import { compareFamily, compareHash, compareScreens } from './compare-core.js';

/** Compare entries for a screen's actions menu (one menu per card, shared with Make variations). */
export function compareItems(ctx, screen, page) {
  const family = compareFamily(ctx.manifest.screens || [], screen);
  const others = family.filter((candidate) => candidate.id !== screen.id);
  const go = (ids) => () => ctx.go(compareHash(ids, page()));
  const items = others.map((candidate) => ({ group: 'Compare with', label: candidate.title || candidate.id, value: 'cmp:' + candidate.id, run: go([screen.id, candidate.id]) }));
  if (screen.figmaNodeId && !ctx.static) items.unshift(
    { label: 'Compare with Figma', value: 'cmp:figma', action: true, run: go([screen.id, 'figma:' + screen.id]) },
    ...(screen.figmaFile || ctx.manifest.figma?.file ? [{ label: 'Open in Figma', value: 'open:figma', action: true,
      run: () => { const link = figmaUrl(screen.figmaNodeId, { file: screen.figmaFile || ctx.manifest.figma?.file }); if (link) window.open(link, '_blank', 'noopener,noreferrer'); } }] : []));
  if (family.length >= 3 && family.length <= 4) items.push({ label: 'Compare all versions', action: true, value: 'cmp:all', run: go(family.map((candidate) => candidate.id)) });
  return items;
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
