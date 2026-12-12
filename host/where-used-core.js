// Pure logic for the where-used map: per-screen component trees in, a component <-> screens index out.
// The bridge reads each screen's tree (React/Vue/Svelte source hints); this file merges them, matches
// story titles to component names and keeps renames pointing at the same component. No DOM, no fs.

/** A component name as written, without a file path or extension. */
export function cleanName(value) {
  return String(value == null ? '' : value).trim()
    .replace(/^.*[\\/]/, '')
    .replace(/\.(vue|svelte|jsx?|tsx?)$/i, '');
}

/** A name that survives case, spaces, dashes, underscores, paths and a "Component" suffix. */
export function normalizeName(value) {
  let key = cleanName(value)
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '');
  if (key.length > 9 && key.endsWith('component')) key = key.slice(0, -9);
  return key;
}

/** Old name -> current name, from {"Old": "New"} or [{from, to}]. Keys are normalized. */
export function renameMap(renames) {
  const out = new Map();
  const entries = Array.isArray(renames) ? renames.map((r) => [r && (r.from ?? r.old), r && (r.to ?? r.new)])
    : renames && typeof renames === 'object' ? Object.entries(renames) : [];
  for (const [from, to] of entries) {
    const key = normalizeName(from), name = cleanName(to);
    if (key && name) out.set(key, name);
  }
  return out;
}

const resolve = (name, renames) => {
  const clean = cleanName(name);
  if (!clean) return '';
  const map = renames instanceof Map ? renames : renameMap(renames);
  return map.get(normalizeName(clean)) || clean;
};

/** The component name a tree node counts as after renames. */
export const canonicalName = (name, renames) => resolve(name, renames);

function addUnique(list, value) {
  if (value && !list.includes(value)) list.push(value);
}

/**
 * Merge per-screen component trees into one component index.
 * records: [{ screen, framework, tree: [{ name, file, children }] }]
 * Returns { components, tree, screenComponents, framework }, where a component has
 * { key, name, screens:Set, files:Set, parents:Set, children:Set } and tree is a forest.
 */
export function mergeTrees(records, { renames } = {}) {
  const aliases = renameMap(renames);
  const components = new Map();
  const screenComponents = new Map();
  let framework = null;

  const nodeFor = (name, parentKey) => {
    const display = resolve(name, aliases);
    const key = normalizeName(display);
    if (!key) return null;
    let node = components.get(key);
    if (!node) {
      node = { key, name: display, screens: new Set(), files: new Set(), parents: new Set(), children: new Set() };
      components.set(key, node);
    }
    if (parentKey && parentKey !== key) { node.parents.add(parentKey); components.get(parentKey)?.children.add(key); }
    return node;
  };

  const visit = (node, screenId, parentKey, depth) => {
    if (!node || typeof node !== 'object' || depth > 24) return;
    const merged = nodeFor(node.name, parentKey);
    if (!merged) return;
    if (screenId != null) merged.screens.add(screenId);
    if (node.file) merged.files.add(String(node.file));
    if (!screenComponents.has(screenId)) screenComponents.set(screenId, []);
    addUnique(screenComponents.get(screenId), merged.name);
    for (const child of Array.isArray(node.children) ? node.children : []) visit(child, screenId, merged.key, depth + 1);
  };

  for (const record of records || []) {
    if (!record) continue;
    if (!framework && record.framework) framework = record.framework;
    const screenId = record.screen;
    const roots = Array.isArray(record.tree) ? record.tree : Array.isArray(record.components) ? record.components : [];
    for (const root of roots) visit(root, screenId, null, 0);
  }

  const render = (key, path) => {
    const node = components.get(key);
    if (!node || path.has(key)) return { name: node?.name || key, children: [] };
    const next = new Set(path).add(key);
    return {
      name: node.name,
      ...(node.files.size ? { files: [...node.files].sort() } : {}),
      children: [...node.children].map((child) => render(child, next)),
    };
  };
  const tree = [...components.values()].filter((node) => !node.parents.size).map((node) => render(node.key, new Set()));
  return { components, tree, screenComponents, framework };
}

