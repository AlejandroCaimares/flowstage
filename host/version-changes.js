// What differs between two versions, on one board (version-board.js): a section for before and a section for after, each with all of
// it. The whole canvas, a whole flow, and the components and the design tokens that changed. One tab for each kind.
import { h } from './util.js';
import { whereNow } from './tweaks.js';
import { flowArrows } from './flow-cards.js';
import { TOKEN_SECTIONS, blurCss, displayValue, lengthPx, shadowCss, typographyCss } from './tokens-core.js';
import { versionBoard } from './version-board.js';
import { versionPlayer } from './version-player.js';
import { noteOf, tokenBehind } from './version-note.js';
import { canvasLayout, flowPair, flowsIn, gridPlaces, secondAt } from './version-board-core.js';

const many = (n, one) => `${n} ${n === 1 ? one : one + 's'}`;
const KINDS = [['screens', 'Screens', 'screen'], ['components', 'Components', 'component'], ['tokens', 'Tokens', 'token'], ['flows', 'Flows', 'flow']];
const IS = { new: 'New', gone: 'Removed', changed: 'Changed' }, PART = { w: 320, h: 180 }, TOKEN = { w: 250, h: 138 };

/** One JSON value per line, as they come. */
async function lines(res, each) {
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  for (let rest = ''; ;) {
    const { value, done } = await reader.read();
    if (done) return;
    const list = (rest + value).split('\n');
    rest = list.pop();
    for (const x of list) if (x) each(JSON.parse(x));
  }
}

/** A token's value, drawn. null when only words can say it. */
export function drawToken(t, value) {
  if (value === undefined) return null;
  const box = (cls, style) => { const el = h('i', { class: 'vt-' + cls }); Object.assign(el.style, style); return el; }, px = lengthPx(value), p = t.path.toLowerCase();
  if (t.section === 'color') return box('color', { backgroundColor: String(value) });
  if (t.section === 'type') {
    const style = typeof value === 'object' ? typographyCss(value) : /famil/.test(p) || t.type === 'fontFamily' ? { fontFamily: String(value) } : /weight/.test(p) || t.type === 'fontWeight' ? { fontWeight: value } : /leading|line/.test(p) ? { lineHeight: value } : /spacing|tracking/.test(p) ? { letterSpacing: String(value) } : px != null ? { fontSize: px + 'px' } : null;
    if (!style) return null;
    const el = box('type', style); el.textContent = style.lineHeight && typeof value !== 'object' ? 'Two lines\nof text' : 'Aa'; return el;
  }
  if (t.section === 'effect') return /blur/.test(p) && typeof value !== 'object' && !/\s/.test(String(value).trim()) ? box('blur', { filter: blurCss(value) }) : box('card', { boxShadow: shadowCss(value) });
  if (px == null) return t.section === 'border' && value && typeof value === 'object' ? box('card', { border: `${value.width ?? '1px'} ${value.style ?? 'solid'} ${value.color ?? 'currentColor'}` }) : null;
  if (t.section === 'radius') return box('corner', { borderTopLeftRadius: Math.min(px, 56) + 'px' });
  if (t.section === 'border') return box('card', { border: `${px}px solid currentColor` });
  return t.section === 'spacing' ? box('bar', { width: Math.max(1, Math.min(px, 120)) + 'px' }) : null;
}

