// Open on device: the QR encoder (host/qr.js) and the app proxy (bin/proxy.mjs).
// Run: node --test   (Node >= 22, no install)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { qrEncode, qrSvg, formatBits, versionBits, byteCapacity, alignmentPositions } from '../host/qr.js';
import { createAppProxy, guestAppUrl, rewriteLocation, upstreamHeaders, isLoopbackUrl } from '../bin/proxy.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// ---------- QR ----------
test('QR: byte capacities at M match the standard (versions 1–10)', () => {
  assert.deepEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(byteCapacity), [14, 26, 42, 62, 84, 106, 122, 152, 180, 213]);
});

test('QR: the smallest version that fits, and its size (4v + 17)', () => {
  for (const [len, ver] of [[1, 1], [14, 1], [15, 2], [62, 4], [63, 5], [213, 10], [214, 11]]) {
    const q = qrEncode('a'.repeat(len));
    assert.equal(q.version, ver, `${len} bytes`);
    assert.equal(q.size, ver * 4 + 17);
    assert.equal(q.modules.length, q.size);
  }
  // UTF-8 counts bytes, not characters: 7 × "é" is 14 bytes (version 1), 8 × is 16 (version 2).
  assert.equal(qrEncode('é'.repeat(7)).version, 1);
  assert.equal(qrEncode('é'.repeat(8)).version, 2);
  assert.throws(() => qrEncode('a'.repeat(3000)), RangeError);
});

test('QR: format bits for level M match the standard table, and are drawn in both copies', () => {
  // ISO/IEC 18004 Table C.1, error correction M, masks 0–7.
  const M = ['101010000010010', '101000100100101', '101111001111100', '101101101001011', '100010111111001', '100000011001110', '100111110010111', '100101010100000'];
  M.forEach((bits, mask) => assert.equal(formatBits(0, mask).toString(2).padStart(15, '0'), bits, `mask ${mask}`));
  assert.equal(formatBits(1, 0).toString(2), '111011111000100'); // L, mask 0
  for (let mask = 0; mask < 8; mask++) {
    const q = qrEncode('http://192.168.1.20:4401/?key=abc#/device', { mask });
    const m = q.modules, n = q.size, at = (x, y) => (m[y][x] ? 1 : 0);
    // Copy 1 around the top-left finder (bit 14 first), copy 2 split between the other two finders.
    const one = [at(8, 0), at(8, 1), at(8, 2), at(8, 3), at(8, 4), at(8, 5), at(8, 7), at(8, 8), at(7, 8), at(5, 8), at(4, 8), at(3, 8), at(2, 8), at(1, 8), at(0, 8)].reverse().join('');
    const two = [...Array(8)].map((_, i) => at(n - 1 - i, 8)).concat([...Array(7)].map((_, i) => at(8, n - 7 + i))).reverse().join('');
    assert.equal(q.mask, mask);
    assert.equal(one, M[mask], `copy 1, mask ${mask}`);
    assert.equal(two, M[mask], `copy 2, mask ${mask}`);
    assert.equal(at(8, n - 8), 1, 'the dark module');
  }
});

test('QR: finders, timing, alignment and version info are where they belong', () => {
  const q = qrEncode('x'.repeat(120)); // version 7: the first with version info
  assert.equal(q.version, 7);
  const m = q.modules, n = q.size;
  // Finder: a 7×7 ring around a 3×3 core, with a light separator.
  const finder = (x0, y0) => { for (let y = 0; y < 7; y++) for (let x = 0; x < 7; x++) { const d = Math.max(Math.abs(x - 3), Math.abs(y - 3)); assert.equal(m[y0 + y][x0 + x], d !== 2, `finder at ${x0},${y0}`); } };
  finder(0, 0); finder(n - 7, 0); finder(0, n - 7);
  for (let i = 8; i < n - 8; i++) { assert.equal(m[6][i], i % 2 === 0); assert.equal(m[i][6], i % 2 === 0); }
  assert.deepEqual(alignmentPositions(7), [6, 22, 38]);
  assert.equal(m[22][22], true); assert.equal(m[21][22], false); assert.equal(m[20][22], true); // centre, light ring, dark ring
  // Version 7's 18 bits (000111110010010100), bottom-left block, read the way the standard lays them out.
  assert.equal(versionBits(7).toString(2).padStart(18, '0'), '000111110010010100');
  let bits = 0;
  for (let i = 17; i >= 0; i--) bits = (bits << 1) | (m[n - 11 + (i % 3)][Math.floor(i / 3)] ? 1 : 0);
  assert.equal(bits, versionBits(7));
});

