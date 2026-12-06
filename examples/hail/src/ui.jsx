import { RIDES } from './store.js';

const P = {
  back: 'M15 5l-7 7 7 7',
  search: 'M11 4a7 7 0 100 14 7 7 0 000-14zM20 20l-4-4',
  pin: 'M12 21s-6-5.2-6-10a6 6 0 1112 0c0 4.8-6 10-6 10zM12 8.8a2.2 2.2 0 100 4.4 2.2 2.2 0 000-4.4z',
  clock: 'M12 4a8 8 0 100 16 8 8 0 000-16zM12 8v4l3 2',
  phone: 'M6.5 4h3l1.5 4-2 1.3a10 10 0 004.2 4.2L14.5 11.5l4 1.5v3a1.5 1.5 0 01-1.5 1.5A12.5 12.5 0 015 5.5 1.5 1.5 0 016.5 4z',
  msg: 'M4 6.5A2.5 2.5 0 016.5 4h11A2.5 2.5 0 0120 6.5v7a2.5 2.5 0 01-2.5 2.5H10l-4.5 4v-4h0A1.5 1.5 0 014 14.5z',
  share: 'M12 4v11M8 8l4-4 4 4M5 13v5a2 2 0 002 2h10a2 2 0 002-2v-5',
  shield: 'M12 3l7 3v5c0 5-3 8-7 10-4-2-7-5-7-10V6z',
  check: 'M5 12.5l4.5 4.5L19 7.5',
  x: 'M6 6l12 12M18 6L6 18',
  home: 'M4 11l8-7 8 7v8a1 1 0 01-1 1h-4v-6H9v6H5a1 1 0 01-1-1z',
  work: 'M4 8h16v11H4zM9 8V5.5h6V8M4 13h16',
  plus: 'M12 5v14M5 12h14',
  menu: 'M4 7h16M4 12h16M4 17h10',
  turn: 'M7 20v-7a4 4 0 014-4h7M14 5l4 4-4 4',
  up: 'M12 20V5M6 11l6-6 6 6',
  bolt: 'M13 3L6 13h5l-1 8 7-10h-5z',
  user: 'M12 12a3.5 3.5 0 100-7 3.5 3.5 0 000 7zM5 20a7 7 0 0114 0',
  chev: 'M9 6l6 6-6 6',
  down: 'M6 9l6 6 6-6',
  power: 'M12 3v8M7 6.5a7 7 0 1010 0',
  bell: 'M6 16V11a6 6 0 1112 0v5l1.5 2h-15zM10 20.5a2 2 0 004 0',
};

export function Icon({ n, size = 20, fill, sw = 2 }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill={fill || 'none'} stroke={fill ? 'none' : 'currentColor'}
      strokeWidth={sw} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={P[n]} /></svg>
  );
}

export const Star = ({ on, size = 38, ...rest }) => (
  <svg viewBox="0 0 24 24" width={size} height={size} {...rest}>
    <defs><linearGradient id="sg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#ffd25c" /><stop offset="1" stopColor="#ff9f1a" /></linearGradient></defs>
    <path d="M12 3.5l2.6 5.4 5.9.8-4.3 4.1 1 5.8L12 16.8 6.8 19.6l1-5.8L3.5 9.7l5.9-.8z"
      fill={on ? 'url(#sg)' : 'none'} stroke={on ? '#ffb020' : 'var(--muted2)'} strokeWidth="1.5" strokeLinejoin="round" />
  </svg>
);

export const CarImg = ({ ride, className = 'carimg', ...rest }) => (
  <img className={className} src={RIDES[ride].img} alt="" draggable="false" {...rest} />
);

const TONES = { DR: 'linear-gradient(160deg,#2fe0b5,#0b7f8f)', MC: 'linear-gradient(160deg,#ff9a7a,#c2477a)' };
export const Avatar = ({ initials, size = 50, rating }) => (
  <div className="avatar" style={{ width: size, height: size, background: TONES[initials] || '#7a8794', fontSize: size * 0.36 }}>
    {initials}
    {rating && <span className="rate"><Star on size={10} /> {rating}</span>}
  </div>
);

export const Stepper = ({ step }) => (
  <div className="stepper">
    {[0, 1, 2].map((i) => <div key={i} className={'step' + (i < step ? ' done' : i === step ? ' now' : '')}><i /></div>)}
  </div>
);

export function Sheet({ children, tall, className = '' }) {
  return (
    <div className={`sheet ${tall ? 'tall' : ''} ${className}`}>
      <div className="grab" />
      {children}
    </div>
  );
}

export const money = (n) => '$' + Number(n).toFixed(2);
export const price = (id, surge = 1) => Math.round(RIDES[id].price * surge * 100) / 100;
export const earnings = (fare, tip = 0) => Math.round((fare * 0.8 + tip) * 100) / 100;
