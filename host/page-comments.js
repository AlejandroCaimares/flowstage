// Comment pins on the Tokens, Components and Docs pages. A screen has a comment layer (comments.layer) that the comment
// cursor clicks through; these pages are DOM, so this puts one inside .tk-main. It scrolls with the page and, on the Board,
// moves and scales with the board, so a pin stays on what it was put on. The pin says what is under it ("token:color.accent",
// "doc:docs/readme.md", a section) so an agent asked to "make this bigger" knows what "this" is.
import { h } from './util.js';

const esc = (s) => (window.CSS && CSS.escape ? CSS.escape(s) : String(s).replace(/[^\w-]/g, '\\$&'));

/** A short selector for an element, up to the page: tag.class, with :nth-of-type when siblings share it. */
function selectorOf(el, stop) {
  const parts = [];
  for (let n = el; n && n !== stop && n.nodeType === 1 && parts.length < 6; n = n.parentElement) {
    let part = n.tagName.toLowerCase();
    const cls = [...n.classList].filter((c) => !/^(on|hot|open|sel|panning)$/.test(c)).slice(0, 2);
    if (n.id) { parts.unshift(part + '#' + esc(n.id)); break; }
    if (cls.length) part += '.' + cls.map(esc).join('.');
    const same = n.parentElement && [...n.parentElement.children].filter((c) => c.tagName === n.tagName);
    if (same && same.length > 1) part += `:nth-of-type(${same.indexOf(n) + 1})`;
    parts.unshift(part);
  }
  return parts.join(' > ');
}

/** The name of what is under the pin: a token, a document, a story, a section; else null. */
function targetOf(el) {
  const token = el.closest('[data-token]');
  if (token) return 'token:' + token.dataset.token;
  const doc = el.closest('[data-doc]');
  if (doc) return 'doc:' + doc.dataset.doc;
  const story = el.closest('[data-story], [data-story-id]');
  if (story) return 'story:' + (story.dataset.story || story.dataset.storyId);
  const section = el.closest('.tk-section');
  if (section) return 'section:' + (section.querySelector('h2')?.firstChild?.textContent?.trim() || section.id || 'section');
  return null;
}

/**
 * el: the page's .tk-view. view: 'tokens' | 'components' | 'docs'. pageId(): the board page's id.
 * Call once; the layer survives the page repainting its content.
 */
export function pageComments(ctx, el, { view, pageId }) {
  const main = () => el.querySelector(':scope > .tk-body > .tk-main');
  const samePage = (c) => c.anchor?.view === view && (c.anchor.page || '') === (pageId?.() || '') && c.anchor.x != null;
  const opts = {
    w: 1, h: 1, key: 'page:' + view,
    anchor: () => ({ view, ...(pageId?.() && { page: pageId() }) }),
    match: samePage,
    where: 'Open the page to comment on it.',
    /** What is under the pin: layer px in, the element's name and box (layer px) out. */
    inspect(x, y) {
      const box = layer.getBoundingClientRect();
      const k = box.width / opts.w || 1;
      const cx = box.left + x * k, cy = box.top + y * k;
      const under = document.elementsFromPoint(cx, cy).find((n) => !n.closest('.cm-layer, .cm-pop') && el.contains(n));
      if (!under) return null;
      const target = targetOf(under) || undefined;
      const r = under.getBoundingClientRect();
      return {
        tag: under.tagName.toLowerCase(), target, selector: selectorOf(under, el),
        text: (under.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 120),
        rect: { x: Math.round((r.left - box.left) / k), y: Math.round((r.top - box.top) / k), w: Math.round(r.width / k), h: Math.round(r.height / k) },
        path: location.hash, title: document.title,
      };
    },
  };
  // comments.layer() drops a layer that is not in the document when it next repaints, and this page is built before it is mounted:
  // make the real one the first time the page is connected.
  let layer = ctx.comments.layer(opts), born = el.isConnected;
  function ensure() {
    if (born || !el.isConnected) return;
    born = true;
    layer.remove();
    layer = ctx.comments.layer(opts);
    attach();
  }
  new ResizeObserver(ensure).observe(el);

  // Size the layer to the page's content, and keep it attached when the page repaints its sections.
  let watch = null, size = null;
  function fit() {
    const m = main();
    if (!m) return;
    const board = el.dataset.layout === 'board';
    layer.style.width = layer.style.height = '0px'; // measure the content, not this layer
    // On the board the layer is the board's own size (it is scaled with it); in a list it is the scrolling content.
    opts.w = Math.max(1, board ? m.offsetWidth : m.scrollWidth); opts.h = Math.max(1, board ? m.offsetHeight : m.scrollHeight);
    layer.style.width = opts.w + 'px'; layer.style.height = opts.h + 'px';
    ctx.comments.rescale();
  }
  function attach() {
    const m = main();
    if (!m) return;
    if (layer.parentNode !== m) m.append(layer);
    if (watch?.target !== m) {
      watch?.obs.disconnect(); size?.disconnect();
      const obs = new MutationObserver(() => { if (layer.parentNode !== m) { obs.disconnect(); m.append(layer); obs.observe(m, { childList: true }); } fit(); ctx.comments.paint(); });
      obs.observe(m, { childList: true });
      watch = { obs, target: m };
      size = new ResizeObserver(fit); size.observe(m);
    }
    fit();
  }
  // The page builds .tk-main before this runs, but a view may rebuild it; check when the page is shown or repainted.
  el.addEventListener('fs-layout', fit);
  attach();
  return { attach, fit, get layer() { return layer; } };
}
