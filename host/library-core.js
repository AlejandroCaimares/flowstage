// Design-system library (pure): what a project copied from a design system, and what a pull would change.
// Tokens are compared by path against `base`, the library's tokens at the last sync. A token the project changed
// since then is an override: a pull keeps it and says so. No file or network access here.

/**
 * The comparable part of a token: type plus its own definition. An alias is compared by what it points at, not by the
 * value it resolves to, so changing a primitive does not also flag every token that aliases it.
 */
export const tokenSig = (t) => {
  const modes = t.modes ?? {};
  const own = t.aliasOf || t.modeAliasOf
    ? { a: t.aliasOf ?? null, ma: t.modeAliasOf ?? null, m: Object.fromEntries(Object.entries(modes).filter(([k, v]) => !t.modeAliasOf?.[k] && (!t.aliasOf || v !== t.value))), v: t.aliasOf ? null : t.value ?? null }
    : { v: t.value ?? null, m: modes };
  return JSON.stringify({ ...own, t: t.type ?? null });
};

/** Token objects as /__fs/tokens serves them -> Map path -> signature. */
export const signatures = (tokens) => new Map(tokens.map((t) => [t.path, tokenSig(t)]));

/**
 * Three-way compare. base: Map (library at last sync), next: Map (library now), local: Map (project now).
 * added/changed/removed = what a pull will do; kept = library changes skipped because the project overrides
 * that token; overrides = every token the project changed or added itself.
 */
export function diffLibrary(base, next, local) {
  const added = [], changed = [], removed = [], kept = [], overrides = [];
  for (const [path, sig] of next) {
    if (!base.has(path)) {
      if (!local.has(path)) added.push({ path });
      else if (local.get(path) !== sig) kept.push({ path, why: 'The project already has its own value.' });
    } else if (base.get(path) !== sig) {
      if (local.has(path) && local.get(path) !== base.get(path)) kept.push({ path, why: 'The project changed it.' });
      else changed.push({ path, from: base.get(path), to: sig });
    }
  }
  for (const path of base.keys()) {
    if (next.has(path)) continue;
    if (local.has(path) && local.get(path) !== base.get(path)) kept.push({ path, why: 'The project changed it.' });
    else if (local.has(path)) removed.push({ path });
  }
  for (const [path, sig] of local) if (!base.has(path) || base.get(path) !== sig) overrides.push(path);
  return { added, changed, removed, kept, overrides, empty: !added.length && !changed.length && !removed.length };
}

const isLeaf = (n) => n && typeof n === 'object' && '$value' in n;
const isGroup = (n) => n && typeof n === 'object' && !Array.isArray(n) && !isLeaf(n);
const clone = (x) => JSON.parse(JSON.stringify(x));

/** Walk a DTCG file: [{ path, node, parent, key }] for each token. */
export function dtcgLeaves(json, prefix = []) {
  const out = [];
  for (const [key, node] of Object.entries(json || {})) {
    if (key.startsWith('$')) continue;
    if (isLeaf(node)) out.push({ path: [...prefix, key].join('.'), node, parent: json, key });
    else if (isGroup(node)) out.push(...dtcgLeaves(node, [...prefix, key]));
  }
  return out;
}

/**
 * Merge a library DTCG file into the project's copy. Tokens in `keep` (overrides) are left alone; library tokens
 * are added or updated; tokens the library dropped are removed unless kept. Returns { json, touched }.
 */
export function mergeDtcg(local, library, keep = new Set()) {
  const out = clone(local);
  const have = new Map(dtcgLeaves(out).map((l) => [l.path, l]));
  const want = dtcgLeaves(library);
  const wanted = new Set(want.map((l) => l.path));
  let touched = 0;
  for (const l of want) {
    if (keep.has(l.path)) continue;
    const mine = have.get(l.path);
    if (mine) {
      if (JSON.stringify(mine.node) !== JSON.stringify(l.node)) { mine.parent[mine.key] = clone(l.node); touched++; }
      continue;
    }
    let at = out;
    const parts = l.path.split('.');
    for (const part of parts.slice(0, -1)) { if (!isGroup(at[part])) at[part] = {}; at = at[part]; }
    at[parts.at(-1)] = clone(l.node);
    touched++;
  }
  for (const [path, l] of have) {
    if (wanted.has(path) || keep.has(path)) continue;
    delete l.parent[l.key];
    touched++;
  }
  return { json: out, touched };
}

/** One line for toasts and the CLI. */
export const diffSummary = (d) => d.empty && !d.kept.length ? 'Up to date.'
  : [d.added.length && `${d.added.length} added`, d.changed.length && `${d.changed.length} changed`, d.removed.length && `${d.removed.length} removed`,
    d.kept.length && `${d.kept.length} kept as overrides`].filter(Boolean).join(' · ');
