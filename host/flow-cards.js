// Draws user flows on the Canvas (board items of type "flow"): the section, a screen per step, arrows, and the pictures.
import { h, md } from './util.js';
import { FLOW_GAP, FLOW_TITLE, flowLayout } from './flow-board-core.js';
import { needsFull, shotName } from './canvas-pictures.js';

const NS = 'http://www.w3.org/2000/svg';
const SMALL = 0.3 * 2; // pixels of the small picture per board pixel (bin/flow-shots.mjs)

const TO_FLOW = '<svg width="12" height="12" viewBox="0 0 12 12" fill="currentColor" aria-hidden="true"><path d="M3 1.8v8.4a.6.6 0 0 0 .9.5l6.8-4.2a.6.6 0 0 0 0-1L3.9 1.3a.6.6 0 0 0-.9.5z"/></svg>';
const toFlow = (label, run) => h('button', { class: 'cv-to-flow', type: 'button', title: label, 'aria-label': label,
  onclick: (e) => { e.stopPropagation(); run(); }, ondblclick: (e) => e.stopPropagation(), html: TO_FLOW + '<span>View in Flow</span>' });

/** opts: sizeOf(device id) → { w, h }; gap; open(flow id, step) plays the flow from there. */
export function flowCards(ctx, { sizeOf, gap = FLOW_GAP, open }) {
  const flows = new Map((ctx.manifest.flows || []).map((flow) => [flow.id, flow]));
  const layouts = new Map();
  const views = new Map(); // item id -> { el, flow, cards, arrows }
  let shots = new Map(); // flow id -> { steps: Map<n, spot>, error, done }
  let epoch = 0, stream = null, asked = '', closed = false, waiters = [], frame = 0;

  const flowOf = (id) => flows.get(id);
  function layoutOf(id) {
    if (!layouts.has(id)) layouts.set(id, flowOf(id) ? flowLayout(flowOf(id), ctx.manifest, sizeOf, gap) : { w: 480, h: 200, cards: [] });
    return layouts.get(id);
  }
  /** The item with its size, which the board file does not store. */
  const sized = (item) => { const { w, h } = layoutOf(item.flow); return { ...item, w, h }; };

  const url = (flow, n, small) => ctx.static
    ? `__fs/shots/flow-${shotName(flow, ctx.prefs.theme)}.${n}${small ? '.small' : ''}.png`
    : `__fs/flow-shot.png?${new URLSearchParams({ flow, n, theme: ctx.prefs.theme, tweaks: JSON.stringify(ctx.prefs.tweaks || {}), v: epoch, ...(small && { small: 1 }) })}`;

  function paint(el, item) {
    const flow = flowOf(item.flow), { w, h: height, cards } = layoutOf(item.flow);
    el.style.width = w + 'px';
    el.style.height = height + 'px';
    if (views.get(item.id)?.el === el && views.get(item.id).flow === item.flow) return;
    const arrows = document.createElementNS(NS, 'svg');
    arrows.setAttribute('class', 'cv-flow-arrows');
    arrows.setAttribute('width', w);
    arrows.setAttribute('height', height);
    const view = { el, flow: item.flow, arrows, cards: cards.map((card) => {
      const pic = h('div', { class: 'cv-flow-pic', style: `width:${card.w}px;height:${card.h}px` });
      const box = h('div', { class: 'cv-flow-step', 'data-step': card.n, style: `left:${card.x}px;top:${card.y - FLOW_TITLE}px;width:${card.w}px`,
        title: 'Double-click to view this step in Flow' },
        h('div', { class: 'cv-title' }, h('span', { class: 'n' }, String(card.n)), h('b', null, card.step.title || `Step ${card.n}`),
          card.step.who ? h('span', { class: 'chip' }, card.step.who) : null),
        pic, card.step.say ? h('div', { class: 'cv-notes', html: md(card.step.say) }) : null,
        toFlow(card.n ? `View step ${card.n} in Flow` : 'View the start in Flow', () => open(item.flow, card.n)));
      box.style.setProperty('--pic-h', card.h + 'px');
      box.addEventListener('dblclick', (e) => {
        if (ctx.hand || ctx.design?.isOpen() || ctx.comments.isPinning()) return;
        e.stopPropagation();
        open(item.flow, card.n);
      });
      return { ...card, box, pic };
    }) };
    views.set(item.id, view);
    el.replaceChildren(
      h('div', { class: 'cv-section-label' }, h('span', { class: 'cv-flow-title' }, flow?.title || item.flow),
        cards.length ? toFlow(`View “${flow.title || flow.id}” in Flow`, () => open(item.flow)) : null,
        flow?.blurb ? h('span', { class: 'sub', html: md(flow.blurb) }) : null),
      ...(cards.length ? [...view.cards.map((card) => card.box), arrows]
        : [h('p', { class: 'cv-flow-empty' }, flow ? 'This flow has no steps yet.' : `Flow “${item.flow}” is no longer in flowstage.json.`)]));
    refresh(view);
  }

  /** An arrow into every step: from the spot that was touched, or dashed when the story moves to another device. */
  function drawArrows(view, spots) {
    const id = 'cv-flow-head';
    let out = `<defs><marker id="${id}" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0,0 L10,5 L0,10 z" fill="var(--arrow)"/></marker></defs>`;
    view.cards.forEach((card, i) => {
      const before = view.cards[i - 1];
      if (!before) return;
      const spot = card.link === 'tap' && spots?.get(card.n);
      const own = spot && spot.surface === card.surface.id ? spot : null;
      const sx = own ? before.x + own.x : before.x + before.w, sy = own ? before.y + own.y : before.y + before.h / 2;
      const ex = card.x - 6, ey = Math.min(card.y + card.h - 60, Math.max(card.y + 60, sy));
      const bend = Math.max(40, (ex - sx) * 0.45);
      out += `<path class="cv-arrow${card.link === 'handoff' ? ' dashed' : ''}" marker-end="url(#${id})" d="M${sx},${sy} C${sx + bend},${sy} ${ex - bend},${ey} ${ex},${ey}"/>`;
      if (own) out += `<circle class="cv-hot" cx="${sx}" cy="${sy}" r="14"/>`;
    });
    view.arrows.innerHTML = out;
  }

  function refresh(view) {
    const shot = shots.get(view.flow);
    drawArrows(view, shot?.steps);
    for (const card of view.cards) {
      const ready = shot?.steps.has(card.n);
      if (ready && card.epoch !== epoch) { card.epoch = epoch; card.size = null; }
      card.pic.classList.toggle('loading', !ready && !shot?.error && !card.img);
      if (!ready && shot?.error) {
        card.img = null;
        card.pic.replaceChildren(h('p', null, h('b', null, 'No picture'), shot.error));
      }
    }
    schedule();
  }

  /** The picture each card needs now: the small one from afar, the full one when it is near enough to read. */
  function show() {
    frame = 0;
    if (closed) return;
    for (const view of views.values()) {
      if (!view.el.isConnected || view.el.hidden) continue;
      for (const card of view.cards) {
        if (card.epoch !== epoch || !shots.get(view.flow)?.steps.has(card.n)) continue;
        const r = card.pic.getBoundingClientRect();
        const near = r.right > -innerWidth / 2 && r.left < innerWidth * 1.5 && r.bottom > -innerHeight / 2 && r.top < innerHeight * 1.5;
        const size = exporting || (near && needsFull(r.width, devicePixelRatio, card.w * SMALL)) ? 'full' : 'small';
        if (card.size === size) continue;
        card.size = size;
        const img = new Image(card.w, card.h), at = epoch;
        img.alt = '';
        img.draggable = false;
        img.src = url(view.flow, card.n, size === 'small');
        // The old picture stays until the new one can be drawn.
        const landed = () => { if (at === epoch && card.size === size) { card.img = img; card.pic.replaceChildren(img); } };
        card.loading = img.decode().then(landed, () => { if (at === epoch && card.size === size) card.size = null; });
      }
    }
  }
  let exporting = false;
  function schedule() { if (!frame && !closed) frame = requestAnimationFrame(show); }

  const settled = (id) => { const s = shots.get(id); return !!s && (s.done || !!s.error); };
  function wake() { waiters = waiters.filter((fn) => !fn()); }
  function changed(id) {
    for (const view of views.values()) if (view.flow === id) refresh(view);
    wake();
  }
  const entry = (id) => { if (!shots.has(id)) shots.set(id, { steps: new Map(), done: false, error: null }); return shots.get(id); };

  /** Ask for the pictures of these flows. The answer arrives step by step, in one response. */
  async function request(ids) {
    const wanted = ids.filter((id) => flowOf(id)?.steps?.length && !settled(id)).sort();
    const key = epoch + ':' + wanted.join('\n');
    if (!wanted.length || key === asked) return;
    asked = key;
    stream?.abort();
    const abort = stream = new AbortController(), at = epoch;
    const fail = (id, message) => { entry(id).error = message; changed(id); };
    try {
      if (ctx.static) {
        await Promise.all(wanted.map(async (id) => {
          const info = await fetch(`__fs/shots/flow-${shotName(id, ctx.prefs.theme)}.json`).then((r) => r.json()).catch(() => null);
          if (at !== epoch) return;
          if (!info) return fail(id, 'This copy was made without pictures.');
          for (const [n, { spot }] of Object.entries(info.steps)) entry(id).steps.set(Number(n), spot);
          entry(id).done = true;
          if (entry(id).steps.size < layoutOf(id).cards.length) entry(id).error = 'This step could not be played.';
          changed(id);
        }));
        return;
      }
      const response = await fetch('__fs/flow-shots', { method: 'POST', signal: abort.signal,
        body: JSON.stringify({ flows: wanted, theme: ctx.prefs.theme, tweaks: ctx.prefs.tweaks || {} }) });
      if (!response.ok) {
        const { error } = await response.json().catch(() => ({}));
        for (const id of wanted) fail(id, error || 'Could not take pictures.');
        return;
      }
      const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
      for (let rest = '', part; !(part = await reader.read()).done;) {
        const lines = (rest + part.value).split('\n');
        rest = lines.pop();
        for (const line of lines) {
          if (closed || at !== epoch) return;
          const { flow, n, spot, error, done } = JSON.parse(line);
          if (error) fail(flow, error);
          else { if (done) entry(flow).done = true; else entry(flow).steps.set(n, spot); changed(flow); }
        }
      }
    } catch (error) {
      if (error.name === 'AbortError' || closed || at !== epoch) return;
      // The server restarted: ask again.
      asked = '';
      setTimeout(() => { if (!closed && at === epoch) request(wanted); }, 1500);
    }
  }

  return {
    has: (id) => flows.has(id), title: (id) => flowOf(id)?.title || id, sized, layoutOf, paint, schedule,
    forget(id) { views.delete(id); },
    /** Mark the step someone came to see. */
    point(itemId, n) {
      const box = views.get(itemId)?.cards.find((card) => card.n === n)?.box;
      if (!box) return;
      box.classList.add('here');
      setTimeout(() => box.classList.remove('here'), 2200);
    },
    /** The flows on the open page. */
    onPage: request,
    /** The app, a tweak or the theme changed. */
    reload(ids) {
      epoch++;
      shots = new Map();
      asked = '';
      for (const view of views.values()) refresh(view);
      request(ids);
    },
    /** Every picture of these flows, at full size (image export). */
    async ready(ids) {
      exporting = true;
      await new Promise((resolve) => {
        const check = () => { if (!ids.filter((id) => flowOf(id)?.steps?.length).every(settled)) return false; resolve(); return true; };
        waiters.push(check);
        request(ids);
        wake();
      });
      show();
      await Promise.all([...views.values()].flatMap((view) => view.cards.map((card) => card.loading)));
    },
    close() { closed = true; cancelAnimationFrame(frame); stream?.abort(); views.clear(); },
  };
}
