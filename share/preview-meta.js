const escapeAttribute = (value) => String(value).replace(/[&<>"']/g, (c) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[c]));

export function previewImageUrl(base) {
  if (!base) return './preview.png';
  const url = new URL(base);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error('Expected a public HTTP(S) URL for the shared copy.');
  url.search = '';
  url.hash = '';
  if (!url.pathname.endsWith('/')) url.pathname += '/';
  return new URL('preview.png', url).href;
}

export function previewMeta({ name = 'Flowstage', description, image }) {
  const meta = (key, value, attr = 'property') => `<meta ${attr}="${key}" content="${escapeAttribute(value)}">`;
  return [
    meta('og:title', name),
    meta('og:description', description || 'A prototype shared with Flowstage.'),
    ...(image ? [
      meta('og:image', image), meta('og:image:width', 1200), meta('og:image:height', 630),
      meta('twitter:image', image, 'name'),
    ] : []),
    meta('twitter:card', 'summary_large_image', 'name'),
    meta('twitter:title', name, 'name'),
    meta('twitter:description', description || 'A prototype shared with Flowstage.', 'name'),
  ].join('\n');
}

export const addPreviewMeta = (html, values) => html.replace(/<head>/i, (head) => head + '\n' + previewMeta(values));
