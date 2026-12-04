// The live room of a published link (a Cloudflare Durable Object): who is here, their cursors, what they say,
// who follows whom. The same presence messages as the dev server's /__fs/presence, over one WebSocket each.
//   client → room  { t: 'presence', id, name, color, hash, view, cursor, state, following } | { t: 'leave' }
//   room → client  { t: 'roster', list } (on joining) | { t: 'presence', p } | { t: 'leave', id } | { t: 'comments' }
// POST /notify (from the Worker, when comments change) tells everyone to reload them.
// It uses the hibernation API, so an empty room costs nothing; each socket keeps its person in its attachment.

const MAX = 16 * 1024;
const str = (v, max) => (typeof v === 'string' ? v.slice(0, max) : undefined);
const obj = (v) => (v && typeof v === 'object' && JSON.stringify(v).length < 8000 ? v : null);

export class Room {
  constructor(ctx) {
    this.ctx = ctx;
    this.people = new Map(); // ws -> presence (rebuilt from attachments after a hibernation)
  }

  personOf(ws) {
    if (!this.people.has(ws)) { try { const a = ws.deserializeAttachment(); if (a) this.people.set(ws, a); } catch {} }
    return this.people.get(ws) || null;
  }

  roster() {
    // Someone whose connection died without a goodbye (a laptop asleep) stops counting after a minute of silence.
    const fresh = Date.now() - 60000;
    return this.ctx.getWebSockets().map((ws) => this.personOf(ws)).filter((p) => p && (p.seen || 0) > fresh);
  }

  send(ws, msg) { try { ws.send(JSON.stringify(msg)); } catch {} }

  broadcast(msg, except = null) {
    const text = JSON.stringify(msg);
    for (const ws of this.ctx.getWebSockets()) if (ws !== except) { try { ws.send(text); } catch {} }
  }

  async fetch(req) {
    const url = new URL(req.url);
    if (url.pathname === '/notify') { this.broadcast({ t: 'comments' }); return new Response('ok'); }
    if ((req.headers.get('upgrade') || '').toLowerCase() !== 'websocket') return new Response('Expected a WebSocket', { status: 426 });
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    this.ctx.acceptWebSocket(server);
    this.send(server, { t: 'roster', list: this.roster() });
    return new Response(null, { status: 101, webSocket: client });
  }

  webSocketMessage(ws, data) {
    if (typeof data !== 'string' || data.length > MAX) return;
    let m;
    try { m = JSON.parse(data); } catch { return; }
    if (m.t === 'leave') return this.gone(ws);
    if (m.t !== 'presence' || typeof m.id !== 'string' || m.id.length > 64) return;
    const prev = this.personOf(ws) || {};
    if (prev.id && prev.id !== m.id) return; // one person per socket
    const p = {
      ...prev, id: m.id, guest: true, seen: Date.now(),
      name: str(m.name, 60) ?? prev.name ?? 'Guest', color: str(m.color, 20) ?? prev.color,
      hash: str(m.hash, 2000) ?? prev.hash, view: str(m.view, 200) ?? prev.view,
      cursor: 'cursor' in m ? obj(m.cursor) : prev.cursor ?? null,
      state: 'state' in m ? obj(m.state) : prev.state ?? null,
      following: 'following' in m ? str(m.following, 64) ?? null : prev.following ?? null,
    };
    this.people.set(ws, p);
    // What survives a hibernation (attachments hold 2 KB): who and where, not the cursor.
    try { const { cursor, state, ...keep } = p; ws.serializeAttachment(keep); } catch {}
    this.broadcast({ t: 'presence', p }, ws);
  }

  gone(ws) {
    const p = this.personOf(ws);
    this.people.delete(ws);
    try { ws.serializeAttachment(null); } catch {}
    if (p) this.broadcast({ t: 'leave', id: p.id }, ws);
  }

  webSocketClose(ws) { this.gone(ws); try { ws.close(1000, 'bye'); } catch {} }
  webSocketError(ws) { this.gone(ws); }
}
