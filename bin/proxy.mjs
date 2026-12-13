// The app's own dev server (app.url), reached through Flowstage on a port of its own: a phone on the Wi-Fi only talks
// to Flowstage, behind the same access code, and the dev server can stay on localhost. HTTP and WebSocket upgrades
// (Vite / Next HMR) both pass. The app sits at the proxy's root, so absolute paths ("/src/main.ts", "/@vite/client")
// keep working; a sub-path proxy would break them.
import http from 'node:http';
import net from 'node:net';

/** True when a URL points at this machine's loopback (only those need the proxy to reach other devices). */
export function isLoopbackUrl(url) {
  try { return /^(localhost|127\.0\.0\.1|\[::1\])$/.test(new URL(url).hostname); } catch { return false; }
}

/**
 * The app URL a guest's browser loads: the proxy's port on the address the guest used to reach Flowstage,
 * or the public URL of a tunnel to the proxy (--app-tunnel). Path, query and hash of the app URL stay.
 */
export function guestAppUrl(appUrl, { hostHeader, proxyPort, tunnel }) {
  const a = new URL(appUrl);
  if (tunnel) {
    const t = new URL(tunnel);
    a.protocol = t.protocol; a.hostname = t.hostname; a.port = t.port; // setting host alone would keep the app's port
  } else {
    a.hostname = new URL('http://' + (hostHeader || 'localhost')).hostname;
    a.port = String(proxyPort);
  }
  // new URL adds a "/" to a bare origin; keep the manifest's own form.
  return /^[a-z]+:\/\/[^/]+$/i.test(appUrl) ? a.href.replace(/\/$/, '') : a.href;
}

/** A redirect from the app to its own origin becomes a path, so the browser stays on the proxy. */
export function rewriteLocation(loc, target) {
  if (!loc) return loc;
  try {
    const u = new URL(loc, target);
    if (u.origin === new URL(target).origin) return u.pathname + u.search + u.hash;
  } catch {}
  return loc;
}

/** Headers for the dev server: its own Host and Origin (Vite refuses hosts it doesn't know), and no Flowstage cookie. */
export function upstreamHeaders(headers, target) {
  const t = new URL(target);
  const out = { ...headers, host: t.host };
  if (out.origin) out.origin = t.origin;
  if (out.referer) { try { const r = new URL(out.referer); out.referer = t.origin + r.pathname + r.search; } catch { delete out.referer; } }
  if (out.cookie) {
    const rest = String(out.cookie).split(/;\s*/).filter((x) => x && !/^fs_(?:key|edit)=/.test(x));
    if (rest.length) out.cookie = rest.join('; '); else delete out.cookie;
  }
  return out;
}

/**
 * An http.Server that forwards everything to `target`.
 * gate(req, res): true when it answered the request itself (refused, or a ?key= redirect).
 * allowUpgrade(req): true when a WebSocket upgrade may pass.
 */
export function createAppProxy({ target, gate, allowUpgrade }) {
  const t = new URL(target);
  const port = Number(t.port || (t.protocol === 'https:' ? 443 : 80));
  const host = t.hostname.replace(/^\[|\]$/g, '');
  const server = http.createServer((req, res) => {
    if (gate(req, res)) return;
    const up = http.request({ host, port, method: req.method, path: req.url, headers: upstreamHeaders(req.headers, target) }, (r) => {
      const headers = { ...r.headers };
      if (headers.location) headers.location = rewriteLocation(headers.location, target);
      res.writeHead(r.statusCode || 502, r.statusMessage, headers);
      r.pipe(res);
    });
    up.on('error', (e) => {
      if (!res.headersSent) res.writeHead(502, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end(`Flowstage could not reach the app's dev server at ${target} (${e.code || e.message}).`);
    });
    req.pipe(up);
  });
  server.on('upgrade', (req, socket, head) => {
    if (!allowUpgrade(req)) { socket.end('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\nContent-Length: 0\r\n\r\n'); return; }
    const up = net.connect(port, host, () => {
      let s = `${req.method} ${req.url} HTTP/1.1\r\n`;
      for (const [k, v] of Object.entries(upstreamHeaders(req.headers, target))) for (const x of [].concat(v)) s += `${k}: ${x}\r\n`;
      up.write(s + '\r\n');
      if (head && head.length) up.write(head);
      up.pipe(socket); socket.pipe(up);
    });
    up.on('error', () => socket.destroy());
    socket.on('error', () => up.destroy());
    socket.on('close', () => up.destroy());
    up.on('close', () => socket.destroy()); // the dev server restarted: the app's HMR client reconnects
  });
  return server;
}
