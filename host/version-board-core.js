// Two versions on one board: a section for before and a section for after, laid out as the Canvas lays out its board and its flows.
// Pure: version-board.js draws what comes out of here.
import { deviceTable, frameSize } from './devices.js';
import { FLOW_GAP, FLOW_PADDING, FLOW_TITLE, flowSteps, notesHeight } from './flow-board-core.js';
import { SECTION_PADDING, sectionTitle } from './section-core.js';

const PAD = SECTION_PADDING;
/** How large each device is on a board: no body, but a desktop window keeps its bar. */
export function sizesOf(manifest) {
  const all = deviceTable(manifest), usual = manifest?.defaults?.device || 'iphone-16';
  return (id) => { const d = all[id || usual] || all['iphone-16'], { w, h } = frameSize(d); return { w, h: h + (d.kind === 'desktop' && d.chrome !== false ? 38 : 0) }; };
}
const size = (c) => c.h + FLOW_TITLE + notesHeight(c.notes, c.w);

/**
 * A version's canvas: { w, h, sections: [{ id, x, y, w, h, title, note, color }], cards: [{ key, id, n, title, notes, x, y, w, h }] }.
 * y of a card is its picture; its name is above it. Where things are comes from the version's own board, or from the sections in
 * flowstage.json when it had none. A screen that is on no page comes after the others. room: between sections, for their names.
 */
export function canvasLayout({ manifest, board }, room = 160) {
  const screens = manifest?.screens || [], order = new Map(screens.map((s, i) => [s.id, i + 1])), byId = new Map(screens.map((s) => [s.id, s])), sizeOf = sizesOf(manifest);
  const sections = [], cards = [], placed = new Set(), cfg = manifest?.canvas || {}, gap = cfg.gap ?? 110;
  let bottom = 0;
  const card = (id, key, x, y) => { const s = byId.get(id), one = { key, id, n: s.number ?? order.get(id), title: s.title || id, notes: s.notes || '', x, y: y + FLOW_TITLE, ...sizeOf(s.device) }; placed.add(id); cards.push(one); return one; };
  const row = (key, title, note, ids) => {
    const y = bottom ? bottom + room : 0, inside = title ? PAD : 0;
    let x = inside, low = 0;
    for (const id of ids.filter((i) => byId.has(i))) { const c = card(id, `${key}/${id}`, x, y + inside); x += c.w + gap; low = Math.max(low, size(c)); }
    if (!low) return;
    if (title) sections.push({ id: key, x: 0, y, w: x - gap + PAD, h: low + PAD * 2, title, note });
    bottom = y + low + inside * 2;
  };
  for (const page of board?.pages || []) {
    // A screen shown at another width has another picture: here it is shown once, as it usually is.
    const items = page.archived ? [] : page.items.filter((i) => !i.hidden), here = items.filter((i) => i.type === 'screen' && !i.device && byId.has(i.screen));
    if (!here.length) continue;
    const around = items.filter((i) => i.type === 'section'), top = Math.min(...[...here, ...around].map((i) => i.y)), down = (bottom ? bottom + room : 0) - top;
    for (const s of around) { sections.push({ id: s.id, x: s.x, y: s.y + down, w: s.w, h: s.h, title: sectionTitle(s), note: s.note, color: s.color }); bottom = Math.max(bottom, s.y + down + s.h); }
    for (const i of here) { const c = card(i.screen, i.id, i.x, i.y + down); bottom = Math.max(bottom, c.y - FLOW_TITLE + size(c)); }
  }
  if (cards.length) {
    const left = Math.min(...[...cards, ...sections].map((b) => b.x));
    for (const b of [...cards, ...sections]) b.x -= left;
    // Sections that are close under each other move apart until their names fit. Everything beside them moves along.
    const all = [...sections.map((b) => ({ b, top: b.y, low: b.y + b.h })), ...cards.map((b) => ({ b, top: b.y - FLOW_TITLE, low: b.y - FLOW_TITLE + size(b) }))].sort((a, b) => a.top - b.top);
    let low = all[0].low, push = 0;
    for (const { b, top, low: end } of all) { if (top >= low) push += Math.max(0, room - (top - low)); low = Math.max(low, end); b.y += push; }
    bottom += push;
  } else for (const [i, s] of (cfg.sections || []).entries()) row(`row-${i}`, s.title, s.note, s.screens || []);
  const rest = screens.filter((s) => !placed.has(s.id)).map((s) => s.id);
  row('rest', cards.length ? 'Other' : '', '', rest);
  return { w: Math.max(0, ...[...cards, ...sections].map((b) => b.x + b.w)), h: bottom, sections, cards };
}

/**
 * One flow in two versions, each step above itself: { w, before, after } with { h, cards: [{ n, title, who, notes, is, x, y, w, h, link }] }.
 * steps: [{ before, after, is }] from bin/versions.mjs, null where a version has no such step: its place stays empty ({ hole }).
 */
