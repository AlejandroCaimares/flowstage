import { useEffect, useState } from 'react';
import { useTweak } from './flowstage.js';
import { A, PICKUP, RIDES, TRIP_PIN, useTrip } from './store.js';
import MapView from './map.jsx';
import NavView from './nav.jsx';
import { Avatar, CarImg, Icon, Sheet, Star, earnings, money } from './ui.jsx';

const RIDER = { name: 'Maya', initials: 'MC', rating: '4.88' };

function Ring({ from = 15, auto }) {
  const [left, setLeft] = useState(from);
  useEffect(() => {
    const id = setInterval(() => setLeft((l) => Math.max(0, l - 1)), 1000);
    return () => clearInterval(id);
  }, []);
  useEffect(() => { if (auto && left === 0) A.expire(); }, [left, auto]);
  return (
    <div className="ring">
      <svg viewBox="0 0 74 74" width="74" height="74">
        <defs><linearGradient id="rg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#4cf0c6" /><stop offset="1" stopColor="#38a8ff" /></linearGradient></defs>
        <circle cx="37" cy="37" r="30" fill="var(--glass-inset)" stroke="var(--line)" strokeWidth="5" />
        <circle className="ringfill" cx="37" cy="37" r="30" fill="none" stroke="url(#rg)" strokeWidth="5" strokeLinecap="round"
          strokeDasharray="188.5" style={{ animationDuration: `${from}s` }} transform="rotate(-90 37 37)" />
      </svg>
      <b>{left}</b>
    </div>
  );
}

const Top = ({ online }) => (
  <div className="topbar">
    {online
      ? <button className="glass capsule" data-fs="go-offline" onClick={A.goOffline}><span className="dot on" /> Online</button>
      : <div className="glass capsule"><span className="dot off" /> You’re offline</div>}
    <span className="spacer" />
    <button className="gcircle" aria-label="Notifications"><Icon n="bell" /></button>
    <button className="gcircle" aria-label="Profile" style={{ background: 'linear-gradient(160deg,#2fe0b5,#0b7f8f)', color: '#032a20', fontWeight: 800 }}>D</button>
  </div>
);

const Stats = ({ today, trips, hours }) => (
  <div className="stats">
    <div className="inset stat"><small>Today</small><b>{today}</b></div>
    <div className="inset stat"><small>Trips</small><b>{trips}</b></div>
    <div className="inset stat"><small>Online</small><b>{hours}</b></div>
  </div>
);

function Offline() {
  return (
    <div className="dim-map" style={{ position: 'absolute', inset: 0 }}>
      <MapView still />
      <div className="scrim" />
      <Top />
      <div className="go-wrap"><button className="go" data-fs="go-online" onClick={A.goOnline}>GO</button></div>
      <Sheet>
        <div><h2 className="h">Ready when you are</h2><p className="sub" style={{ marginTop: 4 }}>Tap GO to start receiving ride requests nearby.</p></div>
        <Stats today="$0.00" trips="0" hours="0h 0m" />
      </Sheet>
    </div>
  );
}

function Waiting() {
  const bars = [18, 26, 14, 34, 22, 40, 30];
  return (
    <>
      <MapView heat still />
      <div className="scrim" />
      <Top online />
      <Sheet>
        <div className="row"><span className="radarline" /><div><b style={{ fontSize: 18 }}>Finding trips</b><br /><small>High demand downtown · 1.4× surge nearby</small></div></div>
        <div className="inset" style={{ padding: '14px 16px' }}>
          <div className="earn">
            <div><small className="kicker">Today’s earnings</small><div className="h big earn-amt">$84.50</div></div>
            <div className="bars">{bars.map((h, i) => <i key={i} className={i === bars.length - 1 ? 'now' : ''} style={{ height: h }} />)}</div>
          </div>
        </div>
        <Stats today="6 trips" trips="4.97 ★" hours="2h 14m" />
      </Sheet>
    </>
  );
}

function Offer({ t, eta, auto }) {
  const r = RIDES[t.ride];
  return (
    <>
      <MapView preview pickup drop start labels={{ pickup: `${eta} min` }} />
      <div className="scrim" />
      <Sheet>
        <div className="offer-top">
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <span className="pillstat" style={{ alignSelf: 'flex-start' }}><Icon n="bolt" size={13} fill="var(--accent)" /> {r.name} request</span>
            <div className="h huge gradtext">{money(earnings(t.fare))}</div>
            <small>est. earnings · {money(t.fare)} fare</small>
          </div>
          <Ring auto={auto} />
        </div>
        <div className="inset legs">
          <div className="dots"><i className="d1" /><u /><i className="d2" /></div>
          <div>
            <div className="leg"><b>{eta} min · 0.8 mi away</b><small>{PICKUP}</small></div>
            <div className="leg"><b>14 min · 4.8 mi trip</b><small>{t.dest}</small></div>
          </div>
        </div>
        <div className="offer-car">
          <div className="drvrow"><Avatar initials={RIDER.initials} size={44} rating={RIDER.rating} /><div><b>{RIDER.name}</b><br /><small>Card · 1 rider</small></div></div>
          <CarImg ride={t.ride} className="" />
        </div>
        <div className="dbtns">
          <button className="gbtn" data-fs="decline" onClick={A.decline}>Decline</button>
          <button className="cta shine" data-fs="accept" onClick={A.accept}><i />Accept</button>
        </div>
      </Sheet>
    </>
  );
}

