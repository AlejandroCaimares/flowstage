// Ask for nearby pictures first, then fill the rest of the page at the server's capture concurrency.
export const shotName = (id, theme) => `${String(id).replace(/[^\w@-]/g, '_')}.${String(theme).replace(/[^\w-]/g, '_')}`;

export function canvasPictures(ctx, onPicture) {
  const concurrency = ctx.manifest.canvas?.concurrency || 3;
  let epoch = 0, running = 0, queue = [], closed = false;
  function pump() {
    while (running < concurrency && queue.length) {
      const card = queue.shift();
      if (card.pictureEpoch === epoch) continue;
      card.pictureEpoch = epoch;
      take(card, epoch).finally(() => { running--; pump(); });
    }
  }

  async function take(card, version) {
    running++;
    const theme = ctx.prefs.theme;
    const url = (ext) => ctx.static
      ? `__fs/shots/${shotName(card.screen.id, theme)}${ext}`
      : `__fs/shot${ext}?screen=${encodeURIComponent(card.screen.id)}&theme=${encodeURIComponent(theme)}`
        + `&tweaks=${encodeURIComponent(JSON.stringify(ctx.prefs.tweaks || {}))}&v=${version}`;
    const img = new Image(card.frame.outerW, card.frame.outerH);
    img.alt = '';
    img.draggable = false;
    img.src = url('.png');
    const current = () => !closed && version === epoch;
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
      card.rects = { ...Object.fromEntries((info.targets || []).map((t) => [t.name, { x: t.x, y: t.y }])), ...(info.rects || {}) };
    } catch {}
    if (current()) onPicture(card);
  }

  return {
    request(cards) { queue = cards.filter((c) => c.pictureEpoch !== epoch); pump(); },
    invalidate() { epoch++; },
    epoch: () => epoch,
    close() { closed = true; queue = []; },
  };
}