export function flowPair(id, steps, before, after, gap = FLOW_GAP) {
  const side = (v) => { const flow = v?.manifest?.flows?.find((f) => f.id === id); return { all: new Map(flow ? flowSteps(flow, v.manifest).map((s) => [s.n, s]) : []), sizeOf: sizesOf(v?.manifest), cards: [], last: null, h: 0 }; };
  const sides = { before: side(before), after: side(after) };
  let x = FLOW_PADDING;
  for (const step of steps) {
    const at = {};
    for (const k of ['before', 'after']) { const s = sides[k].all.get(step[k]); at[k] = s && { n: s.n, title: s.step.title || `Step ${s.n}`, who: s.step.who, notes: s.step.say || '', surface: s.surface, is: step.is, where: k === 'after' ? step.where : null, ...sides[k].sizeOf(s.surface.device) }; }
    for (const k of ['before', 'after']) {
      const s = sides[k], other = at[k === 'before' ? 'after' : 'before'], c = at[k] || (other && { hole: true, is: step.is, w: other.w, h: other.h });
      if (!c) continue;
      s.cards.push({ ...c, x, y: FLOW_PADDING + FLOW_TITLE, link: c.hole || !s.last ? null : s.last.surface.id === c.surface.id ? 'tap' : 'handoff' });
      if (!c.hole) s.last = c;
      s.h = Math.max(s.h, FLOW_PADDING * 2 + size(c));
    }
    x += Math.max(at.before?.w || 0, at.after?.w || 0) + gap;
  }
  const part = ({ h, cards }) => ({ h, cards });
  return { w: x - gap + FLOW_PADDING, before: part(sides.before), after: part(sides.after) };
}

/** Places for n things of one size, in rows that suit a wide window. */
export function gridPlaces(n, { w, h }, gap = 28, cols = Math.max(1, Math.min(6, Math.ceil(Math.sqrt(n * 1.1))))) {
  const at = Array.from({ length: n }, (_, i) => ({ x: (i % cols) * (w + gap), y: Math.floor(i / cols) * (h + gap) })), rows = Math.ceil(n / cols);
  return { at, w: Math.min(n, cols) * (w + gap) - gap, h: rows * (h + gap) - gap };
}

/** Before and after: under each other or beside each other, whichever shows them larger in this window. → the place of the second. */
export function secondAt(a, b, view, gap) {
  const scale = (w, h) => Math.min(view.w / w, view.h / h);
  return scale(a.w + gap + b.w, Math.max(a.h, b.h)) > scale(Math.max(a.w, b.w), a.h + gap + b.h) * 1.05 ? { x: a.w + gap, y: 0 } : { x: 0, y: a.h + gap };
}

/** The steps of a flow in two versions, in one row: [[before, after]], null where a version has no such step. */
export function alignSteps(a, b) {
  const like = (x, y) => x.step.title === y.step.title || (!!x.step.do && JSON.stringify(x.step.do) === JSON.stringify(y.step.do));
  const best = Array.from({ length: a.length + 1 }, () => new Uint16Array(b.length + 1));
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) best[i][j] = like(a[i], b[j]) ? best[i + 1][j + 1] + 1 : Math.max(best[i + 1][j], best[i][j + 1]);
  const out = [];
  for (let i = 0, j = 0; i < a.length || j < b.length;) {
    if (i < a.length && j < b.length && like(a[i], b[j])) out.push([a[i++], b[j++]]);
    else if (j >= b.length || (i < a.length && best[i + 1][j] >= best[i][j + 1])) out.push([a[i++], null]);
    else out.push([null, b[j++]]);
  }
  return out;
}

/**
 * The steps of a flow to play in two versions at once: [{ before, after, title, is, where }]. before and after: that version's step
 * (flowSteps), or null. told: what the pictures said (bin/versions.mjs), when they are there; until then a step differs when it is written differently.
 */
export function flowRows(id, before, after, told) {
  const list = (v) => { const flow = v?.manifest?.flows?.find((f) => f.id === id); return flow ? flowSteps(flow, v.manifest) : []; };
  return alignSteps(list(before), list(after)).map(([x, y]) => {
    const said = told?.find((s) => s.before === (x?.n ?? null) && s.after === (y?.n ?? null)), step = (y || x).step;
    return { before: x, after: y, title: step.title || `Step ${(y || x).n}`, is: !x ? 'new' : !y ? 'gone' : said?.is || (JSON.stringify(x.step) === JSON.stringify(y.step) ? 'same' : 'changed'), where: said?.where || null };
  });
}
/** Every flow of two versions: [{ id, title, is }], as it stands in the later one, removed ones last. all: what the pictures said, by id. */
export function flowsIn(before, after, all) {
  const was = new Map((before?.manifest?.flows || []).map((f) => [f.id, f])), now = new Map((after?.manifest?.flows || []).map((f) => [f.id, f]));
  return [...new Set([...now.keys(), ...was.keys()])].map((id) => {
    const x = was.get(id), y = now.get(id), said = all?.get(id)?.is;
    return { id, title: (y || x).title || id, is: !x ? 'new' : !y ? 'gone' : said === 'changed' || said === 'same' ? said : JSON.stringify(x) === JSON.stringify(y) ? 'same' : 'changed' };
  });
}

const WORDS = { tap: 'Taps', type: 'Types', goto: 'Goes to', drag: 'Drags', scroll: 'Scrolls', wait: 'Waits', tweak: 'Sets', cmd: 'Runs', reset: 'Starts over', point: 'Points at' };
/** What a step does, in a few words. actions: see actionsOf in flow-run.js. */
export function stepSays(actions) {
  return actions.map((a) => {
    const k = Object.keys(WORDS).find((x) => x in a);
    if (!k) return JSON.stringify(a);
    const v = a[k], name = (x) => (x && typeof x === 'object' ? x.text || x.name || x.selector || JSON.stringify(x) : x === true ? '' : String(x)), on = ['goto', 'wait', 'tweak', 'cmd', 'reset'].includes(k) || v === true ? name(v) + (k === 'wait' ? ' ms' : '') : `“${name(v)}”`;
    return [WORDS[k], k === 'type' && a.text !== undefined ? `“${a.text}” in ${on}` : on, a.to !== undefined && k === 'drag' ? `to ${typeof a.to === 'object' ? JSON.stringify(a.to) : `“${a.to}”`}` : '', k === 'tweak' && a.value !== undefined ? `to ${a.value}` : ''].filter(Boolean).join(' ');
  }).join(', then ');
}
