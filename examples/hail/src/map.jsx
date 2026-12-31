// A stylized SVG city map: blocks, buildings, parks, water, a glowing animated route.
// No tiles, no network. Colors come from CSS variables, so the driver app gets a night map.
export const PA = 'M330,130 L330,225 L200,225 L200,330 L90,330';            // driver → pickup
export const PB = 'M90,330 L150,330 L150,290 L240,290 L240,385 L300,385';   // pickup → drop-off
export const PICK = [90, 330];
export const DROP = [300, 385];
const START = [330, 130];

const H_BASE = [60, 130, 225, 290, 330, 385, 470, 560, 650, 740, 820];
const V_BASE = [30, 90, 150, 200, 240, 300, 330, 365];
const H = H_BASE, V = V_BASE;
const MAJOR_H = [225, 470];
const MAJOR_V = [200, 330];
const H_WIDE = [-260, -190, -120, -50, ...H, 900, 980, 1060];
const V_WIDE = [-330, -270, -210, -150, -90, -40, ...V, 420, 470, 530, 590, 650, 710];
const edges = (a) => [a[0] - 60, ...a, a[a.length - 1] + 60];
const PARKS = new Set(['2-4', '4-1', '7-6', '0-3']);   // row-col of blocks that are parks
const half = (major) => (major ? 6 : 3.5);

// Deterministic pseudo-random so every render (and every frame) draws the same city.
const rnd = (i, j, k = 0) => {
  const x = Math.sin(i * 127.1 + j * 311.7 + k * 74.7) * 43758.5453;
  return x - Math.floor(x);
};

function Blocks({ H, V }) {
  const HE = edges(H), VE = edges(V);
  const out = [];
  for (let r = 0; r < HE.length - 1; r++) {
    for (let c = 0; c < VE.length - 1; c++) {
      const y1 = HE[r] + half(MAJOR_H.includes(HE[r])) + 2.5;
      const y2 = HE[r + 1] - half(MAJOR_H.includes(HE[r + 1])) - 2.5;
      const x1 = VE[c] + half(MAJOR_V.includes(VE[c])) + 2.5;
      const x2 = VE[c + 1] - half(MAJOR_V.includes(VE[c + 1])) - 2.5;
      const w = x2 - x1, h = y2 - y1;
      if (w < 6 || h < 6) continue;
      const key = `${r}-${c}`;
      if (PARKS.has(key) || (H.length > 12 && rnd(r, c, 9) > 0.93)) {
        out.push(<rect key={key} x={x1} y={y1} width={w} height={h} rx="5" fill="var(--map-park)" />);
        for (let t = 0; t < 5; t++) {
          out.push(<circle key={key + 't' + t} cx={x1 + 6 + rnd(r, c, t) * (w - 12)} cy={y1 + 6 + rnd(c, r, t) * (h - 12)} r={2.2 + rnd(r, t, c) * 2} fill="var(--map-tree)" />);
        }
        continue;
      }
      out.push(<rect key={key} x={x1} y={y1} width={w} height={h} rx="4" fill="var(--map-block)" />);
      // 1–3 buildings per block, each with a soft offset "extrusion" shadow
      const n = w > 60 && rnd(r, c) > 0.45 ? 2 : 1;
      for (let b = 0; b < n; b++) {
        const bw = Math.max(10, (w - 8) / n - 4);
        const bx = x1 + 4 + b * ((w - 8) / n);
        const bh = Math.max(10, h * (0.55 + rnd(r, c, b) * 0.3));
        const by = y1 + 4 + rnd(c, b, r) * Math.max(0, h - bh - 8);
        out.push(<rect key={key + 's' + b} x={bx + 1.5} y={by + 2.5} width={bw} height={bh} rx="2.5" fill="var(--map-shadow)" />);
        out.push(<rect key={key + 'b' + b} x={bx} y={by} width={bw} height={bh} rx="2.5" fill="var(--map-building)" />);
      }
    }
  }
  return out;
}

const LABELS_H = [
  [52, 126, 'ALDER ST'], [232, 221, 'BIRCH AVE'], [160, 286, 'CEDAR ST'], [34, 326, 'ELM ST'],
  [250, 381, 'FIR ST'], [48, 466, 'GRAY BLVD'], [200, 556, 'HALE ST'], [40, 646, 'IVY ST'],
];
const LABELS_V = [
  [196, 165, '1ST AVE'], [326, 285, '2ND AVE'], [86, 440, '3RD AVE'], [146, 530, '4TH AVE'],
  [236, 620, '5TH AVE'], [296, 710, '6TH AVE'],
];