test('QR: the SVG has a quiet zone and one path of dark modules', () => {
  const svg = qrSvg('HELLO', { title: 'a <code>' });
  assert.match(svg, /^<svg [^>]*viewBox="0 0 29 29"/); // 21 + 2 × 4
  assert.match(svg, /aria-label="a &lt;code&gt;"/);
  assert.equal((svg.match(/<path /g) || []).length, 1);
});

test('QR: Chrome reads it back (BarcodeDetector), every mask', (t) => {
  const texts = ['http://10.0.0.124:4401/?key=Xpv9OU-o#/device', 'x'.repeat(200), 'é→ ' + 'y'.repeat(300)];
  const items = [];
  texts.forEach((text, i) => { for (let mask = 0; mask < 8; mask += i ? 7 : 1) items.push({ text, mask }); });
  const page = items.map(({ text, mask }) => {
    const q = qrEncode(text, { mask }); const s = q.size + 8; let d = '';
    q.modules.forEach((r, y) => r.forEach((on, x) => { if (on) d += `M${x + 4} ${y + 4}h1v1h-1z`; }));
    return `<div class="q" data-t="${Buffer.from(text).toString('base64')}"><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${s} ${s}"><rect width="${s}" height="${s}" fill="#fff"/><path d="${d}"/></svg></div>`;
  }).join('');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fs-qr-'));
  fs.writeFileSync(path.join(dir, 'qr.html'), `<!doctype html><body>${page}`);
  const decode = `(async () => {
    if (!('BarcodeDetector' in window)) return 'unsupported';
    const det = new BarcodeDetector({ formats: ['qr_code'] }), out = [];
    for (const d of document.querySelectorAll('.q')) {
      const img = new Image(); img.src = 'data:image/svg+xml;base64,' + btoa(d.querySelector('svg').outerHTML); await img.decode();
      const c = document.createElement('canvas'); c.width = c.height = 640; c.getContext('2d').drawImage(img, 0, 0, 640, 640);
      const r = await det.detect(c);
      const want = new TextDecoder().decode(Uint8Array.from(atob(d.dataset.t), (ch) => ch.charCodeAt(0)));
      out.push(r[0]?.rawValue === want);
    }
    return out.every(Boolean) ? 'all ' + out.length : 'failed ' + JSON.stringify(out);
  })()`;
  const r = spawnSync(process.execPath, [path.join(ROOT, 'bin', 'flowstage.mjs'), 'shot', 'file://' + path.join(dir, 'qr.html'), '--wait', '600', '--after', '50', '--out', path.join(dir, 'qr.png'), '--eval', decode], { encoding: 'utf8', timeout: 60000 });
  fs.rmSync(dir, { recursive: true, force: true });
  const out = `${r.stdout}${r.stderr}`;
  if (/No Chrome found|No .* found/.test(out) && !/eval:/.test(out)) return t.skip('needs Chrome');
  if (/"unsupported"/.test(out)) return t.skip('this Chrome has no BarcodeDetector');
  assert.match(out, new RegExp(`eval: "all ${items.length}"`), out);
});

// ---------- app proxy ----------
test('proxy: guests load the app from the proxy port on the address they used, or the app tunnel', () => {
  assert.equal(guestAppUrl('http://localhost:5180', { hostHeader: '192.168.1.20:4401', proxyPort: 5401 }), 'http://192.168.1.20:5401');
  assert.equal(guestAppUrl('http://localhost:5180/', { hostHeader: '192.168.1.20:4401', proxyPort: 5401 }), 'http://192.168.1.20:5401/');
  assert.equal(guestAppUrl('http://127.0.0.1:3000/app/#/home', { hostHeader: 'mac.local:4401', proxyPort: 5401 }), 'http://mac.local:5401/app/#/home');
  assert.equal(guestAppUrl('http://localhost:5180', { hostHeader: '[fe80::1]:4401', proxyPort: 5401 }), 'http://[fe80::1]:5401');
  assert.equal(guestAppUrl('http://localhost:5180/x?y=1', { hostHeader: 'a.trycloudflare.com', proxyPort: 5401, tunnel: 'https://b.trycloudflare.com' }), 'https://b.trycloudflare.com/x?y=1');
  assert.ok(isLoopbackUrl('http://localhost:5180') && isLoopbackUrl('http://127.0.0.1:1') && !isLoopbackUrl('https://staging.example.com'));
});

