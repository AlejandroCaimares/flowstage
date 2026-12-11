// Sign-off: a review status per screen and per flow (Draft → In review → Approved | Changes requested).
// Shared by the host (browser) and the CLI (Node). No DOM.
//
// Storage: no new file and no new op. Each status change is one comment in comments.json with a `signoff` field,
// added with the existing "add" op, so it travels every way comments already do (the dev server, guests on --host,
// published links and their sync, shared copies and `comments import`), even through hosts published before this existed.
//   Comment.signoff = { of: 'screen' | 'flow', status: 'review' | 'approved' | 'changes' | 'draft', hash, title }
//   Comment.anchor  = { view: 'prototype', screen, scope: 'screen' }  |  { view: 'flow', flow, scope: 'flow' }  (no pin)
//   Comment.text    = the note ('' allowed, except for 'changes')
// The records are never edited: the newest one is the status, the rest is the history. "Changes requested" can be sent
// to the agent like any comment (the "send" op), and its task is that same record.
// hash = entryHash(the screen's or flow's manifest entry when it was recorded): an approval of an entry that has changed
// since reads "Changed since approved". Only the manifest entry is hashed; the app's own code is not seen.

export const SIGNOFF = ['draft', 'review', 'approved', 'changes'];
export const SIGNOFF_LABEL = { draft: 'Draft', review: 'In review', approved: 'Approved', changes: 'Changes requested', stale: 'Changed since approved' };
/** The order statuses are listed in summaries. */
export const SIGNOFF_ORDER = ['approved', 'stale', 'review', 'changes', 'draft'];

/** JSON with object keys sorted, so the same entry always hashes the same (key order in flowstage.json doesn't matter). */
export function stableJson(v) {
  if (Array.isArray(v)) return '[' + v.map((x) => (x === undefined ? 'null' : stableJson(x))).join(',') + ']';
  if (v && typeof v === 'object') return '{' + Object.keys(v).filter((k) => v[k] !== undefined).sort().map((k) => JSON.stringify(k) + ':' + stableJson(v[k])).join(',') + '}';
  return JSON.stringify(v ?? null);
}

/** A short hash of a manifest entry (cyrb53: synchronous, the same in the browser and Node, no crypto needed). */
export function entryHash(entry) {
  const s = stableJson(entry ?? null);
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) {
    const ch = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16).padStart(14, '0');
}

export const signoffAnchor = (of, id) => (of === 'flow' ? { view: 'flow', flow: id, scope: 'flow' } : { view: 'prototype', screen: id, scope: 'screen' });
export const isSignoff = (c) => !!(c && c.signoff && SIGNOFF.includes(c.signoff.status));
/** "screen:menu" / "flow:order": what a sign-off record is about. */
export const signoffKey = (c) => (c.signoff.of === 'flow' ? 'flow:' + c.anchor?.flow : 'screen:' + c.anchor?.screen);

/** The manifest entry a status is about: a screen or a flow, by id. */
export const entryOf = (manifest, of, id) => ((of === 'flow' ? manifest?.flows : manifest?.screens) || []).find((x) => x.id === id) || null;

/**
 * A new status change, as a comment to add. Throws when it can't be recorded.
 * opts: { of, target (the screen or flow id), status, note, author, entry (the manifest entry now), id (the comment's), at }
 */
export function signoffComment({ of, target, status, note = '', author, entry, id, at, title }) {
  if (!['screen', 'flow'].includes(of)) throw new Error('sign-off is on a screen or a flow');
  if (!target) throw new Error('sign-off needs the screen or flow id');
  if (!SIGNOFF.includes(status)) throw new Error(`unknown status ${JSON.stringify(status)}`);
  note = String(note || '').trim();
  if (status === 'changes' && !note) throw new Error('Changes requested needs a note: say what to change.');
  return {
    id, anchor: signoffAnchor(of, target), text: note, author: author || 'Someone', created: at || new Date().toISOString(),
    signoff: { of, status, hash: entryHash(entry), title: (entry && entry.title) || title || target },
  };
}

/** Every status change on one screen or flow, oldest first (ties keep the store's order). */
export function historyOf(store, of, id) {
  const key = (of === 'flow' ? 'flow:' : 'screen:') + id;
  return (store?.comments || []).map((c, i) => [c, i]).filter(([c]) => isSignoff(c) && c.signoff.of === of && signoffKey(c) === key)
    .sort((a, b) => (Date.parse(a[0].created) || 0) - (Date.parse(b[0].created) || 0) || a[1] - b[1]).map(([c]) => c);
}

/**
 * Where a screen or flow stands: the newest record wins. hash = the entry's hash now (omit it to skip the check).
 * → { status, shown (status, or 'stale' for an approval of an entry that changed), stale, by, at, note, record, history }
 */
export function reduceSignoff(history, hash) {
  const last = history[history.length - 1] || null;
  const status = last ? last.signoff.status : 'draft';
  const stale = !!(last && status === 'approved' && hash != null && last.signoff.hash !== hash);
  return { status, shown: stale ? 'stale' : status, stale, by: last ? last.author || null : null, at: last ? last.created : null, note: last ? last.text || '' : '', record: last, history };
}

/** The status of one screen or flow in a store, checked against the manifest as it is now. */
export function signoffOf(store, manifest, of, id) {
  const entry = entryOf(manifest, of, id);
  return reduceSignoff(historyOf(store, of, id), entry ? entryHash(entry) : null);
}

/** Every screen and flow with its status, and the counts (by shown status) for a summary. */
export function signoffReport(store, manifest) {
  const rows = (of, list) => (list || []).filter((x) => x && x.id).map((x) => ({ of, id: x.id, title: x.title || x.id, ...signoffOf(store, manifest, of, x.id) }));
  const screens = rows('screen', manifest?.screens), flows = rows('flow', manifest?.flows);
  return { screens, flows, counts: { screens: countBy(screens), flows: countBy(flows), all: countBy([...screens, ...flows]) } };
}
export function countBy(rows) {
  const n = Object.fromEntries(SIGNOFF_ORDER.map((k) => [k, 0]));
  for (const r of rows) n[r.shown]++;
  return n;
}
/** "8 approved · 2 changes requested · 3 draft" (zeros left out). */
export function summaryText(counts) {
  const words = { approved: 'approved', stale: 'changed since approved', review: 'in review', changes: 'changes requested', draft: 'draft' };
  return SIGNOFF_ORDER.filter((k) => counts[k]).map((k) => `${counts[k]} ${words[k]}`).join(' · ') || 'nothing to review';
}
