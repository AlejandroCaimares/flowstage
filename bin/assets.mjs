import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { BOARD_ASSETS, isAssetPath } from '../host/annotation-core.js';

export const MAX_ASSET_BYTES = 10_000_000;
const sizeMessage = 'Images must be 10 MB or smaller.';
const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const jpeg = Buffer.from([0xff, 0xd8, 0xff]);

export function sniffImage(bytes) {
  if (bytes.subarray(0, png.length).equals(png)) return 'png';
  if (bytes.subarray(0, jpeg.length).equals(jpeg)) return 'jpeg';
  const ascii = (start, end) => bytes.toString('latin1', start, end);
  if (['GIF87a', 'GIF89a'].includes(ascii(0, 6))) return 'gif';
  if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP'
    && ['VP8 ', 'VP8L', 'VP8X'].includes(ascii(12, 16))) return 'webp';

  // SVG has a textual signature. Look for the XML root after a BOM, declaration,
  // comments or an external SVG doctype. An SVG nested in HTML isn't an SVG file.
  const encoding = bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le'
    : bytes[0] === 0xfe && bytes[1] === 0xff ? 'utf-16be' : 'utf-8';
  const xml = new TextDecoder(encoding).decode(bytes);
  const preamble = /\s+|<\?xml\s[^?]*\?>|<!--[\s\S]*?-->|<!DOCTYPE\s+svg(?:\s+(?:PUBLIC|SYSTEM)(?:\s+(?:"[^"]*"|'[^']*'))+)?\s*>/y;
  let start = 0;
  while (preamble.test(xml)) start = preamble.lastIndex;
  return /^<svg(?=[\s/>])/.test(xml.slice(start, start + 5)) ? 'svg' : null;
}

export function assetPath(bytes) {
  const ext = sniffImage(bytes);
  return ext ? `${BOARD_ASSETS}/${createHash('sha256').update(bytes).digest('hex').slice(0, 16)}.${ext}` : null;
}

// Drain an oversized upload so the client still receives the 415 response.
function readUpload(req) {
  return new Promise((resolve, reject) => {
    req.once('error', reject);
    if (Number(req.headers['content-length']) > MAX_ASSET_BYTES) {
      req.resume();
      resolve(null);
      return;
    }
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      if (size > MAX_ASSET_BYTES) return;
      size += chunk.length;
      if (size <= MAX_ASSET_BYTES) chunks.push(chunk);
      else { chunks.length = 0; resolve(null); }
    });
    req.once('end', () => resolve(size > MAX_ASSET_BYTES ? null : Buffer.concat(chunks, size)));
  });
}

export async function saveAsset(dir, req) {
  const bytes = await readUpload(req);
  return saveAssetBytes(dir, bytes);
}

export async function saveAssetBytes(dir, bytes) {
  if (!bytes || bytes.length > MAX_ASSET_BYTES) return { status: 415, error: sizeMessage };
  const src = assetPath(bytes);
  if (!src) return { status: 415, error: 'Use a PNG, JPEG, GIF, WebP or SVG image.' };
  const folder = path.join(dir, BOARD_ASSETS);
  await fs.mkdir(folder, { recursive: true });
  if (!(await fs.lstat(folder)).isDirectory()) return { status: 400, error: 'flowstage-assets must be a project directory.' };

  const file = path.join(dir, src);
  const existing = await fs.lstat(file).catch((err) => { if (err.code !== 'ENOENT') throw err; });
  if (existing?.isFile() && existing.size === bytes.length && (await fs.readFile(file)).equals(bytes)) return { status: 200, src };

  const temp = path.join(folder, `.${randomUUID()}.tmp`);
  try {
    await fs.writeFile(temp, bytes, { flag: 'wx' });
    await fs.rename(temp, file);
  } finally { await fs.rm(temp, { force: true }); }
  return { status: 200, src };
}

export const SVG_CSP = "default-src 'none'; style-src 'unsafe-inline'";

export async function boardAssetFile(root, src) {
  if (!isAssetPath(src)) return null;
  const file = path.join(root, src);
  const folder = await fs.lstat(path.dirname(file)).catch(() => null);
  if (!folder?.isDirectory()) return null;
  return (await fs.lstat(file).catch(() => null))?.isFile() ? file : null;
}

export async function checkAssets(dir, board) {
  const folder = path.join(dir, BOARD_ASSETS);
  const stat = await fs.lstat(folder).catch((err) => { if (err.code !== 'ENOENT') throw err; });
  const entries = stat?.isDirectory() ? await fs.readdir(folder, { withFileTypes: true }) : [];
  const files = new Set(entries.filter((entry) => entry.isFile() && !entry.name.startsWith('.'))
    .map((entry) => `${BOARD_ASSETS}/${entry.name}`).sort());
  const used = new Set(board?.pages.flatMap((page) => page.items.filter((item) => item.type === 'image').map((item) => item.src)));
  return [
    ...[...files].filter((src) => !used.has(src)).map((src) => `Unused board asset: ${src}`),
    ...[...used].filter((src) => !files.has(src)).map((src) => `Missing board asset: ${src}`),
  ];
}
