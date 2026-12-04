// Vercel Routing Middleware in front of the whole site: access code + comments
// (Upstash Redis over its REST API: connect one to the project, which sets KV_REST_API_URL and KV_REST_API_TOKEN).
import { createHandler } from './lib/handler.js';
import cfg from './lib/config.js';

const handle = createHandler(cfg);

function redis(url, token, prefix) {
  const call = async (...cmd) => {
    const r = await fetch(url, { method: 'POST', headers: { authorization: `Bearer ${token}` }, body: JSON.stringify(cmd) });
    const o = await r.json();
    if (o.error) throw new Error(o.error);
    return o.result;
  };
  return {
    get: (k) => call('GET', prefix + k),
    put: (k, v) => call('SET', prefix + k, v),
    del: (k) => call('DEL', prefix + k),
    async list(p) { return ((await call('KEYS', prefix + p + '*')) || []).map((k) => k.slice(prefix.length)); },
  };
}

export const config = { matcher: '/:path*' };

export default function middleware(req) {
  const env = globalThis.process?.env || {};
  const url = env.KV_REST_API_URL || env.UPSTASH_REDIS_REST_URL;
  const token = env.KV_REST_API_TOKEN || env.UPSTASH_REDIS_REST_TOKEN;
  const store = url && token ? redis(url, token, `flowstage:${cfg.site}:`) : null;
  // Not a Response of our own: let Vercel serve the file.
  return handle(req, { store, next: () => new Response(null, { headers: { 'x-middleware-next': '1' } }) });
}