/** Storybook's group title ends in the component name; a gallery names the component directly. */
export function storyComponentCandidates(story) {
  const out = [];
  if (!story || typeof story !== 'object') return out;
  const group = String(story.group || '');
  const title = String(story.title || '');
  const gallery = group === 'Gallery' || /^gallery:/.test(String(story.id || ''));
  if (gallery) addUnique(out, title);
  else if (group) addUnique(out, group.split('/').map((part) => part.trim()).filter(Boolean).pop());
  if (story.component) addUnique(out, story.component);
  // Storybook's id is "group-slug--story-slug": the group half can still name the component.
  const id = String(story.storyId || (String(story.id || '').match(/^storybook:(.+)$/)?.[1]) || '');
  if (id) addUnique(out, id.split('--')[0].split('/').pop());
  return out.filter(Boolean);
}

const screenRow = (index, id) => (index.screens || []).find((screen) => screen.id === id) || { id, title: id };

/**
 * What the Components page shows for one story: the matched components and every screen they are on.
 * status: ok | unmatched | unrouted (no map) | canvas | none | unscanned.
 */
export function findStoryUses(index, story) {
  if (story?.external) return { status: 'external', names: [], components: [], screens: [] };
  if (!index) return { status: 'unrouted', names: [], components: [], screens: [] };
  if (!index.available) return { status: index.reason || 'none', names: [], components: [], screens: [] };
  const aliases = renameMap(index.renames);
  const keys = new Set();
  for (const candidate of storyComponentCandidates(story)) {
    const key = normalizeName(resolve(candidate, aliases));
    if (key) keys.add(key);
  }
  const components = index.components.filter((component) => keys.has(component.key));
  if (!components.length) return { status: 'unmatched', names: [], components: [], screens: [] };
  const ids = new Set(components.flatMap((component) => component.screens));
  const screens = [...ids].map((id) => screenRow(index, id));
  return { status: 'ok', names: components.map((component) => component.name), components, screens };
}

/** The merged component with this name (after renames), or null. */
export function findComponent(index, name) {
  if (!index || !index.available) return null;
  const key = normalizeName(resolve(name, renameMap(index.renames)));
  return index.components.find((component) => component.key === key) || null;
}

/** Components used by any of these screens, most used first. */
export function componentsForScreens(index, screenIds) {
  if (!index || !index.available) return [];
  const wanted = new Set(screenIds || []);
  return index.components
    .map((component) => {
      const screens = component.screens.filter((id) => wanted.has(id));
      return { name: component.name, key: component.key, screens, count: screens.length };
    })
    .filter((component) => component.count)
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}

/**
 * Build the serializable map the CLI prints and the host views read.
 * screens: [{ id, title }]; records: [{ screen, framework, tree, unavailable?, error? }];
 * canvas: true when the app draws its own Canvas (Flutter/Compose): the map is unavailable.
 */
export function buildWhereUsed({ screens = [], records = [], renames, canvas = false } = {}) {
  const merged = mergeTrees(records, { renames });
  const recorded = new Map((records || []).filter((r) => r && r.screen != null).map((r) => [r.screen, r]));
  const rows = [];
  const seen = new Set();
  for (const screen of screens || []) {
    if (!screen || screen.id == null || seen.has(screen.id)) continue;
    seen.add(screen.id);
    const record = recorded.get(screen.id);
    const names = merged.screenComponents.get(screen.id) || [];
    const status = !record ? 'unscanned'
      : record.unavailable ? 'unavailable'
      : record.error ? 'error'
      : names.length ? 'ok' : 'empty';
    rows.push({ id: screen.id, title: screen.title || screen.id, status, components: names });
  }
  const order = new Map(rows.map((row, index) => [row.id, index]));
  const components = [...merged.components.values()]
    .map((component) => ({
      key: component.key,
      name: component.name,
      screens: [...component.screens].sort((a, b) => (order.get(a) ?? 999) - (order.get(b) ?? 999)),
      files: [...component.files].sort(),
      parents: [...component.parents].map((key) => merged.components.get(key)?.name).filter(Boolean).sort(),
      children: [...component.children].map((key) => merged.components.get(key)?.name).filter(Boolean).sort(),
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
  const complete = rows.length > 0 && rows.every((row) => row.status !== 'unscanned');
  const reason = components.length ? null
    : canvas ? 'canvas'
    : !rows.length ? 'empty'
    : !complete ? 'unscanned'
    : 'none';
  return {
    available: components.length > 0,
    reason,
    complete,
    canvas: !!canvas,
    framework: merged.framework,
    scanned: rows.filter((row) => row.status !== 'unscanned').length,
    total: rows.length,
    screens: rows,
    components,
    tree: merged.tree,
    renames: renames || null,
  };
}
