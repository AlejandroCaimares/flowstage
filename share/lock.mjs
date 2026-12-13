// Lock a static site with an access code, for hosts that can only serve files (GitHub Pages, GitLab Pages).
// Every file is encrypted with a key made from the code (PBKDF2 → AES-GCM); the host holds scrambled files and a small unlock page.
// In the visitor's browser the unlock page derives the key from the code they type, and a service worker (lock-sw.js)
// decrypts each file as the prototype asks for it. Without the code there is nothing to read.
import { addPreviewMeta, previewImageUrl } from './preview-meta.js';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const ITERATIONS = 600000;
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif',
  '.webp': 'image/webp', '.avif': 'image/avif', '.ico': 'image/x-icon', '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.otf': 'font/otf',
  '.mp4': 'video/mp4', '.webm': 'video/webm', '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.txt': 'text/plain; charset=utf-8', '.map': 'application/json',
  '.wasm': 'application/wasm', '.pdf': 'application/pdf', '.zip': 'application/zip', '.pbf': 'application/x-protobuf', '.xml': 'application/xml',
};
const typeOf = (f) => TYPES[path.extname(f).toLowerCase()] || 'application/octet-stream';

export const newSalt = () => crypto.randomBytes(16).toString('base64');
export function deriveKey(code, saltB64, iterations = ITERATIONS) {
  return crypto.pbkdf2Sync(Buffer.from(String(code), 'utf8'), Buffer.from(saltB64, 'base64'), iterations, 32, 'sha256');
}
/** iv (12) ‖ ciphertext ‖ tag (16): what crypto.subtle.decrypt takes. */
export function seal(key, data) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([c.update(data), c.final()]);
  return Buffer.concat([iv, enc, c.getAuthTag()]);
}
export function open(key, blob) {
  const iv = blob.subarray(0, 12), tag = blob.subarray(blob.length - 16), enc = blob.subarray(12, blob.length - 16);
  const d = crypto.createDecipheriv('aes-256-gcm', key, iv);
  d.setAuthTag(tag);
  return Buffer.concat([d.update(enc), d.final()]);
}

async function* walk(dir, base = dir) {
  for (const e of await fsp.readdir(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) yield* walk(p, base); else yield path.relative(base, p).split(path.sep).join('/');
  }
}

/**
 * Replace the contents of siteDir with its encrypted copy plus the unlock page.
 * salt: keep the same one between publishes so people who unlocked it stay unlocked (same code, same key).
 * Returns { files, bytes }.
 */
export async function lockSite(siteDir, code, { salt = newSalt(), project = 'Prototype', preview = false, previewUrl } = {}) {
  if (!code) throw new Error('lockSite needs a code');
  const key = deriveKey(code, salt);
  const publicImage = preview ? await fsp.readFile(path.join(siteDir, 'preview.png')) : null;
  const names = [];
  for await (const f of walk(siteDir)) names.push(f);
  const files = {};
  let bytes = 0;
  const out = path.join(siteDir, '__lock');
  const blobs = [];
  for (const f of names) {
    const id = crypto.randomBytes(9).toString('hex');
    const data = await fsp.readFile(path.join(siteDir, f));
    const blob = seal(key, data);
    blobs.push([id, blob]);
    files[f] = { id, type: typeOf(f) };
    bytes += blob.length;
  }
  // Everything readable goes: only the unlock page, the worker and scrambled files stay.
  for (const e of await fsp.readdir(siteDir)) await fsp.rm(path.join(siteDir, e), { recursive: true, force: true });
  await fsp.mkdir(out, { recursive: true });
  for (const [id, blob] of blobs) await fsp.writeFile(path.join(out, id), blob);
  await fsp.writeFile(path.join(out, 'manifest'), seal(key, Buffer.from(JSON.stringify({ files }))));
  await fsp.writeFile(path.join(out, 'params.json'), JSON.stringify({ v: 1, salt, iter: ITERATIONS, project }));
  const page = (await fsp.readFile(path.join(HERE, 'unlock.html'), 'utf8')).replace(/__PROJECT__/g, String(project).replace(/[<>&"]/g, ''));
  const meta = { name: project, image: publicImage ? previewImageUrl(previewUrl) : null };
  await fsp.writeFile(path.join(siteDir, 'index.html'), addPreviewMeta(page, meta));
  if (publicImage) await fsp.writeFile(path.join(siteDir, 'preview.png'), publicImage);
  await fsp.writeFile(path.join(siteDir, 'sw.js'), await fsp.readFile(path.join(HERE, 'lock-sw.js'), 'utf8'));
  return { files: names.length, bytes };
}

/** What a site shows once it is taken down. */
export async function writeTombstone(siteDir, project = 'This prototype') {
  await fsp.rm(siteDir, { recursive: true, force: true });
  await fsp.mkdir(siteDir, { recursive: true });
  const name = String(project).replace(/[<>&"]/g, '');
  await fsp.writeFile(path.join(siteDir, 'index.html'), `<!doctype html><meta charset="utf-8"><meta name="robots" content="noindex"><title>Taken down</title>
<body style="font:16px system-ui,sans-serif;display:grid;place-items:center;min-height:100vh;margin:0;color:#444;background:#f6f6f7"><p>${name} is no longer published.</p>
<script>navigator.serviceWorker&&navigator.serviceWorker.getRegistrations().then(function(r){r.forEach(function(x){x.unregister()})});indexedDB.deleteDatabase('fs-lock')</script>`);
  // A worker from the old copy must not keep serving it: this one passes everything through and removes itself.
  await fsp.writeFile(path.join(siteDir, 'sw.js'), `self.addEventListener('install',()=>self.skipWaiting());self.addEventListener('activate',e=>e.waitUntil(self.registration.unregister()));`);
}
