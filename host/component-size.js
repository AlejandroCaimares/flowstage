import { componentDevice, previewSize } from './components-core.js';
import { sleep } from './util.js';

const TALL = 900, WIDE = 1280, EDGE = 24;

/** The same answer twice in a row: the component has drawn, and its fonts and pictures are in. */
async function settled(read, current) {
  let before, last = null;
  for (let i = 0; i < 15 && current(); i++) {
    await sleep(160);
    if (!current()) return null;
    const box = await read().catch(() => null);
    const key = box && [box.x, box.y, box.w, box.h].join();
    if (key && key === before) return box;
    before = key; last = box || last;
  }
  return current() ? last : null;
}

/** Finds a window in which all of a component shows: { box, w, h }. read: the bridge's bounds(). resize(w, h): that window. */
export async function findWhole(read, resize, width = 320, current = () => true) {
  let w = width, h = TALL;
  const at = async (nw, nh) => { w = nw; h = nh; resize(w, h); return settled(read, current); };
  let box = await at(w, h);
  if (!box) return null;
  if (box.x + box.w > w + 1) box = await at(Math.min(1600, Math.ceil(box.x + box.w + Math.min(EDGE, Math.max(0, box.x)))), h) || box;
  // Several things that stack up when it is narrow may belong side by side.
  if (box.h > TALL && box.h > box.w * 1.5 && w < WIDE) {
    const narrow = w, side = await at(WIDE, h);
    if (side && side.h < box.h * .6) box = side;
    else box = await at(narrow, h) || box;
  }
  if (box && box.y + box.h > h) box = await at(w, Math.min(4096, Math.ceil(box.y + box.h + EDGE))) || box;
  return box && current() ? { box, w, h } : null;
}
const edge = (n) => Math.min(EDGE, Math.max(0, n));

/** A card on the board: its window is as large as the component. */
export async function fitPreview(frame, resize, current = () => true) {
  if (!frame.bridge) return null;
  const set = (w, h) => { const d = componentDevice([w, h]); if (d.w !== frame.device.w || d.h !== frame.device.h) resize(d); };
  // An app with its own, older copy of the bridge only knows how far its content reaches.
  const read = () => frame.rpc('bounds', {}, 1000).catch(async () => { const s = previewSize(await frame.rpc('contentSize', {}, 1000)); return s && { x: 0, y: 0, w: s[0], h: s[1] }; });
  const whole = await findWhole(read, set, 320, current);
  if (!whole) return null;
  const { box } = whole, least = box.h + 2 * edge(box.y);
  // Trimmed too far, a row wraps and its last thing drops out of sight: then keep more of the width.
  let w = box.w + 2 * edge(box.x);
  for (const wider of [w, w + 48, w + 120, whole.w]) {
    w = Math.min(wider, Math.max(whole.w, w));
    set(w, whole.h);
    const now = await settled(read, current);
    if (!current()) return null;
    if (!now || (now.h <= box.h + 2 && now.x + now.w <= w + 1)) break;
  }
  // Some components get shorter in a short window: give those more room.
  for (const more of [0, 60, 160, 320]) {
    set(w, least + more);
    const now = await settled(read, current);
    if (!current()) return null;
    if (!now || now.h >= box.h - 2) break;
  }
  return [frame.device.w, frame.device.h];
}

let asked = 0;
/** Asks the bridge in a plain preview frame. */
function ask(iframe, op, timeout = 1000) {
  return new Promise((resolve, reject) => {
    const id = 'size-' + ++asked, done = (f, v) => { clearTimeout(timer); window.removeEventListener('message', on); f(v); };
    const on = (e) => { if (e.source === iframe.contentWindow && e.data?.__fs === 1 && e.data.re === id) e.data.ok ? done(resolve, e.data.result) : done(reject, Error(e.data.error)); };
    const timer = setTimeout(() => done(reject, Error('No answer')), timeout);
    window.addEventListener('message', on);
    iframe.contentWindow?.postMessage({ __fs: 1, id, op }, '*');
  });
}

/**
 * Shows all of a component in a box: centered, and smaller only when it would not fit.
 * grow: the box gets as high as the component (at least this many px). Without it the box keeps its height.
 * size: [w, h] when the component's size is known. Without a bridge to ask, the preview fills the box as it is.
 */
export function showWhole(stage, iframe, { size, grow } = {}) {
  let run = 0, found = size ? { box: { x: 0, y: 0, w: size[0], h: size[1] }, w: size[0], h: size[1], exact: true } : null, seen = 0;
  const current = (n) => () => n === run && iframe.isConnected;
  const place = () => {
    if (!found) return;
    const { box } = found, gap = found.exact ? 12 : EDGE, W = stage.clientWidth;
    let k = Math.min(1, W / (box.w + 2 * gap));
    if (grow) stage.style.height = Math.max(grow, Math.ceil((box.h + 2 * gap) * k)) + 'px';
    else k = Math.min(k, stage.clientHeight / (box.h + 2 * gap));
    const H = stage.clientHeight;
    Object.assign(iframe.style, { position: 'absolute', maxWidth: 'none', width: found.w + 'px', height: found.h + 'px', transformOrigin: '0 0', transform: `scale(${k})`,
      left: (W - box.w * k) / 2 - box.x * k + 'px', top: (H - box.h * k) / 2 - box.y * k + 'px' });
    if (box.bg) stage.style.background = box.bg;
  };
  async function fit() {
    const n = ++run;
    seen = stage.clientWidth;
    if (size) return place();
    const was = iframe.style.cssText, resize = (w, h) => Object.assign(iframe.style, { position: 'absolute', width: w + 'px', height: h + 'px' });
    const whole = await findWhole(() => ask(iframe, 'bounds'), resize, Math.max(320, grow ? seen : 0), current(n));
    if (n !== run || !iframe.isConnected) return;
    if (whole) { found = whole; place(); } else if (!found) iframe.style.cssText = was;
    iframe.style.opacity = '';
  }
  stage.classList.add('whole');
  if (size) requestAnimationFrame(place); else iframe.style.opacity = '0';
  iframe.addEventListener('load', () => void fit());
  // Another width can mean another layout. Its own height is set here, so only the width counts.
  const watch = new ResizeObserver(() => {
    if (!iframe.isConnected) return watch.disconnect();
    if (!seen || Math.abs(stage.clientWidth - seen) < 2) return;
    place(); clearTimeout(watch.timer); watch.timer = setTimeout(fit, 200);
  });
  watch.observe(stage);
}

export function resizePreview(frame, device, wrap) {
  Object.assign(frame.device, device);
  frame.outerW = frame.picW = device.w;
  frame.outerH = frame.picH = device.h;
  for (const element of [frame.screen, wrap]) {
    element.style.width = device.w + 'px';
    element.style.height = device.h + 'px';
  }
  frame.iframe.width = device.w;
  frame.iframe.height = device.h;
  if (frame.env) frame.sendEnv({...frame.env, device:{...frame.env.device, id:device.id, w:device.w, h:device.h}});
}
