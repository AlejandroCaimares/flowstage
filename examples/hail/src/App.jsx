import { useEffect, useState } from 'react';
import { useCommand, useReset } from './flowstage.js';
import { A, RIDES, boot, resetShared, useTrip } from './store.js';
import Rider from './rider.jsx';
import Driver from './driver.jsx';

// #/rider, #/driver            → live, shared trip (prototype + flows)
// #/rider?phase=arriving&...   → seeded, isolated copy (canvas screens)
function parse() {
  const h = location.hash.replace(/^#\/?/, '');
  const [path, qs = ''] = h.split('?');
  return { app: path.split('/')[0] === 'driver' ? 'driver' : 'rider', q: Object.fromEntries(new URLSearchParams(qs)) };
}

function seedFrom(q) {
  if (q.phase === undefined && q.online === undefined && q.offer === undefined) return null;
  const phase = q.phase || 'home';
  const ride = q.ride || 'premium';
  const surge = Number(window.Flowstage?.tweaks?.surge ?? 1);
  const moving = phase === 'arriving' || phase === 'intrip';
  return {
    phase, ride,
    online: q.online === '1',
    offer: q.offer || 'pending',
    p: q.p !== undefined ? Number(q.p) : moving ? 0.55 : phase === 'arrived' || phase === 'complete' ? 1 : 0,
    fare: Number(q.fare) || Math.round(RIDES[ride].price * surge * 100) / 100,
    query: q.query || '',
    pin: q.pin || '',
    tip: Number(q.tip) || 0, rating: Number(q.rating) || 0, dRating: Number(q.dRating) || 0,
    rDone: q.rDone === '1', dDone: q.dDone === '1',
  };
}

function start() {
  const { q } = parse();
  const seed = seedFrom(q);
  boot(seed, q.live === '1');
}

start();

export default function App() {
  const [route, setRoute] = useState(parse);
  useEffect(() => {
    const on = () => { start(); setRoute(parse()); };
    addEventListener('hashchange', on);
    return () => removeEventListener('hashchange', on);
  }, []);

  useReset(() => {
    const seed = seedFrom(parse().q);
    if (seed) boot(seed, parse().q.live === '1'); else { boot(null); resetShared(); }
  });
  useCommand('expireOffer', () => A.expire());
  useCommand('resendOffer', () => A.resend());
  useCommand('resetTrip', () => { resetShared(); });

  return route.app === 'driver' ? <Driver /> : <Rider />;
}
