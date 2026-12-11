// Record in the browser: the pure parts (what the browser can do, which format, the file's name, the numbers in the
// result sheet). Shared by the host (record.js) and the tests (scripts/record.test.mjs). No DOM, no globals: every
// browser object comes in as an argument.
//
// The recording itself is getDisplayMedia (the browser's own screen/tab picker) + MediaRecorder, all in the page.
// Nothing is uploaded: the video is a blob the person downloads or discards.

/** Formats in the order we ask for them: MP4/H.264 plays everywhere (Safari, newer Chrome), then WebM. */
export const MIME_ORDER = ['video/mp4;codecs=avc1', 'video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'];

/** The first format the browser can record, or '' (then MediaRecorder picks, and we read recorder.mimeType). */
export function pickMime(isTypeSupported) {
  if (typeof isTypeSupported !== 'function') return '';
  for (const t of MIME_ORDER) {
    try { if (isTypeSupported(t)) return t; } catch { /* a browser that throws on a type: try the next */ }
  }
  return '';
}

/** The file extension for a recorded type. */
export function extFor(mime) {
  return /mp4/i.test(mime || '') ? 'mp4' : 'webm';
}

/** A short label for the format ("MP4", "WebM"). */
export function formatLabel(mime) {
  return extFor(mime) === 'mp4' ? 'MP4' : 'WebM';
}

/** A file-name-safe slug: lower case, a-z 0-9 and dashes. */
export function slug(s) {
  return String(s ?? '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
}

/** "<project>-<flow id>.<ext>", e.g. "barista-order-latte.webm". Either part may be missing. */
export function fileName(project, id, mime) {
  const parts = [slug(project), slug(id)].filter(Boolean);
  return `${parts.join('-') || 'flowstage'}.${extFor(mime)}`;
}

/** 7400 → "0:07", 65000 → "1:05", 3723000 → "1:02:03". */
export function formatDuration(ms) {
  const t = Math.max(0, Math.round((Number(ms) || 0) / 1000));
  const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = t % 60;
  const ss = String(s).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

/** 950 → "950 B", 3400 → "3.3 KB", 2621440 → "2.5 MB". */
export function formatBytes(n) {
  n = Math.max(0, Number(n) || 0);
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(n < 10 * 1024 ? 1 : 0)} KB`;
  return `${(n / 1024 / 1024).toFixed(n < 10 * 1024 * 1024 ? 1 : 0)} MB`;
}

/** What to say when the browser can't record: the fallback everyone has. */
export const RECORD_TIP = "Use your computer's screen recorder: Cmd+Shift+5 on Mac, Win+Alt+R on Windows.";

/**
 * Can this page record itself? env: { navigator, MediaRecorder, secure (window.isSecureContext), hostname }.
 * → { ok: true } or { ok: false, reason: 'insecure' | 'no-display-media' | 'no-media-recorder', why: '…' }.
 * getDisplayMedia exists only in a secure context (https, or localhost), so on http://192.168.x.x it is missing even
 * in a desktop browser; on iOS / Android it is missing everywhere.
 */
export function recordSupport({ navigator: nav, MediaRecorder: MR, secure, hostname } = {}) {
  const gdm = !!(nav && nav.mediaDevices && typeof nav.mediaDevices.getDisplayMedia === 'function');
  if (!gdm && secure === false) {
    return { ok: false, reason: 'insecure', why: `Recording needs a secure page (https, or localhost on this computer)${hostname ? `; this one is plain http on ${hostname}` : ''}.` };
  }
  if (!gdm) return { ok: false, reason: 'no-display-media', why: "This browser can't record its own screen (no screen capture here, e.g. on a phone or tablet)." };
  if (typeof MR !== 'function') return { ok: false, reason: 'no-media-recorder', why: "This browser can't record video (no MediaRecorder)." };
  return { ok: true, reason: null, why: '' };
}

/** Chrome / Edge / other Chromium: they can offer "this tab" first. Others (Firefox, Safari) show a window/screen picker. */
export function isChromium(nav) {
  const brands = nav && nav.userAgentData && nav.userAgentData.brands;
  if (Array.isArray(brands) && brands.some((b) => /Chromium|Google Chrome|Microsoft Edge/i.test(b.brand || ''))) return true;
  return false;
}

/**
 * getDisplayMedia options. The Chromium hints (this tab first, no switching surfaces mid-recording) are ignored by
 * browsers that don't know them, so they go in for everyone. No audio: a prototype has nothing worth hearing, and
 * capturing tab audio prompts more.
 */
export function displayMediaOptions({ frameRate = 30, width, height } = {}) {
  // The size of this tab in device pixels, when we expect this tab (Chromium): otherwise Chrome scales the tab to the
  // screen's size, which is softer than the page. A screen or window picked elsewhere keeps its own size.
  const size = width > 0 && height > 0 ? { width: { ideal: Math.min(3840, Math.round(width)) }, height: { ideal: Math.min(2160, Math.round(height)) } } : {};
  return {
    video: { frameRate, cursor: 'never', ...size },
    audio: false,
    preferCurrentTab: true,
    selfBrowserSurface: 'include',
    surfaceSwitching: 'exclude',
    systemAudio: 'exclude',
  };
}

/** A picker that was closed or refused is the person's choice, not an error. */
export function isCancel(err) {
  return !!err && (err.name === 'NotAllowedError' || err.name === 'AbortError');
}
