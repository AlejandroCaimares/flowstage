/*
 * Glass for any web app, in every browser. Load this file, then give an element a glass value in CSS:
 *   .card { --glass: glass(light 315deg 60%, refraction 80, depth 30, dispersion 20, frost 12, splay 0); }
 * The element's own background is its tint, and its border-radius shapes the bend.
 * Chromium bends what is behind the element directly. Safari and Firefox can't, so there the element
 * holds a hidden, bent copy of the page behind it, which follows changes, scrolling and resizing.
 */
(function () {
  if (window.FlowstageGlass) return;
  var manual = document.currentScript && document.currentScript.hasAttribute('data-manual'); // Drawn only when asked.
  var NS = 'http://www.w3.org/2000/svg', direct = /Chrom(e|ium)\//.test(navigator.userAgent);
  var LIMIT = 20000; // Copied elements per pass. Past it, the rest of the glass only blurs.
  var maps = new Map(), panes = new Map(), defs = null, queued = 0, last = 0, sheet = null;
  // Glass belongs to one element. Without this its children would inherit it.
  ['--glass', '--fs-blur'].forEach(function (name) { try { CSS.registerProperty({ name: name, syntax: '*', inherits: false }); } catch (e) {} });

  function parse(text) {
    var m = /^\s*glass\(([\s\S]*)\)\s*$/i.exec(text || '');
    if (!m) return null;
    var g = { angle: 0, light: 0, refraction: 0, depth: 0, dispersion: 0, frost: 0, splay: 0 };
    m[1].split(',').forEach(function (part) {
      var w = part.trim().toLowerCase().split(/\s+/);
      if (w[0] === 'light') w.slice(1).forEach(function (x) { g[/deg$/.test(x) ? 'angle' : 'light'] = parseFloat(x) || 0; });
      else if (w[0] in g) g[w[0]] = parseFloat(w[1]) || 0;
    });
    return g;
  }

  /** How far each point looks toward the middle, as colors: red is sideways, green is up and down. */
  function bendMap(w, h, radius, g) {
    var key = [w, h, radius, g.depth, g.splay].join();
    if (maps.has(key)) return maps.get(key);
    var r = Math.min(radius, w / 2, h / 2), depth = Math.min(g.depth, w / 2, h / 2), k = Math.min(1, 320 / Math.max(w, h));
    var c = document.createElement('canvas'), W = c.width = Math.max(1, Math.round(w * k)), H = c.height = Math.max(1, Math.round(h * k));
    var ink = c.getContext('2d', { willReadFrequently: true }), data = ink.createImageData(W, H), soft = Math.min(1, g.splay / 100);
    for (var j = 0, at = 0; j < H; j++) for (var i = 0; i < W; i++, at += 4) {
      var x = (i + .5) / W * w - w / 2, y = (j + .5) / H * h - h / 2, qx = Math.abs(x) - w / 2 + r, qy = Math.abs(y) - h / 2 + r;
      var round = qx > 0 && qy > 0, far = round ? Math.hypot(qx, qy) : Math.max(qx, qy);
      var nx = (round ? qx / far : qx >= qy ? 1 : 0) * Math.sign(x), ny = (round ? qy / far : qx >= qy ? 0 : 1) * Math.sign(y);
      var t = Math.min(1, Math.max(0, 1 - (r - far) / depth)), much = (1 - Math.sqrt(1 - t * t)) * (1 - soft) + t * soft;
      data.data[at] = 127.5 - 127.5 * nx * much; data.data[at + 1] = 127.5 - 127.5 * ny * much; data.data[at + 2] = 128; data.data[at + 3] = 255;
    }
    ink.putImageData(data, 0, 0);
    if (maps.size > 200) maps.clear();
    maps.set(key, c);
    return c;
  }

  function make(name, values, into) {
    var e = document.createElementNS(NS, name);
    for (var a in values) e.setAttribute(a, values[a]);
    into.appendChild(e);
    return e;
  }
  /** Bend, one color at a time when they split. */
  function bend(filter, g, w, h) {
    var reach = 2 * Math.min(g.depth, w / 2, h / 2) * g.refraction / 100, split = g.dispersion / 100 * .2;
    var move = function (scale, result) { make('feDisplacementMap', { in: 'SourceGraphic', in2: 'map', scale: scale, xChannelSelector: 'R', yChannelSelector: 'G', result: result }, filter); };
    if (split < .01) return move(reach, 'out');
    [[1 - split, '1 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 1 0'], [1, '0 0 0 0 0 0 1 0 0 0 0 0 0 0 0 0 0 0 1 0'], [1 + split, '0 0 0 0 0 0 0 0 0 0 0 0 1 0 0 0 0 0 1 0']].forEach(function (c, i) {
      move(reach * c[0], 'm' + i);
      make('feColorMatrix', { in: 'm' + i, values: c[1], result: 'c' + i }, filter);
    });
    make('feBlend', { in: 'c0', in2: 'c1', mode: 'screen', result: 'c01' }, filter);
    make('feBlend', { in: 'c01', in2: 'c2', mode: 'screen' }, filter);
  }

  function shared() {
    if (!defs || !defs.isConnected) {
      defs = document.createElementNS(NS, 'svg');
      defs.setAttribute('aria-hidden', 'true');
      defs.setAttribute('data-fs-glass', '');
      defs.style.cssText = 'position:absolute;width:0;height:0;pointer-events:none';
      (document.body || document.documentElement).appendChild(defs);
    }
    return defs;
  }

  function part(css) {
    var e = document.createElement('div');
    e.setAttribute('data-fs-glass', '');
    e.setAttribute('aria-hidden', 'true');
    e.style.cssText = 'position:absolute;pointer-events:none;border-radius:inherit;' + css;
    return e;
  }

  /** The page's own rules, for the copy: it lives apart from the page, so scripts and tests never find it. */
  function rules() {
    if (sheet) return sheet;
    var text = [], links = [];
    var read = function (s) {
      try {
        Array.prototype.forEach.call(s.cssRules, function (r) { if (r.styleSheet) read(r.styleSheet); else text.push(r.cssText); });
      } catch (e) { if (s.href) links.push(s.href); }
    };
    Array.prototype.forEach.call(document.styleSheets, read);
    Array.prototype.forEach.call(document.adoptedStyleSheets || [], read);
    return sheet = { text: text.join('\n'), links: links };
  }

  /** What is painted before `el`, near it. Later elements keep their place but are not shown. */
  function behind(el, near, rects) {
    var count = 0, passed = false, cover = null;
    var box = function (o) { if (!rects.has(o)) rects.set(o, o.getBoundingClientRect()); return rects.get(o); };
    // An empty box of the same size keeps the others in place.
    var hide = function (o) {
      var s = getComputedStyle(o), b = box(o);
      if (s.position === 'absolute' || s.position === 'fixed' || s.display === 'none' || !(b.width || b.height)) return null;
      count++;
      var c = document.createElement('div');
      c.style.cssText = 'visibility:hidden;box-sizing:border-box;flex:none;width:' + (o.offsetWidth || b.width) + 'px;height:' + (o.offsetHeight || b.height) + 'px;display:' + (/^inline/.test(s.display) ? 'inline-block' : 'block');
      ['margin', 'align-self', 'justify-self', 'order', 'float', 'grid-area', 'vertical-align'].forEach(function (p) { c.style.setProperty(p, s.getPropertyValue(p)); });
      return c;
    };
    var far = function (o) { var b = box(o); return b.right < near.left || b.left > near.right || b.bottom < near.top || b.top > near.bottom; };
    // Glass under this one: its own copy is part of what this one shows.
    var pane = function (o) {
      var c = o.cloneNode(false);
      if (!o.shadowRoot) return o.namespaceURI === NS ? null : c;
      Array.prototype.forEach.call(o.shadowRoot.children, function (e) { if (!/^(STYLE|LINK)$/.test(e.tagName)) c.appendChild(e.cloneNode(true)); });
      var from = o.shadowRoot.querySelectorAll('canvas');
      Array.prototype.forEach.call(c.querySelectorAll('canvas'), function (e, i) { try { e.getContext('2d', { willReadFrequently: true }).drawImage(from[i], 0, 0); } catch (x) {} });
      // Glass inside that copy which is nowhere near this one is left out.
      var inner = c.querySelectorAll('[data-fs-glass]');
      Array.prototype.forEach.call(o.shadowRoot.querySelectorAll('[data-fs-glass]'), function (e, i) { if (inner[i] && far(e)) inner[i].remove(); });
      // Safari stops painting when blurs sit many deep. Glass under glass shows; glass under that is not missed.
      c.querySelectorAll('[data-fs-glass] [data-fs-glass]').forEach(function (e) { e.remove(); });
      count += c.querySelectorAll('*').length;
      return c;
    };
    // Glass that covers all of this area already shows what is under it, so nothing before it is needed.
    panes.forEach(function (p, o) {
      if (!p.pane || !p.pane.isConnected || o === el || o.contains(el) || !(o.compareDocumentPosition(el) & 4)) return;
      if (cover && !(cover.compareDocumentPosition(o) & 4)) return;
      var b = box(o), s = getComputedStyle(o);
      if (b.left > Math.max(0, near.left) || b.top > Math.max(0, near.top) || b.right < Math.min(innerWidth, near.right) || b.bottom < Math.min(innerHeight, near.bottom)) return;
      if ((s.maskImage || s.webkitMaskImage || 'none') !== 'none' || s.clipPath !== 'none' || s.mixBlendMode !== 'normal') return;
      for (var a = o; a && !a.contains(el); a = a.parentElement) if (getComputedStyle(a).opacity !== '1' || getComputedStyle(a).visibility !== 'visible') return;
      cover = o;
    });
    var under = function (o) { return cover && !cover.contains(o) && !o.contains(cover) && !!(o.compareDocumentPosition(cover) & 4); };
    var copy = function (o) {
      if (o.nodeType === 3) return passed ? null : o.cloneNode();
      if (o.nodeType !== 1 || /^(SCRIPT|STYLE|LINK|HEAD|TEMPLATE|NOSCRIPT|IFRAME)$/.test(o.tagName)) return null;
      if (o.hasAttribute('data-fs-glass')) return passed || under(o) || (o.parentElement !== document.body && far(o.parentElement)) ? null : pane(o);
      if (o === el) { passed = true; return hide(o); }
      if (passed) return hide(o);
      if (under(o)) return hide(o);
      if (far(o) && !o.contains(el) && (!o.querySelector(':scope > :not([data-fs-glass])') || getComputedStyle(o).overflowX !== 'visible')) return hide(o);
      count++;
      var c = o.cloneNode(o.namespaceURI === NS);
      if (o.namespaceURI === NS) return c;
      if (o.tagName === 'CANVAS') { try { c.getContext('2d', { willReadFrequently: true }).drawImage(o, 0, 0); } catch (e) {} }
      if (o.tagName === 'INPUT' || o.tagName === 'TEXTAREA') c.value = o.value;
      for (var n = o.firstChild; n; n = n.nextSibling) { var k = copy(n); if (k) c.appendChild(k); }
      if (o.scrollTop || o.scrollLeft) (copy.scrolled = copy.scrolled || []).push([c, o.scrollLeft, o.scrollTop]);
      return c;
    };
    var html = document.documentElement.cloneNode(false), body = copy(document.body);
    html.appendChild(body);
    return { html: html, count: count, scrolled: copy.scrolled || [] };
  }

  function live(el, value) {
    if (el.style.backdropFilter === value) return;
    el.style.webkitBackdropFilter = value;
    el.style.backdropFilter = value;
  }

  /** A plain background blur from Figma. Safari can't blend above a live one, so it is drawn the way glass is. */
  function plain(v) {
    var blur = parseFloat(v);
    return blur > 0 ? { angle: 0, light: 0, refraction: 0, depth: 0, dispersion: 0, frost: blur * 2, splay: 0 } : null;
  }

  function draw(el, pass) {
    var style = getComputedStyle(el), g = parse(style.getPropertyValue('--glass')) || plain(style.getPropertyValue('--fs-blur')), was = panes.get(el);
    if (!g) return clear(el);
    var w = el.clientWidth, h = el.clientHeight, view = el.getBoundingClientRect();
    if (!w || !h) return;
    var radius = /%$/.test(style.borderTopLeftRadius) ? Math.max(w, h) : parseFloat(style.borderTopLeftRadius) || 0;
    var bends = g.depth >= 2 && g.refraction > 0, key = JSON.stringify([g, w, h, radius]);
    if (!was) {
      was = { css: [el.style.backdropFilter, el.style.webkitBackdropFilter, el.style.position, el.style.isolation] };
      panes.set(el, was);
      if (style.position === 'static') el.style.position = 'relative';
    }
    var blur = g.frost ? 'blur(' + g.frost / 2 + 'px)' : '';
    if (was.key !== key) {
      was.key = key;
      if (was.filter) was.filter.remove();
      if (was.rim) was.rim.remove();
      was.filter = was.rim = null;
      var filter = null, id = 'fs-glass-' + (draw.n = (draw.n || 0) + 1);
      if (bends || !direct) {
        filter = was.filter = direct
          ? make('filter', { id: id, x: 0, y: 0, width: w, height: h, filterUnits: 'userSpaceOnUse', primitiveUnits: 'userSpaceOnUse', 'color-interpolation-filters': 'sRGB' }, shared())
          // Safari measures a fixed area from the page's corner and ignores pictures in filters.
          // So the area is relative, and the map is drawn below the copy and moved over it here.
          : make('filter', { id: id, x: 0, y: 0, width: 1, height: 1, 'color-interpolation-filters': 'sRGB' }, document.createElementNS(NS, 'svg'));
        if (direct) make('feImage', { href: bendMap(w, h, radius, g).toDataURL(), x: 0, y: 0, width: w, height: h, preserveAspectRatio: 'none', result: 'map' }, filter);
        else make('feOffset', { in: 'SourceGraphic', dx: 0, dy: -h, result: 'map' }, filter);
        if (bends) bend(filter, g, w, h);
      }
      if (direct) live(el, [bends ? 'url(#' + id + ')' : '', blur].filter(Boolean).join(' '));
      if (g.light) {
        var a = g.light / 100, glow = function (x) { return 'rgb(255 255 255 / ' + x * a + ')'; };
        was.rim = part('inset:0;padding:1px;background:linear-gradient(' + g.angle + 'deg,' + glow(.55) + ',' + glow(.12) + ' 35%,' + glow(.08) + ' 65%,' + glow(.8) + ');-webkit-mask:linear-gradient(#000 0 0) content-box exclude,linear-gradient(#000 0 0);mask:linear-gradient(#000 0 0) content-box exclude,linear-gradient(#000 0 0)');
        el.appendChild(was.rim);
      }
    }
    if (was.rim && was.rim.parentNode !== el) el.appendChild(was.rim);
    if (direct || !(bends || g.frost)) return;

    // Only what can be seen is worth copying.
    if (view.bottom < -200 || view.top > innerHeight + 200 || view.right < -200 || view.left > innerWidth + 200) return;
    // The bend itself looks no further than the element; only the blur does.
    var room = Math.ceil(g.frost * 1.5) + 2, scale = view.width / el.offsetWidth || 1;
    var copy = pass.left > 0 && behind(el, { left: view.left - room, top: view.top - room, right: view.right + room, bottom: view.bottom + room }, pass.rects);
    if (!copy) { if (was.pane) was.pane.remove(); was.pane = null; return live(el, blur); }
    pass.left -= copy.count;
    if (!was.pane) {
      was.pane = part('inset:0;overflow:hidden;z-index:-1');
      was.root = was.pane.attachShadow({ mode: 'open' });
    }
    el.style.isolation = 'isolate';
    // The copy is already blurred. A live blur as well, even for a moment, keeps Safari from blending what lies above.
    live(el, 'none');
    var css = rules(), page = document.documentElement.getBoundingClientRect(), svg = document.createElementNS(NS, 'svg');
    svg.style.cssText = 'position:absolute;width:0;height:0';
    svg.appendChild(was.filter);
    var own = document.createElement('style'), lens = document.createElement('div'), frame = document.createElement('div'), soft = document.createElement('div'), map = document.createElement('canvas'), tint = document.createElement('div');
    // Safari skips the bend when anything in the copy has a drawing surface of its own.
    own.textContent = css.text + '\nhtml *{-webkit-backdrop-filter:none!important;backdrop-filter:none!important;will-change:auto!important;animation:none!important;transition:none!important}';
    lens.style.cssText = 'position:absolute;left:0;top:0;width:' + w + 'px;height:' + 2 * h + 'px;filter:' + (bends ? 'url(#' + was.filter.id + ')' : 'none');
    frame.style.cssText = 'position:absolute;left:0;top:0;width:' + w + 'px;height:' + h + 'px;overflow:hidden';
    // Blurring the whole page for a small panel is slow, and Safari gives up on several of those. Cut first, then blur.
    soft.style.cssText = 'position:absolute;overflow:hidden;left:' + -room + 'px;top:' + -room + 'px;width:' + (w + 2 * room) + 'px;height:' + (h + 2 * room) + 'px;filter:' + (blur || 'none');
    // A canvas is ready at once. The filter would not redraw for a picture that loads later.
    var drawn = bendMap(w, h, radius, g);
    map.width = drawn.width; map.height = drawn.height;
    map.getContext('2d', { willReadFrequently: true }).drawImage(drawn, 0, 0);
    map.style.cssText = 'position:absolute;display:block;max-width:none;margin:0;left:0;top:' + h + 'px;width:' + w + 'px;height:' + h + 'px';
    tint.style.cssText = 'position:absolute;inset:0;background:inherit';
    was.pane.style.background = 'inherit';
    var bodyStyle = getComputedStyle(document.body), html = copy.html, body = html.firstChild;
    html.style.cssText += ';position:absolute;display:block;margin:0;overflow:visible;left:' + ((page.left - view.left) / scale - el.clientLeft + room) + 'px;top:' + ((page.top - view.top) / scale - el.clientTop + room) + 'px;width:' + document.documentElement.offsetWidth + 'px;min-height:' + Math.max(innerHeight, document.documentElement.offsetHeight) + 'px';
    // The page's text settings, not the ones this element would pass on.
    ['font-family', 'font-size', 'font-weight', 'font-style', 'line-height', 'letter-spacing', 'text-align', 'text-transform', 'white-space', 'color', 'direction', 'word-spacing', 'visibility'].forEach(function (p) { body.style.setProperty(p, bodyStyle.getPropertyValue(p)); });
    // A page's background belongs to the window. Its copy needs it spelled out, on white where there is none.
    var ground = getComputedStyle(document.documentElement);
    if (ground.backgroundColor === 'rgba(0, 0, 0, 0)' && ground.backgroundImage === 'none') { html.style.background = bodyStyle.background; body.style.background = 'none'; }
    // Only the page itself is white. Past its edge there is nothing, or the blur would pull white in.
    if (/^(transparent|rgba\(0, 0, 0, 0\))$/.test(html.style.backgroundColor || ground.backgroundColor)) html.style.backgroundColor = '#fff';
    soft.appendChild(html);
    frame.appendChild(soft);
    lens.append(frame, map);
    was.root.replaceChildren(own, svg, lens, tint);
    css.links.forEach(function (href) { var l = document.createElement('link'); l.rel = 'stylesheet'; l.href = href; was.root.prepend(l); });
    if (was.pane.parentNode !== el) el.insertBefore(was.pane, el.firstChild);
    copy.scrolled.forEach(function (s) { s[0].scrollLeft = s[1]; s[0].scrollTop = s[2]; });
  }

  function clear(el) {
    var was = panes.get(el);
    if (!was) return;
    panes.delete(el);
    [was.pane, was.rim, was.filter].forEach(function (e) { if (e) e.remove(); });
    el.style.backdropFilter = was.css[0]; el.style.webkitBackdropFilter = was.css[1]; el.style.position = was.css[2]; el.style.isolation = was.css[3];
  }

  /** Every element whose style, or a rule it matches, sets a glass value. */
  function found() {
    var picks = ['[style*="--glass"]', '[style*="--fs-blur"]'];
    var walk = function (list) {
      Array.prototype.forEach.call(list, function (r) {
        if (r.selectorText && r.style && r.style.getPropertyValue('--glass')) picks.push(r.selectorText);
        if (r.cssRules && r.cssRules.length) walk(r.cssRules);
      });
    };
    Array.prototype.forEach.call(document.styleSheets, function (s) { try { walk(s.cssRules); } catch (e) {} });
    // In page order, so glass that lies under other glass is drawn first.
    picks = picks.filter(function (p) { try { document.querySelector(p); return true; } catch (e) { return false; } });
    return new Set(document.querySelectorAll(picks.join(',')));
  }

  function refresh() {
    queued = 0;
    if (!document.body) return;
    sheet = null;
    var all = found(), pass = { left: LIMIT, rects: new Map() };
    panes.forEach(function (_, el) { if (!all.has(el) || !el.isConnected) clear(el); });
    all.forEach(function (el) { draw(el, pass); });
    if (watcher) watcher.takeRecords(); // Its own changes.
    last = performance.now();
  }
  function soon() {
    // Quick for one change, a few times a second while things move.
    if (!queued) queued = setTimeout(function () { requestAnimationFrame(refresh); }, Math.max(0, direct ? 0 : 120 - (performance.now() - last)));
  }
  var watcher = null;
  function start() {
    watcher = new MutationObserver(soon);
    watcher.observe(document.documentElement, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['style', 'class', 'src', 'data-fs-theme', 'hidden'] });
    addEventListener('resize', soon);
    addEventListener('hashchange', soon);
    addEventListener('load', soon, true); // Pictures and stylesheets.
    if (!direct) addEventListener('scroll', soon, true);
    refresh();
  }
  window.FlowstageGlass = { refresh: refresh, parse: parse };
  if (manual) return;
  if (document.readyState === 'loading') addEventListener('DOMContentLoaded', start); else start();
})();
