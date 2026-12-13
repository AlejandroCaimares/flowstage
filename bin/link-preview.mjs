import fs from 'node:fs/promises';
import path from 'node:path';
import { relativeSourcePath } from './source-files-core.mjs';
import { findChrome } from './browsers.mjs';
import { launchChrome, connect, firstPage } from './cdp.mjs';
import { addPreviewMeta, previewImageUrl } from '../share/preview-meta.js';

const WIDTH = 1200, HEIGHT = 630;
const imageTypes = { '.svg': 'svg+xml', '.png': 'png', '.jpg': 'jpeg', '.jpeg': 'jpeg', '.webp': 'webp', '.gif': 'gif' };
const dataImage = (type, bytes) => `data:image/${type};base64,${bytes.toString('base64')}`;

/** Card colours from the project's brand colour (hex), else Flowstage's neutral card; text picked for contrast. */
export function brandCardColors(brand) {
  const hex = /^#([0-9a-f]{6})$/i.exec(String(brand || ''))?.[1];
  if (!hex) return { bg: '#17171c', fg: '#ffffff', tile: 'rgba(255,255,255,.1)' };
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  const dark = 0.2126 * r + 0.7152 * g + 0.0722 * b < 0.4;
  return { bg: '#' + hex.toLowerCase(), fg: dark ? '#ffffff' : '#17171c', tile: dark ? 'rgba(255,255,255,.14)' : 'rgba(0,0,0,.08)' };
}

export async function renderPreview({ name, logo, description, brand }, { chrome = findChrome() } = {}) {
  if (!chrome) throw new Error('No Chrome found. Run flowstage setup-browser to generate preview.png.');
  const browser = await launchChrome(chrome, { size: { w: WIDTH, h: HEIGHT }, prefix: 'flowstage-preview-' });
  let page;
  try {
    page = await connect((await firstPage(browser.port)).webSocketDebuggerUrl);
    const metrics = await page.send('Emulation.setDeviceMetricsOverride', { width: WIDTH, height: HEIGHT, deviceScaleFactor: 1, mobile: false });
    if (metrics.error) throw new Error(metrics.error.message);
    const payload = JSON.stringify({ name, logo, description, ...brandCardColors(brand) });
    const ready = await page.evaluate(`(async () => {
      const data = ${payload};
      // The branded card (owner, 2026-12-13): logo, name, a short line, the brand colour. Never a screenshot.
      const style = document.createElement('style');
      style.textContent = 'body{margin:0;width:1200px;height:630px;box-sizing:border-box;padding:84px 96px;display:flex;flex-direction:column;justify-content:space-between;background:' + data.bg + ';color:' + data.fg + ';font:15px/1.2 system-ui,-apple-system,Inter,sans-serif}'
        + '.top{display:flex;flex-direction:column;gap:28px;min-width:0}.logo{width:104px;height:104px;border-radius:24px;background:' + data.tile + ';display:grid;place-items:center}.logo img{width:72px;height:72px;object-fit:contain}'
        + 'h1{margin:0;font-size:68px;font-weight:700;letter-spacing:-.02em;line-height:1.05;max-height:150px;overflow:hidden;overflow-wrap:anywhere}'
        + 'p{margin:0;font-size:30px;line-height:1.3;opacity:.78;max-height:80px;overflow:hidden}'
        + '.foot{display:flex;align-items:center;gap:12px;font-size:24px;font-weight:600;opacity:.7}.foot i{width:12px;height:12px;border-radius:50%;background:' + data.fg + ';opacity:.6}';
      document.head.append(style);
      const top = document.createElement('div'); top.className = 'top';
      if (data.logo) {
        const tile = document.createElement('div'); tile.className = 'logo';
        const image = new Image(); image.src = data.logo; await image.decode().catch(() => {}); tile.append(image); top.append(tile);
      }
      const h1 = document.createElement('h1'); h1.textContent = data.name; top.append(h1);
      if (data.description) { const p = document.createElement('p'); p.textContent = data.description; top.append(p); }
      const foot = document.createElement('div'); foot.className = 'foot'; foot.append(document.createElement('i'), document.createTextNode('Interactive prototype · Flowstage'));
      document.body.append(top, foot);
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

/** The project's brand colour: present.background when it is a hex, else the `brand` colour tweak's default. */
export function projectBrand(manifest) {
  const hex = (v) => (/^#[0-9a-f]{6}$/i.test(String(v || '')) ? String(v) : null);
  return hex(manifest.present?.background) || hex((manifest.tweaks || []).find((t) => t.key === 'brand' && t.type === 'color')?.default);
}

export async function writeLinkPreview(out, manifest, { protectedCopy = false, url, render = renderPreview, warn = console.warn } = {}) {
  const name = manifest.name || 'Flowstage';
  const image = previewImageUrl(url);
  const logoType = imageTypes[path.extname(manifest.logo || '').toLowerCase()];
  const logo = logoType && relativeSourcePath(manifest.logo) && await fs.readFile(path.join(out, '__fs', 'logo', manifest.logo)).catch(() => null);
  const fallback = logo || await fs.readFile(new URL('../host/flowstage.svg', import.meta.url));
  let written = false;
  try {
    const description = protectedCopy ? null : String(manifest.description || '').slice(0, 140) || null;
    const bytes = await render({ name, description, brand: projectBrand(manifest), logo: dataImage(logo ? logoType : 'svg+xml', fallback) });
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
