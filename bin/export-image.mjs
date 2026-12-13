import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { exportImageOptions, exportTiles, fitExportScale } from '../host/export-image-core.js';
import { decodePng, encodePng } from './png.mjs';
import { findChrome } from './browsers.mjs';
import { launchChrome, connect, firstPage, sleep } from './cdp.mjs';
import { startServer } from './video-cmd.mjs';

async function send(page, method, params) {
  const reply = await page.send(method, params);
  if (reply.error) throw new Error(reply.error.message);
  return reply.result;
}

async function evaluate(page, expression) {
  const { result, exceptionDetails } = await send(page, 'Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (exceptionDetails) throw new Error(exceptionDetails.exception?.description?.split('\n')[0] || exceptionDetails.text);
  return result.value;
}

export async function renderBoardImage(base, input, { chrome = findChrome() } = {}) {
  const options = exportImageOptions(input);
  if (!chrome) throw new Error('No Chrome found. Run flowstage setup-browser or set CHROME_PATH.');
  const browser = await launchChrome(chrome, { prefix: 'flowstage-export-image-' });
  let page;
  try {
    page = await connect((await firstPage(browser.port)).webSocketDebuggerUrl);
    await send(page, 'Page.enable');
    await send(page, 'Emulation.setDeviceMetricsOverride', { width: 1600, height: 1000, deviceScaleFactor: options.scale, mobile: false });
    const query = new URLSearchParams({ 'export-image': '1' });
    for (const key of ['page', 'section', 'theme']) if (options[key]) query.set(key, options[key]);
    async function openCapture() {
      await send(page, 'Page.navigate', { url: 'about:blank' });
      const nav = await send(page, 'Page.navigate', { url: `${base}/#/canvas?${query}` });
      if (nav.errorText) throw new Error(nav.errorText);
      for (let attempt = 0; attempt < 400; attempt++) { // up to 40 s: a browser's first start builds its caches
        const ready = await evaluate(page, 'location.hash.includes("export-image") && !!window.__fsImageExport').catch(() => false);
        if (ready) return;
        await sleep(100);
      }
      throw new Error('The Canvas did not load. Choose a board page in a Flowstage-managed Canvas.');
    }

    await openCapture();
    const groups = await evaluate(page, `window.__fsImageExport.groups(${JSON.stringify(options)})`);
    const pictures = [];
    for (const [index, section] of groups.entries()) {
      if (index) await openCapture();
      const { width, height, title } = await evaluate(page, `window.__fsImageExport.prepare(${JSON.stringify(section)})`);
      // A whole page is often too big for 2×: shrink to the largest scale Chrome can capture, and say so.
      const scale = fitExportScale(width, height, options.scale);
      if (scale == null) throw new Error('The board is too large to export as one image. Export a section instead.');
      if (scale !== options.scale) console.warn(`${title || 'This page'} is large, so it is exported at ${scale}× instead of ${options.scale}×.`);
      // Tile by tile: each tile is small enough for Chrome to paint completely; stitch them into one picture.
      const W = Math.round(width * scale), H = Math.round(height * scale);
      const pixels = Buffer.alloc(W * H * 4);
      for (const t of exportTiles(width, height)) {
        await send(page, 'Emulation.setDeviceMetricsOverride', { width: t.w, height: t.h, deviceScaleFactor: scale, mobile: false });
        await evaluate(page, `window.__fsImageExport.shift(${t.x}, ${t.y})`);
        const shot = await send(page, 'Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width: t.w, height: t.h, scale: 1 } });
        const tile = decodePng(Buffer.from(shot.data, 'base64'));
        const ox = Math.round(t.x * scale), oy = Math.round(t.y * scale);
        const cw = Math.min(tile.width, W - ox), ch = Math.min(tile.height, H - oy);
        for (let row = 0; row < ch; row++) {
          pixels.set(tile.pixels.subarray(row * tile.width * 4, (row * tile.width + cw) * 4), ((oy + row) * W + ox) * 4);
        }
      }
      const data = encodePng({ width: W, height: H, pixels }).toString('base64');
      if (options.format === 'png') return { bytes: Buffer.from(data, 'base64'), title };
      pictures.push({ data, width, height, title });
    }
    // Print the settled board captures so embedded app frames print exactly as they appear on Canvas.
    await send(page, 'Page.navigate', { url: 'about:blank' });
    await evaluate(page, `document.open(); document.write('<!doctype html><meta charset="utf-8"><style>body{margin:0}img{display:block}section{break-after:page}section:last-child{break-after:auto}</style>'); document.close(); true`);
    for (const [index, picture] of pictures.entries()) {
      const { data, width, height } = picture;
      const fit = Math.min(1, 18000 / Math.max(width, height));
      const w = Math.floor(width * fit), h = Math.floor(height * fit);
      await evaluate(page, `(async () => {
        const name = 'board${index}';
        const section = document.createElement('section');
        section.style.page = name;
        const style = document.createElement('style');
        style.textContent = '@page ' + name + ' { size: ${w}px ${h}px; margin: 0 }';
        document.head.append(style);
        const img = document.createElement('img');
        img.width = ${w}; img.height = ${h};
        img.src = 'data:image/png;base64,${data}';
        section.append(img);
        document.body.append(section);
        await img.decode();
      })()`);
    }
    const { data } = await send(page, 'Page.printToPDF', { preferCSSPageSize: true, printBackground: true });
    return { bytes: Buffer.from(data, 'base64'), title: pictures.length === 1 ? pictures[0].title : options.page };
  } finally {
    page?.close();
    await browser.close();
  }
}

export const boardImageName = (title, format) => (title || 'board').replace(/[^a-z0-9_-]+/gi, '-').slice(0, 100) + '.' + format;

export async function exportImageCmd(args, { readManifest }) {
  const dir = path.resolve(args._[1] || '.');
  const options = exportImageOptions(args);
  const manifest = await readManifest(dir);
  if (manifest.canvas?.render === 'app') throw new Error('This Canvas is owned by the app.');
  if (options.theme && !(manifest.themes || ['light', 'dark']).includes(options.theme)) throw new Error('Unknown theme.');
  const chrome = findChrome();
  if (!chrome) throw new Error('No Chrome found. Run flowstage setup-browser or set CHROME_PATH.');
  const server = await startServer(dir);
  try {
    const image = await renderBoardImage(server.url, options, { chrome });
    const out = path.resolve(args.out || boardImageName(image.title, options.format));
    const temp = out + '.' + crypto.randomUUID() + '.tmp';
    try {
      await fs.writeFile(temp, image.bytes, { flag: 'wx' });
      await fs.rename(temp, out);
    } finally { await fs.unlink(temp).catch(() => {}); }
    console.log(out);
  } finally { await server.stop(); }
}