function Bubble({ at, text, tone = 'dark', above = true }) {
  const [x, y] = at;
  const w = text.length * 5.3 + 20;
  const by = above ? y - 40 : y + 20;
  return (
    <g className="bubble" transform={`translate(${x} ${by})`}>
      <rect x={-w / 2 + 0.5} y="1.5" width={w} height="21" rx="10.5" fill="rgba(0,0,0,.18)" />
      <rect x={-w / 2} y="0" width={w} height="21" rx="10.5" fill={tone === 'accent' ? 'var(--accent)' : 'var(--bubble)'} />
      {above && <path d="M-5 20.5 L0 26 L5 20.5 Z" fill={tone === 'accent' ? 'var(--accent)' : 'var(--bubble)'} />}
      <text x="0" y="14.2" textAnchor="middle" fontSize="9.5" fontWeight="700" fill={tone === 'accent' ? '#fff' : 'var(--bubble-ink)'}>{text}</text>
    </g>
  );
}

function Marker({ at, kind }) {
  const [x, y] = at;
  if (kind === 'pickup') return (
    <g transform={`translate(${x} ${y})`}>
      <circle r="18" fill="var(--accent)" opacity=".18" className="breathe" />
      <circle r="11" fill="#fff" />
      <circle r="8" fill="var(--accent)" />
      <circle r="3" fill="#fff" />
    </g>
  );
  if (kind === 'drop') return (
    <g transform={`translate(${x} ${y})`}>
      <rect x="-11" y="-11" width="22" height="22" rx="6" fill="#fff" />
      <rect x="-8" y="-8" width="16" height="16" rx="4" fill="var(--pin)" />
      <rect x="-2.6" y="-2.6" width="5.2" height="5.2" rx="1.2" fill="#fff" />
    </g>
  );
  if (kind === 'start') return (
    <g transform={`translate(${x} ${y})`}><circle r="6" fill="#fff" /><circle r="3.5" fill="var(--pin)" /></g>
  );
  return (
    <g transform={`translate(${x} ${y})`}>
      <circle r="26" fill="#2f6bff" opacity=".12" className="breathe" />
      <circle r="9" fill="#fff" />
      <circle r="6.5" fill="#2f6bff" />
    </g>
  );
}

function Car({ d, p }) {
  return (
    <g className="car" style={{ offsetPath: `path('${d}')`, offsetDistance: `${p * 100}%`, offsetRotate: 'auto' }}>
      <ellipse cx="1" cy="2.5" rx="20" ry="9" fill="rgba(0,0,0,.35)" filter="url(#soft)" />
      <image href="/cars/top.webp" x="-22" y="-11" width="44" height="22" />
    </g>
  );
}

function Route({ d, id, dim, trail }) {
  const t = trail ? { pathLength: 1, strokeDasharray: '1 1', className: 'trail' } : {};
  return (
    <g>
      <path d={d} fill="none" stroke="var(--route-casing)" strokeWidth={trail ? 14 : 10} strokeLinejoin="round" strokeLinecap="round" {...t} />
      <path d={d} fill="none" stroke={dim ? 'var(--route-dim)' : `url(#${id})`} strokeWidth={trail ? 8 : 5.5} strokeLinejoin="round" strokeLinecap="round" {...t} className={(trail ? 'trail ' : '') + (dim ? '' : 'routeglow')} />
      {!dim && !trail && <path d={d} fill="none" stroke="rgba(255,255,255,.75)" strokeWidth="1.6" strokeDasharray="2 12" strokeLinecap="round" className="flow" />}
    </g>
  );
}

const HEAT = [[255, 300, 90, '1.8×'], [120, 185, 70, '1.4×'], [305, 450, 78, '1.6×'], [70, 560, 60], [215, 120, 50], [40, 410, 46]];

const STILL_CARS = [[262, 225, 0], [150, 160, 90], [212, 470, 180], [330, 300, 90], [60, 290, 0], [300, 560, 90]];

