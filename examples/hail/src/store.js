// One trip, two apps. Rider and driver both render from this shared state.
// Shared mode: localStorage + BroadcastChannel (prototype + flows).
// Local mode: a seeded, isolated copy (canvas screens), so 20 frames never fight over one trip.
import { useSyncExternalStore } from 'react';

const KEY = 'hail.trip.v1';

export const RIDES = {
  comfort: { id: 'comfort', name: 'Comfort', mins: 6, seats: 4, price: 18.99, car: 'Sapphire Sedan', color: '#2f5d8a', img: '/cars/comfort.webp' },
  premium: { id: 'premium', name: 'Premium', mins: 2, seats: 4, price: 27.99, car: 'Obsidian SUV', color: '#2b2d31', img: '/cars/premium.webp' },
  xl: { id: 'xl', name: 'Grand XL', mins: 9, seats: 6, price: 36.99, car: 'Burgundy 3-Row SUV', color: '#7a3f38', img: '/cars/xl.webp' },
};

export const PLACES = [
  { name: 'Dolores Park', sub: '19th St & Dolores St', d: '4.8 mi' },
  { name: 'Dolores Street Café', sub: 'Dolores St & 17th St', d: '4.5 mi' },
  { name: 'Dolores Heights Library', sub: 'Church St & 20th St', d: '5.1 mi' },
];

export const PICKUP = '412 Divisadero St';
export const TRIP_PIN = '4817';

export const INITIAL = {
  phase: 'home',     // home search choose requesting arriving arrived intrip complete cancelled nodrivers
  online: false,     // driver availability
  offer: 'pending',  // pending expired dismissed accepted (what the driver sees while phase = requesting)
  ride: 'premium',
  fare: 0,
  p: 0,              // progress along the current route, 0..1 (animated by CSS)
  dest: PLACES[0].name,
  destSub: PLACES[0].sub,
  query: '',
  pin: '',           // what the driver has typed at pickup
  rating: 0, tip: 0, dRating: 0,
  rDone: false, dDone: false,
  cancelledBy: '',
  t: 0,
};

let mode = 'shared';
let state = { ...INITIAL };
const subs = new Set();
const chan = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('hail') : null;
const notify = () => subs.forEach((f) => f());

if (chan) chan.onmessage = (e) => { if (mode === 'shared') { state = e.data; notify(); } };

const persist = () => {
  if (mode !== 'shared') return;
  try { localStorage.setItem(KEY, JSON.stringify(state)); } catch {}
  chan?.postMessage(state);
};

export function boot(seed, live) {
  if (seed && live) { mode = 'shared'; state = { ...INITIAL, ...seed, t: Date.now() }; persist(); }   // seeded start, but still shared
  else if (seed) { mode = 'local'; state = { ...INITIAL, ...seed }; }
  else {
    mode = 'shared';
    let s = null;
    try { s = JSON.parse(localStorage.getItem(KEY)); } catch {}
    state = s && Date.now() - (s.t || 0) < 10 * 60 * 1000 ? { ...INITIAL, ...s } : { ...INITIAL };
  }
  notify();
}

export function resetShared() { state = { ...INITIAL, t: Date.now() }; persist(); notify(); }

export function set(patch) {
  state = { ...state, ...patch, t: Date.now() };
  if (state.rDone && state.dDone) {
    // both people have closed the trip → back to the start, driver stays online
    state = { ...INITIAL, online: state.online, t: Date.now() };
  }
  persist();
  notify();
}

export const useTrip = () => useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, () => state);

const leg = (patch) => { set({ ...patch, p: 0 }); setTimeout(() => set({ p: 1 }), 80); };

export const A = {
  goOnline: () => set({ online: true }),
  goOffline: () => set({ online: false }),
  openSearch: () => set({ phase: 'search', query: '' }),
  closeSearch: () => set({ phase: 'home' }),
  query: (query) => set({ query }),
  chooseDest: (pl) => set({ phase: 'choose', dest: pl.name, destSub: pl.sub }),
  pickRide: (ride) => set({ ride }),
  request: (fare, nearby) => set(nearby ? { phase: 'requesting', fare, offer: 'pending' } : { phase: 'nodrivers', fare }),
  retry: () => set({ phase: 'choose' }),
  accept: () => leg({ phase: 'arriving', offer: 'accepted' }),
  decline: () => set({ offer: 'dismissed' }),
  expire: () => state.phase === 'requesting' && set({ offer: 'expired' }),
  resend: () => state.phase === 'requesting' && set({ offer: 'pending' }),
  arrived: () => set({ phase: 'arrived', pin: '' }),
  pin: (v) => set({ pin: v.replace(/\D/g, '').slice(0, 4) }),
  start: () => leg({ phase: 'intrip' }),
  end: () => set({ phase: 'complete', rDone: false, dDone: false, p: 1 }),
  riderCancel: () => state.phase === 'requesting'
    ? set({ phase: 'home' })
    : set({ phase: 'cancelled', cancelledBy: 'rider', rDone: false, dDone: false }),
  rate: (rating) => set({ rating }),
  tip: (tip) => set({ tip }),
  dRate: (dRating) => set({ dRating }),
  riderDone: () => set({ rDone: true }),
  driverDone: () => set({ dDone: true }),
};
