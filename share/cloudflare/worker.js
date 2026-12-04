// Cloudflare Worker for a published link: the site (static assets), the access code, comments (KV bound as
// FLOWSTAGE) and the live room (Durable Object bound as ROOM: one room per link).
import { createHandler } from './lib/handler.js';
import cfg from './lib/config.js';
export { Room } from './lib/room.js';

const handle = createHandler(cfg);

function kv(ns) {
  return {
    get: (k) => ns.get(k),
    put: (k, v) => ns.put(k, v),
    del: (k) => ns.delete(k),
    async list(prefix) {
      const out = [];
      let cursor;
      do {
        const r = await ns.list({ prefix, cursor });
        out.push(...r.keys.map((k) => k.name));
        cursor = r.list_complete ? null : r.cursor;
      } while (cursor);
      return out;
    },
  };
}

export default {
  fetch(req, env) {
    const room = env.ROOM ? env.ROOM.get(env.ROOM.idFromName('main')) : null;
    return handle(req, {
      store: env.FLOWSTAGE ? kv(env.FLOWSTAGE) : null,
      next: () => env.ASSETS.fetch(req),
      room: room ? (r) => room.fetch(r) : null,
      changed: room ? () => room.fetch('https://room/notify', { method: 'POST' }) : null,
    });
  },
};
