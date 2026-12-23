import { paintFigmaWaiting, pendingFigmaScreen } from './figma-import-ui.js';
import { h } from './util.js';
import { createFrame, scaled } from './frame.js';
import { compareIds, compareScreens, iterationForScreen } from './compare-core.js';
import { diffPixels, formatDiffPercent } from './diff-core.js';
import { confirmMarkFinal } from './pages.js';

const MODES = ['Side by side', 'Onion', 'Swipe', 'Highlight'];
const title = (screen) => screen.title || screen.id;

const figmaImage = (screen) => '__fs/figma/images?' + new URLSearchParams({ ids: screen.figmaNodeId,
  ...(screen.figmaFile ? { file: screen.figmaFile } : {}) });
// A plugin import carries its own reference image, even when the Figma file
// has no API link. Read the current immutable filename after each reviewed sync.
async function reference(screen,signal) {
  if(screen.localImport) {
    const result=await fetch('app/screens.json',{signal,cache:'no-store'});
    if(result.ok && result.headers.get('content-type')?.includes('json')) {
      const routes=await result.json();
      const route=Array.isArray(routes) && routes.find(r=>r.id===screen.figmaOf);
      if(route && (!route.tree || route.tree.id===screen.figmaNodeId) &&
          (route.src===route.id+'.png' || /^figma-[0-9a-f]{64}\.png$/.test(route.src))) {
        const counts={layers:0,crops:0,vectors:0};
        function count(layer) {
          counts.layers++;
          if(layer.crop)counts.crops++;
          if(layer.vector || layer.svgImage)counts.vectors++;
          for(const child of layer.children)count(child);
        }
        if(route.tree)count(route.tree);
        return {url:'app/'+route.src,counts};
      }
    }
  }
  const response=await fetch(figmaImage(screen),{signal,cache:'no-store'});
  if(!response.ok)throw Error((await response.text()).split('\n',1)[0].slice(0,160));
  const data=await response.json(),url=data?.images?.[screen.figmaNodeId];
  if(!url)throw Error(data?.error || 'No Figma picture for this component yet.');
  return {url};
}
async function picture(screen, settings, signal) {
  if (screen.figmaPicture) {
    const {url}=await reference(screen,signal);
    const image = await fetch(url, { signal, cache: 'no-store' });
    if (!image.ok) throw new Error('Could not read the cached Figma picture.');
    return createImageBitmap(await image.blob());
  }
  const query = new URLSearchParams({ screen: screen.id, device: settings.device.id,
    theme: settings.theme, tweaks: JSON.stringify(screen.controls ? settings.componentValues(screen.id) : settings.tweaks) });
  const response = await fetch(`__fs/shot.png?${query}`, { signal, cache: 'no-store' });
  if (!response.ok) throw new Error((await response.text()).split('\n', 1)[0].slice(0, 160));
  return createImageBitmap(await response.blob());
}

/** A story can be compared with its Figma render: the pseudo screen id is figma:<story id>. */
function withFigmaScreens(stories,local=false) {
  return stories.flatMap((story) => story.figmaNodeId
    ? [story, { id: 'figma:' + story.id, title: `${story.title} (Figma)`, device: story.device, controls: [], figmaOf: story.id,
      figmaNodeId: story.figmaNodeId, figmaFile: story.figmaFile, figmaPicture: true,
      localImport:local && !story.figmaFile && /^screen-\d+$/.test(story.id) }] : [story]);
}