const Nav = ({ icon = 'turn', title, sub }) => (
  <div className="glass navbanner"><span className="turn"><Icon n={icon} size={26} sw={2.6} /></span><div><b>{title}</b><small>{sub}</small></div></div>
);

function ToPickup({ t, eta, follow }) {
  const sheet = (
    <Sheet>
      <div className="between">
        <div className="drvrow"><Avatar initials={RIDER.initials} size={50} rating={RIDER.rating} /><div><small className="kicker">Picking up</small><div className="h" style={{ fontSize: 24 }}>{RIDER.name}</div></div></div>
        <span className="eta">{eta}<small>min</small></span>
      </div>
      <div className="actions">
        <button className="gcircle" aria-label="Message"><Icon n="msg" /></button>
        <button className="gcircle" aria-label="Call"><Icon n="phone" /></button>
        <button className="cta" data-fs="arrived" onClick={A.arrived} style={{ flex: 1 }}>I’ve arrived</button>
      </div>
    </Sheet>
  );
  if (follow) return <NavView route="A" p={t.p} pickup eta={`${eta} min`}>{sheet}</NavView>;
  return (
    <>
      <MapView route="A" p={t.p} pickup labels={{ pickup: RIDER.name }} />
      <Nav icon="up" title="Head west on Birch Ave" sub="0.4 mi · then left on 1st Ave" />
      {sheet}
    </>
  );
}

const PAD = [['1', ''], ['2', 'ABC'], ['3', 'DEF'], ['4', 'GHI'], ['5', 'JKL'], ['6', 'MNO'], ['7', 'PQRS'], ['8', 'TUV'], ['9', 'WXYZ']];

function NumberPad({ onKey }) {
  return (
    <div className="numpad">
      <div className="numgrid">
        {PAD.map(([d, l]) => (
          <button key={d} className="nkey" data-fs={`key-${d}`} onClick={() => onKey(d)}><b>{d}</b><small>{l}</small></button>
        ))}
        <span />
        <button className="nkey" data-fs="key-0" onClick={() => onKey('0')}><b>0</b></button>
        <button className="nkey fn" data-fs="key-del" onClick={() => onKey('del')} aria-label="Delete">
          <svg viewBox="0 0 28 20" width="26" height="20"><path d="M9 1h16a2 2 0 012 2v14a2 2 0 01-2 2H9L1 10z" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" /><path d="M13 6l8 8M21 6l-8 8" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" /></svg>
        </button>
      </div>
    </div>
  );
}

function AtPickup({ t }) {
  const [kb, setKb] = useState(false);
  const ok = t.pin === TRIP_PIN;
  const wrong = t.pin.length === 4 && !ok;
  const key = (k) => {
    const next = k === 'del' ? t.pin.slice(0, -1) : (t.pin + k).slice(0, 4);
    A.pin(next);
    if (next === TRIP_PIN) setTimeout(() => setKb(false), 350);
  };
  return (
    <>
      <MapView route="A" p={1} pickup labels={{ pickup: 'You’re here' }} />
      <div className="scrim" />
      <Top online />
      <Sheet className={kb ? 'lifted' : ''}>
        <div className="between">
          <div><small className="kicker">At pickup</small><h2 className="h">Waiting for {RIDER.name}</h2></div>
          <span className="timer">⏱ 00:42</span>
        </div>
        <small className={wrong ? 'pin-msg bad' : ok ? 'pin-msg good' : 'pin-msg'}>
          {ok ? '✓ PIN matches. You can start the trip.' : wrong ? 'That PIN doesn’t match. Ask again.' : `Ask ${RIDER.name} for her 4-digit trip PIN`}
        </small>
        <button className={'pin entry' + (wrong ? ' shake' : '') + (ok ? ' ok' : '') + (kb ? ' focus' : '')} data-fs="pin-field" onClick={() => setKb(true)} aria-label="Enter trip PIN">
          {[0, 1, 2, 3].map((i) => (
            <span key={i} className={kb && i === t.pin.length && !ok ? 'cur' : t.pin[i] ? 'filled' : ''}>{t.pin[i] || ''}</span>
          ))}
        </button>
        {!kb && <button className={'cta' + (ok ? ' shine' : ' locked')} data-fs="start-trip" disabled={!ok} onClick={A.start}><i />Start trip</button>}
      </Sheet>
      {kb && <NumberPad onKey={key} />}
    </>
  );
}