export default function MapView({ route, p = 0, pickup, drop, rider, radar, heat, still, preview, labels = {}, start, wide, noCar, trail, className = 'map' }) {
  const H = wide ? H_WIDE : H_BASE;
  const V = wide ? V_WIDE : V_BASE;
  const X0 = wide ? -400 : -10, X1 = wide ? 800 : 400, Y0 = wide ? -320 : -10, Y1 = wide ? 1150 : 850;
  return (
    <svg className={className} viewBox="0 0 390 844" preserveAspectRatio="xMidYMid slice" aria-hidden="true" overflow="visible">
      <defs>
        <linearGradient id="gA" gradientUnits="userSpaceOnUse" x1={START[0]} y1={START[1]} x2={PICK[0]} y2={PICK[1]}>
          <stop offset="0" stopColor="var(--route-a1)" /><stop offset="1" stopColor="var(--route-a2)" />
        </linearGradient>
        <linearGradient id="gB" gradientUnits="userSpaceOnUse" x1={PICK[0]} y1={PICK[1]} x2={DROP[0]} y2={DROP[1]}>
          <stop offset="0" stopColor="var(--route-b1)" /><stop offset="1" stopColor="var(--route-b2)" />
        </linearGradient>
        <radialGradient id="heat">
          <stop offset="0" stopColor="#ffd34d" stopOpacity=".6" />
          <stop offset=".22" stopColor="#ffa22e" stopOpacity=".5" />
          <stop offset=".5" stopColor="#ff5a36" stopOpacity=".32" />
          <stop offset=".78" stopColor="#e8234a" stopOpacity=".12" />
          <stop offset="1" stopColor="#e8234a" stopOpacity="0" />
        </radialGradient>
        <filter id="soft" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="2.5" /></filter>
      </defs>
      <rect x={X0} y={Y0} width={X1 - X0} height={Y1 - Y0} fill="var(--map-bg)" />
      <path d="M-10,520 C60,535 98,600 74,700 C60,760 20,790 -10,800 Z" fill="var(--map-water)" />
      <Blocks H={H} V={V} />
      <g strokeLinecap="round">
        <line x1={X0} y1={606 - (X0 + 10) * 0.17} x2={X1} y2={536 - (X1 - 400) * 0.17} strokeWidth="13" stroke="var(--map-casing)" />
        {H.map((y) => <line key={'hc' + y} x1={X0} x2={X1} y1={y} y2={y} strokeWidth={MAJOR_H.includes(y) ? 13 : 8} stroke="var(--map-casing)" />)}
        {V.map((x) => <line key={'vc' + x} y1={Y0} y2={Y1} x1={x} x2={x} strokeWidth={MAJOR_V.includes(x) ? 13 : 8} stroke="var(--map-casing)" />)}
        <line x1={X0} y1={606 - (X0 + 10) * 0.17} x2={X1} y2={536 - (X1 - 400) * 0.17} strokeWidth="11" stroke="var(--map-major)" />
        {H.map((y) => <line key={'h' + y} x1={X0} x2={X1} y1={y} y2={y} strokeWidth={MAJOR_H.includes(y) ? 11 : 6} stroke={MAJOR_H.includes(y) ? 'var(--map-major)' : 'var(--map-road)'} />)}
        {V.map((x) => <line key={'v' + x} y1={Y0} y2={Y1} x1={x} x2={x} strokeWidth={MAJOR_V.includes(x) ? 11 : 6} stroke={MAJOR_V.includes(x) ? 'var(--map-major)' : 'var(--map-road)'} />)}
      </g>
      <g fontSize="5.8" fontWeight="700" fill="var(--map-label)" letterSpacing=".9">
        {LABELS_H.map(([x, y, t]) => <text key={t} x={x} y={y + 2}>{t}</text>)}
        {LABELS_V.map(([x, y, t]) => <text key={t} transform={`translate(${x + 2} ${y}) rotate(-90)`}>{t}</text>)}
      </g>
      {heat && (
        <g className="heat">
          {HEAT.map(([x, y, r], k) => (
            <circle key={k} cx={x} cy={y} r={r} fill="url(#heat)" className="heatzone" style={{ animationDelay: `${k * 0.6}s` }} />
          ))}
        </g>
      )}
      {heat && HEAT.filter((z) => z[3]).map(([x, y, , label]) => (
        <g key={label + x} transform={`translate(${x} ${y})`} className="surge">
          <rect x="-19" y="-11" width="38" height="22" rx="11" fill="rgba(0,0,0,.15)" transform="translate(0 1)" />
          <rect x="-19" y="-11" width="38" height="22" rx="11" fill="#ff5a36" fillOpacity=".88" />
          <rect x="-18" y="-10" width="36" height="10" rx="9" fill="rgba(255,255,255,.18)" />
          <text y="4" textAnchor="middle" fontSize="11" fontWeight="800" fill="#fff">{label}</text>
        </g>
      ))}
      {still && STILL_CARS.map(([x, y, r], i) => (
        <g key={i} transform={`translate(${x} ${y}) rotate(${r})`}>
          <ellipse cx="1" cy="2" rx="13" ry="6" fill="rgba(0,0,0,.3)" filter="url(#soft)" />
          <image href="/cars/top.webp" x="-15" y="-7.5" width="30" height="15" />
        </g>
      ))}
      {preview && <Route d={PA} id="gA" dim />}
      {(route === 'B' || preview) && <Route d={PB} id="gB" trail={trail} />}
      {route === 'A' && <Route d={PA} id="gA" trail={trail} />}
      {radar && (
        <g transform={`translate(${PICK[0]} ${PICK[1]})`}>
          <circle r="80" fill="var(--accent)" opacity=".08" />
          <circle className="pulse" r="80" fill="none" stroke="var(--accent)" strokeWidth="2" />
          <circle className="pulse p2" r="80" fill="none" stroke="var(--accent)" strokeWidth="2" />
          <circle className="pulse p3" r="80" fill="none" stroke="var(--accent)" strokeWidth="2" />
        </g>
      )}
      {start && <Marker at={START} kind="start" />}
      {pickup && <Marker at={PICK} kind="pickup" />}
      {drop && <Marker at={DROP} kind="drop" />}
      {rider && <Marker at={PICK} kind="rider" />}
      {route === 'A' && !noCar && <Car d={PA} p={p} />}
      {route === 'B' && !noCar && <Car d={PB} p={p} />}
      {labels.pickup && <Bubble at={PICK} text={labels.pickup} tone="accent" />}
      {labels.drop && <Bubble at={DROP} text={labels.drop} />}
    </svg>
  );
}
