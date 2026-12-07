// Flowstage lock: serves the decrypted copy once this browser has unlocked it, and the unlock page until then.
const DB = 'fs-lock', STORE = 'k', MAX_AGE = 14 * 24 * 3600 * 1000;
const BASE = new URL(self.registration.scope).pathname;
let cache = null; // { key, files }

const idb = () => new Promise((res, rej) => { const r = indexedDB.open(DB, 1); r.onupgradeneeded = () => r.result.createObjectStore(STORE); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
const idbGet = async (k) => { const d = await idb(); return new Promise((res) => { const r = d.transaction(STORE).objectStore(STORE).get(k); r.onsuccess = () => res(r.result); r.onerror = () => res(null); }); };
const idbDel = async (k) => { const d = await idb(); return new Promise((res) => { const t = d.transaction(STORE, 'readwrite'); t.objectStore(STORE).delete(k); t.oncomplete = () => res(); t.onerror = () => res(); }); };

async function decrypt(key, buf) {
  const b = new Uint8Array(buf);
  return crypto.subtle.decrypt({ name: 'AES-GCM', iv: b.slice(0, 12) }, key, b.slice(12));
}
async function files(fresh) {
  const k = await idbGet('key');
  if (!k || !k.key || Date.now() - k.at > MAX_AGE) { cache = null; if (k) await idbDel('key'); return null; }
  if (!fresh && cache && cache.key === k.key) return cache;
  try {
    const r = await fetch(BASE + '__lock/manifest', { cache: 'no-cache' });
    const m = JSON.parse(new TextDecoder().decode(await decrypt(k.key, await r.arrayBuffer())));
    return (cache = { key: k.key, files: m.files });
  } catch { cache = null; await idbDel('key'); return null; } // the code changed: back to the unlock page
}

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (u.origin !== location.origin || !u.pathname.startsWith(BASE) || e.request.method !== 'GET') return;
  let rel = decodeURIComponent(u.pathname.slice(BASE.length));
  if (rel.startsWith('__lock/') || rel === 'sw.js' || (e.request.mode === 'navigate' && u.searchParams.has('lock') && !rel.replace(/index\.html$/, ''))) return; // the unlock page's own files, and ?lock
  if (!rel || rel.endsWith('/')) rel += 'index.html';
  e.respondWith((async () => {
    let c = await files(false);
    if (!c) return fetch(e.request);
    let f = c.files[rel];
    if (!f) return new Response('Not found', { status: 404, headers: { 'Content-Type': 'text/plain' } });
    let r = await fetch(BASE + '__lock/' + f.id);
    if (!r.ok) { // republished since the manifest was read
      c = await files(true); f = c && c.files[rel];
      if (!f) return fetch(e.request);
      r = await fetch(BASE + '__lock/' + f.id);
    }
    try { return new Response(await decrypt(c.key, await r.arrayBuffer()), { headers: { 'Content-Type': f.type, 'Cache-Control': 'no-store' } }); }
    catch { return new Response('Could not decrypt', { status: 500 }); }
  })());
});
