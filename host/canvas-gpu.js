// Draws the pictures of cards too small to read, or off screen, on one WebGL canvas. As page elements, thousands of
// cards cost the browser tens of milliseconds a frame to sort into layers; as rectangles they cost almost nothing.
// The cards stay on the page as empty boxes (.cv-far), so clicks, drags, outlines and pins work the same.
import { createAtlas, pictureScale, storedSize, TEXTURE, MAX_TEXTURES } from './canvas-gpu-core.js';

const FLOATS = 11; // per card: place 4, picture 4, texture, corner radius, opacity
const DECODING = 12; // pictures decoded at once
const UPLOAD_MS = 4; // of a frame

const VERTEX = `#version 300 es
layout(location=0) in vec4 box; layout(location=1) in vec4 cut; layout(location=2) in vec3 look;
uniform vec3 view; uniform vec2 screen; uniform float dpr;
out vec2 uv; out vec2 at; flat out vec2 halfSize; flat out vec3 kind;
void main() {
  vec2 corner = vec2(gl_VertexID & 1, gl_VertexID >> 1);
  vec2 size = box.zw * view.z * dpr;
  vec2 px = (box.xy * view.z + view.xy) * dpr + corner * size;
  uv = mix(cut.xy, cut.zw, corner);
  halfSize = size / 2.; at = corner * size - halfSize;
  kind = vec3(look.x, look.y * view.z * dpr, look.z);
  gl_Position = vec4(px / screen * vec2(2, -2) + vec2(-1, 1), 0, 1);
}`;
// Averaging at the edge of a picture mixes in the empty px around it; dividing by the opacity takes them out again.
const FRAGMENT = `#version 300 es
precision highp float;
in vec2 uv; in vec2 at; flat in vec2 halfSize; flat in vec3 kind;
uniform sampler2D pictures[${MAX_TEXTURES}];
out vec4 color;
void main() {
  vec2 dx = dFdx(uv), dy = dFdy(uv);
  int n = int(kind.x + .5);
  vec4 c = vec4(0);
  ${Array.from({ length: MAX_TEXTURES }, (_, i) => `${i ? 'else ' : ''}if (n == ${i}) c = textureGrad(pictures[${i}], uv, dx, dy);`).join('\n  ')}
  float r = min(kind.y, min(halfSize.x, halfSize.y));
  vec2 q = abs(at) - halfSize + r;
  float outside = length(max(q, 0.)) + min(max(q.x, q.y), 0.) - r;
  float cover = r > .5 ? clamp(.5 - outside, 0., 1.) : 1.;
  color = vec4(c.rgb / max(c.a, .004), 1) * cover * kind.z;
}`;

