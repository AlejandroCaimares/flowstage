import { exportGroups, belongsToExport, captureBounds } from './export-image-core.js';

export function imageExportActions(run) {
  return ['png', 'pdf'].map((format) => ({
    value: 'export-' + format, action: true, label: 'Export as ' + format.toUpperCase(),
    run: () => run(format),
  }));
}

export async function downloadBoardImage(ctx, options) {
  ctx.toast(`Preparing ${options.format.toUpperCase()}…`);
  try {
    const response = await fetch('__fs/export-image', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...options, theme: ctx.prefs.theme }),
    });
    if (!response.ok) throw new Error((await response.json()).error || 'Could not export the board.');
    const url = URL.createObjectURL(await response.blob());
    const link = document.createElement('a');
    link.href = url;
    link.download = response.headers.get('Content-Disposition')?.match(/filename="([^"]+)"/)?.[1] || 'board.' + options.format;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  } catch (error) { ctx.toast(error.message, 'error'); }
}

export function captureCanvas({ page, viewport, board, all, entries, mount, draw, resetZoom }) {
  const items = new Map(all.map((item) => [item.id, item]));
  return {
    groups(options) { return exportGroups(all, options); },
    async prepare(section) {
      const chosen = entries.filter(([item]) => belongsToExport(item, items, section));
      for (const [item, el] of entries) if (!belongsToExport(item, items, section)) el.style.visibility = 'hidden';
      resetZoom();
      document.documentElement.classList.add('fs-image-export');
      await mount(new Set(chosen.map(([item]) => item.id)));
      await document.fonts.ready;
      const selected = chosen.flatMap(([, el]) => [el, ...el.querySelectorAll('.cv-section-label')]);
      await Promise.all([...board.querySelectorAll('img')].map((image) => image.decode().catch(() => {})));
      const bounds = captureBounds(selected.map((el) => el.getBoundingClientRect()));
      board.style.transform = `translate(${-bounds.x}px, ${-bounds.y}px)`;
      viewport.style.width = bounds.width + 'px';
      viewport.style.height = bounds.height + 'px';
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      draw(new Set(chosen.map(([item]) => item.id)));
      this.bounds = bounds;
      return { width: bounds.width, height: bounds.height, title: items.get(section)?.title || page.name };
    },
    /** Tiled capture: bring the part of the board at (dx, dy) to the viewport's top-left, then wait for paint. */
    async shift(dx, dy) {
      const b = this.bounds;
      board.style.transform = `translate(${-(b.x + dx)}px, ${-(b.y + dy)}px)`;
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(resolve, 120))));
      return true;
    },
  };
}
