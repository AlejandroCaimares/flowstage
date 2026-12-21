// The server side of a published link, the same on every host (Cloudflare, Netlify, Vercel): a Fetch handler.
//   - an access code in front of everything (a cookie once it is typed, or ?code= in the link)
//   - comments people leave on the copy, saved on the host: GET/POST /__fs/comments, like the dev server
//   - the owner's sync: GET/PUT /__fs/sync with the owner token (flowstage comments pull, and the dev server)
// It runs wherever the host runs JavaScript (Workers, Deno, Node 18+) and needs only fetch and crypto.subtle.
//
// createHandler(config)(request, { store, next, room?, changed? }) → Response
//   config = { project, codeHash: sha256 hex | null, ownerHash: sha256 hex }
//   store  = { get(key) → string|null, put(key, string), del(key), list(prefix) → [keys] }, or null (no storage yet)
//   next   = () → the static file the request asked for
//   room   = (request) → Response: the live room (/__fs/room, a WebSocket), where the host has one (Cloudflare)
//   changed = () → tell the room the comments changed, so everyone reloads them now
import { previewMeta, previewImageUrl } from './preview-meta.js';
import { applyOps, readStore } from './comments-core.js';

const enc = new TextEncoder();
async function sha256(s) {
  const d = await crypto.subtle.digest('SHA-256', enc.encode(String(s)));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
const json = (o, status = 200, headers = {}) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...headers } });
const cookieOf = (req, name) => {
  const m = (req.headers.get('cookie') || '').match(new RegExp('(?:^|;\\s*)' + name + '=([^;]+)'));
  return m ? decodeURIComponent(m[1]) : null;
};
const OPS = ['add', 'reply', 'resolve', 'task', 'send', 'edit', 'delete'];
const MAX_BODY = 64 * 1024;
const opKey = () => 'ops/' + Date.now().toString(36).padStart(9, '0') + '-' + Math.random().toString(36).slice(2, 8);