/** Null where the browser has no WebGL 2. onChange: pictures arrived or were lost, so cards may switch. */
export function canvasGpu(host, { onChange }) {
  const canvas = document.createElement('canvas');
  canvas.className = 'cv-gpu';
  canvas.setAttribute('aria-hidden', 'true');
  const gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false });
  if (!gl) return null;

  const atlas = createAtlas();
  const wanted = new Map(); // card -> { src, w, h }: what it should show
  const stored = new Map(); // card -> { src, texture, x, y, w, h }: what is in memory
  let textures = [], stale = new Set(), queue = [], decoding = 0, decoded = [], uploadFrame = 0;
  let program, uniforms, buffer, empty, count = 0, boxes = [], placed = new Float32Array(0);
  let view = { z: 1, tx: 0, ty: 0 }, width = 0, height = 0, dpr = 1, lost = false, closed = false, scale = 1, repacked = false;

  function setup() {
    const shader = (type, source) => {
      const s = gl.createShader(type);
      gl.shaderSource(s, source); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error(gl.getShaderInfoLog(s));
      return s;
    };
    program = gl.createProgram();
    gl.attachShader(program, shader(gl.VERTEX_SHADER, VERTEX));
    gl.attachShader(program, shader(gl.FRAGMENT_SHADER, FRAGMENT));
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS) && !gl.isContextLost()) throw new Error(gl.getProgramInfoLog(program));
    gl.useProgram(program);
    uniforms = Object.fromEntries(['view', 'screen', 'dpr', 'pictures'].map((name) => [name, gl.getUniformLocation(program, name)]));
    gl.uniform1iv(uniforms.pictures, Array.from({ length: MAX_TEXTURES }, (_, i) => i));
    buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    for (const [i, size, offset] of [[0, 4, 0], [1, 4, 4], [2, 3, 8]]) {
      gl.enableVertexAttribArray(i);
      gl.vertexAttribPointer(i, size, gl.FLOAT, false, FLOATS * 4, offset * 4);
      gl.vertexAttribDivisor(i, 1);
    }
    // Every sampler needs something bound, used or not.
    const nothing = gl.createTexture();
    for (let i = 0; i < MAX_TEXTURES; i++) { gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, nothing); }
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    empty = nothing;
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  }

  function texture(i) {
    if (!textures[i]) {
      textures[i] = gl.createTexture();
      gl.activeTexture(gl.TEXTURE0 + i);
      gl.bindTexture(gl.TEXTURE_2D, textures[i]);
      gl.texStorage2D(gl.TEXTURE_2D, 4, gl.RGBA8, TEXTURE, TEXTURE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    }
    gl.activeTexture(gl.TEXTURE0 + i);
  }

  // ---------- pictures into memory ----------
  function pump() {
    while (!closed && !lost && decoding < DECODING && queue.length) {
      const card = queue.shift(), want = wanted.get(card);
      if (!want || stored.get(card)?.src === want.src) continue;
      decoding++;
      const size = storedSize(want, scale);
      const shrink = size.w !== want.w || size.h !== want.h;
      fetch(want.src).then((r) => r.blob())
        .then((blob) => createImageBitmap(blob, shrink ? { resizeWidth: size.w, resizeHeight: size.h, resizeQuality: 'medium' } : {}))
        .then((bitmap) => {
          decoded.push({ card, src: want.src, bitmap });
          uploadFrame ||= requestAnimationFrame(upload);
        }).catch(() => {}) // the card keeps its own picture
        .finally(() => { decoding--; pump(); });
    }
  }

  function upload() {
    uploadFrame = 0;
    const until = performance.now() + UPLOAD_MS;
    let changed = false;
    while (decoded.length && performance.now() < until) {
      const { card, src, bitmap } = decoded.shift();
      if (!lost && wanted.get(card)?.src === src) changed = store(card, src, bitmap) || changed;
      bitmap.close();
    }
    for (const i of stale) { texture(i); gl.generateMipmap(gl.TEXTURE_2D); }
    stale.clear();
    if (decoded.length) uploadFrame = requestAnimationFrame(upload);
    if (changed) { arrange(); onChange(); }
  }

  function store(card, src, bitmap) {
    const { width: w, height: h } = bitmap, had = stored.get(card);
    // A new picture of the same size takes the old one's place.
    const at = had && had.w === w && had.h === h ? had : atlas.place(w, h);
    if (!at) { repack(); return false; }
    texture(at.texture);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, at.x, at.y, gl.RGBA, gl.UNSIGNED_BYTE, bitmap);
    stale.add(at.texture);
    stored.set(card, { src, texture: at.texture, x: at.x, y: at.y, w, h });
    return true;
  }

  /** Out of room (pages visited before, pictures replaced): start over with this page's cards. Once per set of cards. */
  function repack() {
    if (repacked) return;
    repacked = true;
    forget();
    const here = new Set(boxes.map(({ card }) => card));
    for (const card of wanted.keys()) if (!here.has(card)) wanted.delete(card);
    queue = [...wanted.keys()];
    onChange();
  }
  function forget() {
    for (const [i, t] of textures.entries()) { gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, empty); gl.deleteTexture(t); }
    textures = []; stale.clear(); stored.clear(); atlas.clear();
    arrange();
  }

  // ---------- drawing ----------
  function arrange() {
    if (placed.length < boxes.length * FLOATS) placed = new Float32Array(boxes.length * FLOATS);
    count = 0;
    for (const b of boxes) {
      const s = stored.get(b.card);
      if (!s || !b.opacity) continue;
      placed.set([b.x, b.y, b.w, b.h, s.x / TEXTURE, s.y / TEXTURE, (s.x + s.w) / TEXTURE, (s.y + s.h) / TEXTURE, s.texture, b.radius, b.opacity], count++ * FLOATS);
    }
    if (!lost) gl.bufferData(gl.ARRAY_BUFFER, placed.subarray(0, count * FLOATS), gl.DYNAMIC_DRAW);
    draw();
  }

  function draw() {
    if (lost || closed || !width || !height) return;
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    if (!count) return;
    gl.uniform3f(uniforms.view, view.tx, view.ty, view.z);
    gl.uniform2f(uniforms.screen, canvas.width, canvas.height);
    gl.uniform1f(uniforms.dpr, dpr);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, count);
  }

  /** The canvas sits on the board, between sections and cards, and undoes the board's own move and zoom. */
  function look(next) {
    view = next;
    canvas.style.transform = `scale(${1 / view.z}) translate(${-view.tx}px, ${-view.ty}px)`;
    draw();
  }

  function resize(w, h) {
    const ratio = devicePixelRatio || 1;
    if (w === width && h === height && ratio === dpr) return;
    width = w; height = h; dpr = ratio;
    canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
    canvas.style.width = w + 'px'; canvas.style.height = h + 'px';
    draw();
  }

  canvas.addEventListener('webglcontextlost', (e) => {
    e.preventDefault(); // so it can come back
    lost = true;
    textures = []; stale.clear(); stored.clear(); atlas.clear();
    onChange();
  });
  canvas.addEventListener('webglcontextrestored', () => {
    lost = false;
    setup();
    queue = [...wanted.keys()];
    arrange(); pump();
  });
  setup();
  host.append(canvas);

  return {
    canvas, look, resize,
    /** This card's picture is in memory (perhaps the one from before an edit, until the new one is). */
    ready: (card) => !lost && stored.has(card),
    /** Show this picture for this card: src, and its size in px. */
    add(card, src, w, h) {
      if (wanted.get(card)?.src === src) return;
      wanted.set(card, { src, w, h });
      queue.push(card);
      pump();
    },
    drop(card) {
      wanted.delete(card);
      if (stored.delete(card)) arrange();
    },
    /** Every card on the page, bottom first: { card, x, y, w, h, radius, opacity } in board px. */
    place(next) {
      const same = next.length === boxes.length && next.every((b, i) => {
        const a = boxes[i];
        return a.card === b.card && a.opacity === b.opacity && a.radius === b.radius
          && Math.abs(a.x - b.x) < 0.05 && Math.abs(a.y - b.y) < 0.05 && Math.abs(a.w - b.w) < 0.05 && Math.abs(a.h - b.h) < 0.05;
      });
      if (same) return;
      const cards = new Set(boxes.map((b) => b.card));
      if (next.length !== boxes.length || next.some((b) => !cards.has(b.card))) repacked = false;
      boxes = next;
      arrange();
    },
    /** Sizes of every picture this page will have, before they arrive. */
    plan(sizes) { scale = pictureScale(sizes); },
    close() {
      closed = true;
      cancelAnimationFrame(uploadFrame);
      for (const { bitmap } of decoded) bitmap.close();
      wanted.clear(); stored.clear();
      canvas.remove();
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    },
  };
}