export function mountCompare(root, ctx, route) {
  const screens = compareScreens([...withFigmaScreens(ctx.manifest.screens || [],ctx.manifest.app?.serve==='app'), ...withFigmaScreens(ctx.components.data?.stories || [])], compareIds(route.params));
  const page = route.params.get('page');
  const back = h('a', { class: 'btn ghost', href: '#/canvas' + (page ? '?page=' + encodeURIComponent(page) : '') }, 'Back to Canvas');
  const header = h('header', { class: 'compare-header' }, back, h('h1', null, 'Compare'));
  root.append(header);
  if (!screens.length) {
    root.append(h('p', { class: 'compare-message', role: 'status' }, 'Choose two to four different screens to compare.'));
    return {};
  }

  const device = ctx.device(screens[0].device);
  const available = screens.length === 2 && !ctx.static && !screens.some((screen) => pendingFigmaScreen(ctx, screen));
  const controls = h('div', { class: 'seg compare-modes', role: 'group', 'aria-label': 'Comparison mode' });
  const setting = h('span', { class: 'compare-setting' });
  header.append(setting, controls);
  const side = h('div', { class: 'compare-side', style: `--compare-columns:${screens.length}` });
  const diff = h('div', { class: 'compare-diff', hidden: true });
  root.append(side, diff);
  let mode = MODES[0], position = 50, request, dialog, images, failed, swipeGesture;
  const frames = screens.map((screen) => {
    if (screen.figmaPicture) {
      const img = h('img', { class: 'compare-figma', alt: `Figma render of ${title(screen)}` });
      const box = h('div', { class: 'fs-scaled compare-figma-box', style: `width:${device.w * 0.3}px;height:${device.h * 0.3}px` }, img);
      box.setScale = (scale) => { box.style.width = `${device.w * scale}px`; box.style.height = `${device.h * scale}px`; };
      const label = h('div', { class: 'compare-card-label' });
      const stage = h('div', { class: 'compare-card-stage' }, box);
      side.append(h('article', { class: 'compare-card' }, label, stage));
      const sync=async()=>{
        try {
          const {url,counts}=await reference(screen);
          img.src=url;
          if(counts) {
            screen.coverage=counts.layers ? [counts.layers+' layers',counts.vectors && counts.vectors+' SVG',counts.crops?counts.crops+(counts.crops===1?' PNG crop':' PNG crops'):'No PNG crops'].filter(Boolean).join(' · '):'PNG reference';
            paintLabels();
          }
        } catch(error) { img.alt=error.message; }
      };
      return { screen, label, stage, frame: null, box, sync, figma: true };
    }
    const frame = createFrame({ device, theme: ctx.prefs.theme, chrome: !screen.controls && !screens.some(s=>s.figmaOf===screen.id), readyTimeout: ctx.manifest.app.readyTimeout });
    const box = scaled(frame, 0.3);
    paintFigmaWaiting(ctx, screen, frame);
    const label = h('div', { class: 'compare-card-label' });
    const stage = h('div', { class: 'compare-card-stage' }, box);
    side.append(h('article', { class: 'compare-card' }, label, stage));
    ctx.live.add(frame);
    return { frame, box, label, stage, screen };
  });
  const ro = new ResizeObserver(() => {
    if (side.hidden) return;
    const scale = Math.min(1, ...frames.map(({ frame, stage }) =>
      Math.min(stage.clientWidth / (frame?.outerW || device.w), stage.clientHeight / (frame?.outerH || device.h))));
    if (scale > 0) frames.forEach(({ box }) => box.setScale(scale));
  });
  frames.forEach(({ stage }) => ro.observe(stage));

  function paintLabels() {
    for (const { label, screen, figma } of frames) {
      const iteration = figma ? null : iterationForScreen(ctx.board.value(), screen, page);
      label.replaceChildren(h('b', { title: title(screen) }, title(screen)), ...(figma ? [] : [ctx.signoff.pill('screen', screen.id, { compact: true })]));
      if(screen.coverage)label.append(h('small',{class:'compare-coverage'},screen.coverage));
      if (iteration?.iteration.status === 'final') label.append(h('span', { class: 'chip' }, 'Final'));
      else if (iteration && ctx.board.editable()) label.append(h('button', {
        class: 'btn', 'data-fs': 'pick-iteration', onclick: () => { dialog = confirmMarkFinal(ctx, iteration); },
      }, 'Pick this'));
    }
  }

  const settings = () => ({ device, theme: ctx.prefs.theme, tweaks: { ...ctx.prefs.tweaks }, componentValues: ctx.components.values });
  function reload() {
    request?.abort();
    images = null;
    failed = null;
    const current = settings();
    setting.textContent = `${device.label || device.id} · ${current.theme}`;
    for (const { screen, frame, sync } of frames) {
      if (!frame) { void sync(); continue; }
      frame.envExtra = { variant: screen.variant ?? null };
      frame.setTheme(current.theme);
      frame.load(screen.controls ? ctx.components.url(screen, device, null, current) : ctx.url(screen.path, device, null, screen.variant, current), ctx.env(device, frame.envExtra));
      frame.iframe.title = title(screen);
    }
    if (mode !== MODES[0]) void loadDiff(current);
  }

  async function loadDiff(current = settings()) {
    request?.abort();
    const controller = request = new AbortController();
    paintDiff();
    // Keep the bitmaps local to this request so even stale or failed requests close both.
    const results = await Promise.allSettled(screens.map((screen) => picture(screen, current, controller.signal)));
    try {
      if (controller.signal.aborted) return;
      let [before, after] = results.map((result) => {
        if (result.status === 'rejected') throw result.reason;
        return result.value;
      });
      // A Figma render is exported at its own size; scale it to the story screenshot before diffing.
      const figmaIndex = screens.findIndex((screen) => screen.figmaPicture);
      if (before.width !== after.width || before.height !== after.height) {
        if (figmaIndex < 0) throw new Error('The pictures have different dimensions.');
        const target = figmaIndex === 0 ? after : before;
        const fit = (source) => {
          const canvas = h('canvas', { width: target.width, height: target.height, 'aria-hidden': 'true' });
          canvas.getContext('2d').drawImage(source, 0, 0, target.width, target.height);
          return createImageBitmap(canvas);
        };
        if (figmaIndex === 0) { const fitted = await fit(before); before.close(); results[0].value = fitted; }
        else { const fitted = await fit(after); after.close(); results[1].value = fitted; }
        before = figmaIndex === 0 ? results[0].value : before;
        after = figmaIndex === 1 ? results[1].value : after;
      }
      const toCanvas = (source) => {
        const canvas = h('canvas', { width: source.width, height: source.height, 'aria-hidden': 'true' });
        const context = canvas.getContext('2d');
        context.drawImage(source, 0, 0);
        return { canvas, pixels: context.getImageData(0, 0, source.width, source.height).data };
      };
      const a = toCanvas(before), b = toCanvas(after);
      const summary = diffPixels(a.pixels, b.pixels, before.width, before.height);
      const highlight = h('canvas', { width: before.width, height: before.height, 'aria-hidden': 'true' });
      highlight.getContext('2d').putImageData(new ImageData(summary.highlight, before.width, before.height), 0, 0);
      images = { before: a.canvas, after: b.canvas, highlight, summary, width: before.width, height: before.height };
    } catch (error) {
      failed = error.message || 'Try again.';
    } finally {
      for (const result of results) if (result.status === 'fulfilled') result.value.close();
      if (!controller.signal.aborted) {
        request = null;
        if (mode !== MODES[0]) paintDiff();
      }
    }
  }

  function paintModes() {
    swipeGesture?.abort();
    side.hidden = mode !== MODES[0];
    diff.hidden = !side.hidden;
    for (const button of controls.children) {
      const active = button.textContent === mode;
      button.classList.toggle('on', active);
      button.setAttribute('aria-pressed', String(active));
    }
    if (side.hidden) {
      if (!images && !failed && !request) void loadDiff();
      else paintDiff();
    }
  }

  function paintDiff() {
    swipeGesture?.abort();
    if (!images) {
      diff.replaceChildren(h('div', { class: 'compare-message', role: 'status' },
        failed ? `Could not load comparison pictures. ${failed}` : 'Taking comparison pictures…',
        failed ? h('button', { class: 'btn', onclick: () => { failed = null; void loadDiff(); } }, 'Retry') : null));
      return;
    }
    const { before, after, highlight, summary, width, height } = images;
    const stage = h('div', { class: 'compare-preview-stage' });
    const preview = h('div', { class: 'compare-preview', 'data-mode': mode, role: 'img',
      'aria-label': `${mode} comparison of ${title(screens[0])} and ${title(screens[1])}`,
      style: `--picture-width:${width / 2}px;--picture-ratio:${width / height};aspect-ratio:${width}/${height}` });
    const bounds = h('canvas', { width, height, class: 'compare-bounds', 'aria-hidden': 'true' });
    const draw = bounds.getContext('2d');
    draw.strokeStyle = getComputedStyle(root).getPropertyValue('--compare-mark').trim();
    draw.lineWidth = Math.max(2, width / 240);
    for (const box of summary.boxes) draw.strokeRect(box.x, box.y, box.width, box.height);
    const divider = h('span', { class: 'compare-divider', 'aria-hidden': 'true' });
    before.style.cssText = after.style.cssText = '';
    preview.append(...(mode === 'Highlight' ? [highlight, bounds] : [before, after]));
    if (mode === 'Swipe') preview.append(divider);
    const sliderLabel = mode === 'Onion' ? 'After opacity' : 'Swipe divider';
    const range = h('input', { type: 'range', min: 0, max: 100, value: position, 'aria-label': sliderLabel });
    const output = h('output', { class: 'compare-value' });
    function update() {
      range.value = position;
      output.value = `${position}%`;
      preview.style.setProperty('--compare-position', `${position}%`);
      after.style.opacity = mode === 'Onion' ? position / 100 : '';
      after.style.clipPath = mode === 'Swipe' ? `inset(0 0 0 ${position}%)` : '';
    }
    range.addEventListener('input', () => { position = Number(range.value); update(); });
    if (mode === 'Swipe') {
      const drag = (event) => {
        const rect = preview.getBoundingClientRect();
        position = Math.round(Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width)) * 100);
        update();
      };
      preview.addEventListener('pointerdown', (event) => {
        if (event.button !== 0) return;
        event.preventDefault();
        swipeGesture?.abort();
        const gesture = swipeGesture = new AbortController();
        const opts = { signal: gesture.signal };
        const move = (next) => { if (next.pointerId === event.pointerId) drag(next); };
        const stop = (next) => { if (next.pointerId === event.pointerId) gesture.abort(); };
        window.addEventListener('pointermove', move, opts);
        window.addEventListener('pointerup', stop, opts);
        window.addEventListener('pointercancel', stop, opts);
        window.addEventListener('blur', () => gesture.abort(), opts);
        drag(event);
      });
    }
    update();
    stage.append(preview);
    diff.replaceChildren(
      h('div', { class: 'compare-legend' },
        h('span', null, h('small', null, screens[1].coverage?'Flowstage':'Before'), h('b', null, title(screens[0]))),
        h('span', null, h('small', null, screens[1].coverage?'Imported reference':'After'), h('b', null, title(screens[1])))),
      stage,
      ...(mode === 'Highlight' ? [] : [h('label', { class: 'compare-slider' }, sliderLabel, range, output)]),
      h('div', { class: 'compare-summary', role: 'status' }, h('b', null, `${formatDiffPercent(summary.percentChanged)} of pixels changed`),
        h('span', null, `${summary.boxes.length} changed ${summary.boxes.length === 1 ? 'region' : 'regions'}`)));
  }

  if (available) {
    for (const label of MODES) controls.append(h('button', { type: 'button', onclick: () => { mode = label; paintModes(); } }, label));
  } else {
    controls.replaceWith(h('span', { class: 'compare-setting' }, ctx.static ? 'Diff pictures require a live Flowstage server.' : 'Select two screens to use diff.'));
  }
  paintLabels();
  paintModes();
  reload();
  return {
    unmount() {
      request?.abort();
      swipeGesture?.abort();
      dialog?.close();
      ro.disconnect();
      for (const { frame } of frames) frame?.destroy();
    },
    reload, onShots: reload, onTheme: reload, onTweak: reload, onBoard: paintLabels, onComments: paintLabels,
    onUndo(e) { if (ctx.board.editable()) { e.preventDefault(); ctx.board.undo(e.shiftKey); } },
  };
}
