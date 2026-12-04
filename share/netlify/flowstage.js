// Netlify Edge Function in front of the whole site: access code + comments (Netlify Blobs).
import { getStore } from '@netlify/blobs';
import { createHandler } from '../../lib/handler.js';
import cfg from '../../lib/config.js';

const handle = createHandler(cfg);

function blobs() {
  try {
    const s = getStore({ name: 'flowstage-comments', consistency: 'strong' });
    return {
      get: (k) => s.get(k),
      put: (k, v) => s.set(k, v),
      del: (k) => s.delete(k),
      async list(prefix) { const { blobs: b } = await s.list({ prefix }); return b.map((x) => x.key); },
    };
  } catch { return null; }
}

export default (req, context) => handle(req, { store: blobs(), next: () => context.next() });
export const config = { path: '/*' };
