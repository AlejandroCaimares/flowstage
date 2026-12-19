// Ask for nearby pictures first, then fill the rest of the page at the server's capture concurrency.
export const shotName = (id, theme) => `${String(id).replace(/[^\w@-]/g, '_')}.${String(theme).replace(/[^\w-]/g, '_')}`;

export function canvasPictures(ctx, onPicture, pictureArgs, onPictureSize) {
  const concurrency = ctx.manifest.canvas?.concurrency || 3;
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
    const img = new Image(card.frame.outerW, card.frame.outerH);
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
    if (!current()) return;
    card.pictureMissing = false;
    card.pic.replaceChildren(img);
    try {
      const info = await (await fetch(url('.json'))).json();
      if (!current()) return;
      if (card.measurePicture && info.w && info.h) {
        onPictureSize?.(card,[info.w,info.h]);
        img.width=card.frame.outerW; img.height=card.frame.outerH;
      }
      card.rects = { ...Object.fromEntries((info.targets || []).map((t) => [t.name, { x: t.x, y: t.y }])), ...(info.rects || {}) };
    } catch {}
    if (current()) onPicture(card);
  }

  return {
    request(cards) { queue = cards.filter((c) => c.pictureEpoch !== epoch); pump(); },
    invalidate() { epoch++; },
    invalidateCard(card) {
      card.pictureRevision = (card.pictureRevision || 0) + 1;
      card.pictureEpoch = -1;
      card.rects = null;
      card.pic.replaceChildren();
    },
    epoch: () => epoch,
    close() { closed = true; queue = []; },
  };
}
