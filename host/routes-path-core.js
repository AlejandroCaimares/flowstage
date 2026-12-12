export function localRoute(value) {
  return typeof value === 'string' && value.length < 2048 && /^\/(?!\/)/.test(value) && !/[\\\x00-\x20]/.test(value);
}

export function routeParam(segment) {
  const optional = segment.match(/^\[\[\.\.\.([\w-]+)\]\]$/);
  if (optional) return { name: optional[1], many: true, optional: true };
  const bracket = segment.match(/^\[(\.\.\.)?([\w-]+)\]$/);
  if (bracket) return { name: bracket[2], many: !!bracket[1] };
  const colon = segment.match(/^:([\w-]+)([?*]?)$/);
  if (colon) return { name: colon[1], optional: !!colon[2], many: colon[2] === '*' };
  return segment === '*' ? { name: 'splat', many: true } : null;
}

export function resolveRoute(pattern, values = {}) {
  if (!localRoute(pattern)) return null;
  const parts = [];
  for (const segment of pattern.split('/').slice(1)) {
    const param = routeParam(segment);
    if (!param) { parts.push(segment); continue; }
    const value = Object.hasOwn(values, param.name) && typeof values[param.name] === 'string' ? values[param.name].trim() : '';
    if (!value && param.optional) continue;
    if (!value || value.length > 240) return null;
    const items = param.many ? value.split('/') : [value];
    if (items.some((item) => !item || item === '.' || item === '..')) return null;
    try { parts.push(...items.map(encodeURIComponent)); } catch { return null; }
  }
  return '/' + parts.join('/');
}

export const authPath = (pathname) => /(?:^|\/)(?:login|log-in|sign-in|signin|auth|oauth|sso)(?:[/?#]|$)/i.test(pathname);
