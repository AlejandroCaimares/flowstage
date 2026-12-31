// Glass previews in Flowstage's own pages use the same renderer as apps. It draws only when asked.
let ready = null, queued = false;

export function drawGlass() {
  ready ??= new Promise((resolve) => {
    const s = document.createElement('script');
    s.src = new URL('./__fs/glass.js', document.baseURI).href;
    s.dataset.manual = '';
    s.onload = resolve;
    s.onerror = resolve;
    document.head.append(s);
  });
  if (queued) return;
  queued = true;
  ready.then(() => requestAnimationFrame(() => { queued = false; window.FlowstageGlass?.refresh(); }));
}
