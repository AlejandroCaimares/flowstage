// Small helpers the dev server and the projects home share.
import os from 'node:os';

export const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp',
  '.ico': 'image/x-icon', '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.otf': 'font/otf',
  '.wasm': 'application/wasm', '.mp4': 'video/mp4', '.webm': 'video/webm', '.mp3': 'audio/mpeg', '.txt': 'text/plain; charset=utf-8',
  '.map': 'application/json',
};

/** The request body as text (requests over `limit` bytes are cut off). */
export const readBody = (req, limit = 50e6) => new Promise((resolve, reject) => {
  let s = '';
  req.on('data', (d) => { s += d; if (s.length > limit) req.destroy(); });
  req.on('end', () => resolve(s));
  req.on('error', reject);
});

/** This machine's IPv4 addresses on the network. */
export function lanAddresses() {
  return Object.values(os.networkInterfaces()).flat().filter((i) => i && i.family === 'IPv4' && !i.internal).map((i) => i.address);
}

/** An explicit gzip preference takes precedence over the wildcard, including q=0. */
export function acceptsGzip(header = '') {
  let wildcard = false;
  for (const item of header.toLowerCase().split(',')) {
    const [coding, weight] = item.trim().split(/\s*;\s*/);
    const allowed = weight === undefined || Number(weight.replace(/^q\s*=\s*/, '')) > 0;
    if (coding === 'gzip') return allowed;
    if (coding === '*') wildcard = allowed;
  }
  return wildcard;
}