export function createHandler(cfg) {
  const COOKIE = 'fs_access';
  let cookieValue = null;
  const expected = async () => (cookieValue ??= cfg.codeHash ? await sha256(cfg.codeHash + ':cookie') : null);

  async function allOps(store) {
    const keys = (await store.list('ops/')).sort();
    const out = [];
    for (const k of keys) {
      const v = await store.get(k);
      if (!v) continue;
      try { out.push({ key: k, ops: JSON.parse(v).ops || [] }); } catch {}
    }
    return out;
  }
  async function merged(store) {
    const base = readStore((await store.get('base')) || '{}');
    for (const r of await allOps(store)) { try { applyOps(base, r.ops); } catch {} }
    return base;
  }

  function lockPage(url, wrong) {
    const name = String(cfg.project || 'Flowstage').replace(/[&<>"]/g, '');
    return new Response(`<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${name} · Flowstage</title>
${previewMeta({ name: cfg.project, image: cfg.preview ? previewImageUrl(url.origin) : null })}
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#ececf0;font:15px/1.4 ui-sans-serif,-apple-system,Inter,sans-serif;color:#17171c}
form{background:#fff;border-radius:16px;padding:28px;width:300px;box-shadow:0 0 0 1px rgba(0,0,0,.06),0 18px 48px -12px rgba(0,0,0,.25);display:flex;flex-direction:column;gap:12px}
h1{font-size:18px;margin:0}p{margin:0;color:#6b6b76;font-size:13px}input{font:inherit;padding:10px 12px;border:1px solid #d4d4dc;border-radius:9px;letter-spacing:.08em}
input:focus{outline:none;border-color:#2563eb;box-shadow:0 0 0 3px #e6efff}button{font:600 14px/1 inherit;padding:11px;border:0;border-radius:9px;background:#2563eb;color:#fff;cursor:pointer}.err{color:#b42318}</style></head>
<body><form method="get" action="${url.pathname.replace(/"/g, '')}"><h1>${name}</h1><p>Type the access code you were given to open this prototype.</p>
<input name="code" placeholder="Access code" autofocus autocomplete="off" required>${wrong ? '<p class="err">That code is not right.</p>' : ''}<button>Open</button></form></body></html>`,
    { status: cfg.preview && !wrong && ['/', '/index.html'].includes(url.pathname) ? 200 : 401, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } });
  }

  return async function handle(req, { store, next, room = null, changed = null }) {
    const url = new URL(req.url);
    const p = url.pathname;
    const owner = req.headers.get('x-flowstage-owner');
    const isOwner = !!owner && cfg.ownerHash && (await sha256(owner)) === cfg.ownerHash;

    // ---------- the access code ----------
    if (cfg.codeHash && cfg.preview && p === '/preview.png' && ['GET', 'HEAD'].includes(req.method)) return next();
    if (cfg.codeHash && !isOwner) {
      const typed = url.searchParams.get('code');
      if (typed != null) {
        if ((await sha256(typed.trim())) !== cfg.codeHash) return lockPage(url, true);
        url.searchParams.delete('code');
        return new Response(null, { status: 302, headers: {
          location: url.pathname + (url.search || '') + url.hash,
          'set-cookie': `${COOKIE}=${await expected()}; Path=/; Max-Age=${60 * 60 * 24 * 30}; HttpOnly; Secure; SameSite=Lax`,
          'cache-control': 'no-store',
        } });
      }
      if (cookieOf(req, COOKIE) !== (await expected())) {
        if (p.startsWith('/__fs/')) return json({ ok: false, error: 'Locked: open the link with its access code.' }, 401);
        return lockPage(url, false);
      }
    }

    // A previous project publish on this same host may still have private
    // comments in storage. Handoffs only serve the exported comments.json.
    if (cfg.handoff && ['/__fs/comments', '/__fs/sync', '/__fs/room'].includes(p)) {
      return json({ ok: false, error: 'Snapshot only.' }, 404);
    }
    if (cfg.handoff && p === '/__fs/session') return json({ local: false, hosting: false, live: false, room: false });
    if (cfg.handoff && p === '/__fs/live') return json({ ok: true, comments: false });

    // ---------- the live room: who is here, cursors, follow (Cloudflare) ----------
    if (p === '/__fs/room') return room ? room(req) : json({ ok: false, error: 'No live room on this host.' }, 404);
    if (p === '/__fs/session') return json({ local: false, hosting: true, live: true, room: !!room, name: null });

    // ---------- comments ----------
    if (p === '/__fs/comments' || p === '/__fs/sync') {
      if (!store) return json({ ok: false, error: 'Comments are not set up on this host yet (no storage). Ask the owner to run flowstage publish again.' }, 503);
      if (p === '/__fs/comments' && req.method === 'GET') return json({ store: await merged(store), me: null, live: true });
      if (p === '/__fs/comments' && req.method === 'POST') {
        const text = await req.text();
        if (text.length > MAX_BODY) return json({ ok: false, error: 'Too big.' }, 413);
        let ops;
        try { ops = JSON.parse(text).ops; } catch { return json({ ok: false, error: 'Bad JSON.' }, 400); }
        if (!Array.isArray(ops) || !ops.length || ops.length > 50 || ops.some((o) => !o || !OPS.includes(o.op))) return json({ ok: false, error: 'Bad ops.' }, 400);
        const cur = await merged(store);
        // People delete only what they wrote (by name: there are no accounts), as on the dev server.
        for (const op of ops) if (op.op === 'delete' || op.op === 'edit') {
          const c0 = cur.comments.find((x) => x.id === (op.parent || op.id));
          const t = op.parent ? c0?.replies.find((r) => r.id === op.id) : c0;
          if (t && op.op === 'delete' && t.author !== op.by) return json({ ok: false, error: 'You can delete only your own comments.' }, 403);
        }
        try { applyOps(cur, ops); } catch (e) { return json({ ok: false, error: e.message }, 400); }
        await store.put(opKey(), JSON.stringify({ ops, at: new Date().toISOString() }));
        if (changed) await Promise.resolve(changed()).catch(() => {});
        return json({ ok: true, store: cur });
      }
      // The owner: everything since the last sync, then the merged result as the new base.
      if (!isOwner) return json({ ok: false, error: 'Owner only.' }, 403);
      if (req.method === 'GET') return json({ ok: true, base: readStore((await store.get('base')) || '{}'), ops: await allOps(store) });
      if (req.method === 'PUT') {
        const body = JSON.parse((await req.text()) || '{}');
        await store.put('base', JSON.stringify(readStore(body.base || {})));
        // The ops the owner merged are in the base now; any posted meanwhile stay for the next sync.
        for (const k of Array.isArray(body.merged) ? body.merged : []) if (typeof k === 'string' && k.startsWith('ops/')) await store.del(k);
        if (changed) await Promise.resolve(changed()).catch(() => {});
        return json({ ok: true });
      }
    }
    if (p === '/__fs/live') return json({ ok: true, comments: !!store });
    return next();
  };
}

export { sha256 };
