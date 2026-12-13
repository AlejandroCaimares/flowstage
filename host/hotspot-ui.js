import { makeId } from './board-core.js';
import { h } from './util.js';
import { hotspotHref, hotspotRect, hotspotUrl } from './hotspot-core.js';

const styleBox = ({ x, y, w, h }) => `left:${100 * x}%;top:${100 * y}%;width:${100 * w}%;height:${100 * h}%`;

export function paintHotspots(el, item) {
  if (!item.hotspots?.length) { el.classList.remove('cv-hotspot-playing'); return; }
  const layer = h('div', { class: 'cv-hotspot-layer' });
  for (const hotspot of item.hotspots) {
    const href = hotspotHref(hotspot.target);
    if (!href) continue;
    const attrs = { style: styleBox(hotspot), title: hotspot.label };
    layer.append(h('span', { ...attrs, class: 'cv-hotspot-outline' }), h('a', {
      ...attrs, href, class: 'cv-hotspot-link', 'aria-label': hotspot.label, 'data-fs': 'image-hotspot-' + hotspot.id,
      ...(hotspot.target.type === 'url' ? { target: '_blank', rel: 'noopener noreferrer' } : {}),
    }));
  }
  const toggle = h('button', { class: 'btn cv-hotspot-play', type: 'button', 'data-fs': 'play-image', onclick: () => {
    const playing = el.classList.toggle('cv-hotspot-playing');
    toggle.setAttribute('aria-pressed', String(playing));
    toggle.textContent = playing ? 'Stop' : 'Play';
    if (playing) layer.querySelector('a')?.focus({ preventScroll: true });
  } }, el.classList.contains('cv-hotspot-playing') ? 'Stop' : 'Play');
  toggle.setAttribute('aria-pressed', String(el.classList.contains('cv-hotspot-playing')));
  el.append(layer, toggle);
}

export function drawHotspot(el, onDraw) {
  const layer = h('div', { class: 'cv-hotspot-draw', tabindex: '0', 'aria-label': 'Draw a hotspot. Escape cancels.' });
  const preview = h('span', { class: 'cv-hotspot-outline', hidden: true });
  layer.append(preview);
  el.append(layer);
  layer.focus({ preventScroll: true });
  const cancel = () => layer.remove();
  let pointer;
  layer.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.stopPropagation(); cancel(); } });
  layer.addEventListener('blur', () => { if (!pointer) cancel(); });
  const point = (e) => ({ x: e.clientX, y: e.clientY });
  layer.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || pointer) return;
    e.stopPropagation();
    e.preventDefault();
    pointer = { id: e.pointerId, start: point(e), box: layer.getBoundingClientRect() };
    layer.setPointerCapture(e.pointerId);
  });
  layer.addEventListener('pointermove', (e) => {
    if (pointer?.id !== e.pointerId) return;
    preview.hidden = false;
    preview.style.cssText = styleBox(hotspotRect(pointer.start, point(e), pointer.box));
  });
  layer.addEventListener('pointerup', (e) => {
    if (pointer?.id !== e.pointerId) return;
    e.stopPropagation();
    const rect = hotspotRect(pointer.start, point(e), pointer.box);
    if (rect.w * pointer.box.width < 4 || rect.h * pointer.box.height < 4) {
      pointer = null;
      preview.hidden = true;
      return;
    }
    cancel();
    onDraw(rect);
  });
  layer.addEventListener('pointercancel', cancel);
  return cancel;
}

export function hotspotDialog({ item, rect, screens, pages, save }) {
  const title = rect ? 'Link hotspot' : 'Image hotspots';
  const dialog = h('dialog', { class: 'cv-page-dialog', 'aria-label': title, onclose: () => dialog.remove() });
  const done = (hotspots) => { save(hotspots); dialog.close(); };
  const close = h('button', { type: 'button', class: 'btn', onclick: () => dialog.close() }, rect ? 'Cancel' : 'Done');
  if (!rect) {
    dialog.append(h('h2', null, title), h('div', { class: 'cv-responsive-form' }, ...item.hotspots.map((spot) => h('div', { class: 'cv-hotspot-row' },
      h('span', null, spot.label), h('button', { type: 'button', class: 'btn ghost', 'aria-label': 'Delete hotspot ' + spot.label,
        onclick: () => done(item.hotspots.filter((s) => s.id !== spot.id)) }, 'Delete')))),
    h('div', { class: 'cv-page-dialog-actions' }, close));
  } else {
    const field = h('select', { required: true, 'data-fs': 'hotspot-destination' },
      h('option', { value: '' }, 'Choose a destination'),
      h('optgroup', { label: 'Screens' }, ...screens.map((s) => h('option', { value: 'screen:' + s.id }, s.title || s.id))),
      h('optgroup', { label: 'Pages' }, ...pages.map((p) => h('option', { value: 'page:' + p.id }, p.name))),
      h('option', { value: 'url:' }, 'Web URL'));
    const url = h('input', { type: 'url', placeholder: 'https://example.com', 'aria-label': 'Web URL', hidden: true });
    field.onchange = () => { url.required = field.value === 'url:'; url.hidden = !url.required; url.setCustomValidity(''); };
    url.oninput = () => url.setCustomValidity('');
    const label = h('input', { type: 'text', maxlength: 200, placeholder: 'Uses the destination name', 'data-fs': 'hotspot-label' });
    dialog.append(h('form', { class: 'cv-responsive-form', onsubmit: (e) => {
      e.preventDefault();
      const split = field.value.indexOf(':');
      const type = field.value.slice(0, split), id = field.value.slice(split + 1);
      const safeUrl = type === 'url' ? hotspotUrl(url.value) : null;
      if (type === 'url' && !safeUrl) { url.setCustomValidity('Enter an HTTP or HTTPS address.'); url.reportValidity(); return; }
      done([...(item.hotspots || []), { id: makeId(new Set((item.hotspots || []).map((spot) => spot.id)), 'hotspot'), label: (label.value.trim() || (safeUrl ? new URL(safeUrl).hostname : field.selectedOptions[0].textContent)).slice(0, 200),
        ...rect, target: safeUrl ? { type, url: safeUrl } : { type, id } }]);
    } }, h('h2', null, title), h('label', null, 'Destination', field), url,
    h('label', null, 'Label', label), h('div', { class: 'cv-page-dialog-actions' }, close,
      h('button', { class: 'btn primary', 'data-fs': 'save-image-hotspot', type: 'submit' }, 'Add hotspot'))));
  }
  document.body.append(dialog);
  dialog.showModal();
  return dialog;
}
