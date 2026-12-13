import fs from 'node:fs/promises';
import path from 'node:path';
import { relativeSourcePath } from './source-files-core.mjs';
import { findChrome } from './browsers.mjs';
import { launchChrome, connect, firstPage } from './cdp.mjs';
import { addPreviewMeta, previewImageUrl } from '../share/preview-meta.js';

const WIDTH = 1200, HEIGHT = 630;
const imageTypes = { '.svg': 'svg+xml', '.png': 'png', '.jpg': 'jpeg', '.jpeg': 'jpeg', '.webp': 'webp', '.gif': 'gif' };
const dataImage = (type, bytes) => `data:image/${type};base64,${bytes.toString('base64')}`;

export async function renderPreview({ name, logo, cover }, { chrome = findChrome() } = {}) {
  if (!chrome) throw new Error('No Chrome found. Run flowstage setup-browser to generate preview.png.');
  const browser = await launchChrome(chrome, { size: { w: WIDTH, h: HEIGHT }, prefix: 'flowstage-preview-' });
  let page;
  try {
    page = await connect((await firstPage(browser.port)).webSocketDebuggerUrl);
    const metrics = await page.send('Emulation.setDeviceMetricsOverride', { width: WIDTH, height: HEIGHT, deviceScaleFactor: 1, mobile: false });
    if (metrics.error) throw new Error(metrics.error.message);
    const payload = JSON.stringify({ name, logo, cover });
    const ready = await page.evaluate(`(async () => {
      const data = ${payload};
      const style = document.createElement('style');
      style.textContent = 'body{margin:0;width:1200px;height:630px;display:flex;align-items:center;justify-content:center;gap:56px;box-sizing:border-box;padding:70px;background:#ececf0;color:#17171c;font:600 54px/1.1 system-ui,sans-serif}div{min-width:0;overflow-wrap:anywhere;max-height:480px;overflow:hidden}img{display:block;object-fit:contain}div img{margin:0 0 28px;width:96px;height:96px}body>img{max-width:620px;max-height:490px;border-radius:16px;box-shadow:0 12px 36px #0002}';
      document.head.append(style);
      const title = document.createElement('div');
      async function addImage(parent, src) {
        if (!src) return;
        const image = new Image();
        image.src = src;
        await image.decode();
        parent.append(image);
      }
      await addImage(title, data.logo);
      title.append(document.createTextNode(data.name));
      document.body.append(title);
      await addImage(document.body, data.cover);
      await document.fonts.ready;
      return true;
    })()`);
    if (!ready) throw new Error('Chrome did not render the link preview.');
    const shot = await page.send('Page.captureScreenshot', { format: 'png' });
    if (shot.error) throw new Error(shot.error.message);
    return Buffer.from(shot.result.data, 'base64');
  } finally {
    page?.close();
    await browser.close();
  }
}

export async function writeLinkPreview(out, manifest, { protectedCopy = false, url, loadCover, render = renderPreview, warn = console.warn } = {}) {
  const name = manifest.name || 'Flowstage';
  const image = previewImageUrl(url);
  const logoType = imageTypes[path.extname(manifest.logo || '').toLowerCase()];
  const logo = logoType && relativeSourcePath(manifest.logo) && await fs.readFile(path.join(out, '__fs', 'logo', manifest.logo)).catch(() => null);
  const fallback = logo || await fs.readFile(new URL('../host/flowstage.svg', import.meta.url));
  let written = false;
  try {
    let cover = null;
    if (!protectedCopy) {
      const screen = (manifest.screens || []).find((item) => item.id === manifest.cover) || manifest.screens?.[0];
      if (screen) cover = await loadCover?.(screen);
    }
    const bytes = await render({ name, logo: dataImage(logo ? logoType : 'svg+xml', fallback), cover: cover ? dataImage('png', cover) : null });
    if (bytes.length < 24 || bytes.subarray(12, 16).toString() !== 'IHDR' || bytes.readUInt32BE(16) !== WIDTH || bytes.readUInt32BE(20) !== HEIGHT) {
      throw new Error('Expected a 1200 × 630 PNG.');
    }
    await fs.writeFile(path.join(out, 'preview.png'), bytes);
    written = true;
  } catch (error) { warn(`Link preview image unavailable. ${error.message}`); }

  const index = path.join(out, 'index.html');
  const description = protectedCopy ? undefined : manifest.description;
  await fs.writeFile(index, addPreviewMeta(await fs.readFile(index, 'utf8'), { name, description, image: written ? image : null }));
  return written;
}
