// Serves this Flowstage copy on this computer and opens it in the browser. Used by the "Open on Mac" and "Open on Windows" launchers.
// node serve.mjs <folder> <port>   (tries the next ports when one is taken)
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { exec } from 'node:child_process';

const root = path.resolve(process.argv[2] || '.');
const first = Number(process.argv[3]) || 4500;
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp',
  '.ico': 'image/x-icon', '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.otf': 'font/otf',
  '.wasm': 'application/wasm', '.mp4': 'video/mp4', '.webm': 'video/webm', '.mp3': 'audio/mpeg', '.txt': 'text/plain; charset=utf-8',
  '.map': 'application/json',
};

function find(rel) {
  const file = path.join(root, rel);
  if (file !== root && !file.startsWith(root + path.sep)) return null;
  try {
    const st = fs.statSync(file);
    if (st.isFile()) return file;
    if (st.isDirectory() && fs.existsSync(path.join(file, 'index.html'))) return path.join(file, 'index.html');
  } catch {}
  // Single-page apps: an unknown path without an extension gets the nearest index.html.
  if (!path.extname(rel)) {
    for (let d = path.dirname(file); d.startsWith(root); d = path.dirname(d)) {
      if (fs.existsSync(path.join(d, 'index.html'))) return path.join(d, 'index.html');
      if (d === root) break;
    }
  }
  return null;
}

const server = http.createServer((req, res) => {
  let rel;
  try { rel = decodeURIComponent(new URL(req.url, 'http://x').pathname); } catch { res.writeHead(400); return res.end(); }
  const file = find(rel);
  if (!file) { res.writeHead(404, { 'Content-Type': 'text/plain' }); return res.end('Not found: ' + rel); }
  const ext = path.extname(file).toLowerCase();
  const headers = { 'Content-Type': TYPES[ext] || 'application/octet-stream', 'Cache-Control': 'no-store' };
  if (path.relative(root, file).split(path.sep).includes('flowstage-assets')) {
    headers['X-Content-Type-Options'] = 'nosniff';
    if (ext === '.svg') headers['Content-Security-Policy'] = "default-src 'none'; style-src 'unsafe-inline'";
  }
  // Safari only plays video and audio that it can ask for in pieces.
  let part;
  if (/^(video|audio)\//.test(headers['Content-Type'])) {
    const size = fs.statSync(file).size;
    const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
    headers['Accept-Ranges'] = 'bytes';
    if (m && (m[1] || m[2])) {
      const start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]));
      const end = m[1] && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
      if (start >= size || start > end) { res.writeHead(416, { 'Content-Range': `bytes */${size}` }); return res.end(); }
      part = { start, end };
      headers['Content-Range'] = `bytes ${start}-${end}/${size}`;
    }
    headers['Content-Length'] = part ? part.end - part.start + 1 : size;
  }
  res.writeHead(part ? 206 : 200, headers);
  fs.createReadStream(file, part).pipe(res);
});

function open(url) {
  const cmd = process.platform === 'darwin' ? `open "${url}"` : process.platform === 'win32' ? `start "" "${url}"` : `xdg-open "${url}"`;
  exec(cmd, () => {});
}

(function listen(port) {
  server.once('error', (e) => {
    if (e.code === 'EADDRINUSE' && port < first + 20) return listen(port + 1);
    console.error(`Could not start: ${e.message}`);
    process.exit(1);
  });
  server.listen(port, '127.0.0.1', () => {
    const url = `http://localhost:${port}/`;
    console.log(`\n  Open in your browser:  ${url}\n\n  Keep this window open while you look. Close it (or press Ctrl+C) to stop.\n`);
    if (!process.env.FLOWSTAGE_NO_OPEN) open(url);
  });
})(first);
