import { chooseLiveFrames } from './live-frames-core.js';
import { canvasGpu } from './canvas-gpu.js';
import { thumbScale } from './capture-sheet-core.js';
import { canvasPictures, needsFull } from './canvas-pictures.js';
import { debounce } from './util.js';

export function canvasFrames(ctx, viewport, board) {
  const live = new Map();
  let capturing = false;
  const imageOnly = ctx.manifest.canvas?.render === 'image';
  let frameUpdate = 0, disposed = false, moving = false, movedAt = 0, settleTimer = 0, checkedAt = 0;
  // Cards too small to read, or far away, show their picture on one GPU canvas instead of as page elements, and on a
  // big board their names are not drawn. The nearest ones become ordinary cards once there are few enough to read.
  const MANY = 150, READABLE = 0.25, DETAILED = 240, STEP = 24; // STEP: how many are built per frame, or per check while the board pans
  let gpu = null, gpuFailed = !board.gpu, planned = null, placed = null, restZoom = 0;

  function detail(boxes, near, visible) {
    const readable = board.zoom() >= READABLE && visible.size <= DETAILED;
    const close = new Set(near.slice(0, DETAILED)), many = boxes.length > MANY;
    const far = (c) => !!gpu?.ready(c) && !arriving.has(c) && !capturing && !ctx.appOverride && !live.has(c) && !c.frameBox.classList.contains('cv-live')
      && !(close.has(c) && (readable || needsFull(c.shownWidth, devicePixelRatio, c.thumbWidth)));
    const quiet = (c) => many && !(readable && close.has(c));
    // Zooming, they wait for it to rest and come together; panning, they fill in at the edge.
    let left = !moving || board.zoom() === restZoom ? STEP : 0;
    const order = [...near, ...boxes.map(({ id }) => id)], changed = [];
    for (const c of new Set(order)) {
      const next = { far: far(c), quiet: quiet(c) };
      if (next.far === !!c.far && next.quiet === !!c.quiet) continue;
      // Building a card costs more than putting it away. One the GPU has no picture for can't wait.
      if ((c.far && !next.far && gpu.ready(c)) || (c.quiet && !next.quiet)) { if (left-- <= 0) { if (!moving) mountVisible(); continue; } }
      changed.push([c, next]);
    }
    // An undrawn name keeps its height, so nothing on the board shifts. Read them all before writing any.
    for (const [c, next] of changed) if (next.quiet && !c.quiet) { c.title ||= c.el.querySelector('.cv-title'); c.titleHeight = c.title.offsetHeight; }
    for (const [c, next] of changed) {
      if (next.quiet !== !!c.quiet) {
        c.quiet = next.quiet;
        c.title.style.height = c.quiet ? c.titleHeight + 'px' : '';
        c.title.classList.toggle('cv-quiet', c.quiet);
      }
      if (next.far !== !!c.far) { c.far = next.far; c.el.classList.toggle('cv-far', c.far); }
    }
    if (changed.some(([c]) => c.el.classList.contains('so-dim'))) place(); // drawn dimmed by one or the other, not both
  }

  /** Give the GPU canvas a card's thumbnail. */
  function toGpu(c) {
    if (gpuFailed) return;
    if (!c.thumbSrc) { gpu?.drop(c); return; }
    if (!gpu) {
      try { gpu = canvasGpu(board.gpu.host, { onChange: mountVisible }); } catch (error) { console.warn('Canvas is drawn without WebGL:', error.message); }
      if (!gpu) { gpuFailed = true; return; }
      gpu.resize(viewport.clientWidth, viewport.clientHeight);
      gpu.look(board.gpu.view());
    }
    const cards = board.cards();
    if (planned !== cards) {
      planned = cards;
      gpu.plan(cards.map(({ frame: { picW: w, picH: h } }) => { const k = thumbScale(w, h); return { w: w * k, h: h * k }; }));
    }
    const { picW, picH } = c.frame, w = Number.isFinite(c.thumbWidth) ? c.thumbWidth : picW;
    gpu.add(c, c.thumbSrc, w, Math.max(1, Math.round(w * picH / picW)));
  }

  const corners = new Map(); // css radius -> px
  function radiusOf(c) {
    const css = c.pic.style.borderRadius;
    if (!corners.has(css)) corners.set(css, parseFloat(css.startsWith('var(') ? getComputedStyle(document.documentElement).getPropertyValue(css.slice(4, -1)) : css) || 0);
    return corners.get(css);
  }
  /** Tell the GPU canvas where the cards are: after a layout change, and while they are dragged. */
  function place() {
    if (!gpu || !viewport.clientWidth) return;
    placed = board.cards();
    const { z, tx, ty } = board.gpu.view(), vr = viewport.getBoundingClientRect();
    gpu.place(placed.map((c) => {
      const r = c.frameBox.getBoundingClientRect(), [left, top, right, bottom] = c.frame.over;
      return { card: c, x: (r.left - vr.left - tx) / z - left, y: (r.top - vr.top - ty) / z - top, w: r.width / z + left + right, h: r.height / z + top + bottom, radius: radiusOf(c),
        order: +c.el.style.zIndex || 0, opacity: !c.el.classList.contains('so-dim') ? 1 : c.far ? 0.22 : 0 };
    }).sort((a, b) => a.order - b.order));
  }

  const MOVE_CHECK = 120, MOVE_END = 140; // ms

  // One live screen with blurred glass can cost more than the rest of the board. Zooming out they shrink, and most stop
  // at the end anyway, so their pictures stand in until then. Not for a screen being designed: only it shows the edits.
  const resting = new Set();
  function rest() {
    const forced = new Set(board.forced());
    for (const c of live.keys()) {
      if (resting.has(c) || forced.has(c) || !gpu?.ready(c) || c.el.classList.contains('so-dim')) continue;
      resting.add(c);
      c.frameBox.classList.add('cv-resting');
    }
  }
  function wake() {
    for (const c of resting) c.frameBox.classList.remove('cv-resting');
    resting.clear();
  }

  /** The board is panning or zooming: look for pictures now and then, start live screens once it stops. */
  function move() {
    movedAt = performance.now();
    gpu?.look(board.gpu.view());
    if (!moving) {
      moving = true;
      board.onMove?.(true);
      const end = () => {
        const left = MOVE_END - (performance.now() - movedAt);
        if (left > 0) { settleTimer = setTimeout(end, left); return; }
        moving = false;
        restZoom = board.zoom();
        board.onMove?.(false);
        mountVisible();
      };
      settleTimer = setTimeout(end, MOVE_END);
    }
    if (board.zoom() < restZoom * 0.98) rest();
    if (movedAt - checkedAt > MOVE_CHECK) mountVisible();
  }

  function mountVisible() {
    if (!frameUpdate && !disposed) frameUpdate = requestAnimationFrame(() => {
      frameUpdate = 0;
      reconcileFrames();
    });
  }

  function reconcileFrames() {
    if (capturing || disposed || !viewport.clientWidth || !viewport.clientHeight) return;
    checkedAt = performance.now();
    const vr = viewport.getBoundingClientRect();
    const activeCards = board.cards();
    const boxes = activeCards.map((c) => {
      const r = c.el.getBoundingClientRect();
      c.shownWidth = r.width;
      // A card with no picture to show goes live at any zoom.
      return { id: c, allowSmall: !!c.override || (!!board.thumbs && c.pictureMissing === true), box: { x: r.left, y: r.top, w: r.width, h: r.height },
        // A branch page (B5) has no pictures of its own: its cards go live (iteration pages are small).
        eligible: board.eligible?.(c) ?? (!!ctx.appOverride || !!c.override || (!imageOnly && (!ctx.static || c.pictureMissing === true))) };
    });
    const { keep, evict, visible, near } = chooseLiveFrames({
      cards: boxes, viewport: { x: vr.left, y: vr.top, w: vr.width, h: vr.height },
      zoom: board.zoom(), live, forced: board.forced(), limit: board.liveLimit,
    });
    // Starting or stopping an app takes the page's main thread: not while the board moves.
    if (!moving) { for (const c of evict) unload(c); wake(); }
    const now = performance.now();
    for (const c of keep) {
      if (!live.has(c)) {
        if (moving) continue;
        live.set(c, -1);
        loadLive(c);
      }
      if (visible.has(c)) live.set(c, now);
    }
    sweep(visible);
    if (board.thumbs) {
      // Read every place first: what detail() changes moves nothing.
      if (!moving || placed !== activeCards) place();
      detail(boxes, near, visible);
    }
    const nearby = new Set(near);
    if (ctx.appOverride || board.pictures === false) return;
    if (board.thumbs) {
      const ordered = [...near, ...activeCards.filter((c) => !nearby.has(c))].filter((c) => !c.override);
      photos.requestSmall(ordered, near.filter((c) => visible.has(c) && !c.override).length,
        moving ? [] : near.filter((c) => !c.override && !keep.has(c)));
    } else photos.request([...near, ...activeCards.filter((c) => !nearby.has(c))].filter((c) => !c.override && !c.measuring), near.filter((c) => visible.has(c)).length);
  }

  /** A card showing its picture and no app: the empty device under the picture is not drawn at all. */
  const park = (c) => c.frameBox.classList.toggle('cv-parked', !live.has(c) && !!c.pic.firstChild && !arriving.has(c));

  // A soft band passes over the blank screens in view, all in step. Each one is a layer of its own, so only so many of them.
  const SWEEPS = 40, SWEEP_MS = 1800, ARRIVE_MS = 220;
  const waiting = new Set(), arriving = new Map(); // card -> timer
  function sweep(visible) {
    const want = new Set();
    for (const c of visible) {
      if (want.size === SWEEPS) break;
      if (!c.pic?.firstChild && !c.frameBox.classList.contains('cv-live') && (live.has(c) || !c.pictureMissing)) want.add(c);
    }
    for (const c of waiting) if (!want.has(c)) { waiting.delete(c); c.frameBox.classList.remove('cv-waiting'); }
    for (const c of want) if (!waiting.has(c)) {
      waiting.add(c);
      c.frameBox.style.setProperty('--sweep-at', -Math.round(performance.now() % SWEEP_MS) + 'ms');
      c.frameBox.classList.add('cv-waiting');
    }
  }
  /** Its picture came: fade it in over the blank screen. */
  function arrive(c) {
    if (!waiting.delete(c)) return;
    c.frameBox.classList.replace('cv-waiting', 'cv-arriving');
    arriving.set(c, setTimeout(() => {
      arriving.delete(c);
      c.frameBox.classList.remove('cv-arriving');
      park(c);
      mountVisible();
    }, ARRIVE_MS));
  }

  function reveal(c) {
    const iframe = c.frame.iframe;
    // Give the ready document a paint before removing its picture.
    requestAnimationFrame(() => requestAnimationFrame(() => {
      if (live.has(c) && c.frame.iframe === iframe) c.frameBox.classList.add('cv-live');
    }));
  }

  function loadLive(c) {
    const { frame: f, screen: sc } = c;
    c.frameBox.classList.remove('cv-live', 'cv-parked');
    ctx.live.add(f);
    f.setTheme(ctx.prefs.theme);
    const ready = f.load(board.url ? board.url(c) : ctx.url(sc.path, f.device, sc.tweaks, sc.variant),
      ctx.env(f.device, { ...f.envExtra, tweaks: { ...ctx.prefs.tweaks, ...(sc.tweaks || {}) } }));
    const iframe = f.iframe;
    board.onLoad?.(c);
    return ready.then((bridged) => {
      if (!live.has(c) || f.iframe !== iframe || (!bridged && !f.loaded)) return;
      board.onLoad?.(c);
      if (!bridged || !(board.waitForPaint ?? ctx.manifest.app.waitForPaint) || f.painted) reveal(c);
    });
  }

  function unload(c) {
    if (!live.delete(c)) return;
    ctx.live.delete(c.frame);
    c.frameBox.classList.remove('cv-live');
    c.frame.unload();
    park(c);
    c.geometry = (c.geometry || 0) + 1;
    repaintPictures();
  }

  const repaintPictures = debounce(board.paint, 32);
  const photos = canvasPictures(ctx, (c) => {
    if (board.thumbs) toGpu(c);
    if (c.pic.firstChild) arrive(c);
    c.geometry = (c.geometry || 0) + 1;
    park(c);
    repaintPictures();
    if ((ctx.static || board.thumbs) && c.pictureMissing) mountVisible();
  }, board.pictureArgs, board.onPictureSize, board.thumbs, board.quick);

  return {
    async capture(cards) {
      capturing = true;
      for (const c of live.keys()) unload(c);
      await Promise.all(cards.map(async (c) => {
        live.set(c, performance.now());
        let timer;
        try {
          await Promise.race([loadLive(c), new Promise((_, reject) => {
            timer = setTimeout(() => reject(new Error(`Could not render ${c.screen.title || c.screen.id}.`)), 15000);
          })]);
        } finally { clearTimeout(timer); }
        const settled = () => c.frame.loaded && (!ctx.manifest.app.waitForPaint || !c.frame.bridge || c.frame.painted);
        const until = performance.now() + 5000;
        while (!settled() && performance.now() < until) await new Promise((r) => setTimeout(r, 40));
        if (!settled()) throw new Error(`Could not render ${c.screen.title || c.screen.id}.`);
      }));
    },
    schedule: mountVisible, move, place, resize() { gpu?.resize(viewport.clientWidth, viewport.clientHeight); },
    invalidatePicture(c) { photos.invalidateCard(c); if (board.thumbs) toGpu(c); park(c); mountVisible(); }, refresh(c) { if (live.has(c)) loadLive(c); }, reconcile: reconcileFrames, reveal, unload, epoch: photos.epoch,
    reload(cards) {
      photos.invalidate();
      for (const c of cards) {
        if (ctx.appOverride) { c.pic?.replaceChildren(); park(c); } // the base's picture would show the wrong code
        c.rects = null;
        c.pictureMissing = false;
        c.frame.setTheme(ctx.prefs.theme);
      }
      for (const c of live.keys()) loadLive(c);
      mountVisible();
    },
    close() {
      disposed = true;
      cancelAnimationFrame(frameUpdate);
      clearTimeout(settleTimer);
      for (const timer of arriving.values()) clearTimeout(timer);
      photos.close();
      gpu?.close();
      repaintPictures.cancel();
      for (const c of live.keys()) ctx.live.delete(c.frame);
      live.clear();
    },
  };
}
