// Small helpers the dev server and the projects home share.
import http from 'node:http';
import net from 'node:net';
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

/** The part of a file a Range header asks for: { start, end }, null for the whole file, or false when it can't be met. */
export function byteRange(header, size) {
  const m = /^bytes=(\d*)-(\d*)$/.exec((header || '').trim());
  if (!m || (!m[1] && !m[2])) return null;
  const start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]));
  const end = m[1] && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
  if (m[1] && m[2] && Number(m[2]) < start) return null;
  return start < size && start <= end ? { start, end } : false;
}

/** The first free port from `start`. Both loopback addresses count: Vite, for one, listens on ::1 only. */
export async function freePort(start) {
  for (let port = start; ; port++) if (await canListen(port, '127.0.0.1') && await canListen(port, '::1') && !await answersOnIPv6(port)) return port;
}
/**
 * A free port that nobody else is about to take: the system gives each one that asks a different port. For servers that start at
 * the same moment, such as two versions of one app: the first free port from 5180 would be the same for both.
 */
export const ownPort = () => new Promise((resolve, reject) => {
  const s = net.createServer().once('error', reject);
  s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(freePort(port))); });
});
/**
 * Does another program have this port on ::1? A browser tries that address first for "localhost", so it would open that program.
 * Asked by connecting: one that listens on every address (AirPlay on port 5000) does not stop anybody from listening on 127.0.0.1.
 */
export const answersOnIPv6 = (port) => new Promise((resolve) => {
  const s = net.connect({ port, host: '::1' }), tell = (yes) => { s.destroy(); resolve(yes); };
  s.once('connect', () => tell(true)); s.once('error', () => tell(false)); s.setTimeout(1000, () => tell(false));
});
const canListen = (port, host) => new Promise((resolve, reject) => {
  const s = http.createServer();
  // A machine without IPv6 has no ::1 to be taken.
  s.once('error', (e) => (e.code === 'ERR_SOCKET_BAD_PORT' ? reject(e) : resolve(host === '::1' && e.code !== 'EADDRINUSE')));
  s.listen(port, host, () => s.close(() => resolve(true)));
});
