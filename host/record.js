// Record in the browser: a video of the prototype from the browser people already have (no Chromium needed, unlike
// `flowstage video`). getDisplayMedia asks the browser for this tab (Chrome, Edge) or a window (Firefox, Safari),
// MediaRecorder writes it, and the result is a blob to preview, download or discard. Nothing is uploaded.
//
// While it records: the present layout (the window is the prototype), none of Flowstage's controls on screen, a
// 3-2-1 before the recorder starts (so the count isn't in the video), then the flow from step 1 to its end plus a
// second. Stop: the Stop pill (it shows only while the mouse moves), Esc, Shift+R, or the browser's "Stop sharing".
// On Prototype (no flow to play) it records until stopped.
import { h, sleep } from './util.js';
import { pickMime, extFor, formatLabel, fileName, formatDuration, formatBytes, recordSupport, isChromium, displayMediaOptions, isCancel, RECORD_TIP } from './record-core.js';

export const REC_ICON = '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4"><circle cx="8" cy="8" r="6.2"/><circle cx="8" cy="8" r="3" fill="currentColor" stroke="none"/></svg>';
const TAIL_MS = 1000;

export function createRecorder(ctx) {
  const support = recordSupport({ navigator, MediaRecorder: window.MediaRecorder, secure: window.isSecureContext, hostname: location.hostname });
  let rec = null; // the recording in progress: { stream, recorder, chunks, mime, started, view, enteredPresent, stopping }
  let sheet = null; // the result sheet on screen
  let starting = false;

  const active = () => !!rec || starting;

  /** The Record button (present controls, the flow player bar), or with no recording here, the tip in its place. */
  function button({ tip = false, compact = false } = {}) {
    if (!support.ok) {
      if (!tip) return null;
      return h('button', { class: 'btn ghost rec-tip', title: `${support.why} ${RECORD_TIP}`, 'aria-label': 'How to record a video here', onclick: () => ctx.toast(RECORD_TIP, 'info', 7000), html: `${REC_ICON}<span>Record video</span>` });
    }
    // compact: the icon alone (the flow player bar is full already).
    return h('button', { class: 'btn ghost rec-btn' + (compact ? ' icon' : ''), title: 'Record a video of this (Shift+R)', 'aria-label': 'Record a video', onclick: () => start(), html: compact ? REC_ICON : `${REC_ICON}<span>Record video</span>` });
  }

  async function start() {
    if (active() || sheet) return;
    if (!support.ok) { ctx.toast(RECORD_TIP, 'info', 7000); return; }
    starting = true;
    let hint = null;
    try {
      // Firefox and Safari list windows and screens, not tabs: say which one to pick. Shown before (and beside) the picker.
      document.querySelector('.present-hint')?.remove(); // "Press F for full screen" sits where this goes
      if (!isChromium(navigator)) { hint = h('div', { class: 'rec-hint' }, 'Pick this window.'); document.body.append(hint); }
      let stream;
      const dpr = window.devicePixelRatio || 1;
      const opts = displayMediaOptions(isChromium(navigator) ? { width: innerWidth * dpr, height: innerHeight * dpr } : {});
      try { stream = await navigator.mediaDevices.getDisplayMedia(opts); }
      catch (e) { if (!isCancel(e)) ctx.toast(`Couldn't start recording: ${e.message || e.name}`, 'error', 6000); return; }
      finally { hint?.remove(); }
      await begin(stream);
    } finally { starting = false; }
  }

  async function begin(stream) {
    const track = stream.getVideoTracks()[0];
    const view = ctx.view?.recordable?.() || null;
    const root = document.documentElement;
    const enteredPresent = !ctx.present;
    if (enteredPresent) ctx.setPresent(true, { fullscreen: false });
    rec = { stream, track, view, enteredPresent, chunks: [], recorder: null, mime: '', started: 0, ended: 0, stopping: false, id: view?.id || ctx.route?.arg || ctx.route?.name || 'prototype' };
    const me = rec;
    root.classList.add('fs-recording');
    window.dispatchEvent(new Event('fs-recording')); // views re-fit without the player bar
    track.addEventListener('ended', () => stop()); // the browser's own "Stop sharing"
    // Chrome, recording this very tab: crop to the stage, so nothing outside the prototype can get in. Feature-detected.
    try {
      const stage = document.querySelector('#view .stage') || document.querySelector('#view');
      if (stage && window.CropTarget && typeof track.cropTo === 'function' && track.getSettings?.().displaySurface === 'browser') await track.cropTo(await window.CropTarget.fromElement(stage));
    } catch { /* not this tab, or not supported: the whole view is fine */ }
    // The flow goes back to its first step while the count runs.
    const ready = view?.prepare ? view.prepare() : Promise.resolve();
    await Promise.all([countdown(), ready]);
    if (rec !== me || me.stopping) return;
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))); // the count is off screen first
    if (!startRecorder(me)) return;
    paintLive();
    if (view?.play) {
      await view.play();
      if (rec !== me || me.stopping) return;
      await sleep(TAIL_MS);
      if (rec === me) stop();
    }
  }

  function startRecorder(me) {
    const mime = pickMime(window.MediaRecorder.isTypeSupported?.bind(window.MediaRecorder));
    let r;
    try { r = new MediaRecorder(me.stream, { ...(mime ? { mimeType: mime } : {}), videoBitsPerSecond: 8_000_000 }); }
    catch { try { r = new MediaRecorder(me.stream); } catch (e) { ctx.toast(`Couldn't record: ${e.message}`, 'error', 6000); stop(true); return false; } }
    me.recorder = r;
    me.mime = r.mimeType || mime || 'video/webm';
    r.addEventListener('dataavailable', (e) => { if (e.data && e.data.size) me.chunks.push(e.data); });
    r.addEventListener('stop', () => finish(me));
    r.addEventListener('error', (e) => { ctx.toast(`Recording failed: ${e.error?.message || 'unknown error'}`, 'error', 6000); });
    r.start(1000);
    me.started = performance.now();
    return true;
  }

  /** Stop recording (any of the ways). discard: no result sheet (it failed). */
  function stop(discard = false) {
    const me = rec;
    if (!me || me.stopping) return;
    me.stopping = true;
    me.ended = performance.now();
    me.discard = discard;
    me.view?.stop?.();
    count?.remove(); count = null;
    if (me.recorder && me.recorder.state !== 'inactive') me.recorder.stop(); // → finish()
    else finish(me);
  }

  function finish(me) {
    if (me.finished) return;
    me.finished = true;
    me.stream.getTracks().forEach((t) => t.stop());
    if (rec === me) rec = null;
    document.documentElement.classList.remove('fs-recording');
    window.dispatchEvent(new Event('fs-recording'));
    live?.remove(); live = null; clearInterval(liveT);
    if (me.enteredPresent && ctx.present) ctx.setPresent(false);
    if (me.discard || !me.recorder || !me.chunks.length) return;
    const blob = new Blob(me.chunks, { type: me.mime.split(';')[0] });
    showSheet({ blob, mime: me.mime, ms: me.ended - me.started, name: fileName(ctx.manifest?.name, me.id, me.mime) });
  }

  // ---------- on screen while recording ----------
  let count = null;
  async function countdown() {
    count = h('div', { class: 'rec-count', 'aria-live': 'assertive' });
    document.body.append(count);
    const el = count;
    for (const n of ['3', '2', '1']) {
      if (count !== el) return;
      el.replaceChildren(h('b', null, n));
      await sleep(700);
    }
    el.remove(); if (count === el) count = null;
  }

  // The Stop pill: only while the mouse moves (html.present-awake), so a still mouse keeps it out of the video.
  let live = null, liveT = 0;
  function paintLive() {
    live?.remove();
    const time = h('span', { class: 'rec-time' }, '0:00');
    live = h('div', { class: 'rec-live', role: 'status' }, h('i', { class: 'recdot' }), time,
      h('button', { class: 'btn', title: 'Stop recording (Esc)', onclick: () => stop() }, 'Stop'));
    document.body.append(live);
    clearInterval(liveT);
    liveT = setInterval(() => { if (rec?.started) time.textContent = formatDuration(performance.now() - rec.started); }, 500);
  }

  // ---------- the result ----------
  function showSheet({ blob, mime, ms, name }) {
    const url = URL.createObjectURL(blob);
    const video = h('video', { class: 'rec-video', src: url, controls: true, muted: true, playsinline: true, preload: 'metadata' });
    // A recorded WebM has no duration in it; seeking to the end once makes the browser find it, so the scrubber works.
    video.addEventListener('loadedmetadata', () => {
      if (video.duration === Infinity) { const back = () => { video.removeEventListener('timeupdate', back); video.currentTime = 0; }; video.addEventListener('timeupdate', back); video.currentTime = 1e9; }
    }, { once: true });
    const close = () => { sheet?.remove(); sheet = null; };
    const discard = () => { close(); URL.revokeObjectURL(url); };
    const download = () => {
      const a = h('a', { href: url, download: name });
      document.body.append(a); a.click(); a.remove();
      close();
      setTimeout(() => URL.revokeObjectURL(url), 60_000); // after the download has had time to start
    };
    sheet = h('div', { class: 'rec-sheet', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Your recording' },
      h('div', { class: 'rec-card' },
        h('div', { class: 'rec-head' }, h('b', null, 'Your recording'), h('span', { class: 'muted rec-meta' }, `${formatDuration(ms)} · ${formatBytes(blob.size)} · ${formatLabel(mime)}`)),
        video,
        h('p', { class: 'rec-privacy' }, 'This video shows whatever was on screen. Check it before you share it. Nothing is uploaded.'),
        h('div', { class: 'rec-actions' }, h('span', { class: 'muted rec-name' }, name), h('div', { class: 'grow' }),
          h('button', { class: 'btn', onclick: discard }, 'Discard'),
          h('button', { class: 'btn primary', onclick: download }, 'Download'))));
    document.body.append(sheet);
    sheet.querySelector('.btn.primary').focus();
  }

  return {
    supported: () => support.ok,
    support,
    active,
    button,
    start,
    stop: () => stop(),
    /** Present was turned off (Esc out of browser full screen, P): a recording of the chrome isn't what anyone wanted. */
    onPresentOff() { if (rec) stop(); },
    sheetOpen: () => !!sheet,
    ext: extFor,
  };
}
