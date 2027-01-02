// What exactly differs between two versions of one screen: its words, colors, type, corners, sizes, and what came or went. Pure:
// it gets what the bridge's look() saw in each (see bridge/flowstage-bridge.js), pairs the elements, and tells each change once.

const most = 300, MAX = 24; // children aligned at once; changes told
const box = (n) => !!(n.s.bg || n.s.border || n.s.shadow || n.i);
const ICON = new Set(['svg', 'path']);

/** Everything in an element as one string: equal when nothing differs. */
function sign(n, memo) {
  if (!memo.has(n)) memo.set(n, JSON.stringify([n.t, n.n, n.x, n.i, n.c.map((c) => sign(c, memo))]));
  return memo.get(n);
}
function likeness(a, b, memo) {
  if (a.n && b.n && a.n !== b.n) return 0;
  if (a.t !== b.t) return a.n && a.n === b.n ? 3 : 0;
  if (sign(a, memo) === sign(b, memo)) return 6;
  if (a.n && a.n === b.n) return 4;
  if (a.l && a.l === b.l) return 3.5;
  return a.k === b.k ? 2 : 1;
}
/** Two lists in the same order, as alike as can be → [[a, b]], with null where one has nothing like it. */
function align(a, b, memo) {
  if (a.length > most || b.length > most) return Array.from({ length: Math.max(a.length, b.length) }, (_, i) => [a[i] || null, b[i] || null]);
  const w = b.length + 1, sum = new Float64Array((a.length + 1) * w), like = new Float64Array((a.length + 1) * w);
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) {
    const at = i * w + j;
    like[at] = likeness(a[i], b[j], memo);
    sum[at] = Math.max(sum[at + w], sum[at + 1], like[at] ? sum[at + w + 1] + like[at] : 0);
  }
  const out = [];
  let i = 0, j = 0;
  while (i < a.length && j < b.length) {
    const at = i * w + j;
    if (like[at] && sum[at] === sum[at + w + 1] + like[at]) out.push([a[i++], b[j++]]);
    else if (sum[at] === sum[at + w]) out.push([a[i++], null]);
    else out.push([null, b[j++]]);
  }
  while (i < a.length) out.push([a[i++], null]);
  while (j < b.length) out.push([null, b[j++]]);
  return out;
}
const nameOf = (n) => (n.x || n.l ? `“${n.x || n.l}”` : n.n || (ICON.has(n.t) ? 'an icon' : n.t === 'img' ? 'a picture' : ''));
const all = (n) => [n, ...n.c.flatMap(all)];

/** a, b: { tree } → { list: [{ kind, from, to, n: how many, on: [names], icons: how many are icons }], more }. null when one could not be read. */
export function lookChanges(a, b) {
  if (!a?.tree || !b?.tree) return null;
  const memo = new Map(), groups = new Map(), gone = [], came = [], moved = [];
  const tell = (kind, from, to, n) => {
    const key = JSON.stringify([kind, from, to]), g = groups.get(key) || { kind, from, to, on: [], n: 0, icons: 0 }, name = nameOf(n) || (kind === 'new' || kind === 'gone' ? 'a shape' : '');
    groups.set(key, g); g.n++;
    if (ICON.has(n.t)) g.icons++;
    if (name && g.on.length < 12 && !g.on.includes(name)) g.on.push(name);
  };
  /** → whether its size changed, or that of something in it. */
  function pair(x, y) {
    let grew = false;
    const seen = !x.o || !y.o;
    for (const [p, q] of align(x.c, y.c, memo)) { if (p && q) grew = pair(p, q) || grew; else { grew = true; if (p) gone.push(p); else came.push(q); } }
    const size = Math.abs(x.r[2] - y.r[2]) >= 1 || Math.abs(x.r[3] - y.r[3]) >= 1;
    if (!seen) return grew || size;
    const words = x.x !== y.x;
    if (words) tell('text', x.x, y.x, y);
    if (x.i !== y.i) tell(ICON.has(y.t) ? 'icon' : 'picture', ICON.has(y.t) ? '' : x.i, ICON.has(y.t) ? '' : y.i, y);
    for (const k of new Set([...Object.keys(x.s), ...Object.keys(y.s)])) {
      if (x.s[k] === y.s[k] || (k === 'leading' && x.s.size !== y.s.size)) continue;
      // What is inherited is told where it can be seen: on words and icons.
      if (['color', 'size', 'weight', 'family', 'leading', 'spacing', 'style'].includes(k) && !(y.x && x.x) && !(k === 'color' && ICON.has(y.t))) continue;
      tell(k, x.s[k] ?? '', y.s[k] ?? '', y);
    }
    if (size && !grew && !words && box(y) && x.s.pad === y.s.pad) tell('box', `${x.r[2]} × ${x.r[3]}`, `${y.r[2]} × ${y.r[3]}`, y);
    if ((y.x || y.i) && (Math.abs(x.r[0] - y.r[0]) >= 1 || Math.abs(x.r[1] - y.r[1]) >= 1)) moved.push([x, y]);
    return grew || size;
  }
  pair(a.tree, b.tree);
  // What left one place and came back in another is the same thing, with something around it or in another order.
  const from = gone.flatMap(all), to = came.flatMap(all), twin = new Map(), taken = new Set();
  for (const same of [(x, y) => sign(x, memo) === sign(y, memo) && (x.x || x.i || x.c.length), (x, y) => x.n && x.n === y.n, (x, y) => x.x && x.x === y.x]) for (const y of to) {
    if (twin.has(y)) continue;
    const x = from.find((z) => !taken.has(z) && same(z, y));
    if (x) { twin.set(y, x); taken.add(x); }
  }
  const order = [...twin]; came.length = gone.length = 0;
  for (const [y, x] of order) {
    const was = { ...x, c: [] }, is = { ...y, c: [] };
    pair(was, is);
  }
  /** The topmost that has no twin and can be seen. Something around others that stayed is not news. */
  const news = (n, has, kind) => {
    if (has(n)) { for (const c of n.c) news(c, has, kind); return; }
    const inside = all(n).slice(1);
    if (!inside.some(has) && !n.o && (n.x || n.l || box(n) || ICON.has(n.t))) return tell(kind, '', '', n);
    for (const c of n.c) news(c, has, kind);
  };
  const roots = (list) => { const within = new Set(list.flatMap((n) => n.c)); return list.filter((n) => !within.has(n)); };
  for (const n of roots(to)) news(n, (x) => twin.has(x), 'new');
  for (const n of roots(from)) news(n, (x) => taken.has(x), 'gone');
  // Nothing but places: say how far.
  if (!groups.size) for (const [x, y] of moved) {
    const dx = Math.round(y.r[0] - x.r[0]), dy = Math.round(y.r[1] - x.r[1]), far = [dx && `${Math.abs(dx)}px ${dx > 0 ? 'right' : 'left'}`, dy && `${Math.abs(dy)}px ${dy > 0 ? 'down' : 'up'}`].filter(Boolean).join(', ');
    if (far) tell('moved', '', far, y);
  }
  const first = ['new', 'gone', 'text', 'picture', 'icon', 'color', 'bg', 'border', 'radius', 'size', 'weight', 'family', 'style', 'spacing', 'leading', 'shadow', 'pad', 'gap', 'opacity', 'box', 'moved'];
  const list = [...groups.values()].sort((x, y) => first.indexOf(x.kind) - first.indexOf(y.kind) || y.n - x.n);
  return { list: list.slice(0, MAX), more: Math.max(0, list.length - MAX) };
}
