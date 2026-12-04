/*!
 * Flowstage bridge: the only piece of Flowstage that lives inside your app.
 *
 * Load it once, before your app's code:
 *   <script src="http://localhost:4400/__fs/bridge.js"></script>
 * (the Flowstage server serves it), or copy this file into the project.
 *
 * Outside Flowstage it does nothing, so it is safe to ship in a sandbox build.
 * Inside Flowstage it lets the host:
 *   - find things on screen (for the finger, the arrows and taps)
 *   - tap, type, drag and scroll on the real UI
 *   - run commands the app registers (Flowstage.command)
 *   - pass the device, theme and tweaks in (CSS vars + data attributes + callbacks)
 *
 * No dependencies; works with any framework, or none. Canvas renderers (Compose/wasm,
 * Flutter web) get taps by coordinates and commands; selectors need a DOM.
 */
(function () {
  'use strict';
  if (window.Flowstage && window.Flowstage.__bridge) return;

  var VERSION = 1;
  var inFrame = window.parent && window.parent !== window;
  var commands = {};
  var targets = {};
  var tweakHandlers = [];
  var envHandlers = [];
  var resetHandlers = [];

  // ---------- env: device, theme, tweaks ----------
  // The host puts the first env in the iframe's name, so it is there before the first paint.
  var env = { device: null, theme: null, tweaks: {}, instant: false };
  try {
    if (typeof window.name === 'string' && window.name.indexOf('fs:') === 0) {
      env = Object.assign(env, JSON.parse(window.name.slice(3)));
    }
  } catch (e) { /* not ours */ }

  var instantStyle = null;
  var touchStyle = null;
  // Over phones and tablets the pointer is a translucent fingertip, like a simulator's touch indicator.
  function fingerCursor(pressed) {
    var d = pressed ? 26 : 32, r = d / 2;
    var svg = "<svg xmlns='http://www.w3.org/2000/svg' width='" + d + "' height='" + d + "'><circle cx='" + r + "' cy='" + r + "' r='" + (r - 1) + "' fill='" + (pressed ? 'rgba(90,96,104,0.55)' : 'rgba(120,128,138,0.32)') + "' stroke='rgba(0,0,0,0.35)' stroke-width='1'/><circle cx='" + r + "' cy='" + r + "' r='" + (r - 2.5) + "' fill='none' stroke='rgba(255,255,255,0.85)' stroke-width='1.5'/></svg>";
    return 'url("data:image/svg+xml,' + svg.replace(/</g, '%3C').replace(/>/g, '%3E').replace(/#/g, '%23') + '") ' + r + ' ' + r + ', pointer';
  }
  function applyEnv() {
    var root = document.documentElement;
    if (!root) return;
    var d = env.device || {};
    if (d.id) root.setAttribute('data-fs-device', d.id);
    if (d.kind) root.setAttribute('data-fs-kind', d.kind);
    if (env.theme) root.setAttribute('data-fs-theme', env.theme);
    root.style.setProperty('--fs-safe-top', (d.safeTop || 0) + 'px');
    root.style.setProperty('--fs-safe-bottom', (d.safeBottom || 0) + 'px');
    root.toggleAttribute('data-fs', inFrame);
    if (inFrame && d.kind && d.kind !== 'desktop' && !env.frozen) {
      if (!touchStyle) {
        touchStyle = document.createElement('style');
        touchStyle.textContent = 'html[data-fs] *{cursor:' + fingerCursor(false) + '!important}html[data-fs] :active,html[data-fs] :active *{cursor:' + fingerCursor(true) + '!important}';
      }
      (document.head || root).appendChild(touchStyle);
    } else if (touchStyle && touchStyle.parentNode) {
      touchStyle.parentNode.removeChild(touchStyle);
    }
    // Replays and frozen canvas frames: no transitions or animations.
    if (env.instant || env.frozen) {
      if (!instantStyle) {
        instantStyle = document.createElement('style');
        instantStyle.textContent = '*,*::before,*::after{transition:none!important;animation-duration:0s!important;animation-delay:0s!important;scroll-behavior:auto!important}';
      }
      (document.head || root).appendChild(instantStyle);
    } else if (instantStyle && instantStyle.parentNode) {
      instantStyle.parentNode.removeChild(instantStyle);
    }
  }
  applyEnv();
  document.addEventListener('DOMContentLoaded', applyEnv);

  // ---------- targets ----------
  function isEl(x) { return x && typeof x === 'object' && x.nodeType === 1; }

  function rectOf(x) {
    if (!x) return null;
    if (isEl(x)) {
      var r = x.getBoundingClientRect();
      if (r.width === 0 && r.height === 0) return null;
      return { x: r.left, y: r.top, w: r.width, h: r.height, el: x };
    }
    if (typeof x.x === 'number' && typeof x.y === 'number') {
      return { x: x.x, y: x.y, w: x.w || x.width || 0, h: x.h || x.height || 0 };
    }
    return null;
  }

  function byText(text) {
    var want = text.trim().toLowerCase();
    var best = null, bestLen = Infinity;
    var all = document.body ? document.body.querySelectorAll('*') : [];
    for (var i = 0; i < all.length; i++) {
      var el = all[i];
      var t = (el.innerText || el.textContent || '').trim().toLowerCase();
      if (!t || t.indexOf(want) === -1) continue;
      var r = el.getBoundingClientRect();
      if (!r.width || !r.height) continue;
      // The smallest element that holds the text, preferring buttons and links.
      var len = t.length - (el.matches('button,a,[role=button],label,input') ? 1000 : 0);
      if (len < bestLen) { best = el; bestLen = len; }
    }
    return best;
  }

  /** target: a registered name, a data-fs name, a CSS selector, "text=…", or {x, y}. */
  function resolve(target) {
    if (target == null) return null;
    if (typeof target === 'object') return rectOf(target);
    var t = String(target);
    if (targets[t]) {
      var v = targets[t];
      return rectOf(typeof v === 'function' ? v() : v);
    }
    if (t.indexOf('text=') === 0) return rectOf(byText(t.slice(5)));
    var el = null;
    try { el = document.querySelector('[data-fs="' + t.replace(/"/g, '\\"') + '"]'); } catch (e) {}
    if (!el) { try { el = document.querySelector(t); } catch (e) {} }
    if (!el && /^[\w-]+$/.test(t)) el = document.getElementById(t);
    return rectOf(el);
  }

  function wait(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

  /** Things appear after a tap or a route change: look again until timeout. */
  async function find(target, timeout) {
    var until = Date.now() + (timeout == null ? 2500 : timeout);
    for (;;) {
      var r = resolve(target);
      if (r) return r;
      if (Date.now() > until) return null;
      await wait(50);
    }
  }

  function center(r) { return { x: r.x + r.w / 2, y: r.y + r.h / 2 }; }
  function plain(r) { return r && { x: r.x, y: r.y, w: r.w, h: r.h }; }

  // ---------- synthetic input ----------
  var pointerType = 'mouse';
  function fire(el, type, p, extra) {
    var init = Object.assign({
      bubbles: true, cancelable: true, composed: true, view: window,
      clientX: p.x, clientY: p.y, screenX: p.x, screenY: p.y,
      button: 0, buttons: type === 'pointerup' || type === 'mouseup' || type === 'click' ? 0 : 1,
      pointerId: 1, pointerType: pointerType, isPrimary: true, width: 1, height: 1, pressure: 0.5,
    }, extra || {});
    var Ctor = type.indexOf('pointer') === 0 && window.PointerEvent ? PointerEvent : MouseEvent;
    return el.dispatchEvent(new Ctor(type, init));
  }

  function hit(p) { return document.elementFromPoint(p.x, p.y) || document.body; }

  async function tap(target) {
    var r = await find(target);
    if (!r) throw new Error('Not found on screen: ' + JSON.stringify(target));
    var p = center(r);
    var el = r.el && r.el.contains(hit(p)) ? hit(p) : (r.el || hit(p));
    fire(el, 'pointerover', p); fire(el, 'pointerenter', p);
    fire(el, 'pointerdown', p); fire(el, 'mousedown', p);
    if (el.focus && /^(INPUT|TEXTAREA|SELECT|BUTTON|A)$/.test(el.tagName)) el.focus({ preventScroll: true });
    await wait(env.instant ? 0 : 60);
    fire(el, 'pointerup', p); fire(el, 'mouseup', p);
    // Canvas renderers (Compose, Flutter) act on pointer events; everything else on click.
    if (el.tagName !== 'CANVAS') {
      if (typeof el.click === 'function') el.click(); else fire(el, 'click', p);
    }
    return { point: p, rect: plain(r) };
  }

  var valueSetter = function (el) {
    var proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    return Object.getOwnPropertyDescriptor(proto, 'value').set;
  };

  async function type(target, text, opts) {
    var r = await find(target);
    if (!r || !r.el) throw new Error('No text field: ' + JSON.stringify(target));
    var el = r.el;
    if (!/^(INPUT|TEXTAREA)$/.test(el.tagName)) el = el.querySelector('input,textarea') || el;
    el.focus({ preventScroll: true });
    syncKeyboard();
    if (!env.instant) await wait(320); // the keyboard slides up before the letters come
    var set = /^(INPUT|TEXTAREA)$/.test(el.tagName) ? valueSetter(el) : null;
    var start = opts && opts.append ? (el.value || '') : '';
    var per = env.instant ? 0 : (opts && opts.delay != null ? opts.delay : 55);
    if (per === 0) {
      if (set) set.call(el, start + text); else el.textContent = start + text;
      el.dispatchEvent(new Event('input', { bubbles: true }));
    } else {
      for (var i = 1; i <= text.length; i++) {
        if (set) set.call(el, start + text.slice(0, i)); else el.textContent = start + text.slice(0, i);
        el.dispatchEvent(new InputEvent('input', { bubbles: true, data: text[i - 1], inputType: 'insertText' }));
        post({ event: 'keypress', key: text[i - 1] });
        await wait(per);
      }
    }
    el.dispatchEvent(new Event('change', { bubbles: true }));
    return { rect: plain(r) };
  }

  async function drag(from, to, duration) {
    var a = await find(from);
    if (!a) throw new Error('Drag start not found: ' + JSON.stringify(from));
    var p0 = center(a);
    var p1;
    if (to && typeof to === 'object' && to.dx != null) p1 = { x: p0.x + (to.dx || 0), y: p0.y + (to.dy || 0) };
    else { var b = await find(to); if (!b) throw new Error('Drag end not found: ' + JSON.stringify(to)); p1 = center(b); }
    var el = a.el || hit(p0);
    var ms = env.instant ? 0 : (duration || 700);
    fire(el, 'pointerdown', p0); fire(el, 'mousedown', p0);
    var steps = Math.max(2, Math.round(ms / 16));
    for (var i = 1; i <= steps; i++) {
      var k = i / steps, e = k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;
      var p = { x: p0.x + (p1.x - p0.x) * e, y: p0.y + (p1.y - p0.y) * e };
      var over = hit(p);
      fire(over, 'pointermove', p); fire(over, 'mousemove', p);
      if (ms) await wait(ms / steps);
    }
    var end = hit(p1);
    fire(end, 'pointerup', p1); fire(end, 'mouseup', p1);
    return { from: p0, to: p1 };
  }

  function scroller(el) {
    while (el && el !== document.body) {
      var s = getComputedStyle(el);
      if (/(auto|scroll)/.test(s.overflowY) && el.scrollHeight > el.clientHeight) return el;
      el = el.parentElement;
    }
    return document.scrollingElement || document.documentElement;
  }

  async function scroll(target, by) {
    var el;
    if (target) { var r = await find(target); el = r && r.el ? scroller(r.el) : null; }
    if (!el) {
      // The biggest scrollable thing on screen.
      var best = null, area = 0;
      document.querySelectorAll('*').forEach(function (n) {
        var s = getComputedStyle(n);
        if (/(auto|scroll)/.test(s.overflowY) && n.scrollHeight > n.clientHeight + 4) {
          var a = n.clientWidth * n.clientHeight; if (a > area) { area = a; best = n; }
        }
      });
      el = best || document.scrollingElement;
    }
    el.scrollBy({ top: by || 300, behavior: env.instant ? 'auto' : 'smooth' });
    if (!env.instant) await wait(450);
    return {};
  }

  function goto(path) {
    if (path.charAt(0) === '#') { location.hash = path; return; }
    var u = new URL(path, location.href);
    if (u.origin !== location.origin) { location.href = u.href; return; }
    history.pushState(null, '', u.pathname + u.search + u.hash);
    window.dispatchEvent(new PopStateEvent('popstate'));
    window.dispatchEvent(new HashChangeEvent('hashchange'));
  }

  // ---------- messaging ----------
  function post(msg) {
    if (!inFrame) return;
    msg.__fs = VERSION;
    try { window.parent.postMessage(msg, '*'); } catch (e) {}
  }

  var ops = {
    hello: function () {
      return { version: VERSION, commands: Object.keys(commands), targets: Object.keys(targets), reset: resetHandlers.length > 0, title: document.title };
    },
    env: function (m) {
      var before = JSON.stringify(env.tweaks || {});
      env = Object.assign(env, m.env || {});
      applyEnv();
      envHandlers.forEach(function (h) { try { h(env); } catch (e) { console.error(e); } });
      if (JSON.stringify(env.tweaks || {}) !== before) {
        Object.keys(env.tweaks || {}).forEach(function (k) { notifyTweak(k, env.tweaks[k]); });
      }
      return true;
    },
    rect: async function (m) { return plain(await find(m.target, m.timeout)); },
    /** Every name a flow, a pin or an agent can use here: data-fs elements on screen, and registered targets. */
    targets: function () {
      var out = [], seen = {};
      var add = function (name, r, text) { if (!name || seen[name] || !r) return; seen[name] = 1; out.push({ name: name, x: Math.round(r.x + r.w / 2), y: Math.round(r.y + r.h / 2), w: Math.round(r.w), h: Math.round(r.h), text: text || '' }); };
      Object.keys(targets).forEach(function (n) { var v = targets[n]; add(n, plain(rectOf(typeof v === 'function' ? v() : v)), ''); });
      document.querySelectorAll('[data-fs]').forEach(function (el) { add(el.getAttribute('data-fs'), plain(rectOf(el)), (el.innerText || el.value || el.getAttribute('aria-label') || '').trim().replace(/\s+/g, ' ').slice(0, 60)); });
      return out;
    },
    rects: function (m) {
      var out = {};
      (m.targets || []).forEach(function (t) { out[typeof t === 'string' ? t : JSON.stringify(t)] = plain(resolve(t)); });
      return out;
    },
    tap: function (m) { return tap(m.target); },
    type: function (m) { return type(m.target, m.text || '', m); },
    drag: function (m) { return drag(m.from, m.to, m.duration); },
    scroll: function (m) { return scroll(m.target, m.by); },
    goto: function (m) { goto(m.path); return true; },
    reset: async function () {
      if (!resetHandlers.length) return false;
      for (var i = 0; i < resetHandlers.length; i++) await resetHandlers[i]();
      return true;
    },
    cmd: async function (m) {
      var h = commands[m.name];
      if (!h) throw new Error('No command "' + m.name + '". Register it with Flowstage.command("' + m.name + '", fn).');
      var was = env.instant;
      env.instant = !!m.instant; applyEnv();
      try { return (await h(m.args || {}, { instant: !!m.instant })) ?? true; }
      finally { env.instant = was; applyEnv(); }
    },
    tweak: function (m) {
      env.tweaks = Object.assign({}, env.tweaks, (function () { var o = {}; o[m.key] = m.value; return o; })());
      notifyTweak(m.key, m.value);
      return true;
    },
  };

  // ---------- system keyboard: the host shows one while a text field has focus ----------
  function editable(el) {
    if (!el || el === document.body) return false;
    if (el.isContentEditable) return true;
    if (el.tagName === 'TEXTAREA') return !el.readOnly;
    if (el.tagName !== 'INPUT' || el.readOnly || el.disabled) return false;
    return !/^(button|submit|reset|checkbox|radio|range|color|file|image|hidden|date|time|datetime-local|month|week)$/i.test(el.type);
  }
  var kbOpen = false;
  function syncKeyboard() {
    var open = editable(document.activeElement);
    if (open === kbOpen) return;
    kbOpen = open;
    post({ event: 'keyboard', open: open, kind: open ? (document.activeElement.getAttribute('inputmode') || document.activeElement.type || 'text') : null });
  }
  document.addEventListener('focusin', function () { setTimeout(syncKeyboard, 0); });
  document.addEventListener('focusout', function () { setTimeout(syncKeyboard, 60); });
  window.addEventListener('blur', function () { setTimeout(syncKeyboard, 60); });
  // Focus events don't fire in a frame without window focus (and programmatic focus): check now and then too.
  if (inFrame) setInterval(syncKeyboard, 250);

  /** A key from the host's on-screen keyboard: a character, "Backspace" or "Enter". */
  function key(k) {
    var el = document.activeElement;
    if (!editable(el)) return false;
    el.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true }));
    if (k === 'Enter') {
      if (el.tagName === 'TEXTAREA') k = '\n';
      else { el.dispatchEvent(new KeyboardEvent('keyup', { key: k, bubbles: true })); if (el.form && el.form.requestSubmit) el.form.requestSubmit(); return true; }
    }
    if (el.isContentEditable) {
      document.execCommand(k === 'Backspace' ? 'delete' : 'insertText', false, k === 'Backspace' ? null : k);
    } else {
      var v = el.value || '', a = el.selectionStart == null ? v.length : el.selectionStart, b = el.selectionEnd == null ? v.length : el.selectionEnd;
      var next, caret;
      if (k === 'Backspace') { if (a === b && a > 0) a--; next = v.slice(0, a) + v.slice(b); caret = a; }
      else { next = v.slice(0, a) + k + v.slice(b); caret = a + k.length; }
      valueSetter(el).call(el, next);
      try { el.setSelectionRange(caret, caret); } catch (e) {}
      el.dispatchEvent(new InputEvent('input', { bubbles: true, data: k === 'Backspace' ? null : k, inputType: k === 'Backspace' ? 'deleteContentBackward' : 'insertText' }));
    }
    el.dispatchEvent(new KeyboardEvent('keyup', { key: k, bubbles: true }));
    return true;
  }

  // ---------- recording: the person clicks through, the host writes the flow ----------
  function describe(el, p) {
    var named = el.closest && el.closest('[data-fs]');
    if (named) {
      var vis = (named.innerText || named.getAttribute('aria-label') || '').trim().split('\n')[0];
      return { target: named.getAttribute('data-fs'), label: vis && vis.length <= 40 ? vis : named.getAttribute('data-fs') };
    }
    if (el.tagName === 'CANVAS' || !el.closest) return { target: { x: Math.round(p.x), y: Math.round(p.y) }, label: 'point ' + Math.round(p.x) + ',' + Math.round(p.y) };
    var act = el.closest('button,a,[role=button],[role=tab],[role=option],[role=menuitem],label,input,select,textarea,li,[onclick]') || el;
    if (act.id) return { target: '#' + act.id, label: (act.innerText || act.id).trim().slice(0, 40) };
    var text = (act.innerText || act.getAttribute('aria-label') || act.getAttribute('placeholder') || '').trim().split('\n')[0];
    if (text && text.length <= 40) {
      var r = resolve('text=' + text);
      if (r && r.el && (r.el === act || act.contains(r.el) || r.el.contains(act))) return { target: 'text=' + text, label: text };
    }
    return { target: { x: Math.round(p.x), y: Math.round(p.y) }, label: text ? text.slice(0, 40) : 'point ' + Math.round(p.x) + ',' + Math.round(p.y) };
  }
  var recording = false;
  function onRecClick(ev) {
    if (!recording || !ev.isTrusted) return;
    var p = { x: ev.clientX, y: ev.clientY };
    var d = describe(ev.target, p);
    if (/^(INPUT|TEXTAREA|SELECT)$/.test(ev.target.tagName) && ev.target.type !== 'checkbox' && ev.target.type !== 'radio') return;
    post({ event: 'record', action: { tap: d.target }, label: d.label, rect: plain(resolve(d.target)) });
  }
  function onRecChange(ev) {
    if (!recording || !ev.isTrusted) return;
    var el = ev.target;
    if (!/^(INPUT|TEXTAREA)$/.test(el.tagName) || el.type === 'checkbox' || el.type === 'radio') return;
    var r = el.getBoundingClientRect();
    var d = describe(el, { x: r.left + r.width / 2, y: r.top + r.height / 2 });
    post({ event: 'record', action: { type: d.target, text: el.value }, label: el.getAttribute('placeholder') || el.name || d.label });
  }
  document.addEventListener('click', onRecClick, true);
  document.addEventListener('change', onRecChange, true);
  ops.record = function (m) { recording = !!m.on; return recording; };
  ops.key = function (m) { return key(m.key); };

  // ---------- inspect: what is under a point, for a comment the agent will act on ("make this orange") ----------
  function cssPath(el) {
    var parts = [];
    for (var n = el; n && n.nodeType === 1 && n !== document.body && parts.length < 6; n = n.parentElement) {
      if (n.id) { parts.unshift('#' + CSS.escape(n.id)); break; }
      var fsName = n.getAttribute('data-fs');
      if (fsName) { parts.unshift('[data-fs="' + fsName + '"]'); break; }
      var s = n.tagName.toLowerCase();
      var cls = [].filter.call(n.classList, function (c) { return !/^(is-|has-|on$|active$|hover)/.test(c) && c.length < 40; }).slice(0, 2);
      if (cls.length) s += '.' + cls.map(function (c) { return CSS.escape(c); }).join('.');
      var p = n.parentElement;
      if (p) {
        var same = [].filter.call(p.children, function (k) { return k.tagName === n.tagName; });
        if (same.length > 1) s += ':nth-of-type(' + (same.indexOf(n) + 1) + ')';
      }
      parts.unshift(s);
    }
    return parts.join(' > ');
  }
  // The component that drew an element and its source file, where the framework leaves it on the DOM (dev builds).
  function sourceOf(el) {
    var out = { components: [] };
    for (var n = el; n && n.nodeType === 1 && !out.framework; n = n.parentElement) {
      var keys = Object.keys(n);
      var rk = keys.find(function (k) { return k.indexOf('__reactFiber$') === 0; });
      if (rk) {
        out.framework = 'react';
        for (var fb = n[rk]; fb && out.components.length < 4; fb = fb.return) {
          var t = fb.type;
          if (typeof t === 'function' || (t && typeof t === 'object' && (t.render || t.type))) {
            var name = t.displayName || t.name || (t.render && (t.render.displayName || t.render.name)) || (t.type && (t.type.displayName || t.type.name));
            if (name && out.components.indexOf(name) < 0) out.components.push(name);
            if (!out.file && fb._debugSource) out.file = fb._debugSource.fileName + ':' + fb._debugSource.lineNumber;
          }
        }
      } else if (n.__vueParentComponent) {
        out.framework = 'vue';
        for (var vc = n.__vueParentComponent; vc && out.components.length < 4; vc = vc.parent) {
          var vt = vc.type || {};
          var vn = vt.name || vt.__name || (vt.__file && vt.__file.split('/').pop().replace(/\.vue$/, ''));
          if (vn) out.components.push(vn);
          if (!out.file && vt.__file) out.file = vt.__file;
        }
      } else if (n.__svelte_meta && n.__svelte_meta.loc) {
        out.framework = 'svelte';
        var loc = n.__svelte_meta.loc;
        out.file = loc.file + ':' + (loc.line + 1);
      }
    }
    return out.framework ? out : null;
  }
  var STYLE_KEYS = ['color', 'backgroundColor', 'fontSize', 'fontWeight', 'fontFamily', 'padding', 'borderRadius', 'border', 'width', 'height', 'display', 'gap'];
  ops.inspect = function (m) {
    var p = { x: Number(m.x), y: Number(m.y) };
    var el = document.elementFromPoint(p.x, p.y);
    if (!el) return null;
    if (el.tagName === 'CANVAS') return { tag: 'canvas', point: p, note: 'drawn on a canvas: no DOM element here' };
    // The thing a person means by "this": the nearest named element, else the nearest control, else what was hit.
    var named = el.closest('[data-fs]');
    var ctl = el.closest('button,a,input,select,textarea,label,[role=button],[role=tab],[role=option],[role=menuitem],li,img,svg,h1,h2,h3,h4,p');
    var pick = ctl && (!named || named.contains(ctl)) ? ctl : named || el;
    if (pick.closest('svg') && pick.tagName.toLowerCase() !== 'svg') pick = pick.closest('svg');
    var cs = getComputedStyle(pick), styles = {};
    STYLE_KEYS.forEach(function (k) { var v = cs[k]; if (v && !/^0px none/.test(v) && v !== 'none' && v !== 'normal' && v !== 'auto' && v !== '0px' && v !== 'rgba(0, 0, 0, 0)') styles[k] = v; });
    var fsChain = [];
    for (var a = pick; a && a !== document.body; a = a.parentElement) { var nm = a.getAttribute && a.getAttribute('data-fs'); if (nm) fsChain.push(nm); }
    var text = (pick.innerText || pick.value || pick.getAttribute('aria-label') || pick.getAttribute('alt') || pick.getAttribute('placeholder') || '').trim().replace(/\s+/g, ' ');
    return {
      target: named ? named.getAttribute('data-fs') : null,
      within: fsChain.slice(named === pick ? 1 : 0, 4),
      tag: pick.tagName.toLowerCase(),
      id: pick.id || null,
      classes: [].slice.call(pick.classList, 0, 6),
      selector: cssPath(pick),
      text: text.slice(0, 120),
      rect: plain(rectOf(pick)),
      styles: styles,
      source: sourceOf(pick),
      path: location.pathname + location.search + location.hash,
      title: document.title || null,
    };
  };

  function notifyTweak(key, value) {
    tweakHandlers.forEach(function (h) { try { h(key, value, env.tweaks); } catch (e) { console.error(e); } });
  }

  window.addEventListener('message', async function (ev) {
    var m = ev.data;
    if (!m || m.__fs !== VERSION || !m.op || ev.source !== window.parent) return;
    var f = ops[m.op];
    if (!f) return post({ re: m.id, ok: false, error: 'Unknown op ' + m.op });
    if (m.op !== 'cmd' && m.op !== 'env' && typeof m.instant === 'boolean') env.instant = m.instant;
    if (m.pointerType) pointerType = m.pointerType;
    try { post({ re: m.id, ok: true, result: await f(m) }); }
    catch (e) { post({ re: m.id, ok: false, error: String(e && e.message || e) }); }
  });

  function announce() { post({ event: 'ready', info: ops.hello() }); }
  if (document.readyState === 'complete') setTimeout(announce, 0);
  else window.addEventListener('load', announce);

  // ---------- public API ----------
  // Subscriptions return an unsubscribe function (React effects can return it as their cleanup).
  function off(list, fn) { return function () { var i = list.indexOf(fn); if (i >= 0) list.splice(i, 1); }; }
  window.Flowstage = {
    __bridge: true,
    version: VERSION,
    /** True when running inside Flowstage. */
    active: inFrame,
    get env() { return env; },
    get tweaks() { return env.tweaks || {}; },
    get instant() { return !!env.instant; },
    /** A step can say {"cmd": name}. fn(args, {instant}) may be async. */
    command: function (name, fn) { commands[name] = fn; announce(); return function () { if (commands[name] === fn) delete commands[name]; }; },
    /** Name a thing on screen: an element, a () => element|{x,y,w,h}, for canvas UIs. */
    target: function (name, elOrFn) { targets[name] = elOrFn; return this; },
    /** Called when a tweak changes: fn(key, value, allTweaks). */
    onTweak: function (fn) { tweakHandlers.push(fn); return off(tweakHandlers, fn); },
    /** Called when device, theme or tweaks change: fn(env). */
    onEnv: function (fn) { envHandlers.push(fn); return off(envHandlers, fn); },
    /** How to put the app back at its start without a reload (makes flow jumps instant). */
    onReset: function (fn) { resetHandlers.push(fn); announce(); return off(resetHandlers, fn); },
    /** Tell the host what the app is showing (appears under the device). */
    state: function (label) { post({ event: 'state', label: String(label) }); },
    /** The app has drawn its first real frame (canvas renderers: call it after the first frame with content). */
    painted: function () { post({ event: 'painted' }); },
    /** Status bar ink: 'light' (white, over a dark header), 'dark' (black), or null to follow the theme. */
    statusBar: function (tone) { post({ event: 'statusbar', tone: tone === 'light' || tone === 'dark' ? tone : null }); },
    /** Ask the host to move the flow on: {event:'advance'}; used by apps that finish async work. */
    emit: function (name, data) { post({ event: 'app', name: name, data: data }); },
  };
})();