function InTrip({ t, follow }) {
  const sheet = (
    <Sheet>
      <div className="between">
        <div><small className="kicker">Dropping off {RIDER.name}</small><h2 className="h">{t.dest}</h2><p className="sub" style={{ marginTop: 4 }}>{t.destSub}</p></div>
        <span className="eta">14<small>min</small></span>
      </div>
      <button className="cta" data-fs="end-trip" onClick={A.end}>Complete trip</button>
    </Sheet>
  );
  if (follow) return <NavView route="B" p={t.p} drop eta="14 min">{sheet}</NavView>;
  return (
    <>
      <MapView route="B" p={t.p} drop labels={{ drop: t.dest }} />
      <Nav title="Turn right onto 19th St" sub="0.3 mi · Dolores Park on the left" />
      {sheet}
    </>
  );
}

function Complete({ t }) {
  return (
    <div className="full">
      <div className="mesh" style={{ opacity: .55 }} />
      <div className="badge"><Icon n="check" size={34} sw={2.6} /></div>
      <div className="center" style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
        <small className="kicker">You earned</small>
        <div className="h huge gradtext">{money(earnings(t.fare, t.tip))}</div>
        <p className="sub" style={{ margin: 0 }}>Added to today’s earnings</p>
      </div>
      <div className="glass receipt">
        <div><span>Fare after service fee</span><b>{money(earnings(t.fare))}</b></div>
        <div><span>Tip from {RIDER.name}</span><b style={{ color: t.tip ? 'var(--accent)' : undefined }}>+{money(t.tip)}</b></div>
        <div className="tot"><span>Today</span><b>{money(84.5 + earnings(t.fare, t.tip))}</b></div>
      </div>
      <p className="label">Rate {RIDER.name}</p>
      <div className="stars">
        {[1, 2, 3, 4, 5].map((n) => <button key={n} data-fs={`d-star-${n}`} onClick={() => A.dRate(n)}><Star on={t.dRating >= n} /></button>)}
      </div>
      <div className="grow" />
      <button className="cta" data-fs="driver-done" onClick={A.driverDone}>Done</button>
    </div>
  );
}

function Notice({ icon, title, body, id, label, onClick }) {
  return (
    <>
      <MapView heat />
      <div className="scrim" />
      <Top online />
      <Sheet>
        <div className="badge warn notice-ico"><Icon n={icon} size={32} sw={2.4} /></div>
        <div className="center" style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <h2 className="h">{title}</h2>
          <p className="sub" style={{ margin: 0 }}>{body}</p>
        </div>
        <button className="cta" data-fs={id} onClick={onClick}>{label}</button>
      </Sheet>
    </>
  );
}

export default function Driver() {
  const t = useTrip();
  const eta = useTweak('eta', '3');
  const auto = String(useTweak('autoExpire', false)) === 'true';
  const follow = useTweak('navView', 'follow') !== 'overview';
  const closed = (t.phase === 'complete' || t.phase === 'cancelled') && t.dDone;
  const phase = closed ? 'home' : t.phase;
  let view;
  if (!t.online) view = 'offline';
  else if (phase === 'requesting' && t.offer === 'pending') view = 'offer';
  else if (phase === 'requesting' && t.offer === 'expired') view = 'missed';
  else if (phase === 'arriving') view = 'topickup';
  else if (phase === 'arrived') view = 'atpickup';
  else if (phase === 'intrip') view = 'intrip';
  else if (phase === 'complete') view = 'complete';
  else if (phase === 'cancelled') view = 'cancelled';
  else view = 'waiting';
  useEffect(() => { window.Flowstage?.state?.(`Driver · ${view}`); }, [view]);
  useEffect(() => { window.Flowstage?.statusBar?.(null); }, []);

  return (
    <div className="screen driver">
      {view === 'offline' && <Offline />}
      {view === 'waiting' && <Waiting />}
      {view === 'offer' && <Offer t={t} eta={eta} auto={auto} />}
      {view === 'missed' && <Notice icon="clock" title="Offer expired" body="You didn’t respond in time, so the ride went to another driver." id="missed-ok" label="Back online" onClick={A.decline} />}
      {view === 'topickup' && <ToPickup t={t} eta={eta} follow={follow} />}
      {view === 'atpickup' && <AtPickup t={t} />}
      {view === 'intrip' && <InTrip t={t} follow={follow} />}
      {view === 'complete' && <Complete t={t} />}
      {view === 'cancelled' && <Notice icon="x" title="Rider cancelled" body="A $5.00 cancellation fee has been added to your earnings." id="driver-cancel-ok" label="Back online" onClick={A.driverDone} />}
    </div>
  );
}
