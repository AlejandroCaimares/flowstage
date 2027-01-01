// Talking instead of typing: a microphone button for a message box. The browser writes what it hears into the box;
// nothing is sent until the person sends it. It asks for the microphone when it needs to, and says what to do when it can't have it.
import { h } from './util.js';
import { dictated, micHelp } from './chat-core.js';

const MIC = '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linecap="round"><rect x="6" y="1.8" width="4" height="7.4" rx="2"/><path d="M3.5 7.6a4.5 4.5 0 0 0 9 0M8 12.1v2.1"/></svg>';
const Speech = () => globalThis.SpeechRecognition || globalThis.webkitSpeechRecognition;
let current = null; // one box listens at a time

/** changed: the words in the box did. data-fs: the button's name. */
export function createVoice(input, changed, fs = 'chat-mic') {
  let rec = null, state = 'off', problem = false; // off | asking | on
  const button = h('button', { type: 'button', class: 'btn icon ghost ch-mic', html: MIC, 'data-fs': fs, onclick: () => (state === 'off' ? start() : stop()) });
  const wave = h('span', { class: 'ch-wave', hidden: true, 'aria-hidden': 'true' }, ...Array.from({ length: 7 }, () => h('i')));
  const note = h('div', { class: 'ch-voice', role: 'status', hidden: true });
  const say = (...what) => { note.hidden = !what.length; note.replaceChildren(...what.filter(Boolean)); changed(); };
  const act = (label, onclick) => h('button', { type: 'button', class: 'btn small', onclick }, label);

  function paint() {
    button.classList.toggle('live', state === 'on');
    button.classList.toggle('asking', state === 'asking');
    wave.hidden = state !== 'on';
    button.title = state === 'off' ? 'Speak your message. Your browser turns it into text; some browsers use their maker’s servers for that.' : 'Stop listening (Esc)';
    button.setAttribute('aria-label', state === 'off' ? 'Speak your message' : 'Stop listening');
    button.setAttribute('aria-pressed', String(state !== 'off'));
  }
  function set(next) { state = next; if (next === 'off') { rec = null; wave.classList.remove('heard'); if (current === me) current = null; } paint(); }
  /** Stop, and ignore anything still on its way: the text may already be sent or edited. */
  function stop() {
    const was = rec, busy = state !== 'off';
    if (busy) set('off');
    if (was) try { was.abort(); } catch {}
    if (busy || problem) { problem = false; say(); }
  }
  function fail(code) {
    const was = rec;
    set('off');
    try { was?.abort(); } catch {}
    problem = true;
    const offline = code === 'network' && Speech()?.install;
    say(h('span', null, micHelp(code, /Mac/.test(navigator.platform), navigator.language)), code === 'unsupported' || code === 'insecure' ? null : act('Try again', start), offline ? act('Use speech on this computer', install) : null);
  }
  /** Some browsers can fetch a language once, and then listen without the internet. */
  async function install() {
    say(h('span', null, 'Your browser is downloading speech for your language…'));
    const ok = await Speech().install({ langs: [navigator.language || 'en-US'], processLocally: true }).catch(() => false);
    if (note.isConnected) ok ? start() : fail('install');
  }

  async function start() {
    current?.stop();
    current = me;
    problem = false;
    if (!Speech()) return fail('unsupported');
    if (!navigator.mediaDevices?.getUserMedia) return fail('insecure');
    const turn = rec = {}; // replaced by the recognition; anything else there means this was stopped
    set('asking');
    say();
    const permission = await navigator.permissions?.query({ name: 'microphone' }).catch(() => null);
    if (rec !== turn) return;
    if (permission?.state === 'denied') return fail('blocked');
    if (permission?.state !== 'granted') say(h('span', null, 'Choose Allow in your browser’s message to use the microphone.'));
    // Asking on its own first gives a clear answer: allowed, blocked, or no microphone at all.
    try { (await navigator.mediaDevices.getUserMedia({ audio: true })).getTracks().forEach((t) => t.stop()); }
    catch (e) {
      if (rec !== turn) return;
      if (e.name === 'NotFoundError') return fail('audio-capture');
      if (e.name === 'NotReadableError') return fail('busy');
      if (e.name !== 'NotAllowedError') return fail('other');
      const now = (await navigator.permissions?.query({ name: 'microphone' }).catch(() => null))?.state;
      if (rec !== turn) return;
      return fail(/system/i.test(e.message) ? 'system' : now === 'denied' ? 'blocked' : now === 'granted' ? 'system' : 'dismissed');
    }
    if (rec !== turn) return;
    listen(turn);
  }
  async function listen(turn) {
    const lang = navigator.language || 'en-US', r = new (Speech())(), base = input.value;
    let heard = false;
    Object.assign(r, { lang, continuous: true, interimResults: true });
    // Newer Chrome can do this without sending audio anywhere, when the language is already on the computer.
    try { if (await Speech().available?.({ langs: [lang], processLocally: true }) === 'available') r.processLocally = true; } catch {}
    if (rec !== turn) return;
    rec = r;
    r.onstart = () => { if (rec === r) { set('on'); say(); } };
    r.onsoundstart = () => wave.classList.add('heard');
    r.onsoundend = () => wave.classList.remove('heard');
    r.onresult = (e) => {
      if (rec !== r) return;
      if (!input.isConnected) return stop();
      heard = true;
      input.value = dictated(base, [...e.results].map((x) => x[0].transcript));
      changed();
      input.scrollTop = input.scrollHeight;
    };
    r.onerror = (e) => { if (rec === r && !(e.error === 'no-speech' && heard)) fail(e.error); };
    r.onend = () => { if (rec === r) { if (heard) set('off'); else fail('no-speech'); } }; // a long silence ends it
    try { r.start(); } catch { return fail('other'); }
    input.focus({ preventScroll: true });
  }
  const me = { button, wave, note, stop, on: () => state !== 'off' };
  paint();
  return me;
}
