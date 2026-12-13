import { paintHotspots } from './hotspot-ui.js';
import { esc, h, md } from './util.js';
import { imageSize, isAssetPath } from './annotation-core.js';

export const STICKY_ICON = '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linejoin="round"><path d="M2.5 2.5h11v7l-4 4h-7zM9.5 13.5v-4h4"/></svg>';
export const TEXT_ICON = '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linecap="round"><path d="M3 5V3h10v2M8 3v10m-2 0h4"/></svg>';

export const isTextAnnotation = (item) => item?.type === 'sticky' || item?.type === 'text';

export function paintAnnotation(el, item) {
  if (item.type === 'image') {
    el.replaceChildren(h('img', { src: isAssetPath(item.src) ? item.src : null, alt: item.alt, draggable: 'false' }));
    paintHotspots(el, item);
    return;
  }
  el.dataset.tone = item.color || (item.type === 'sticky' ? 'yellow' : '');
  el.dataset.size = item.size || 'm';
  el.replaceChildren(h('div', { class: 'cv-annotation-text', html: md(item.text || '') }));
  if (item.author && item.type === 'sticky') {
    el.append(h('small', { class: 'cv-sticky-author', html: esc(item.author) }));
  }
}

export function annotationTextarea(item) {
  const input = h('textarea', { class: 'cv-annotation-input', rows: 1, 'aria-label': item.type === 'sticky' ? 'Sticky text' : 'Board text' });
  input.value = item.text || '';
  if (item.type === 'text') {
    const size = () => {
      input.style.height = '0px';
      input.style.height = input.scrollHeight + 'px';
    };
    input.addEventListener('input', size);
    requestAnimationFrame(() => { if (input.isConnected) size(); });
  }
  return input;
}

export async function uploadImage(file) {
  const response = await fetch('__fs/asset', { method: 'POST', body: file });
  const { src, error } = await response.json();
  if (!response.ok) throw new Error(error || 'Could not save the image.');
  const image = new Image();
  image.src = src;
  try { await image.decode(); }
  catch { throw new Error('Could not open the image.'); }
  const alt = file.name && file.name !== 'image.png' ? file.name.replace(/\.[^.]+$/, '') : 'Pasted image';
  return { type: 'image', src, ...imageSize(image.naturalWidth, image.naturalHeight), alt };
}
