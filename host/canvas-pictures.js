// Canvas pictures come in two sizes. Every card gets a thumbnail, nearest first, from one streamed response; a card
// drawn larger than its thumbnail gets the full picture. Component boards ask for full pictures only.
export const shotName = (id, theme) => `${String(id).replace(/[^\w@-]/g, '_')}.${String(theme).replace(/[^\w-]/g, '_')}`;

/** Is this card drawn with more pixels than its thumbnail has? (a little stretch does not show) */
export const needsFull = (shownWidth, dpr, thumbWidth) => shownWidth * dpr > thumbWidth * 1.2;

export function canvasPictures(ctx, onPicture, pictureArgs, onPictureSize, small = false, quick = null) {
  // The browser allows six connections: with thumbnails and live reload streaming, leave some for the live screens.
  const concurrency = small ? 2 : ctx.manifest.canvas?.concurrency || 3;
  let epoch = 0, running = 0, queue = [], closed = false;
  function pump() {
    while (running < concurrency && queue.length) {
      const card = queue.shift();
      if (card.pictureEpoch === epoch) continue;
      card.pictureEpoch = epoch;
      take(card, epoch, card.pictureRevision).finally(() => { running--; pump(); });
    }
  }

  async function take(card, version, revision) {
    running++;
    const theme = ctx.prefs.theme;
    const deviceId=card.frame.device.id, measurePicture=card.measurePicture;
    const tweaks=JSON.stringify((pictureArgs ? pictureArgs(card) : ctx.prefs.tweaks) || {});
    const url = (ext) => ctx.static
      ? `__fs/shots/${shotName(card.screen.id, theme)}${ext}`
      : `__fs/shot${ext}?screen=${encodeURIComponent(card.screen.id)}&theme=${encodeURIComponent(theme)}`
        + `&tweaks=${encodeURIComponent(tweaks)}&v=${version}`
        + (card.screen.controls ? `&device=${encodeURIComponent(deviceId)}${measurePicture ? "&fit=1" : ""}` : "");
    const img = new Image(card.frame.picW, card.frame.picH);
    img.alt = '';
    img.draggable = false;
    img.src = url('.png');
    const current = () => !closed && version === epoch && revision === card.pictureRevision;
    try {
      await img.decode();
    } catch {
      if (current()) {
        card.pictureMissing = true;
        onPicture(card);
      }
      return;
    }
    if (!current() || card.pictureEpoch !== version) return; // out of date, or zoomed back out meanwhile
    card.pictureMissing = false;
    card.pic.replaceChildren(img);
    try {
      const info = await (await fetch(url('.json'))).json();
      if (!current()) return;
      if (card.measurePicture && info.w && info.h) {
        onPictureSize?.(card,[info.w,info.h]);
        img.width=card.frame.picW; img.height=card.frame.picH;
      }
      card.rects = { ...Object.fromEntries((info.targets || []).map((t) => [t.name, { x: t.x, y: t.y }])), ...(info.rects || {}) };
    } catch {}
    if (current()) onPicture(card);
  }

  // ---------- thumbnails ----------
  const arrived = new Map(); // card -> thumbnail, put on the page together once per frame
  let stream = null, streamAt = 0, restart = 0, paintFrame = 0, unavailable = false;
  const lacksThumb = (card) => card.thumbEpoch !== epoch;

  function showThumb(card) {
    card.pictureEpoch = -1;
    card.pic.replaceChildren(card.thumb);
  }
  function paintThumbs() {
    paintFrame = 0;
    for (const [card, { src, info, stale, version, revision }] of arrived) {
      if (version !== epoch || revision !== card.pictureRevision) continue;
      const img = new Image(card.frame.picW, card.frame.picH);
      img.alt = ''; img.draggable = false; img.decoding = 'async'; img.src = src;
      card.thumb = img;
      card.thumbSrc = src;
      card.thumbWidth = info.pw || Infinity;
      card.pictureMissing = false;
      if (!stale) card.rects = { ...Object.fromEntries((info.targets || []).map((t) => [t.name, { x: t.x, y: t.y }])), ...(info.rects || {}) };
      if (card.pictureEpoch !== epoch || !card.pic.firstChild) showThumb(card);
      onPicture(card);
    }
    arrived.clear();
  }
  function missing(card) {
    card.thumbEpoch = epoch;
    card.pictureMissing = true;
    onPicture(card);
  }

  /** Ask for these cards' thumbnails, in this order, replacing the request before it. */
  async function streamThumbs(cards) {
    stream?.abort.abort();
    clearTimeout(restart);
    const abort = new AbortController(), version = epoch;
    const byId = new Map();
    for (const card of cards) byId.set(card.screen.id, [...(byId.get(card.screen.id) || []), card]);
    const mine = stream = { abort, first: new Set(cards.slice(0, 60)) };
    const revisions = new Map(cards.map((card) => [card, card.pictureRevision]));
    streamAt = performance.now();
    try {
      const response = await fetch('__fs/thumbs', { method: 'POST', signal: abort.signal,
        body: JSON.stringify({ screens: [...byId.keys()], theme: ctx.prefs.theme, tweaks: quick ? {} : ctx.prefs.tweaks || {} }) });
      if (!response.ok) {
        // No Chrome to take pictures with: the cards go live instead.
        unavailable = true;
        for (const card of cards) missing(card);
        return;
      }
      const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
      for (let rest = '', part; !(part = await reader.read()).done;) {
        const lines = (rest + part.value).split('\n');
        rest = lines.pop();
        for (const line of lines) {
          if (closed || version !== epoch) return;
          const { id, webp, info, stale, error, cleared } = JSON.parse(line);
          if (cleared) continue;
          for (const card of byId.get(id) || []) {
            if (error) { missing(card); continue; }
            if (!stale) card.thumbEpoch = version;
            arrived.set(card, { src: 'data:image/webp;base64,' + webp, info, stale, version, revision: revisions.get(card) });
          }
        }
        if (arrived.size) paintFrame ||= requestAnimationFrame(paintThumbs);
      }
    } catch (error) {
      if (error.name !== 'AbortError') console.warn('Canvas thumbnails stopped:', error.message);
    } finally {
      if (stream === mine) {
        stream = null;
        // Cut short (the server restarted, the app changed): ask again for what is still missing.
        if (!closed && !unavailable && cards.some(lacksThumb)) restart = setTimeout(() => { if (!closed && !stream) streamThumbs(cards.filter(lacksThumb)); }, 1000);
      }
    }
  }

  /** An exported copy has its thumbnails as files. */
  function staticThumb(card) {
    card.thumbEpoch = epoch;
    const version = epoch, src = `__fs/shots/${shotName(card.screen.id, ctx.prefs.theme)}.webp`;
    const img = new Image(card.frame.picW, card.frame.picH);
    img.src = src;
    return img.decode().then(() => fetch(src.replace(/webp$/, 'json'))).then((r) => r.json()).catch(() => ({})).then((info) => {
      if (closed || version !== epoch) return;
      // No thumbnail in this copy: the full picture shows at every zoom.
      if (!img.naturalWidth) { card.thumbWidth = 0; queue.push(card); pump(); return; }
      arrived.set(card, { src, info: { ...info, pw: img.naturalWidth }, version, revision: card.pictureRevision });
      paintFrame ||= requestAnimationFrame(paintThumbs);
    });
  }
  let staticQueue = [], staticRunning = 0;
  function pumpStatic() {
    while (staticRunning < 6 && staticQueue.length) {
      const card = staticQueue.shift();
      if (!lacksThumb(card)) continue;
      staticRunning++;
      staticThumb(card).finally(() => { staticRunning--; pumpStatic(); });
    }
  }

  /** cards: every card, nearest first. visible: how many of the first are on screen. full: cards near enough to need detail. */
  function requestSmall(cards, visible, full, rest = []) {
    const lacking = cards.filter(lacksThumb);
    if (ctx.static) { staticQueue = lacking; pumpStatic(); }
    else if (lacking.length && !unavailable) {
      // Moved somewhere the running request reaches late: ask again with these first. Not on every step of a pan.
      const late = stream && cards.slice(0, visible).some((card) => lacksThumb(card) && !stream.first.has(card));
      if (!stream || (late && lacking.length > 60 && performance.now() - streamAt > 500)) streamThumbs(lacking);
    }
    const sharp = new Set(full.filter((card) => card.thumb ? needsFull(card.shownWidth, devicePixelRatio, card.thumbWidth) : card.thumbWidth === 0));
    for (const card of cards) {
      // Zoomed out again: the thumbnail is enough, and thousands of full pictures would not fit in memory.
      if (card.pictureEpoch === epoch && card.thumb && !sharp.has(card) && !needsFull(card.shownWidth, devicePixelRatio, card.thumbWidth)) showThumb(card);
    }
    queue = [...rest, ...sharp].filter((card) => card.pictureEpoch !== epoch);
    pump();
  }

  return {
    requestSmall,
    /** quick(card): this one's thumbnail can come from a shared sheet, many at a time. The rest are photographed one by one. */
    request(cards, visible = 0) {
      if (!quick) { queue = cards.filter((c) => c.pictureEpoch !== epoch); pump(); return; }
      const fast = cards.filter((c) => quick(c) && !c.pictureMissing), set = new Set(fast);
      requestSmall(fast, visible, fast.slice(0, 40), cards.filter((c) => !set.has(c)));
    },
    invalidate() { epoch++; },
    invalidateCard(card) {
      card.pictureRevision = (card.pictureRevision || 0) + 1;
      card.pictureEpoch = card.thumbEpoch = -1;
      card.thumb = card.thumbSrc = null;
      card.rects = null;
      card.pic.replaceChildren();
    },
    epoch: () => epoch,
    close() {
      closed = true; queue = []; staticQueue = [];
      clearTimeout(restart); cancelAnimationFrame(paintFrame); stream?.abort.abort();
    },
  };
}
