// The live room of a published link (Cloudflare): one WebSocket for presence, cursors and "comments changed".
// It reconnects on its own; on each (re)connect the room sends who is here and we say where we are again.
export function connectRoom({ onMessage, onOpen }) {
  let ws = null, wait = 500, last = null, closed = false;
  const url = () => { const u = new URL('__fs/room', location.href); u.protocol = u.protocol === 'https:' ? 'wss:' : 'ws:'; return u.href; };
  function open() {
    if (closed) return;
    try { ws = new WebSocket(url()); } catch { return retry(); }
    ws.onopen = () => { wait = 500; onOpen?.(); };
    ws.onmessage = (e) => { try { onMessage(JSON.parse(e.data)); } catch {} };
    ws.onclose = () => { ws = null; retry(); };
  }
  function retry() { if (closed) return; setTimeout(open, wait); wait = Math.min(wait * 2, 15000); }
  open();
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && !ws) { wait = 500; open(); } });
  return {
    send(msg) { last = msg; if (ws && ws.readyState === 1) ws.send(JSON.stringify(msg)); },
    get open() { return !!ws && ws.readyState === 1; },
    close() { closed = true; try { ws?.close(); } catch {} },
  };
}
