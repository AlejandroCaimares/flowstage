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
  var variantHandlers = [];
  var envHandlers = [];
  var resetHandlers = [];

  // ---------- env: device, theme, tweaks ----------
  // The host puts the first env in the iframe's name, so it is there before the first paint.
  var env = { device: null, theme: null, variant: null, tweaks: {}, instant: false };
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
    if (Number.isInteger(env.variant)) root.setAttribute('data-fs-variant', env.variant);
    else if (root.hasAttribute('data-fs-variant')) root.removeAttribute('data-fs-variant');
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
  // The person is typing in the host (a comment, a tweak): taps and typing here must not pull the caret into the app.
  var hostTyping = false;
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
    if (!hostTyping && el.focus && /^(INPUT|TEXTAREA|SELECT|BUTTON|A)$/.test(el.tagName)) el.focus({ preventScroll: true });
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
    if (!hostTyping) el.focus({ preventScroll: true });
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

  function contentSize() {
    var root = document.querySelector('[data-fs-preview]') || document.querySelector('#storybook-root') ||
      document.querySelector('#root') || document.querySelector('#app') || document.body;
    if (!root) return null;
    var left = Infinity, top = Infinity, right = 0, bottom = 0;
    var elements = Array.from(root.querySelectorAll('*'));
    if (!elements.length && root !== document.body && (root.textContent.trim() || root.matches('canvas,svg,img'))) elements.push(root);
    elements.forEach(function (el) {
      var r = el.getBoundingClientRect(), css = getComputedStyle(el);
      if (!r.width || !r.height || css.visibility === 'hidden' || css.display === 'none' || css.opacity === '0') return;
      left = Math.min(left, r.left); top = Math.min(top, r.top);
      right = Math.max(right, r.right, r.left + el.scrollWidth + el.clientLeft);
      bottom = Math.max(bottom, r.bottom, r.top + el.scrollHeight + el.clientTop);
    });
    if (!Number.isFinite(left)) return null;
    var bounds = root.getBoundingClientRect();
    if (root.scrollWidth > root.clientWidth) right = Math.max(right,bounds.left + root.scrollWidth);
    if (root.scrollHeight > root.clientHeight) bottom = Math.max(bottom,bounds.top + root.scrollHeight);
    return [Math.ceil(right + Math.max(0,left) - Math.min(0,left)), Math.ceil(bottom + Math.max(0,top) - Math.min(0,top))];
  }

  /** What a component really draws, apart from the page around it: { x, y, w, h, bg }, or null while it draws nothing. */
  function bounds() {
    var box = { l: Infinity, t: Infinity, r: -Infinity, b: -Infinity };
    (function walk(el, clip) {
      if (SKIP_TAGS.test(el.tagName)) return;
      var css = getComputedStyle(el), page = el === document.body;
      if (css.display === 'none' || css.opacity === '0') return;
      var q = el.getBoundingClientRect();
      var r = { l: Math.max(q.left, clip.l), t: Math.max(q.top, clip.t), r: Math.min(q.right, clip.r), b: Math.min(q.bottom, clip.b) };
      var seen = r.r > r.l && r.b > r.t && css.visibility !== 'hidden';
      // Something as large as the window is its backdrop.
      var backdrop = q.width >= innerWidth - 1 && q.height >= innerHeight - 1 && !MEDIA.test(el.tagName);
      if (!page && seen && !backdrop && (MEDIA.test(el.tagName) || saysText(el) || looks(el))) {
        box.l = Math.min(box.l, r.l); box.t = Math.min(box.t, r.t); box.r = Math.max(box.r, r.r); box.b = Math.max(box.b, r.b);
      }
      if (/^svg$/i.test(el.tagName)) return;
      var inner = page || css.overflow === 'visible' ? clip : r;
      for (var c = el.firstElementChild; c; c = c.nextElementSibling) walk(c, inner);
    })(document.body, { l: -1e5, t: -1e5, r: 1e5, b: 1e5 });
    if (box.r <= box.l || box.b <= box.t) return null;
    var bg = [document.body, document.documentElement].map(function (el) { return getComputedStyle(el).backgroundColor; }).find(function (v) { return !/^(transparent|rgba\(.*, 0\))$/.test(v); });
    return { x: Math.round(box.l + scrollX), y: Math.round(box.t + scrollY), w: Math.ceil(box.r - box.l), h: Math.ceil(box.b - box.t), bg: bg || null };
  }

  var ops = {
    contentSize: contentSize,
    bounds: bounds,
    hello: function () {
      return { version: VERSION, design: 3, commands: Object.keys(commands), targets: Object.keys(targets), reset: resetHandlers.length > 0, title: document.title };
    },
    env: function (m) {
      var before = JSON.stringify(env.tweaks || {});
      var previousVariant = window.Flowstage.variant;
      env = Object.assign(env, m.env || {});
      applyEnv();
      if (window.Flowstage.variant !== previousVariant) {
        variantHandlers.forEach(function (h) { try { h(window.Flowstage.variant); } catch (e) { console.error(e); } });
      }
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
    /**
     * What is on the screen now, for two versions to be compared (bin/version-details.mjs): each element that is drawn, as
     * { t: tag, n: its given name, k: class, x: its own words, l: the first words in it, r: [x, y, w, h], o: out of view, i: picture, s: how it is drawn, c: what is in it }.
     */
    look: function () {
      var left = 2000, clean = function (v) { return String(v || '').replace(/\s+/g, ' ').trim(); };
      var px = function (v) { return String(v).replace(/-?\d*\.\d+(?=px)/g, function (n) { return Math.round(n * 2) / 2; }); };
      var color = function (v) {
        return String(v).replace(/rgba?\(([^)]*)\)/g, function (all, in_) {
          var p = in_.split(/[\s,\/]+/).filter(Boolean).map(Number);
          return p[3] === 0 ? 'none' : '#' + p.slice(0, 3).map(function (n) { return ('0' + Math.round(n).toString(16)).slice(-2); }).join('') + (p[3] < 1 ? ' ' + Math.round(p[3] * 100) + '%' : '');
        });
      };
      function sides(a) { return a.every(function (v) { return v === a[0]; }) ? a[0] : a.join(' '); }
      function read(el) {
        if (left <= 0 || SKIP_TAGS.test(el.tagName)) return null;
        var cs = getComputedStyle(el), r = el.getBoundingClientRect(), t = el.tagName.toLowerCase(), svg = t === 'svg', s = {}, kids = [], words = '', hidden = cs.visibility !== 'visible';
        if (cs.display === 'none' || cs.opacity === '0') return null;
        left--;
        if (!svg) for (var c = (el.shadowRoot || el).firstChild; c; c = c.nextSibling) {
          if (c.nodeType === 3) words += c.nodeValue;
          else if (c.nodeType === 1) { var kid = read(c); if (kid) kids.push(kid); }
        }
        if (/^(input|textarea|select)$/.test(t) && el.type !== 'password' && el.type !== 'hidden') words = t === 'select' ? (el.selectedOptions[0] || {}).text : el.value || el.placeholder;
        words = hidden ? '' : clean(words).slice(0, 200);
        if (!r.width && !r.height && !kids.length) return null;
        var out = { t: t, c: kids, s: s, r: [r.left, r.top, r.width, r.height].map(Math.round), x: words, l: words ? words.slice(0, 60) : (kids.filter(function (k) { return k.l; })[0] || {}).l || '' };
        var name = el.getAttribute('data-fs-component') || el.getAttribute('data-fs-name') || el.getAttribute('data-fs') || ownComponent(el) || clean(el.getAttribute('aria-label') || el.getAttribute('alt')).slice(0, 40), cls = el.getAttribute('class');
        if (name) out.n = name;
        if (cls) out.k = clean(cls);
        if (r.bottom <= 0 || r.right <= 0 || r.top >= innerHeight || r.left >= innerWidth) out.o = 1;
        if (hidden) return out;
        if (t === 'img') out.i = (el.currentSrc || el.src || '').replace(/^data:.*/, 'data').split(/[?#]/)[0].split('/').pop();
        if (svg) { var draws = el.innerHTML, sum = 0; for (var i = 0; i < draws.length; i++) sum = (sum * 31 + draws.charCodeAt(i)) | 0; out.i = 'svg' + sum; }
        if (words || svg) s.color = color(cs.color);
        if (words) {
          s.size = px(cs.fontSize); s.weight = cs.fontWeight; s.family = clean(cs.fontFamily.split(',')[0].replace(/["']/g, '')); s.leading = px(cs.lineHeight);
          if (cs.letterSpacing !== 'normal' && cs.letterSpacing !== '0px') s.spacing = cs.letterSpacing;
          var style = [cs.fontStyle !== 'normal' && cs.fontStyle, cs.textDecorationLine !== 'none' && cs.textDecorationLine, cs.textTransform !== 'none' && cs.textTransform].filter(Boolean).join(', ');
          if (style) s.style = style;
        }
        var bg = color(cs.backgroundColor), line = ['Top', 'Right', 'Bottom', 'Left'].map(function (d) { var w = parseFloat(cs['border' + d + 'Width']), c = color(cs['border' + d + 'Color']); return w && cs['border' + d + 'Style'] !== 'none' && c !== 'none' ? w + 'px ' + c : 'none'; });
        if (cs.backgroundImage !== 'none') bg = color(cs.backgroundImage).replace(/url\("?(?:[^")]*\/)?([^"\/)]*)"?\)/g, '$1').slice(0, 160);
        if (bg !== 'none') s.bg = bg;
        if (sides(line) !== 'none') s.border = sides(line);
        if (cs.boxShadow !== 'none') s.shadow = color(px(cs.boxShadow));
        if (s.bg || s.border || s.shadow || t === 'img' || cs.overflowX !== 'visible') { var round = px(sides([cs.borderTopLeftRadius, cs.borderTopRightRadius, cs.borderBottomRightRadius, cs.borderBottomLeftRadius])); if (round !== '0px') s.radius = round; }
        var pad = px(sides([cs.paddingTop, cs.paddingRight, cs.paddingBottom, cs.paddingLeft]));
        if (pad !== '0px') s.pad = pad;
        if (/flex|grid/.test(cs.display) && kids.length > 1 && cs.gap !== 'normal' && parseFloat(cs.gap)) s.gap = px(cs.gap);
        if (cs.opacity !== '1') s.opacity = Math.round(cs.opacity * 100) + '%';
        return out;
      }
      return { tree: document.body ? read(document.body) : null };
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
  // The host says whether the person has the caret in one of its fields (the message itself carries hostTyping).
  ops.hostFocus = function () { return hostTyping; };

  // While the person types in the host, the app may not move focus. Focus traps (a modal's "keep focus inside me")
  // otherwise take it straight back from the host's comment box: Safari lets a frame do that, Chrome does not.
  if (inFrame) {
    [window.HTMLElement, window.SVGElement].forEach(function (C) {
      var native = C && C.prototype.focus;
      if (!native) return;
      C.prototype.focus = function () { if (hostTyping) return; return native.apply(this, arguments); };
    });
  }

  // The host's shortcuts (Cmd/Ctrl+K palette, Cmd/Ctrl+S save, C comments, T tweaks, D design, R reload, 1-3 views, / chat, Esc, P present, F full screen,
  // ← → steps and screens) work while the app has the keyboard too, unless the app is using the key (a text field has focus,
  // or it handled the key itself).
  var paletteFocus;
  ops.restorePaletteFocus = function () {
    var target = paletteFocus;
    paletteFocus = null;
    if (target && target.isConnected && target.focus) target.focus({ preventScroll: true });
  };
  if (inFrame) {
    window.addEventListener('keydown', function (e) {
      if (e.defaultPrevented || e.altKey || !e.isTrusted) return;
      if (e.metaKey || e.ctrlKey) {
        var active = document.activeElement;
        var saves = e.key.toLowerCase() === 's';
        if (e.shiftKey || e.isComposing || (!saves && e.key.toLowerCase() !== 'k') ||
            (!saves && active && (active.isContentEditable || /^(INPUT|SELECT|TEXTAREA)$/.test(active.tagName)))) return;
        e.preventDefault();
        if (!e.repeat) {
          if (!saves) paletteFocus = active;
          post({ event: 'hostkey', key: e.key, meta: e.metaKey, ctrl: e.ctrlKey });
        }
        return;
      }
      if (!/^([ctrdpfCTRDPF123/]|Escape|ArrowLeft|ArrowRight)$/.test(e.key)) return;
      if (editable(document.activeElement)) return;
      post({ event: 'hostkey', key: e.key, shift: e.shiftKey });
    });
    // The pointer over the app never reaches the host page, so tell it (at most 4 times a second): in Present the
    // device fills the window, and the player bar and controls wake on mouse movement.
    var lastMove = 0;
    window.addEventListener('pointermove', function () {
      var now = Date.now();
      if (now - lastMove < 250) return;
      lastMove = now;
      post({ event: 'hostmove' });
    }, { passive: true });
    // Where the app is now: a host on another origin can't read the frame's address, and a phone driving the
    // desktop (Open on device) needs it. Route changes come by hash, history or a router: check twice a second.
    var lastHref = '';
    var sayWhere = function () { if (location.href !== lastHref) { lastHref = location.href; post({ event: 'location', href: lastHref }); } };
    window.addEventListener('hashchange', sayWhere);
    window.addEventListener('popstate', sayWhere);
    setInterval(sayWhere, 500);
  }

  // ---------- inspect: what is under a point, for a comment the agent will act on ("make this orange") ----------
  function cssPath(el, depth) {
    var parts = [];
    for (var n = el; n && n.nodeType === 1 && n !== document.body && parts.length < (depth || 6); n = n.parentElement) {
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
    var tagged = el.closest && el.closest('[data-fs-src]');
    var out = { components: [] };
    if (tagged) out.explicit = tagged.getAttribute('data-fs-src');
    var own = Object.keys(el).find(function (key) { return key.indexOf('__reactFiber$') === 0; });
    var origin = own && el[own] && el[own]._debugSource;
    if (origin && origin.fileName) out.react = origin.fileName + ':' + origin.lineNumber;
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
    return out.framework || out.explicit ? out : null;
  }

  // ---------- component tree: which named components drew this screen, for the where-used map ----------
  // The same metadata sourceOf reads, once per element and merged into one tree. It is a dev-build
  // convenience: production React/Vue/Svelte builds may keep fewer names.
  function fiberComponentName(t) {
    for (var i = 0; t && i < 4; i++) {
      if (typeof t === 'function') return t.displayName || t.name || null;
      if (typeof t !== 'object') return null;
      if (t.displayName) return t.displayName;
      var next = t.type || t.render;
      if (!next) return null;
      t = next;
    }
    return null;
  }
  function reactComponentPath(el) {
    var k = Object.keys(el).find(function (x) { return x.indexOf('__reactFiber$') === 0; });
    if (!k) return null;
    var path = [];
    for (var fb = el[k]; fb && path.length < 20; fb = fb.return) {
      var t = fb.type;
      if (!t || typeof t === 'string' || typeof t === 'symbol') continue;
      var name = fiberComponentName(t);
      if (name) {
        var src = fb._debugSource || (fb._debugInfo && fb._debugInfo[0] && fb._debugInfo[0].source);
        path.push({ name: name, file: src && src.fileName ? src.fileName + ':' + src.lineNumber : undefined });
      }
    }
    return path.length ? { framework: 'react', path: path.reverse() } : null;
  }
  function vueComponentPath(el) {
    var vc = el.__vueParentComponent;
    if (!vc) return null;
    var path = [];
    for (; vc && path.length < 20; vc = vc.parent) {
      var t = vc.type || {};
      var name = t.name || t.__name || (t.__file && t.__file.split('/').pop().replace(/\.vue$/, ''));
      if (name) path.push({ name: name, file: t.__file });
    }
    return path.length ? { framework: 'vue', path: path.reverse() } : null;
  }
  function svelteComponentPath(el) {
    var meta = el.__svelte_meta;
    if (!meta) return null;
    var loc = meta.loc || {};
    var type = meta.component;
    var name = type && (type.name || type.displayName);
    var file = loc.file;
    if (!name && file) name = file.split('/').pop().replace(/\.svelte$/, '');
    return name ? { framework: 'svelte', path: [{ name: name, file: file ? file + ':' + ((loc.line || 0) + 1) : undefined }] } : null;
  }
  /** The named-component tree of the whole screen: [{ name, file?, children }], deduped by name. */
  function componentTree() {
    var roots = [], byParent = new Map(), created = 0, partial = false, framework = null;
    function nodeFor(list, item) {
      var name = String(item.name || '').trim();
      if (!name) return null;
      var node = list.get(name);
      if (!node) {
        node = { name: name, children: [] };
        if (item.file) node.file = item.file;
        list.set(name, node);
        created++;
      } else if (item.file && !node.file) node.file = item.file;
      return node;
    }
    var elements = document.body ? document.body.querySelectorAll('*') : [];
    for (var i = 0; i < elements.length; i++) {
      var found = reactComponentPath(elements[i]) || vueComponentPath(elements[i]) || svelteComponentPath(elements[i]);
      if (!found) continue;
      if (!framework) framework = found.framework;
      var siblings = byParent.get(null) || new Map();
      byParent.set(null, siblings);
      var parent = null;
      for (var j = 0; j < found.path.length; j++) {
        var node = nodeFor(siblings, found.path[j]);
        if (!node) continue;
        if (!parent) {
          if (roots.indexOf(node) < 0) roots.push(node);
        } else if (parent.children.indexOf(node) < 0) parent.children.push(node);
        parent = node;
        var next = byParent.get(node);
        if (!next) { next = new Map(); byParent.set(node, next); }
        siblings = next;
      }
      if (created > 400) { partial = true; break; }
    }
    function plain(nodes) {
      return nodes.map(function (node) {
        var out = { name: node.name, children: plain(node.children) };
        if (node.file) out.file = node.file;
        return out;
      });
    }
    var result = { framework: framework, components: plain(roots) };
    if (partial) result.partial = true;
    return result;
  }
  ops.componentTree = componentTree;
  var STYLE_KEYS = ['color', 'backgroundColor', 'fontSize', 'fontWeight', 'fontFamily', 'padding', 'borderRadius', 'border', 'width', 'height', 'display', 'gap'];
  /** The parts under a point, from the smallest to the largest (one per size), with the one a click most likely means. */
  function partsAt(el, pick) {
    var chain = [];
    for (var n = el.closest('svg') || el; n && n !== document.body && n !== document.documentElement; n = n.parentElement) {
      var r = n.getBoundingClientRect(), last = chain[chain.length - 1];
      if (last && Math.abs(last.w - r.width) < 1 && Math.abs(last.h - r.height) < 1) { if (n === pick) chain[chain.length - 1] = { el: n, w: r.width, h: r.height }; continue; }
      if (r.width && r.height) chain.push({ el: n, w: r.width, h: r.height });
    }
    return chain.map(function (x) { return x.el; });
  }
  // ---------- pointing at one part: the smallest thing under the pointer a person would call by a name ----------
  var CONTROL = 'button,a[href],input,select,textarea,label,[role=button],[role=tab],[role=option],[role=menuitem],[role=switch],[role=checkbox]';
  var MEDIA = /^(IMG|PICTURE|VIDEO|CANVAS|SVG|INPUT|SELECT|TEXTAREA)$/i;
  function saysText(el) { return [].some.call(el.childNodes, function (n) { return n.nodeType === 3 && n.nodeValue.trim(); }); }
  function looks(el) {
    var cs = getComputedStyle(el), none = /^(transparent|rgba\(.*, 0\))$/;
    return !none.test(cs.backgroundColor) || cs.backgroundImage !== 'none' || cs.boxShadow !== 'none' ||
      ['Top', 'Right', 'Bottom', 'Left'].some(function (s) { return parseFloat(cs['border' + s + 'Width']) && !none.test(cs['border' + s + 'Color']); });
  }
  /** One label at most: pointing at its words means the control. In a row with several, each is a part of its own. */
  function simple(ctl) {
    var n = saysText(ctl) ? 1 : 0, all = ctl.querySelectorAll('*');
    for (var i = 0; i < all.length && n < 2; i++) if (saysText(all[i])) n++;
    return n < 2;
  }
  function asPart(el) {
    if (!el || el === document.body || el === document.documentElement) return null;
    el = el.closest('svg') || el;
    if (el.tagName === 'CANVAS') return el;
    // Bold words in a sentence: the sentence.
    while (el.parentElement && /^inline$/.test(getComputedStyle(el).display) && saysText(el.parentElement)) el = el.parentElement;
    var ctl = el.closest(CONTROL);
    if (ctl && simple(ctl)) return ctl;
    if (saysText(el) || MEDIA.test(el.tagName)) return el;
    var r = el.getBoundingClientRect();
    if (r.width * r.height > innerWidth * innerHeight * 0.6) return null; // the screen's own background
    return el === ctl || el.hasAttribute('data-fs') || looks(el) ? el : null;
  }
  /** near: how far beside a small part still counts, in the app's px. */
  function partAt(x, y, near) {
    var stack = document.elementsFromPoint(x, y), best = null, least = near || 0;
    for (var i = 0; i < stack.length; i++) { var p = asPart(stack[i]); if (p) return p; }
    if (!least) return null;
    var all = document.body.querySelectorAll('*');
    for (var j = 0; j < all.length && j < 4000; j++) {
      if (!saysText(all[j]) && !MEDIA.test(all[j].tagName)) continue;
      var r = all[j].getBoundingClientRect();
      if (!r.width || !r.height) continue;
      var d = Math.hypot(Math.max(r.left - x, 0, x - r.right), Math.max(r.top - y, 0, y - r.bottom));
      if (d < least && getComputedStyle(all[j]).visibility !== 'hidden') { least = d; best = all[j]; }
    }
    return best && asPart(best);
  }
  /** part: only what partAt finds ({ tag: 'none' } on empty space). up: that many parts larger (or, below zero, smaller) than the one a click means. */
  ops.inspect = function (m) {
    var p = { x: Number(m.x), y: Number(m.y) };
    var el = document.elementFromPoint(p.x, p.y);
    if (!el) return null;
    var part = m.part ? partAt(p.x, p.y, Number(m.near) || 0) : null;
    if (m.part && !part) return { tag: 'none' };
    if (part) el = part.contains(el) ? el : part;
    if (el.tagName === 'CANVAS') return { tag: 'canvas', point: p, note: 'drawn on a canvas: no DOM element here' };
    // The thing a person means by "this": the nearest named element, else the nearest control, else what was hit.
    var named = el.closest('[data-fs]');
    var ctl = el.closest('button,a,input,select,textarea,label,[role=button],[role=tab],[role=option],[role=menuitem],li,img,svg,h1,h2,h3,h4,p');
    var pick = ctl && (!named || named.contains(ctl)) ? ctl : named || el;
    if (pick.closest('svg') && pick.tagName.toLowerCase() !== 'svg') pick = pick.closest('svg');
    if (part) { pick = part; named = part.closest('[data-fs]'); }
    var parts = partsAt(el, pick), base = cssPath(pick), i = parts.indexOf(pick), up = 0;
    if (i >= 0) { up = Math.max(-i, Math.min(parts.length - 1 - i, Number(m.up) || 0)); pick = parts[i + up]; named = pick.closest('[data-fs]'); }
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
      pick: { of: base, up: up, more: i >= 0 && i + up < parts.length - 1, less: i + up > 0 },
    };
  };

  // ---------- edit: select an element, read its styles and tokens, preview changes on top of the app ----------
  // Edits are a preview: a stylesheet (and text swaps) the bridge lays over the app. Nothing here touches the app's
  // code; the person sends the edits to their agent, which writes them into the code in whatever stack it uses.
  var edits = [];          // [{ id, selector, scope: 'all'|'screen', route, props: { 'css-prop': { to }, text: { to } } }]
  var editStyleEl = null;
  var variantOriginals = new Map();
  var textOriginals = new Map(); // element -> { orig: its text before an edit, set: the text the edit put there }
  var editOn = false, selEl = null, selPath = null, hovEl = null, applied = 0, applying = false;
  /** Select an element (null clears). Its selector is kept, so a redraw that replaces it finds it again. */
  function setSel(el) { selEl = el; selPath = el ? uniquePath(el) : null; }

  /** The route a "this screen only" edit belongs to: the path and the hash route, without query strings. */
  function routeKey() { return location.pathname + (location.hash || '').split('?')[0]; }

  /** A selector that finds this element and nothing else on the page (as far as it can). */
  function uniquePath(el) {
    var s = cssPath(el, 6);
    for (var d = 8; d <= 16; d += 2) {
      try { if (document.querySelectorAll(s).length <= 1) return s; } catch (e) { return s; }
      s = cssPath(el, d);
    }
    return s;
  }

  function editsHere() {
    var r = routeKey();
    return edits.filter(function (e) { return e && e.selector && e.props && (e.scope !== 'screen' || e.route === r); });
  }

  function onlyText(el) {
    if (!el || el.children.length) return false;
    for (var i = 0; i < el.childNodes.length; i++) if (el.childNodes[i].nodeType !== 3) return false;
    return !/^(INPUT|TEXTAREA|SELECT|IMG|SVG|CANVAS|VIDEO|IFRAME)$/i.test(el.tagName);
  }

  function applyEdits() {
    if (applying) return;
    applying = true;
    try {
      var list = editsHere(), css = '', n = 0;
      // Text: put back what an earlier edit changed (unless the app has written something new there since), then apply.
      var previous = variantOriginals;
      variantOriginals = new Map();
      var before = textOriginals;
      textOriginals = new Map();
      list.forEach(function (e) {
        var decl = [];
        Object.keys(e.props).forEach(function (k) {
          var v = e.props[k] && e.props[k].to;
          if (k === 'text' || k === 'data-fs-variant' || v == null || v === '') return;
          decl.push(k + ':' + String(v).replace(/[{};]/g, '') + ' !important');
        });
        var hit = [];
        try { hit = document.querySelectorAll(e.selector); } catch (err) { return; }
        if (!hit.length) return;
        n += Object.keys(e.props).length; // counted like the host counts them: one per changed property
        if (decl.length) css += e.selector + '{' + decl.join(';') + '}\n';
        var variant = e.props['data-fs-variant'];
        if (variant && hit.length === 1 && variant.path === location.pathname + location.search + location.hash) {
          var el = hit[0], current = el.getAttribute('data-fs-variant'), old = previous.get(el);
          var original = old && current === old.set ? old.orig : current;
          if (original && original === variant.from && variant.component === el.getAttribute('data-fs-component')) {
            variantOriginals.set(el, { orig: original, set: variant.to });
            if (current !== variant.to) el.setAttribute('data-fs-variant', variant.to);
          }
        }
        var t = e.props.text;
        if (t && t.to != null) hit.forEach(function (el) {
          if (!onlyText(el)) return;
          var was = before.get(el);
          var orig = was && el.textContent === was.set ? was.orig : el.textContent;
          textOriginals.set(el, { orig: orig, set: t.to });
          if (el.textContent !== t.to) el.textContent = t.to;
        });
      });
      previous.forEach(function (w, el) {
        if (!variantOriginals.has(el) && el.isConnected && el.getAttribute('data-fs-variant') === w.set) el.setAttribute('data-fs-variant', w.orig);
      });
      before.forEach(function (w, el) { if (!textOriginals.has(el) && el.isConnected && el.textContent === w.set) el.textContent = w.orig; });
      if (css) {
        if (!editStyleEl) { editStyleEl = document.createElement('style'); editStyleEl.setAttribute('data-flowstage', 'edits'); }
        if (editStyleEl.textContent !== css) editStyleEl.textContent = css;
        if (editStyleEl.parentNode !== document.head || document.head.lastChild !== editStyleEl) (document.head || document.documentElement).appendChild(editStyleEl);
      } else if (editStyleEl && editStyleEl.parentNode) editStyleEl.parentNode.removeChild(editStyleEl);
      if (n !== applied) { applied = n; post({ event: 'edits', applied: n }); }
    } finally {
      applying = false;
      if (mo) mo.takeRecords(); // our own changes are not the app redrawing
    }
    sendRects();
  }

  // The app redraws (React puts its text back, a route changes): apply again, once a frame.
  var reapplyQueued = false;
  function reapplySoon() {
    if (reapplyQueued || applying) return;
    reapplyQueued = true;
    requestAnimationFrame(function () { reapplyQueued = false; if (edits.length) applyEdits(); else sendRects(); });
  }
  var mo = null;
  if (inFrame && window.MutationObserver) {
    mo = new MutationObserver(function (list) {
      if (applying) return;
      for (var i = 0; i < list.length; i++) { var t = list[i].target; if (t === editStyleEl || (t.parentNode && t.parentNode === editStyleEl)) continue; reapplySoon(); treeDirty(); return; }
    });
    var watchDom = function () { mo.observe(document.documentElement, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['class', 'style', 'data-fs-variant'] }); };
    if (document.documentElement) watchDom(); else document.addEventListener('DOMContentLoaded', watchDom);
  }
  window.addEventListener('hashchange', reapplySoon);
  window.addEventListener('popstate', reapplySoon);

  // ---------- edit: the selection box follows its element ----------
  function rectPlain(el) { if (!el || !el.isConnected) return null; var r = el.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; }
  var rectsQueued = false;
  function sendRects() {
    if (!editOn || rectsQueued) return;
    rectsQueued = true;
    requestAnimationFrame(function () {
      rectsQueued = false;
      // The app drew itself again (innerHTML, a keyed list): the same element is a new node now.
      if (selEl && !selEl.isConnected && selPath) { try { selEl = document.querySelector(selPath); } catch (e) { selEl = null; } }
      if (hovEl && !hovEl.isConnected) hovEl = null;
      post({ event: 'editRects', hoverName: hovEl && (hovEl.getAttribute('data-fs-component') || hovEl.getAttribute('data-fs') || layerName(hovEl, kindOfEl(hovEl, getComputedStyle(hovEl)))), sel: rectPlain(selEl), hov: hovEl && hovEl !== selEl ? rectPlain(hovEl) : null });
    });
  }
  window.addEventListener('scroll', sendRects, true);
  window.addEventListener('resize', sendRects);

  // ---------- edit: what the panel shows ----------
  var EDIT_PROPS = ['color', 'font-family', 'font-size', 'font-weight', 'line-height', 'letter-spacing', 'text-align', 'text-transform',
    'background-color', 'background-image', 'border-width', 'border-style', 'border-color', 'border-radius',
    'display', 'flex-direction', 'flex-wrap', 'gap', 'align-items', 'justify-content',
    'padding-top', 'padding-right', 'padding-bottom', 'padding-left', 'width', 'height', 'opacity', 'box-shadow', '--glass',
    'flex-grow', 'flex-shrink', 'flex-basis', 'align-self', 'overflow'];
  // A shorthand the panel edits as one value, read from its four sides.
  var SIDES = {
    'border-width': ['border-top-width', 'border-right-width', 'border-bottom-width', 'border-left-width'],
    'border-style': ['border-top-style', 'border-right-style', 'border-bottom-style', 'border-left-style'],
    'border-color': ['border-top-color', 'border-right-color', 'border-bottom-color', 'border-left-color'],
    'border-radius': ['border-top-left-radius', 'border-top-right-radius', 'border-bottom-right-radius', 'border-bottom-left-radius'],
    gap: ['row-gap', 'column-gap'],
  };
  function computedOf(cs, prop) {
    var sides = SIDES[prop];
    if (!sides) return cs.getPropertyValue(prop).trim();
    var v = sides.map(function (k) { return cs.getPropertyValue(k).trim(); });
    return v.every(function (x) { return x === v[0]; }) ? v[0] : v.join(' ');
  }

  /** Every style rule that applies to el, in document order (then its style attribute): where tokens are written. */
  function rulesFor(el) {
    var out = [];
    function walk(rules) {
      for (var i = 0; i < rules.length; i++) {
        var r = rules[i];
        if (r.selectorText != null && r.style) {
          try { if (el.matches(r.selectorText)) out.push(r.style); } catch (e) {}
        }
        if (r.cssRules && r.cssRules.length && (!r.media || window.matchMedia(r.media.mediaText).matches)) {
          try { walk(r.cssRules); } catch (e) {}
        }
      }
    }
    for (var s = 0; s < document.styleSheets.length; s++) {
      var sheet = document.styleSheets[s];
      if (sheet.ownerNode === editStyleEl) continue;
      try { walk(sheet.cssRules); } catch (e) { /* another origin's stylesheet: can't read it */ }
    }
    if (el.style && el.style.length) out.push(el.style);
    return out;
  }
  /** The value written for a property (the last rule wins, roughly): "var(--brand)", "16px"; '' if nothing says. */
  function declarationParts(value) {
    var parts = [], start = 0, depth = 0;
    for (var i = 0; i <= value.length; i++) {
      if (value[i] === '(') depth++;
      if (value[i] === ')') depth--;
      if (!depth && (i === value.length || /\s/.test(value[i]))) {
        if (i > start) parts.push(value.slice(start, i));
        start = i + 1;
      }
    }
    return parts;
  }
  function declaredOf(rules, prop, cs) {
    var names = [prop].concat(SIDES[prop] || []);
    if (/^padding-/.test(prop)) names.push('padding');
    if (prop === 'background-color') names.push('background');
    if (/^border-(width|style|color)$/.test(prop)) names.push('border');
    for (var i = rules.length - 1; i >= 0; i--) {
      for (var j = 0; j < names.length; j++) {
        var v = rules[i].getPropertyValue(names[j]);
        if (v && names[j] === 'padding' && prop !== 'padding') {
          // CSSOM leaves longhands empty for a shorthand containing var().
          var values = declarationParts(v);
          var sides = [values[0], values[1] || values[0], values[2] || values[0], values[3] || values[1] || values[0]];
          return sides[['padding-top', 'padding-right', 'padding-bottom', 'padding-left'].indexOf(prop)] || '';
        }
        if (v && names[j] === 'border' && cs) {
          // Test each term independently. A border color variable has no bearing on width or style.
          return declarationParts(v).find(function (part) {
            var ref = varRe.exec(part);
            var raw = ref ? cs.getPropertyValue(ref[1]).trim() : part;
            return raw && CSS.supports(prop, raw);
          }) || '';
        }
        if (v) return v.trim();
      }
    }
    return '';
  }
  var varRe = /^var\(\s*(--[\w-]+)\s*(?:,[\s\S]*)?\)$/;
  var INHERITS = { color: 1, 'font-family': 1, 'font-size': 1, 'font-weight': 1, 'line-height': 1, 'letter-spacing': 1, 'text-align': 1, 'text-transform': 1 };

  // ---------- edit: tokens = the CSS custom properties the app's stylesheets define ----------
  var tokenCache = null;
  function collectTokens(el) {
    var names = {};
    function walk(rules) {
      for (var i = 0; i < rules.length; i++) {
        var r = rules[i];
        if (r.style) for (var k = 0; k < r.style.length; k++) { var n = r.style[k]; if (n.indexOf('--') === 0 && n.indexOf('--fs-') !== 0 && n !== '--glass') names[n] = 1; }
        if (r.cssRules && r.cssRules.length) { try { walk(r.cssRules); } catch (e) {} }
      }
    }
    for (var s = 0; s < document.styleSheets.length; s++) { try { walk(document.styleSheets[s].cssRules); } catch (e) {} }
    var rs = document.documentElement.style;
    for (var q = 0; q < rs.length; q++) if (rs[q].indexOf('--') === 0 && rs[q].indexOf('--fs-') !== 0) names[rs[q]] = 1;
    var cs = getComputedStyle(el || document.documentElement);
    var probe = document.createElement('div');
    probe.style.cssText = 'position:absolute;visibility:hidden;pointer-events:none;left:-9999px;top:0';
    (el && el.parentElement || document.body).appendChild(probe);
    var pcs = getComputedStyle(probe);
    var out = Object.keys(names).sort().map(function (name) {
      var value = cs.getPropertyValue(name).trim();
      if (!value) return null;
      var kind = kindOf(value, name), resolved = null;
      if (kind === 'color') { probe.style.color = ''; probe.style.color = value; resolved = pcs.color; }
      else if (kind === 'length') { probe.style.width = ''; probe.style.width = value; resolved = pcs.width; }
      return { name: name, value: value, kind: kind, resolved: resolved };
    }).filter(Boolean);
    probe.remove();
    return out;
  }
  function kindOf(v, name) {
    var n = (name || '').toLowerCase();
    if (/^glass\(/i.test(v)) return 'glass';
    if (/^-?\d*\.?\d+$/.test(v)) return 'number';
    if (/^(-?\d*\.?\d+(px|rem|em|%|vh|vw|vmin|vmax|ch|ex|pt)|0)$/.test(v) || /^(calc|clamp|min|max)\(/.test(v)) return 'length';
    if (/^(#|rgba?\(|hsla?\(|hwb\(|lab\(|lch\(|oklab\(|oklch\(|color\(|color-mix\()/i.test(v) || /^transparent$/i.test(v)) return 'color';
    if (/(-?\d+px\s+){2,}/.test(v) || /^inset\b/.test(v) || /shadow|elevation/.test(n)) return 'shadow';
    if (/font|family|typeface/.test(n) || /,\s*(sans-serif|serif|monospace|system-ui)/.test(v)) return 'font';
    if (window.CSS && CSS.supports && CSS.supports('color', v) && !/^(inherit|initial|unset|revert|currentcolor)$/i.test(v)) return 'color';
    return 'other';
  }

  function labelOf(el) {
    var tag = el.tagName.toLowerCase();
    var name = el.getAttribute('data-fs');
    var text = onlyText(el) || /^(BUTTON|A|LABEL|H\d|P|LI)$/.test(el.tagName) ? (el.innerText || '').trim().replace(/\s+/g, ' ') : '';
    var cls = [].filter.call(el.classList, function (c) { return c.length < 30; })[0];
    return { tag: tag, name: name || null, id: el.id || null, cls: cls || null, text: text.slice(0, 40) };
  }

  // Read author declarations, not inherited values repeated on every descendant.
  ops.designLint = function (m) {
    var props = ['color', 'background-color', 'border-color', 'border-radius', 'font-size', 'padding', 'margin', 'gap', 'box-shadow'];
    var nodes = [], invalid = [], rules = [];
    (m.selectors || []).forEach(function (selector, index) {
      try { document.body.matches(selector); rules.push({ selector: selector, index: index }); }
      catch (e) { invalid.push(index); }
    });
    var elements = document.body.querySelectorAll('*');
    var limit = Math.min(elements.length, 600);
    for (var i = 0; i < limit; i++) {
      var el = elements[i];
      if (!el.getClientRects().length || getComputedStyle(el).visibility !== 'visible') continue;
      var matches = rules.filter(function (r) { return el.matches(r.selector); });
      var declarations = {}, styles = rulesFor(el);
      if (styles.length) props.forEach(function (prop) {
        var value = declaredOf(styles, prop);
        if (value && value.length < 160 && !/var\(|url\(/i.test(value)) declarations[prop] = value;
      });
      var control = el.matches('button, select, textarea, input:not([type=hidden])');
      if (!control && !matches.length && !Object.keys(declarations).length) continue;
      var source = sourceOf(el) || { components: [] };
      var named = el.closest('[data-fs-component]');
      nodes.push({
        selector: uniquePath(el), label: labelOf(el), declarations: declarations,
        rules: matches.map(function (r) { return r.index; }),
        control: control ? (el.type === 'checkbox' || el.type === 'radio' ? el.type : el.tagName.toLowerCase()) : null,
        components: source.components.concat(named ? [named.getAttribute('data-fs-component')] : []),
        file: source.explicit || source.react || source.file
      });
    }
    return { nodes: nodes, invalid: invalid, partial: elements.length > limit };
  };

  var lintHighlight;
  ops.revealLint = function (m) {
    var el = document.querySelector(m.selector);
    if (!el || !el.getClientRects().length) return false;
    el.scrollIntoView({ block: 'center', inline: 'nearest' });
    if (lintHighlight) lintHighlight.cancel();
    lintHighlight = el.animate([
      { outline: '3px solid #ff6700', outlineOffset: '3px', offset: 0 },
      { outline: '3px solid #ff6700', outlineOffset: '3px', offset: 0.85 },
      { outline: '3px solid transparent', outlineOffset: '3px' }
    ], 4000);
    return true;
  };

  function snapshot(el) {
    var cs = getComputedStyle(el), rules = rulesFor(el), styles = {}, declared = {}, tokens = {}, up = [];
    // Text color and type are inherited: with nothing on the element, the token is on a parent (often :root).
    var inherited = function (p) {
      for (var i = 0, a = el.parentElement; a && i < 12; i++, a = a.parentElement) {
        if (!up[i]) up[i] = rulesFor(a);
        var d = declaredOf(up[i], p);
        if (d && d !== 'inherit' && d !== 'unset') return d;
      }
      return '';
    };
    EDIT_PROPS.forEach(function (p) {
      styles[p] = computedOf(cs, p);
      var d = declaredOf(rules, p, cs) || (INHERITS[p] ? inherited(p) : '');
      if (INHERITS[p] && (d === 'inherit' || d === 'unset')) d = inherited(p);
      if (d) declared[p] = d;
      var m = varRe.exec(d);
      if (m) tokens[p] = m[1];
    });
    var crumbs = [];
    for (var a = el.parentElement; a && a !== document.documentElement && crumbs.length < 8; a = a.parentElement) crumbs.push(labelOf(a));
    var pcs = el.parentElement ? getComputedStyle(el.parentElement) : null;
    var fsChain = [];
    for (var b = el; b && b !== document.body; b = b.parentElement) { var nm = b.getAttribute && b.getAttribute('data-fs'); if (nm) fsChain.push(nm); }
    return {
      variables: Object.fromEntries(Object.values(tokens).map(function (key) { return [key, cs.getPropertyValue(key).trim()]; })),
      component: el.closest('[data-fs-component]')?.getAttribute('data-fs-component'),
      componentRoot: el.hasAttribute('data-fs-component'),
      role: el.getAttribute('role') || el.localName, ariaLabel: el.getAttribute('aria-label'),
      disabled: el.matches(':disabled,[aria-disabled="true"]'),
      label: labelOf(el), crumbs: crumbs, children: el.children.length,
      selector: uniquePath(el), route: routeKey(), path: location.pathname + location.search + location.hash,
      target: el.getAttribute('data-fs') || null, within: fsChain.slice(el.getAttribute('data-fs') ? 1 : 0, 4),
      text: onlyText(el) ? el.textContent : null,
      textOriginal: textOriginals.has(el) ? textOriginals.get(el).orig : null,
      rect: rectPlain(el), styles: styles, declared: declared, tokens: tokens,
      parent: pcs ? { display: pcs.display, flexDirection: pcs.flexDirection, alignItems: pcs.alignItems } : null,
      id: noOf(el), kind: kindOfEl(el, cs), name: layerName(el, kindOfEl(el, cs)), inline: /^inline/.test(cs.display),
      source: sourceOf(el),
    };
  }

  function pickAt(x, y) {
    var el = document.elementFromPoint(x, y);
    if (!el) return null;
    if (el.closest('svg') && el.tagName.toLowerCase() !== 'svg') el = el.closest('svg');
    return el;
  }

  // ---------- design: the layer tree (the Layers panel) ----------
  // Every element the tree shows gets a number, so the host can point at it (hover, select) without a selector.
  var nodeNo = new WeakMap(), nodeRef = new Map(), nextNo = 1;
  function noOf(el) {
    var n = nodeNo.get(el);
    if (!n) { n = nextNo++; nodeNo.set(el, n); }
    nodeRef.set(n, window.WeakRef ? new WeakRef(el) : { deref: function () { return el; } });
    return n;
  }
  function elOf(n) { var r = nodeRef.get(Number(n)); var el = r && r.deref(); return el && el.isConnected ? el : null; }
  var SKIP_TAGS = /^(SCRIPT|STYLE|LINK|META|NOSCRIPT|TEMPLATE|BR|WBR|HEAD|TITLE|BASE)$/;
  /** What kind of layer an element reads as, like Figma's layer icons. */
  function kindOfEl(el, cs) {
    var t = el.tagName;
    if (/^(IMG|PICTURE|VIDEO|CANVAS)$/.test(t)) return 'image';
    if (t.toLowerCase() === 'svg') return 'vector';
    if (/^(INPUT|TEXTAREA|SELECT)$/.test(t)) return 'input';
    if (/flex/.test(cs.display)) return /column/.test(cs.flexDirection) ? 'stack-v' : 'stack-h';
    if (/grid/.test(cs.display)) return 'grid';
    if (onlyText(el) && (el.textContent || '').trim()) return 'text';
    if (t === 'BUTTON' || t === 'A' || el.getAttribute('role') === 'button') return 'button';
    return 'frame';
  }
  /** The component that drew exactly this element (React), for its layer name. */
  function ownComponent(el) {
    var k = Object.keys(el).find(function (x) { return x.indexOf('__reactFiber$') === 0; });
    if (!k) return null;
    for (var fb = el[k].return; fb; fb = fb.return) {
      if (typeof fb.type === 'string') return null; // another element first: the component isn't this element's own
      var t = fb.type;
      var nm = t && (t.displayName || t.name || (t.render && (t.render.displayName || t.render.name)));
      if (nm) return nm;
    }
    return null;
  }
  function layerName(el, kind) {
    var fsName = el.getAttribute('data-fs-name') || el.getAttribute('data-fs');
    var component = el.getAttribute('data-fs-component');
    if (component) return component + (fsName ? ' · ' + fsName : '');
    if (fsName) return fsName;
    var comp = ownComponent(el);
    if (comp) return comp;
    if (kind === 'text') return (el.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 40);
    var aria = el.getAttribute('aria-label');
    if (aria) return aria.slice(0, 40);
    if (el.id) return el.id;
    var cls = [].filter.call(el.classList, function (c) { return c.length < 30 && !/^(is-|has-|on$|active$)/.test(c); })[0];
    if (cls) return cls;
    if (kind === 'button' || kind === 'input') { var tx = (el.innerText || el.value || el.getAttribute('placeholder') || '').trim().split('\n')[0]; if (tx) return tx.slice(0, 40); }
    return el.tagName.toLowerCase();
  }
  function shown(el) {
    if (SKIP_TAGS.test(el.tagName) || el === editStyleEl || el === touchStyle || el === instantStyle || el.hasAttribute('data-fs-glass')) return false;
    var cs = getComputedStyle(el);
    if (cs.display === 'none') return hiddenByDesign(el); // a layer the person hid stays in Layers, to show again
    if (cs.display === 'contents') return true;
    var r = el.getBoundingClientRect();
    return r.width > 0 || r.height > 0;
  }
  function hiddenByDesign(el) {
    return editsHere().some(function (e) { try { return e.props.display && e.props.display.to === 'none' && el.matches(e.selector); } catch (err) { return false; } });
  }
  function kidsOf(el) {
    var out = [];
    for (var c = el.firstElementChild; c; c = c.nextElementSibling) if (shown(c)) out.push(c);
    return out;
  }
  // The app's CSS custom properties on :root (and theme roots) with their values now (Phase C tokens).
  function cssVars() {
    var names = {}, pick = /(^|,)\s*(:root|html|body|:host|\[data-[\w-]*theme[^\]]*\]|\.(dark|light)\b)/;
    function scan(rules) {
      for (var i = 0; i < rules.length; i++) {
        var r = rules[i];
        if (r.cssRules && !r.selectorText) { try { scan(r.cssRules); } catch (e) {} continue; }
        if (!r.style || !r.selectorText || !pick.test(r.selectorText)) continue;
        for (var j = 0; j < r.style.length; j++) if (r.style[j].indexOf('--') === 0) names[r.style[j]] = 1;
      }
    }
    for (var s = 0; s < document.styleSheets.length; s++) { try { scan(document.styleSheets[s].cssRules); } catch (e) {} }
    var st = document.documentElement.style;
    for (var k = 0; k < st.length; k++) if (st[k].indexOf('--') === 0) names[st[k]] = 1;
    var cs = getComputedStyle(document.documentElement), out = {};
    Object.keys(names).sort().forEach(function (n) { out[n] = cs.getPropertyValue(n).trim(); });
    return out;
  }
  ops.cssVars = function () { return cssVars(); };

  // ---------- accessibility: raw facts for host/a11y-core.js (contrast, tap targets, names) ----------
  // The bridge only measures; the host decides what fails, so the rules are tested without a browser.
  function a11yScan() {
    var out = { text: [], targets: [], names: [], truncated: false }, CAP = 600;
    function visible(el) {
      var cs = getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden' || cs.visibility === 'collapse') return null;
      var r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0 ? { cs: cs, r: r } : null;
    }
    function hidden(el) { return !!el.closest('[aria-hidden="true"],[hidden],[inert]'); }
    function idOf(el) { return noOf(el); }
    function nameOf(el) { return layerName(el, kindOfEl(el, getComputedStyle(el))); }
    // Nearest-first background colours until one is opaque; null means an image or gradient is under the text.
    function backgrounds(el) {
      var list = [];
      for (var a = el; a && a.nodeType === 1; a = a.parentElement) {
        var cs = getComputedStyle(a);
        if (cs.backgroundImage && cs.backgroundImage !== 'none') return null;
        var bg = cs.backgroundColor;
        if (bg && bg !== 'transparent' && !/rgba\([^)]*,\s*0\)$/.test(bg)) {
          list.push(bg);
          if (!/rgba|\/\s*0?\.\d/.test(bg)) break;
        }
      }
      return list;
    }
    function opacity(el) {
      var o = 1;
      for (var a = el; a && a.nodeType === 1; a = a.parentElement) o *= parseFloat(getComputedStyle(a).opacity) || 0;
      return Math.round(o * 1000) / 1000;
    }
    function textOfNodes(el) {
      var t = '';
      for (var c = el.firstChild; c; c = c.nextSibling) if (c.nodeType === 3) t += c.nodeValue;
      return t.replace(/\s+/g, ' ').trim();
    }
    function byIds(ids) {
      return String(ids || '').split(/\s+/).map(function (id) { var x = id && document.getElementById(id); return x ? (x.textContent || '').trim() : ''; }).join(' ').trim();
    }
    function accName(el) {
      var n = byIds(el.getAttribute('aria-labelledby')) || (el.getAttribute('aria-label') || '').trim();
      if (n) return n;
      var t = el.tagName;
      if (/^(INPUT|SELECT|TEXTAREA)$/.test(t)) {
        if (el.id) { var l = document.querySelector('label[for="' + (window.CSS && CSS.escape ? CSS.escape(el.id) : el.id) + '"]'); if (l && l.textContent.trim()) return l.textContent.trim(); }
        var wrap = el.closest('label');
        if (wrap && wrap.textContent.trim()) return wrap.textContent.trim();
        if (t === 'INPUT' && /^(button|submit|reset)$/i.test(el.type) && el.value) return el.value;
        return (el.getAttribute('title') || '').trim();
      }
      var txt = (el.innerText || el.textContent || '').trim();
      if (txt) return txt;
      var img = el.querySelector('img[alt]:not([alt=""]),[role="img"][aria-label],svg title');
      if (img) return (img.getAttribute('alt') || img.getAttribute('aria-label') || img.textContent || '').trim();
      return (el.getAttribute('title') || '').trim();
    }
    var all = document.body ? document.body.querySelectorAll('*') : [];
    var INTERACTIVE = 'a[href],button,input:not([type="hidden"]),select,textarea,summary,[role="button"],[role="link"],[role="checkbox"],[role="radio"],[role="switch"],[role="tab"],[role="menuitem"],[onclick],[tabindex]:not([tabindex="-1"])';
    for (var i = 0; i < all.length; i++) {
      var el = all[i];
      if (SKIP_TAGS.test(el.tagName) || el === editStyleEl || el === touchStyle || el === instantStyle || el.hasAttribute('data-fs-glass')) continue;
      var v = visible(el);
      if (!v) continue;
      var t = el.tagName, own = textOfNodes(el);
      if (own && out.text.length < CAP && !/^(svg|SVG|OPTION)$/.test(t)) {
        out.text.push({ node: idOf(el), name: nameOf(el), sample: own.slice(0, 40), color: v.cs.color, backgrounds: backgrounds(el),
          opacity: opacity(el), fontSize: parseFloat(v.cs.fontSize) || 16, fontWeight: parseInt(v.cs.fontWeight, 10) || 400,
          disabled: !!el.closest('[disabled],[aria-disabled="true"]') });
      }
      var interactive = false;
      try { interactive = el.matches(INTERACTIVE); } catch (e) {}
      if (interactive && !hidden(el)) {
        var p = el.parentElement, inline = t === 'A' && p && textOfNodes(p).length > 0 && getComputedStyle(el).display === 'inline';
        if (out.targets.length < CAP) out.targets.push({ node: idOf(el), name: nameOf(el), w: Math.round(v.r.width), h: Math.round(v.r.height), inline: inline });
        if (out.names.length < CAP) {
          var field = /^(INPUT|SELECT|TEXTAREA)$/.test(t) && !/^(button|submit|reset|image)$/i.test(el.type || '');
          out.names.push({ node: idOf(el), name: nameOf(el), kind: field ? 'field' : t === 'A' || el.getAttribute('role') === 'link' ? 'link' : 'control',
            label: accName(el), placeholder: (el.getAttribute('placeholder') || '').trim() });
        }
      } else if ((t === 'IMG' || el.getAttribute('role') === 'img') && !hidden(el) && out.names.length < CAP) {
        out.names.push({ node: idOf(el), name: nameOf(el), kind: 'image', label: t === 'IMG' ? el.getAttribute('alt') : accName(el), decorative: t === 'IMG' && el.getAttribute('alt') === '' });
      }
      if (out.text.length >= CAP && out.targets.length >= CAP && out.names.length >= CAP) { out.truncated = true; break; }
    }
    out.viewport = { w: window.innerWidth, h: window.innerHeight };
    return out;
  }
  ops.a11y = function () { return a11yScan(); };
  // Which of these custom properties this screen uses: a rule that reads var(--x) and matches an element here, or an
  // inline style that does (Phase C, "where is this token used").
  ops.varUsage = function (m) {
    var names = (m && m.names) || [], used = {}, seen = 0;
    function scan(rules) {
      for (var i = 0; i < rules.length && seen < 20000; i++) {
        var r = rules[i];
        if (r.cssRules && !r.selectorText) { try { scan(r.cssRules); } catch (e) {} continue; }
        if (!r.style || !r.selectorText) continue;
        seen++;
        var text = r.style.cssText;
        if (text.indexOf('var(--') < 0) continue;
        var hits = names.filter(function (n) { return !used[n] && text.indexOf('var(' + n) >= 0; });
        if (!hits.length) continue;
        var present = false;
        try { present = !!document.querySelector(r.selectorText.replace(/::?(before|after|placeholder|selection|marker)\b/g, '')); } catch (e) {}
        if (present) hits.forEach(function (n) { used[n] = 1; });
      }
    }
    for (var s = 0; s < document.styleSheets.length; s++) { try { scan(document.styleSheets[s].cssRules); } catch (e) {} }
    var inline = document.querySelectorAll('[style*="var(--"]');
    for (var k = 0; k < inline.length && k < 2000; k++) {
      var st = inline[k].getAttribute('style');
      names.forEach(function (n) { if (st.indexOf('var(' + n) >= 0) used[n] = 1; });
    }
    return Object.keys(used);
  };

  ops.editTree = function (m) {
    var open = {};
    (m.open || []).forEach(function (n) { open[n] = 1; });
    var onPath = new Set();
    for (var a = selEl && selEl.isConnected ? selEl.parentElement : null; a; a = a.parentElement) onPath.add(a);
    var edited = new Set();
    editsHere().forEach(function (e) { try { document.querySelectorAll(e.selector).forEach(function (x) { edited.add(x); }); } catch (err) {} });
    var count = 0;
    function node(el, depth) {
      var cs = getComputedStyle(el), kind = kindOfEl(el, cs), kids = kind === 'vector' || kind === 'text' ? [] : kidsOf(el), n = noOf(el);
      var out = { id: n, name: layerName(el, kind), kind: kind, kids: kids.length, edited: edited.has(el) || undefined, hidden: cs.display === 'none' || undefined };
      count++;
      // Open: the person opened it, it leads to the selection, it's near the top, or it wraps a single child.
      var isOpen = kids.length && count < 3000 && (open[n] || onPath.has(el) || depth < 2 || (kids.length === 1 && depth < 6));
      if (isOpen && !(m.closed || []).includes(n)) out.children = kids.map(function (k) { return node(k, depth + 1); });
      return out;
    }
    var root = node(document.body, 0);
    return { root: root, sel: selEl && selEl.isConnected ? noOf(selEl) : null };
  };
  ops.editHoverId = function (m) { hovEl = m.node ? elOf(m.node) : null; sendRects(); return !!hovEl; };
  // (m.node, not m.id: id is the RPC's own request number)
  ops.editPickId = function (m) {
    var el = elOf(m.node);
    if (!el) return null;
    setSel(el); hovEl = null; sendRects();
    try { el.scrollIntoView({ block: 'nearest', inline: 'nearest' }); } catch (e) {}
    return snapshot(el);
  };
  // The app changed shape: the Layers panel asks for the tree again (at most a few times a second).
  var treeT = 0;
  function treeDirty() {
    if (!editOn || treeT) return;
    treeT = setTimeout(function () { treeT = 0; post({ event: 'editTree' }); }, 350);
  }

  ops.editMode = function (m) { editOn = !!m.on; if (!editOn) { setSel(null); hovEl = null; } else sendRects(); return true; };
  function inspectAt(m) {
    var el = pickAt(m.x, m.y);
    return m.component && el ? el.closest('[data-fs-component],button,input,select,textarea,a[href],[role="button"]') || el : el;
  }
  ops.editHover = function (m) {
    var el = m.x == null ? null : inspectAt(m);
    hovEl = el && el !== document.documentElement && el !== document.body ? el : null;
    sendRects();
    return hovEl ? { rect: rectPlain(hovEl), label: labelOf(hovEl) } : null;
  };
  ops.editPick = function (m) {
    var el = inspectAt(m);
    if (!el || el === document.documentElement || el === document.body) { setSel(null); sendRects(); return null; }
    if (el.tagName === 'CANVAS') { setSel(null); sendRects(); return { canvas: true }; }
    setSel(el); hovEl = null; sendRects();
    return snapshot(el);
  };
  /** Move the selection: parent, child (the first one, or the one under x,y), next/previous sibling, or n levels up. */
  ops.editNav = function (m) {
    if (selEl && !selEl.isConnected && selPath) { try { selEl = document.querySelector(selPath); } catch (e) {} }
    if (!selEl || !selEl.isConnected) return null;
    var next = null;
    if (m.to === 'parent') next = selEl.parentElement;
    else if (m.to === 'child') next = selEl.firstElementChild;
    else if (m.to === 'next') next = selEl.nextElementSibling;
    else if (m.to === 'prev') next = selEl.previousElementSibling;
    else if (typeof m.up === 'number') { next = selEl; for (var i = 0; i < m.up && next; i++) next = next.parentElement; }
    if (!next || next === document.documentElement || next === document.body) return snapshot(selEl);
    setSel(next); sendRects();
    return snapshot(selEl);
  };
  /** Select by selector (an edit in the list, or the same element again after a reload). */
  ops.editSelect = function (m) {
    var el = null;
    try { el = m.selector ? document.querySelector(m.selector) : null; } catch (e) {}
    if (el && m.reveal) el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    setSel(el); sendRects();
    return el ? snapshot(el) : null;
  };
  // The snapshot carries measured layout and named CSS references. Never include
  // scripts, event handlers, form values typed by a user, or source documents.
  ops.figmaSnapshot = function () {
    var count = 0, warnings = [], live = {};
    function box(r, parent) {
      return { x: r.left - parent.left, y: r.top - parent.top, w: r.width, h: r.height };
    }
    // Record authored sizing intent separately from the rendered rectangle.
    // A computed width alone cannot distinguish a fluid column from a fixed one.
    function geometry(el,cs,s,r) {
      var display=cs.display, grid=display==='grid' || display==='inline-grid';
      var flex=display==='flex' || display==='inline-flex';
      var edges=['Top','Right','Bottom','Left'], px=function(v){return parseFloat(v)||0;};
      var widths=edges.map(function(k){return px(cs['border'+k+'Width']);});
      var padding=edges.map(function(k,i){return px(cs['padding'+k])+widths[i];});
      var corners=['TopLeft','TopRight','BottomRight','BottomLeft'].map(function(k){
        var v=cs['border'+k+'Radius'];
        return Math.min(Math.min(r.width,r.height)/2,px(v)*(v.endsWith('%')?Math.min(r.width,r.height)/100:1));
      });
      var floating=/^(absolute|fixed)$/.test(cs.position);
      var rules=floating?rulesFor(el):[];
      function pin(a,b) {
        var start=declaredOf(rules,a),end=declaredOf(rules,b);
        return end && end!=='auto' ? (start && start!=='auto'?'STRETCH':'MAX'):'MIN';
      }
      var result={grow:+cs.flexGrow,align:cs.alignSelf,floating:floating,
        anchorX:pin('left','right'),anchorY:pin('top','bottom'),
        fluidX:/(%|vw)$/.test(s.declared.width || ''),fluidY:/(%|vh)$/.test(s.declared.height || ''),
        block:!s.declared.width && /^(block|flex|grid|list-item)$/.test(display)};
      if(flex || grid) {
        var row=grid || cs.flexDirection==='row';
        if(cs.direction==='ltr' && (grid || (cs.flexWrap==='nowrap' && (row || cs.flexDirection==='column')))) {
          result.layout={mode:row?'HORIZONTAL':'VERTICAL',grid:grid,padding:padding,
            gap:px(row?cs.columnGap:cs.rowGap),align:cs.alignItems,justify:cs.justifyContent};
        }
      }
      if(widths.some(Boolean)) {
        result.widths=widths;
        result.stroke=cs['border'+edges[widths.findIndex(Boolean)]+'Color'];
      }
      if(corners.some(Boolean))result.corners=corners;
      if(cs.boxShadow!=='none')result.shadow=cs.boxShadow;
      if(cs.backgroundImage.startsWith('linear-gradient('))result.gradient=cs.backgroundImage;
      if(cs.overflowY==='auto' || cs.overflowY==='scroll')result.scrollY=el.scrollHeight>el.clientHeight+1;
      if(cs.overflowX==='auto' || cs.overflowX==='scroll')result.scrollX=el.scrollWidth>el.clientWidth+1;
      return result;
    }
    function visit(el, parent, depth) {
      if (el.matches('script,style,noscript,link,template,iframe,[data-fs-private]')) return;
      var r = el.getBoundingClientRect(), cs = getComputedStyle(el);
      if (!r.width || !r.height || cs.visibility === 'hidden' || +cs.opacity === 0) return;
      if (++count > 3000 || depth > 60) throw new Error('Screen exceeds the Figma layer limit.');
      var s = snapshot(el), name = el.getAttribute('data-fs-component');
      Object.assign(live, s.variables);
      var n = { name: el.getAttribute('data-fs-name') || name || s.target || el.getAttribute('aria-label') || el.classList[0] || el.localName,
        component: name, target: s.target, selector: s.selector, label: s.label, route: s.route, path: s.path,
        spec: el.hasAttribute('data-fs-spec'), disabled: s.disabled,
        variant: el.getAttribute('data-fs-variant'), swapProp: el.getAttribute('data-fs-swap-prop'), visibleProp: el.getAttribute('data-fs-visible-prop'),
        rect: s.rect, box: box(r, parent), tokens: s.tokens, fill: cs.backgroundColor, opacity: +cs.opacity,
        radius: parseFloat(cs.borderTopLeftRadius) || 0, stroke: cs.borderTopColor, weight: parseFloat(cs.borderTopWidth),
        clip: /hidden|clip|scroll|auto/.test(cs.overflow), children: [] };
      n.geometry=geometry(el,cs,s,r);
      if(n.geometry.corners)n.radius=n.geometry.corners[0];
      if (el.localName === 'svg') {
        var clone = el.cloneNode(true);
        clone.querySelectorAll('script,foreignObject,image,use').forEach(function (child) { child.remove(); });
        [clone].concat(Array.from(clone.querySelectorAll('*'))).forEach(function (node) {
          Array.from(node.attributes).forEach(function (attr) {
            if (/^on|href$/i.test(attr.name) || /url\(\s*[^#]/i.test(attr.value)) node.removeAttribute(attr.name);
            // Figma reads no CSS variables and paints them black, so write the value in.
            else if (/var\(/.test(attr.value)) node.setAttribute(attr.name, attr.value.replace(/var\(\s*(--[\w-]+)\s*(?:,\s*([^()]*(?:\([^()]*\))?[^()]*))?\)/g, function (_, name, fallback) {
              return cs.getPropertyValue(name).trim() || fallback || '';
            }));
          });
        });
        n.svg = clone.outerHTML.replace(/currentColor/gi, cs.color);
        return n;
      }
      if (el.localName === 'img' || el.localName === 'canvas') {
        try {
          var canvas = document.createElement('canvas');
          canvas.width = Math.min(1600, Math.ceil(r.width * 2));
          canvas.height = Math.min(1600, Math.ceil(r.height * 2));
          canvas.getContext('2d').drawImage(el, 0, 0, canvas.width, canvas.height);
          n.png = canvas.toDataURL().split(',')[1];
        } catch (_) { warnings.push('Image unavailable on ' + n.name); }
      }
      function addText(text, bounds) {
        if (!text || !bounds.width) return;
        n.children.push({ name: text.slice(0, 48), text: text, box: box(bounds, r), fill: cs.color,
          size: parseFloat(cs.fontSize), bold: +cs.fontWeight, line: parseFloat(cs.lineHeight) || bounds.height,
          family:cs.fontFamily, italic:cs.fontStyle==='italic', spacing:parseFloat(cs.letterSpacing)||0,
          align:cs.textAlign, transform:cs.textTransform, decoration:cs.textDecorationLine,
          tokens: s.tokens, editable: s.text != null, textProp: el.getAttribute('data-fs-text-prop') });
      }
      if (el.localName === 'input' && el.type !== 'password') {
        var inset = parseFloat(cs.paddingLeft) || 0;
        addText(el.defaultValue || el.placeholder, { left: r.left + inset, top: r.top + (r.height - parseFloat(cs.fontSize)) / 2, width: r.width - 2 * inset, height: parseFloat(cs.fontSize) });
      }
      for (var child of el.childNodes) {
        if (child.nodeType === 1) {
          var layer = visit(child, r, depth + 1);
          if (layer) n.children.push(layer);
        } else if (child.nodeType === 3 && child.textContent.trim() && el.localName !== 'textarea') {
          var range = document.createRange();
          var content=child.textContent, trimmed=content.trim();
          var start=content.indexOf(trimmed);
          range.setStart(child,start);
          range.setEnd(child,start+trimmed.length);
          var bounds=range.getBoundingClientRect();
          addText(trimmed.replace(/\s+/g, ' '), bounds);
          // An inline element owns the next run. Keep the measured word space
          // clear even when Figma substitutes a wider typeface.
          if(bounds.width && child.nextSibling && child.nextSibling.nodeType===1 &&
            cs.direction==='ltr' && getComputedStyle(child.nextSibling).display==='inline' &&
            range.getClientRects().length===1) n.children[n.children.length-1].inlineEnd=true;
        }
      }
      return n;
    }
    var tree = visit(document.body, { left: 0, top: 0 }, 0);
    if (!tree) throw new Error('No rendered body found.');
    return { tree: tree, live: live, warnings: warnings, width: innerWidth, height: innerHeight, background: getComputedStyle(document.documentElement).backgroundColor };
  };

  ops.editSnap = function () {
    if (selEl && !selEl.isConnected && selPath) { try { selEl = document.querySelector(selPath); } catch (e) {} }
    return selEl && selEl.isConnected ? snapshot(selEl) : null;
  };
  ops.editClear = function () { setSel(null); hovEl = null; sendRects(); return true; };
  ops.editTokens = function () { return collectTokens(selEl && selEl.isConnected ? selEl : null); };
  ops.editSet = function (m) {
    edits = Array.isArray(m.edits) ? m.edits : [];
    applyEdits();
    // An app that has no glass yet can still show a change that adds it.
    if (!window.FlowstageGlass && !glassAsked && /^https?:/.test(m.glass || '') && edits.some(function (e) { return e.props && e.props['--glass']; })) {
      glassAsked = true;
      var s = document.createElement('script');
      s.src = m.glass;
      document.head.appendChild(s);
    }
    return { applied: applied };
  };
  var glassAsked = false;
  /** The wheel over a screen in edit mode scrolls the app underneath. */
  ops.editWheel = function (m) {
    var el = document.elementFromPoint(m.x, m.y);
    var s = el ? scroller(el) : document.scrollingElement;
    if (s) s.scrollBy({ left: m.dx || 0, top: m.dy || 0, behavior: 'auto' });
    return true;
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
    hostTyping = !!m.hostTyping;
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
    cssVars: cssVars,
    /** Raw accessibility facts for `flowstage a11y` (contrast, tap targets, names); host/a11y-core.js judges them. */
    a11yScan: a11yScan,
    version: VERSION,
    /** The named components that drew this screen, for `flowstage components` and the where-used map. */
    componentTree: componentTree,
    /** True when running inside Flowstage. */
    active: inFrame,
    get env() { return env; },
    get variant() { return Number.isInteger(env.variant) ? env.variant : null; },
    get tweaks() { return env.tweaks || {}; },
    get instant() { return !!env.instant; },
    /** A step can say {"cmd": name}. fn(args, {instant}) may be async. */
    command: function (name, fn) { commands[name] = fn; announce(); return function () { if (commands[name] === fn) delete commands[name]; }; },
    /** Name a thing on screen: an element, a () => element|{x,y,w,h}, for canvas UIs. */
    target: function (name, elOrFn) { targets[name] = elOrFn; return this; },
    /** Called when the variant changes: fn(numberOrNull). */
    onVariant: function (fn) { variantHandlers.push(fn); return off(variantHandlers, fn); },
    /** Called when a tweak changes: fn(key, value, allTweaks). */
    onTweak: function (fn) { tweakHandlers.push(fn); return off(tweakHandlers, fn); },
    /** Called when device, theme, variant or tweaks change: fn(env). */
    onEnv: function (fn) { envHandlers.push(fn); return off(envHandlers, fn); },
    /** How to put the app back at its start without a reload (makes flow jumps instant). */
    onReset: function (fn) { resetHandlers.push(fn); announce(); return off(resetHandlers, fn); },
    /** Tell the host what the app is showing (appears under the device). */
    state: function (label) { post({ event: 'state', label: String(label) }); },
    /** The app has drawn its first real frame (canvas renderers: call it after the first frame with content). */
    painted: function (options) { post({ event: 'painted', settled: !!(options && options.settled) }); },
    /** Status bar ink: 'light' (white, over a dark header), 'dark' (black), or null to follow the theme. */
    statusBar: function (tone) { post({ event: 'statusbar', tone: tone === 'light' || tone === 'dark' ? tone : null }); },
    /** Ask the host to move the flow on: {event:'advance'}; used by apps that finish async work. */
    emit: function (name, data) { post({ event: 'app', name: name, data: data }); },
  };
})();