test('proxy: redirects to the app stay on the proxy; the dev server sees its own host, never the code', () => {
  assert.equal(rewriteLocation('http://localhost:5180/login?next=%2F', 'http://localhost:5180'), '/login?next=%2F');
  assert.equal(rewriteLocation('/relative', 'http://localhost:5180'), '/relative');
  assert.equal(rewriteLocation('https://accounts.example.com/x', 'http://localhost:5180'), 'https://accounts.example.com/x');
  const hd = upstreamHeaders({ host: '192.168.1.20:5401', origin: 'http://192.168.1.20:5401', referer: 'http://192.168.1.20:5401/a?b=1', cookie: 'fs_key=secret; theme=dark' }, 'http://localhost:5180');
  assert.equal(hd.host, 'localhost:5180');
  assert.equal(hd.origin, 'http://localhost:5180');
  assert.equal(hd.referer, 'http://localhost:5180/a?b=1');
  assert.equal(hd.cookie, 'theme=dark');
  assert.equal(upstreamHeaders({ cookie: 'fs_key=secret' }, 'http://localhost:5180').cookie, undefined);
});

test('proxy: forwards requests and WebSocket upgrades, and refuses what the gate refuses', async () => {
  // A stand-in dev server: echoes the Host it saw, redirects /go, and answers upgrades on the "vite-hmr" protocol.
  const seen = [];
  const up = http.createServer((req, res) => {
    seen.push(req.headers);
    if (req.url === '/go') { res.writeHead(302, { Location: `http://localhost:${up.address().port}/there` }); return res.end(); }
    res.writeHead(200, { 'Content-Type': 'text/plain' }); res.end(`host=${req.headers.host} path=${req.url}`);
  });
  const sockets = new Set();
  up.on('upgrade', (req, socket) => {
    sockets.add(socket);
    socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n' +
      `Sec-WebSocket-Accept: ${wsAccept(req.headers['sec-websocket-key'])}\r\nSec-WebSocket-Protocol: vite-hmr\r\n\r\n`);
    // One text frame: {"type":"connected"}
    const msg = Buffer.from('{"type":"connected"}');
    socket.write(Buffer.concat([Buffer.from([0x81, msg.length]), msg]));
  });
  await new Promise((r) => up.listen(0, '127.0.0.1', r));
  const target = `http://localhost:${up.address().port}`;
  const ok = (req) => req.headers['x-guest'] !== 'no-code';
  const proxy = createAppProxy({ target, gate: (req, res) => { if (ok(req)) return false; res.writeHead(401); res.end(); return true; }, allowUpgrade: ok });
  await new Promise((r) => proxy.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${proxy.address().port}`;
  try {
    const r1 = await fetch(base + '/src/main.ts?x=1');
    assert.equal(await r1.text(), `host=localhost:${up.address().port} path=/src/main.ts?x=1`);
    const r2 = await fetch(base + '/go', { redirect: 'manual' });
    assert.equal(r2.status, 302);
    assert.equal(r2.headers.get('location'), '/there');
    assert.equal((await fetch(base + '/', { headers: { 'x-guest': 'no-code' } })).status, 401);
    // WebSocket through the proxy (Node's own WebSocket), then one without the code.
    const got = await new Promise((resolve) => {
      const ws = new WebSocket(base.replace('http', 'ws') + '/?token=t', ['vite-hmr']);
      ws.onmessage = (e) => { resolve({ protocol: ws.protocol, data: String(e.data) }); ws.close(); };
      ws.onerror = () => resolve(null);
    });
    assert.deepEqual(got, { protocol: 'vite-hmr', data: '{"type":"connected"}' });
    const refused = await new Promise((resolve) => {
      const ws = new WebSocket(base.replace('http', 'ws') + '/', { protocols: ['vite-hmr'], headers: { 'x-guest': 'no-code' } });
      ws.onopen = () => { resolve('opened'); ws.close(); };
      ws.onerror = () => resolve('refused');
    });
    assert.equal(refused, 'refused');
    // Up stops answering: a plain 502 that says so.
    sockets.forEach((x) => x.destroy()); up.close(); up.closeAllConnections();
    const r3 = await fetch(base + '/');
    assert.equal(r3.status, 502);
    assert.match(await r3.text(), /could not reach the app's dev server/);
  } finally { sockets.forEach((x) => x.destroy()); proxy.close(); proxy.closeAllConnections?.(); up.close(); }
});

/** The Sec-WebSocket-Accept a server answers a key with (RFC 6455). */
function wsAccept(key) { return crypto.createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64'); }