/** trees: { before, after }. label: the names of the two. list: an element for what the open tab found. onReady(): all is known. → the element that shows it. */
export function showChanges(ctx, { trees: { before, after }, label, theme, signal, list, onReady }) {
  const kinds = Object.fromEntries(KINDS.map(([id]) => [id, { total: null, known: 0, same: 0, found: [], failed: [], all: new Map() }]));
  const sides = before ? ['before', 'after'] : ['after'], tree = { before, after }, name = { before: label[0], after: label[1] };
  let tab = 'screens', chosen = false, over = false, later = 0, playing = false, canvas = null, changes = [], drawn = 0; // later: flows that are played when the person opens their tab
  const tabs = h('div', { class: 'seg vv-tabs', role: 'tablist' }), count = h('p', { class: 'vv-count', role: 'status' }), cause = h('div', { class: 'vv-cause' }), none = h('p', { class: 'vv-none', hidden: true });
  const board = versionBoard(`${label[0]} and ${label[1].toLowerCase()}`);
  // The same flows in two ways: on the canvas, or played in both versions at once.
  let player = null;
  const view = h('div', { class: 'seg vv-view', role: 'group', 'aria-label': 'View', hidden: true }, ...[['canvas', 'Canvas'], ['play', 'Play']].map(([id, text]) => h('button', { 'data-fs': 'version-view-' + id, 'aria-pressed': String(id === 'canvas'), class: id === 'canvas' ? 'on' : '', onclick: () => (id === 'play' ? playFlow() : showCanvas()) }, text)));
  const el = h('div', { class: 'vv-changes' }, board.el, h('header', { class: 'vv-head' }, view, tabs, h('div', { class: 'vv-says' }, count, cause)), none, board.zoom);

  const src = (side, x) => `__fs/git/screen.png?${new URLSearchParams({ tree: tree[side], theme, ...x })}`;
  const choose = (id) => { if (id !== tab) { fresh = true; picked = ''; } tab = id; chosen = true; paint(); rest(); };
  let fresh = true;
  const isPlayed = () => el.classList.contains('playing');
  const viewing = (id) => { for (const b of view.children) { const on = b.dataset.fs.endsWith(id); b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); } el.classList.toggle('playing', id === 'play'); if (player) player.el.hidden = id !== 'play'; picked = ''; markList(); };
  /** id: a flow, or the one that was there, or the first that differs. row: play that step. */
  function playFlow(id, row) {
    if (!player) { player = versionPlayer(ctx, { trees: { before, after }, label, theme, signal, canvas: () => canvas, told: () => kinds.flows.all, moved: markList }); el.append(player.el); }
    viewing('play'); player.shown();
    const list = flowsIn(canvas.before, canvas.after, kinds.flows.all);
    id ??= player.flow() ?? (list.find((f) => f.is !== 'same') || list[0]).id;
    if (row !== undefined || id !== player.flow()) player.open(id, row ?? 0, !!row);
    choose('flows');
  }
  /** Back to the board, at the flow that was played. */
  function showCanvas() {
    player?.pause(); viewing('canvas');
    if (player) requestAnimationFrame(() => requestAnimationFrame(() => board.look(ofFlow(player.flow()))));
  }
  function paint() {
    const all = KINDS.filter(([id]) => kinds[id].total || kinds[id].failed.length), had = tab;
    if (all.length && !all.some(([id]) => id === tab)) tab = all[0][0];
    // Nothing to see where the person is: go to where there is something, unless they chose.
    if (over && !chosen && !kinds[tab].found.length && !(tab === 'screens' && moved())) tab = all.find(([id]) => kinds[id].found.length)?.[0] || tab;
    if (had !== tab) fresh = true;
    const keep = tabs.contains(document.activeElement);
    tabs.replaceChildren(...all.map(([id, title]) => { const k = kinds[id], busy = k.known < k.total; return h('button', { role: 'tab', 'aria-selected': String(id === tab), class: (id === tab ? 'on' : '') + (!busy && !k.found.length && !(id === 'flows' && later) ? ' none' : ''), 'data-fs': 'version-tab-' + id, onclick: () => choose(id) }, title, k.found.length || (!busy && !(id === 'flows' && later)) ? h('b', null, String(k.found.length)) : busy ? h('i', { class: 'git-spin' }) : null); }));
    if (keep) tabs.querySelector('.on')?.focus();
    const k = kinds[tab], one = KINDS.find(([id]) => id === tab)[2], busy = k.known < k.total, n = k.found.length;
    count.textContent = k.total === null ? 'Loading…' : busy ? (tab !== 'flows' ? `Looking at ${k.known + 1} of ${many(k.total, one)}…` : over ? `Playing ${many(k.total - k.known, 'flow')} in both versions…` : 'Flows are played after the components…') : !k.total && !k.failed.length ? 'Nothing to show in this version.'
      : [n ? (before ? `${many(n, one)} changed` : many(n, one)) : k.failed.length >= k.total ? '' : `Every ${one} looks the same`, tab === 'screens' && moved() ? 'the canvas is arranged differently' : '', n && k.same ? tab === 'tokens' ? `${k.same} the same` : `${k.same} look${k.same === 1 ? 's' : ''} the same` : '', k.failed.length ? `${tab === 'tokens' ? 'Tokens' : many(k.failed.length, one)} could not be shown: ${k.failed[0]}` : '', tab === 'components' && n + k.same ? 'shown in their usual state' : ''].filter(Boolean).join(' · ');
    count.classList.toggle('busy', busy || k.total === null);
    // What may have caused it: a token is the smallest change that shows everywhere.
    const t = tab === 'tokens' ? [] : kinds.tokens.found;
    cause.hidden = !t.length;
    cause.replaceChildren(...(t.length ? [h('button', { class: 'btn', 'data-fs': 'version-cause', onclick: () => choose('tokens') }, h('span', null, `${many(t.length, 'token')} changed too`), ...t.filter((x) => x.section === 'color' && x.is === 'changed').slice(0, 5).map((x) => h('span', { class: 'vv-dots', title: x.path }, drawToken(x, x.values[0].before), drawToken(x, x.values[0].after))))] : []));
    view.hidden = !canvas || !flowsIn(canvas.before, canvas.after).length;
    player?.refresh();
    paintList();
    drawn ||= requestAnimationFrame(draw);
  }

  // ---------- the list beside the board: what the open tab found ----------
  let picked = '', listed = '', marked = '', rows = [], only = '', shown = ''; // only: the side the person asked for, kept for the next one; shown: the side the board went to
  const turn = h('div', { class: 'seg vv-turn', role: 'group', 'aria-label': 'Which version to go to' }, ...sides.map((k) => h('button', { 'data-fs': 'version-go-' + k, onclick: () => { only = k; goTo(rows.find((r) => r.id === picked)); } }, name[k])));
  const ofFlow = (id) => (i) => i.key === `flow/${id}/before` || i.key === `flow/${id}/after`;
  /** → [{ id, title, is, says, find(item of the board) }]. A flow is followed by its steps that differ: those have step, a row of the player. */
  function rowsOf() {
    const found = [...kinds[tab].found].sort((a, b) => a.no - b.no);
    if (tab === 'tokens') return TOKEN_SECTIONS.flatMap(([id]) => found.filter((t) => t.section === id)).map((t) => {
      const v = t.values[0], said = (x) => displayValue(x, t.type);
      return { id: `${t.brand}/${t.path}`, title: t.path, is: t.is, t, says: [v.before, v.after].filter((x) => x !== undefined).map(said).join(' → '), find: (i) => i.t?.path === t.path && i.t.brand === t.brand };
    });
    if (tab === 'flows') return found.flatMap((x) => {
      const steps = x.steps.map((s, step) => ({ ...s, step })).filter((s) => s.is !== 'same');
      return [{ id: x.id, title: x.title, is: x.is, flow: x.id, step: 0, head: true, steps: x.steps, says: before && x.is === 'changed' ? many(steps.length, 'step') : '', find: ofFlow(x.id) },
        ...steps.map((s) => ({ id: `${x.id}/${s.step}`, title: s.title, is: s.is, flow: x.id, step: s.step, n: [s.before, s.after], what: s.what, find: (i) => i.type === 'card' && i.id === `${x.id}/${s.step}` }))];
    });
    return found.map((x) => ({ id: x.id, title: x.title, is: x.is, what: x.what, find: (i) => i.type === 'card' && i.id === x.id }));
  }
  function goTo(row) {
    picked = row.id;
    if (isPlayed()) player.go(row.flow, row.step);
    else {
      if (drawn) { cancelAnimationFrame(drawn); draw(); } // drawn later, it would fit the whole board again
      shown = board.look(row.find, true, only);
    }
    markList();
  }
  function paintList() {
    if (!list) return;
    rows = rowsOf();
    const one = KINDS.find(([id]) => id === tab)[2], sign = JSON.stringify([tab, rows]);
    if (sign === listed) return markList();
    listed = sign; marked = '';
    const held = list.contains(document.activeElement) ? document.activeElement.dataset.change : null, n = kinds[tab].found.length;
    list.hidden = !rows.length;
    list.replaceChildren(h('b', null, many(n, one) + (before ? ' changed' : '')), h('ul', null, ...rows.map((r) => h('li', null, h('div', { class: 'vv-line' }, h('button', { class: `vv-it ${before ? r.is : ''}${r.flow && !r.head ? ' step' : ''}${r.head ? ' head' : ''}`, 'data-fs': 'version-change', 'data-change': r.id, title: [r.title, r.says].filter(Boolean).join(' · '), onclick: () => goTo(r) },
      r.t?.section === 'color' ? h('span', { class: 'vv-dots' }, ...['before', 'after'].map((s) => drawToken(r.t, r.t.values[0][s]))) : before && !r.head ? h('i', { class: 'vv-is' }) : null,
      h('span', { class: 'sw-nm' }, r.title, r.t ? h('small', null, r.says) : null), !before ? null : h('small', null, r.says && !r.t ? r.says : IS[r.is])))))));
    if (held !== null) [...list.querySelectorAll('button')].find((b) => b.dataset.change === held)?.focus({ preventScroll: true });
    markList();
  }
  let note = null, noted = '';
  /** '13 screens and 2 components': what differs because of a token. */
  function seenOn(t) {
    const same = (x) => x?.path === t.path && x.brand === t.brand;
    return KINDS.slice(0, 2).map(([id, , one]) => [kinds[id].found.filter((x) => x.what?.list.some((c) => same(tokenBehind(c, kinds.tokens.found)))), one]).filter(([list]) => list.length)
      .map(([list, one]) => (list.length > 3 ? many(list.length, one) : list.map((x) => x.title).join(', '))).join(' and ');
  }
  /** What exactly changed, under the one that is shown. */
  function writeNote(row, button) {
    const tokens = kinds.tokens.found, seen = row?.t ? seenOn(row.t) : '', sign = row ? JSON.stringify([row.id, tab, listed.length, tokens.length, isPlayed(), seen]) : '';
    if (note?.isConnected && sign === noted) return;
    note?.remove(); note = null; noted = sign;
    if (!row || !before) return;
    note = noteFor(row, isPlayed() ? null : toToken, seen);
    button.closest('li').append(note);
  }
  const toToken = (t) => { choose('tokens'); goTo(rows.find((r) => r.t.path === t.path && r.t.brand === t.brand)); };
  /** open(token): go to the token behind a change, or none. */
  function noteFor(row, open, seen) {
    const stepIn = (k, n) => (n ? canvas[k]?.manifest.flows?.find((f) => f.id === row.flow)?.steps?.[n - 1] : null);
    return noteOf(row, { one: KINDS.find(([id]) => id === tab)[2], tokens: kinds.tokens.found, seen, open, step: row.n ? { a: stepIn('before', row.n[0]), b: stepIn('after', row.n[1]) } : null });
  }
  /** Which one is shown: the one that was clicked, or the step that is played. */
  function markList() {
    if (!list) return;
    const all = [...list.querySelectorAll('.vv-it')], at = player && isPlayed() ? [`${player.flow()}/${player.row()}`, player.flow()] : [picked], on = at.map((id) => all.find((b) => b.dataset.change === id)).find(Boolean);
    for (const b of all) { if (b === on) b.setAttribute('aria-current', 'true'); else b.removeAttribute('aria-current'); }
    const now = on?.dataset.change || '';
    // What is in both versions can be seen in either. Played, both are there already.
    const row = rows.find((r) => r.id === now);
    writeNote(row, on);
    if (now && !isPlayed() && before && row?.is === 'changed') {
      if (turn.parentNode !== on.parentNode) on.after(turn);
      for (const b of turn.children) { const is = b.dataset.fs.endsWith(shown); b.classList.toggle('on', is); b.setAttribute('aria-pressed', String(is)); }
    } else turn.remove();
    if (now !== marked && now) { on.closest('li').scrollIntoView({ block: 'nearest' }); on.scrollIntoView({ block: 'nearest' }); }
    marked = now;
  }

  // ---------- the board ----------
  let arranged = null, recount = null; // recount: the closer look says how many there are, and more may still come
  /** The same screens in other places. */
  function moved() {
    if (!canvas?.before || !canvas.after) return false;
    const where = (c) => JSON.stringify(canvasLayout(c).sections.map((s) => [s.title, s.x, s.y, s.w, s.h]).concat(canvasLayout(c).cards.map((x) => [x.id, x.x, x.y])));
    const same = (k) => JSON.stringify((canvas[k].manifest.screens || []).map((s) => [s.id, s.device, s.notes]));
    return arranged ??= same('before') === same('after') && where(canvas.before) !== where(canvas.after);
  }
  const DREW = { screens: wholeCanvas, components: parts, tokens, flows };
  function draw() {
    drawn = 0;
    if (signal.aborted) return;
    changes = [];
    // Names keep their size on screen, so how much room they need depends on how far away the board is seen.
    let room = 160, model;
    for (let i = 0; i < 2; i++) { changes = []; model = DREW[tab](room); const v = board.view(), z = Math.min(1, v.w / model.w, v.h / model.h); room = Math.min(900, Math.max(64, 62 / z)); }
    board.show(model, fresh && model.items.length > 0);
    if (model.items.length) fresh = false;
    recount?.();
    const k = kinds[tab];
    none.hidden = !!model.items.length || k.total === null || k.known < k.total;
    none.textContent = k.total ? count.textContent : 'Nothing to show in this version.';
  }
  const shift = (items, x, y) => items.map((i) => ({ ...i, x: i.x + x, y: i.y + y }));
  /** One section for each version, around what is in them. a, b: { w, h, items } | null. */
  function two(a, b, room, { title, notes = {}, under } = {}) {
    const pad = 40, head = (s) => (s.names ? room : pad), box = (s) => ({ w: s.w + pad * 2, h: s.h + head(s) + pad });
    const part = (k, s, at) => [{ key: `${title?.key || tab}/${k}`, type: 'section', part: k, ...at, ...box(s), title: title ? `${name[k]} · ${title.text}` : name[k], note: notes[k], color: k === 'before' ? 'gray' : 'blue', ...(title?.play && (k === 'after' || !b) ? { play: title.play } : {}) }, ...shift(s.items, at.x + pad, at.y + head(s))];
    if (!a || !b) return { ...box(a || b), items: part(a ? 'before' : 'after', a || b, { x: 0, y: 0 }) };
    const gap = under ? room : Math.max(120, room), to = under ? { x: 0, y: box(a).h + gap } : secondAt(box(a), box(b), board.view(), gap);
    return { w: Math.max(box(a).w, to.x + box(b).w), h: Math.max(box(a).h, to.y + box(b).h), items: [...part('before', a, { x: 0, y: 0 }), ...part('after', b, to)] };
  }
  /** What a card says about itself when only some differ: a mark on those, and the rest steps back. */
  const marks = (is, some) => (!before || !is || !some ? {} : is === 'same' ? { look: changes.some((x) => x.is !== 'same') ? 'same' : '' } : { look: 'differs', chip: IS[is], tone: is === 'gone' ? 'gone' : '' });
  const look = (x) => { const one = { title: x.title, play: x.play, where: x.where, is: x.is, a: x.a, b: x.b, row: x.row || x }; if (x.is !== 'same') changes.push(one); return Object.assign(() => closer(one), { is: x.is }); };

  function wholeCanvas(room) {
    if (!canvas) return { w: 1, h: 1, items: [] };
    const k = kinds.screens, opens = new Map();
    for (const x of [...k.all.values()].sort((a, b) => a.no - b.no)) if (x.is !== 'error') opens.set(x.id, look({ ...x, a: before && x.is !== 'new' ? src('before', { screen: x.id }) : null, b: x.is !== 'gone' ? src('after', { screen: x.id }) : null }));
    const side = (s) => {
      if (!canvas[s]) return null;
      const all = canvasLayout(canvas[s], room);
      return { w: all.w, h: all.h, names: all.sections.length, items: [...all.sections.map((x) => ({ ...x, key: `screens/${s}/${x.id}`, type: 'section' })), ...all.cards.map((c) => {
        const x = k.all.get(c.id), ok = x && x.is !== 'error';
        return { ...c, key: `screens/${s}/${c.key}`, type: 'card', side: s, alt: `${c.title}, ${name[s].toLowerCase()}`, src: ok ? src(s, { screen: c.id }) : null, error: x?.error, open: ok ? opens.get(c.id) : null, ...(x ? marks(x.is, k.same > 0 || x.is !== 'changed') : {}), spots: s === 'after' && ok ? x.where : null };
      })] };
    };
    return two(side('before'), side('after'), room);
  }
  function parts() {
    const list = [...kinds.components.found].sort((a, b) => a.no - b.no);
    if (!list.length) return { w: 1, h: 1, items: [] };
    const { at, w, h: high } = gridPlaces(list.length, { w: PART.w, h: PART.h + 44 });
    const opens = list.map((x) => look({ ...x, a: before && x.is !== 'new' ? src('before', { screen: x.id }) : null, b: x.is !== 'gone' ? src('after', { screen: x.id }) : null }));
    const side = (s) => ({ w, h: high, items: list.map((x, i) => {
      const hole = s === 'before' ? x.is === 'new' && 'Not there yet' : x.is === 'gone' && 'Removed';
      return { key: `components/${s}/${x.id}`, type: 'card', side: s, id: x.id, title: x.title, alt: `${x.title}, ${name[s].toLowerCase()}`, x: at[i].x, y: at[i].y + 44, ...PART, src: hole ? null : src(s, { screen: x.id }), hole: hole || null, open: opens[i], spots: s === 'after' ? x.where : null, ...(x.is === 'changed' || !before ? {} : { chip: IS[x.is], tone: x.is }) };
    }) });
    return two(before ? side('before') : null, side('after'), 120);
  }
  function tokens(room) {
    const list = kinds.tokens.found, side = (s) => {
      const items = []; let y = 0, wide = 0;
      for (const [id, title] of TOKEN_SECTIONS) {
        const some = list.filter((t) => t.section === id).flatMap((t) => t.values.map((v, i) => [t, v, i]));
        if (!some.length) continue;
        const grid = gridPlaces(some.length, TOKEN, 16, Math.min(4, Math.ceil(Math.sqrt(list.length * 1.4))));
        items.push({ key: `tokens/${s}/${id}`, type: 'section', x: 0, y, w: grid.w + 48, h: grid.h + 48, title });
        some.forEach(([t, v, i], n) => items.push({ key: `tokens/${s}/${id}/${t.brand}/${t.path}/${i}`, type: 'own', side: s, x: grid.at[n].x + 24, y: y + grid.at[n].y + 24, ...TOKEN, t, v, el: () => tokenCard(t, v, s) }));
        y += grid.h + 48 + Math.min(room, 110); wide = Math.max(wide, grid.w + 48);
      }
      return { w: wide, h: Math.max(0, y - Math.min(room, 110)), names: true, items };
    };
    return list.length ? two(side('before'), side('after'), Math.min(room, 110)) : { w: 1, h: 1, items: [] };
  }
  function tokenCard(t, v, s) {
    const value = v[s], said = value === undefined ? (s === 'before' ? 'Not there yet' : 'Removed') : displayValue(value, t.type);
    return h('article', { class: 'vt-card-of' + (value === undefined ? ' hole' : ''), 'data-token': t.path, title: t.description || null }, h('div', { class: 'vt-show' }, value === undefined ? h('small', null, said) : drawToken(t, value) || h('b', null, said)),
      h('b', null, t.path), h('small', null, value === undefined ? '' : said, [t.brand, v.every ? '' : `${v.modes.join(', ')} only`].filter(Boolean).map((x) => ` · ${x}`).join('')));
  }
  function flows(room) {
    const items = []; let y = 0, w = 1;
    for (const x of [...kinds.flows.found].sort((a, b) => a.no - b.no)) {
      const pair = flowPair(x.id, x.steps, canvas.before, canvas.after), url = (s, n) => (n === null ? null : src(s, { flow: x.id, n }));
      const opens = x.steps.map((s, i) => look({ play: () => playFlow(x.id, i), title: `${x.title} · ${s.title}`, is: s.is, where: s.where, row: { is: s.is, what: s.what, flow: x.id, step: i, n: [s.before, s.after] }, a: before ? url('before', s.before) : null, b: url('after', s.after) }));
      const n = x.steps.filter((s) => s.is !== 'same').length;
      const side = (s) => {
        const { h: high, cards } = pair[s], real = cards.filter((c) => !c.hole);
        if (!real.length) return null;
        return { w: pair.w - 80, h: high - 80, items: [...cards.map((c, i) => ({ key: `flows/${x.id}/${s}/${i}`, type: 'card', side: s, id: `${x.id}/${i}`, x: c.x - 40, y: c.y - 40, w: c.w, h: c.h, open: opens[i],
          ...(c.hole ? { title: '', hole: s === 'before' ? 'Not there yet' : 'Removed' } : { n: c.n, title: c.title, notes: c.notes, src: url(s, c.n), alt: `${c.title}, ${name[s].toLowerCase()}`, ...marks(c.is, n < x.steps.length || c.is !== 'changed'), spots: c.where }) })),
          { key: `flows/${x.id}/${s}/arrows`, type: 'arrows', x: -40, y: -40, w: pair.w, h: high, html: flowArrows(real, new Map(Object.entries(x.spots?.[s] || {}).map(([n, spot]) => [Number(n), spot]))) }] };
      };
      const both = two(before ? side('before') : null, side('after'), room, { title: { key: 'flow/' + x.id, text: x.title, play: () => playFlow(x.id) }, under: true, notes: { after: !before ? '' : IS[x.is] === 'Changed' ? `${n} of ${many(x.steps.length, 'step')} changed` : IS[x.is], before: before && x.is === 'gone' ? 'Removed' : '' } });
      items.push(...shift(both.items, 0, y)); y += both.h + room * 1.6; w = Math.max(w, both.w);
    }
    return { w, h: Math.max(1, y - room * 1.6), items };
  }

  // ---------- a closer look ----------
  /** One thing at full size, before beside after; the arrows go through everything that changed. */
  function closer(one) {
    const where = () => changes.findIndex((x) => x.title === one.title && x.b === one.b && x.a === one.a), head = h('b'), at = h('span', { class: 'vv-at' }), pair = h('div', { class: 'vv-pair' }), said = h('aside', { class: 'vv-said', 'aria-label': 'What changed' });
    const go = (by) => { const i = where(); one = changes[i < 0 ? 0 : (i + by + changes.length) % changes.length]; fill(); };
    const shot = (from, k, where) => h('figure', null, h('figcaption', null, name[k]), from ? h('div', { class: 'vv-pic' }, h('img', { src: from, alt: `${one.title}, ${name[k].toLowerCase()}` }), ...(where || []).map((r) => { const b = h('i', { class: 'vb-spot' }); Object.assign(b.style, { left: r.x * 100 + '%', top: r.y * 100 + '%', width: r.w * 100 + '%', height: r.h * 100 + '%' }); return b; })) : h('div', { class: 'vv-hole' }, k === 'before' ? 'Not there yet' : 'Removed'));
    recount = () => { const i = where(); at.textContent = i < 0 ? 'Looks the same' : `${i + 1} of ${changes.length}`; };
    const fill = () => { recount(); said.hidden = !before || one.is === 'same'; said.replaceChildren(...(said.hidden ? [] : [h('b', null, 'What changed'), noteFor(one.row, (t) => { big.close(); toToken(t); })])); start.hidden = !one.play;  head.textContent = one.title; pair.replaceChildren(...sides.map((k) => shot(k === 'before' ? one.a : one.b, k, k === 'after' ? one.where : null))); };
    const start = h('button', { class: 'btn', 'data-fs': 'version-play-step', onclick: () => { const { play } = one; big.close(); play(); } }, 'Play this step');
    const button = (fs, text, aria, run) => h('button', { class: 'btn', 'data-fs': fs, 'aria-label': aria, onclick: run }, text);
    const big = h('dialog', { class: 'vv-big', 'aria-label': 'A closer look', onclick: (e) => { if (!e.target.closest('figure, button, aside')) big.close(); }, onclose: () => { recount = null; big.remove(); } },
      h('header', null, head, h('div', { class: 'vv-go' }, at, start, ...(changes.length > 1 ? [button('version-prev', '←', 'The change before', () => go(-1)), button('version-next', '→', 'The next change', () => go(1))] : []), button('version-big-close', 'Close', null, () => big.close()))), h('div', { class: 'vv-body' }, said, pair));
    big.addEventListener('keydown', (e) => { e.stopPropagation(); if (changes.length > 1 && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) { e.preventDefault(); go(e.key === 'ArrowLeft' ? -1 : 1); } });
    fill(); el.closest('dialog').append(big); big.showModal();
  }

  /** The flows whose steps are as they were: their screens may look different. */
  function rest() {
    if (tab !== 'flows' || !over || !later || playing) return;
    playing = true; kinds.flows.known -= later; later = 0; paint();
    read('flows');
  }
  async function read(only) {
    try {
      const r = await fetch(`__fs/git/screens?${new URLSearchParams({ ...(only ? { only } : {}), ...(before ? { from: before } : {}), to: after, theme, first: whereNow(ctx).screen || '' })}`, { signal });
      if (!r.ok) throw new Error((await r.json()).error);
      await lines(r, (x) => {
        if (x.kind === 'canvas') { canvas = x; return paint(); }
        const k = kinds[x.kind];
        if (x.total !== undefined) {
          k.total = x.total;
          if (x.list) { k.known = x.total; k.found = x.list; k.same = Math.max(0, x.total - x.list.length); if (x.error) k.failed.push(x.error); }
        } else {
          if (x.is === 'told') return;
          k.known++;
          k.all.set(x.id, x);
          if (x.is === 'later') later++; else if (x.is === 'same') k.same++; else if (x.is === 'error') k.failed.push(x.error); else k.found.push(x);
        }
        paint();
      });
      over = true; paint(); if (!only) onReady?.(); rest();
    } catch (e) { if (!signal.aborted) { count.textContent = `This could not be compared. ${e.message}`; count.classList.remove('busy'); } }
  }
  read();
  paint();
  return el;
}
