import { chooseLiveFrames } from './live-frames-core.js';
import { canvasPictures } from './canvas-pictures.js';
import { debounce } from './util.js';

export function canvasFrames(ctx, viewport, board) {
  const live = new Map();
  let capturing = false;
  const imageOnly = ctx.manifest.canvas?.render === 'image';
  let frameUpdate = 0, disposed = false;
  function mountVisible() {
    if (!frameUpdate && !disposed) frameUpdate = requestAnimationFrame(() => {
      frameUpdate = 0;
      reconcileFrames();
    });
  }

  function reconcileFrames() {
    if (capturing || disposed || !viewport.clientWidth || !viewport.clientHeight) return;
    const vr = viewport.getBoundingClientRect();
    const activeCards = board.cards();
    const boxes = activeCards.map((c) => {
      const r = c.el.getBoundingClientRect();
      return { id: c, allowSmall: !!c.override, box: { x: r.left, y: r.top, w: r.width, h: r.height },
        // A branch page (B5) has no pictures of its own: its cards go live (iteration pages are small).
        eligible: board.eligible?.(c) ?? (!!ctx.appOverride || !!c.override || (!imageOnly && (!ctx.static || c.pictureMissing === true))) };
    });
    const { keep, evict, visible, near } = chooseLiveFrames({
      cards: boxes, viewport: { x: vr.left, y: vr.top, w: vr.width, h: vr.height },
      zoom: board.zoom(), live, forced: board.forced(), limit: board.liveLimit,
    });
    for (const c of evict) unload(c);
    const now = performance.now();
    for (const c of keep) {
      if (!live.has(c)) {
        live.set(c, -1);
        loadLive(c);
      }
      if (visible.has(c)) live.set(c, now);
    }
    const nearby = new Set(near);
    if (!ctx.appOverride && board.pictures !== false) photos.request([...near, ...activeCards.filter((c) => !nearby.has(c))].filter((c) => !c.override && !c.measuring));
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
    c.frameBox.classList.remove('cv-live');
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
    c.geometry = (c.geometry || 0) + 1;
    repaintPictures();
  }

  const repaintPictures = debounce(board.paint, 32);
  const photos = canvasPictures(ctx, (c) => {
    c.geometry = (c.geometry || 0) + 1;
    repaintPictures();
    if (ctx.static && c.pictureMissing) mountVisible();
  }, board.pictureArgs, board.onPictureSize);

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
    schedule: mountVisible, invalidatePicture(c) { photos.invalidateCard(c); mountVisible(); }, refresh(c) { if (live.has(c)) loadLive(c); }, reconcile: reconcileFrames, reveal, unload, epoch: photos.epoch,
    reload(cards) {
      photos.invalidate();
      for (const c of cards) {
        if (ctx.appOverride) c.pic?.replaceChildren(); // the base's picture would show the wrong code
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
      photos.close();
      repaintPictures.cancel();
      for (const c of live.keys()) ctx.live.delete(c.frame);
      live.clear();
    },
  };
}
