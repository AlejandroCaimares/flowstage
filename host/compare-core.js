export function compareHash(ids, page) {
  const screens = ids.map(encodeURIComponent).join(ids.some((id) => id.includes(',')) ? '&screens=' : ',');
  return `#/compare?screens=${screens}${page ? '&page=' + encodeURIComponent(page) : ''}`;
}

export function compareIds(params) {
  const values = params.getAll('screens');
  return values.length === 1 ? values[0].split(',') : values;
}

export function compareScreens(screens, ids) {
  if (ids.length < 2 || ids.length > 4 || new Set(ids).size !== ids.length) return [];
  const found = ids.map((id) => screens.find((screen) => screen.id === id));
  return found.every(Boolean) ? found : [];
}

export function compareFamily(screens, screen) {
  const base = screen.variantOf || screen.id;
  return screens.filter((candidate) => candidate.id === base || candidate.variantOf === base)
    .sort((a, b) => (a.variant ?? 1) - (b.variant ?? 1));
}

export function iterationForScreen(board, screen, pageId) {
  if (screen.variant == null) return null;
  const pages = board?.pages.filter((page) => page.iteration && !page.archived && !page.iteration.promoted &&
    page.items.some((item) => item.type === 'screen' && item.screen === screen.id)) || [];
  return pages.find((page) => page.id === pageId) ?? (pages.length === 1 ? pages[0] : null);
}
