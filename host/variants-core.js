import { duplicatePage, iterationItems } from './pages-core.js';

export const variantId = (base, n) => `${base}@${n}`;
export const validVariant = (n) => Number.isSafeInteger(n) && n >= 2;
const hasVariant = (sc) => 'variantOf' in sc || 'variant' in sc;

export function variantNumbers(screens) {
  return [...new Set(screens.map((sc) => sc.variant).filter(validVariant))].sort((a, b) => a - b);
}

export function nextVariant(base, taken) {
  let n = 2;
  while (taken.has(variantId(base, n))) n++;
  return n;
}

export function checkVariants(screens) {
  const errs = [];
  const byId = new Map();
  for (const sc of screens) {
    if (byId.has(sc.id)) errs.push(`duplicate screen id "${sc.id}"`);
    byId.set(sc.id, sc);
  }
  for (const sc of screens.filter(hasVariant)) {
    const where = `screen "${sc.id}"`;
    const base = byId.get(sc.variantOf);
    if (!sc.variantOf || !base) errs.push(`${where}: variantOf must name an existing screen`);
    else if (hasVariant(base)) errs.push(`${where}: variants must refer to a base screen`);
    if (!validVariant(sc.variant)) errs.push(`${where}: variant must be an integer ≥ 2`);
    else if (sc.id !== variantId(sc.variantOf, sc.variant)) errs.push(`${where}: expected id "${variantId(sc.variantOf, sc.variant)}"`);
  }
  return errs;
}

export function createIteration(board, page, manifest, selected) {
  const items = iterationItems(page, selected);
  const all = manifest.screens || [];
  const byId = new Map(all.map((screen) => [screen.id, screen]));
  const taken = new Set(byId.keys());
  const variants = new Map(), replacements = new Map();
  for (const item of items.filter((i) => i.type === 'screen')) {
    const sc = byId.get(item.screen);
    if (!sc) throw new Error(`No screen named "${item.screen}".`);
    const base = byId.get(sc.variantOf) || sc;
    if (!variants.has(base.id)) {
      const variant = nextVariant(base.id, taken);
      const id = variantId(base.id, variant);
      taken.add(id);
      variants.set(base.id, { ...base, id, variantOf: base.id, variant, title: `${base.title || base.id} · v${variant}` });
    }
    replacements.set(sc.id, variants.get(base.id).id);
  }
  if (!variants.size) throw new Error('Add a screen to the page before making an iteration.');
  for (const sc of variants.values()) {
    if (sc.links) sc.links = sc.links.map((link) => ({ ...link, to: variants.get(link.to)?.id ?? link.to }));
  }
  const n = Math.max(1, ...board.pages.filter((p) => p.iteration?.of === page.id).map((p) => p.iteration.n)) + 1;
  return {
    ...duplicatePage(board, page, { items, screens: replacements, iteration: { of: page.id, n, status: 'exploring' } }),
    manifest: { ...manifest, screens: [...all, ...variants.values()] },
  };
}

export function promotionPlan(board, page, screens) {
  const droppedPages = board.pages.filter((p) => p.iteration?.of === page.iteration.of && p.iteration.status === 'dropped' && !p.archived);
  const variantsOn = (pages) => {
    const ids = new Set(pages.flatMap((p) => p.items.filter((i) => i.type === 'screen').map((i) => i.screen)));
    return screens.filter((sc) => sc.variantOf && ids.has(sc.id));
  };
  const final = variantsOn([page]);
  const kept = new Set(final.map((sc) => sc.id));
  // A variant shared with an independent, active iteration still has work in progress there.
  const other = new Set(variantsOn(board.pages.filter((p) => p !== page && p.iteration && !p.archived &&
    !p.iteration.promoted && !droppedPages.includes(p))).map((sc) => sc.id));
  return { final, dropped: variantsOn(droppedPages).filter((sc) => !kept.has(sc.id) && !other.has(sc.id)), droppedPages };
}

export function promotionKey(plan) {
  return JSON.stringify([plan.final.map((sc) => sc.id).sort(), plan.dropped.map((sc) => sc.id).sort()]);
}

export function promoteTaskText(page, { final, dropped }) {
  return [
    `Make “${page.name}” the default.`,
    ...final.map((sc) => `- Make variant ${sc.variant} (${sc.id}) the default rendering for ${sc.variantOf}.`),
    ...(dropped.length ? ['Delete the code for these dropped versions:', ...dropped.map((sc) => `- ${sc.id}`)] : []),
    'Remove the variant branches that are no longer needed. Keep any branches still used by other iterations.',
    'Run flowstage check and review the base screens. Reply with what changed so I can approve it and clean up the variants.',
  ].join('\n');
}

export function cleanVariants(board, page, manifest, plan) {
  const replacements = new Map([...plan.final, ...plan.dropped].map((sc) => [sc.id, sc.variantOf]));
  const base = (id) => replacements.get(id) ?? id;
  const archived = new Set(plan.droppedPages.map((p) => p.id));
  const next = { ...manifest, screens: manifest.screens.filter((sc) => !replacements.has(sc.id)).map((sc) => (
    sc.links?.some((link) => replacements.has(link.to)) ? { ...sc, links: sc.links.map((link) => ({ ...link, to: base(link.to) })) } : sc
  )) };
  if (replacements.has(next.cover)) next.cover = base(next.cover);
  if (next.grids) next.grids = next.grids.map((grid) => replacements.has(grid.screen) ? { ...grid, screen: base(grid.screen) } : grid);
  if (next.canvas?.sections) next.canvas = { ...next.canvas, sections: next.canvas.sections.map((sec) => (
    sec.screens?.some((id) => replacements.has(id)) ? { ...sec, screens: sec.screens.map(base) } : sec
  )) };
  return { manifest: next, board: { ...board, pages: board.pages.map((p) => ({
    ...p,
    ...(archived.has(p.id) && { archived: true }),
    ...(p === page && { iteration: { ...p.iteration, promoted: true } }),
    items: p.items.map((item) => item.type === 'screen' && replacements.has(item.screen) ? { ...item, screen: base(item.screen) } : item),
  })) } };
}
