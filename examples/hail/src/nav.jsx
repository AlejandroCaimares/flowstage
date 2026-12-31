// Third-person driving view: the city tilts into perspective and the camera rides behind the car,
// rotating with every turn. Turn-by-turn directions are computed from the route geometry.
import { useEffect, useRef, useState } from 'react';
import MapView from './map.jsx';
import { Icon } from './ui.jsx';

const ROUTES = {
  A: { pts: [[330, 130], [330, 225], [200, 225], [200, 330], [90, 330]], streets: ['2nd Ave', 'Birch Ave', '1st Ave', 'Elm St'], end: 'Arrive at pickup', miles: 0.8 },
  B: { pts: [[90, 330], [150, 330], [150, 290], [240, 290], [240, 385], [300, 385]], streets: ['Elm St', '4th Ave', 'Cedar St', '5th Ave', 'Fir St'], end: 'Arrive at Dolores Park', miles: 4.8 },
};
for (const r of Object.values(ROUTES)) {
  r.cum = [0];
  for (let i = 1; i < r.pts.length; i++) r.cum.push(r.cum[i - 1] + Math.hypot(r.pts[i][0] - r.pts[i - 1][0], r.pts[i][1] - r.pts[i - 1][1]));
  r.len = r.cum[r.cum.length - 1];
}

function pointAt(r, s) {
  s = Math.max(0, Math.min(r.len, s));
  let i = 0;
  while (i < r.pts.length - 2 && r.cum[i + 1] < s) i++;
  const [x1, y1] = r.pts[i], [x2, y2] = r.pts[i + 1];
  const f = (s - r.cum[i]) / (r.cum[i + 1] - r.cum[i] || 1);
  return { x: x1 + (x2 - x1) * f, y: y1 + (y2 - y1) * f, i };
}

// heading smoothed across corners so the camera swings through a turn instead of snapping
function headingAt(r, s) {
  const a = pointAt(r, s - 14), b = pointAt(r, s + 14);
  let dx = b.x - a.x, dy = b.y - a.y;
  if (Math.abs(dx) + Math.abs(dy) < 0.01) { const [p, q] = r.pts.slice(-2); dx = q[0] - p[0]; dy = q[1] - p[1]; }
  return Math.atan2(dy, dx);
}

function guidance(r, s) {
  const { i } = pointAt(r, s);
  const unit = r.miles / r.len;
  const fmt = (d) => { const mi = d * unit; return mi < 0.19 ? `${Math.max(50, Math.round((mi * 5280) / 50) * 50)} ft` : `${mi.toFixed(1)} mi`; };
  if (i >= r.pts.length - 2) return { title: r.end, dist: fmt(r.len - s), dir: 'arrive', then: '' };
  const [a, b, c] = [r.pts[i], r.pts[i + 1], r.pts[i + 2]];
  const cross = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
  const dir = cross > 0 ? 'right' : 'left';
  return { title: `Turn ${dir} onto ${r.streets[i + 1]}`, dist: fmt(r.cum[i + 1] - s), dir, then: i + 2 < r.pts.length - 1 ? `Then ${r.streets[i + 2]}` : '' };
}

const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const TILT = 62, ZOOM = 2.6;

export default function NavView({ route, p, pickup, drop, eta, children }) {
  const r = ROUTES[route];
  const box = useRef(null), world = useRef(null), car = useRef(null);
  const cur = useRef(p);
  const [g, setG] = useState(() => guidance(r, p * r.len));

  useEffect(() => {
    let raf, start;
    const from = cur.current, to = p;
    const env = window.Flowstage?.env || {};
    const dur = env.instant || env.frozen ? 0 : 7000 * Math.abs(to - from);
    const draw = (v) => {
      cur.current = v;
      const el = box.current; if (!el || !world.current) return;
      const W = el.clientWidth, Hh = el.clientHeight, cx = W / 2, cy = Hh * 0.56;
      const s = v * r.len;
      const { x, y } = pointAt(r, s);
      const deg = (headingAt(r, s) * 180) / Math.PI;
      world.current.style.transform = `translate(${cx}px, ${cy}px) rotateX(${TILT}deg) scale(${ZOOM}) rotate(${-deg - 90}deg) translate(${-x}px, ${-y}px)`;
      car.current.style.transform = `translate(${cx}px, ${cy}px) rotateX(${TILT}deg) scale(${ZOOM})`;
      world.current.querySelectorAll('.trail').forEach((n) => { n.style.strokeDashoffset = String(-v); });
      const ng = guidance(r, s);
      setG((o) => (o.title === ng.title && o.dist === ng.dist ? o : ng));
    };
    if (!dur) { draw(to); return; }
    const tick = (now) => {
      start ??= now;
      const k = Math.min(1, (now - start) / dur);
      draw(from + (to - from) * ease(k));
      if (k < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [p, route]);

  return (
    <div className="nav3d" ref={box}>
      <div className="nav-world" ref={world}>
        <MapView wide noCar trail route={route} p={p} pickup={pickup} drop={drop} className="map nav-map" />
      </div>
      <div className="nav-car" ref={car}>
        <span className="halo" />
        <img src="/cars/top.webp" alt="" />
      </div>
      <div className="nav-sky" />
      <div className="glass navbanner">
        <span className={'turn ' + g.dir}><Icon n={g.dir === 'arrive' ? 'pin' : 'turn'} size={26} sw={2.6} /></span>
        <div className="grow"><b>{g.dist}</b><span className="navtitle">{g.title}</span></div>
        {g.then && <small className="then">{g.then}</small>}
      </div>
      <div className="nav-hud">
        <div className="glass speed"><b>27</b><small>mph</small></div>
        <div className="glass etahud"><b>{eta}</b><small>ETA 9:{route === 'A' ? '44' : '58'}</small></div>
      </div>
      {children}
    </div>
  );
}
