import { useEffect } from 'react';
import { useTweak } from './flowstage.js';
import { A, PICKUP, PLACES, RIDES, TRIP_PIN, useTrip } from './store.js';
import MapView from './map.jsx';
import { Avatar, CarImg, Icon, Sheet, Star, Stepper, money, price } from './ui.jsx';

const DRIVER = { first: 'Daniel', name: 'Daniel R.', initials: 'DR', rating: '4.92', plate: '7XKL 392' };

function Home() {
  return (
    <>
      <MapView rider still />
      <div className="scrim" />
      <div className="topbar">
        <button className="gcircle" aria-label="Menu"><Icon n="menu" /></button>
        <div className="glass capsule"><Icon n="pin" size={17} /> {PICKUP} <Icon n="down" size={15} /></div>
        <span className="spacer" />
        <button className="gcircle" aria-label="Profile" style={{ background: 'linear-gradient(160deg,#ff9a7a,#c2477a)', color: '#fff', fontWeight: 700 }}>M</button>
      </div>
      <Sheet>
        <button className="inset search" data-fs="where-to" onClick={A.openSearch}>
          <span className="sicon"><Icon n="search" size={19} sw={2.4} /></span>
          <span className="grow">Where to?</span>
          <span className="when"><Icon n="clock" size={15} /> Now</span>
        </button>
        <div className="tiles">
          <div className="tile"><span className="ticon" style={{ background: 'linear-gradient(160deg,#5aa8ff,#2f6bff)' }}><Icon n="home" size={17} /></span><b>Home</b><small>88 Alder Ct</small></div>
          <div className="tile"><span className="ticon" style={{ background: 'linear-gradient(160deg,#2fe0b5,#0d9b7a)' }}><Icon n="work" size={17} /></span><b>Work</b><small>500 Birch Ave</small></div>
          <div className="tile add"><Icon n="plus" /></div>
        </div>
        <div className="promo">
          <span className="tag">This morning</span>
          <b>Premium, 20% off</b>
          <small>Arrive in style. Drivers 2 min away.</small>
          <img src="/cars/premium.webp" alt="" />
        </div>
      </Sheet>
    </>
  );
}

function Search({ t }) {
  const q = t.query.trim().toLowerCase();
  const hits = q ? PLACES.filter((p) => p.name.toLowerCase().includes(q)) : [];
  const hl = (name) => {
    const i = name.toLowerCase().indexOf(q);
    return i < 0 ? name : <>{name.slice(0, i)}<mark>{name.slice(i, i + q.length)}</mark>{name.slice(i + q.length)}</>;
  };
  return (
    <>
      <MapView rider still />
      <Sheet tall>
        <div className="between">
          <button className="gcircle sm" data-fs="back" onClick={A.closeSearch} aria-label="Back"><Icon n="back" /></button>
          <b style={{ fontSize: 17 }}>Plan your ride</b>
          <span style={{ width: 40 }} />
        </div>
        <div className="inset route-inputs">
          <div className="dots"><i className="d1" /><u /><i className="d2" /></div>
          <div className="fields">
            <div className="field dim">{PICKUP}</div>
            <input className="field" data-fs="dest-input" placeholder="Where to?" value={t.query} autoComplete="off"
              onChange={(e) => A.query(e.target.value)} />
          </div>
        </div>
        <div className="list">
          {!q && <>
            <div className="li"><span className="liicon"><Icon n="clock" /></span><div><b>Home</b><small>88 Alder Ct</small></div></div>
            <div className="li"><span className="liicon"><Icon n="clock" /></span><div><b>Work</b><small>500 Birch Ave</small></div></div>
          </>}
          {hits.map((p, i) => (
            <button key={p.name} className="li" data-fs={`result-${i + 1}`} onClick={() => A.chooseDest(p)}>
              <span className={'liicon' + (i === 0 ? ' accent' : '')}><Icon n="pin" /></span>
              <div><b>{hl(p.name)}</b><small>{p.sub}</small></div><em>{p.d}</em>
            </button>
          ))}
          {q && !hits.length && <div className="empty">No places match “{t.query}”</div>}
        </div>
      </Sheet>
    </>
  );
}

function Choose({ t, surge, nearby }) {
  const r = RIDES[t.ride];
  return (
    <>
      <MapView route="B" pickup drop labels={{ pickup: 'Pickup', drop: `${t.dest} · 14 min` }} />
      <div className="scrim" />
      <div className="topbar"><button className="gcircle" data-fs="back" onClick={A.openSearch} aria-label="Back"><Icon n="back" /></button></div>
      <Sheet>
        <div className="between">
          <h2 className="h" style={{ fontSize: 22 }}>Choose a ride</h2>
          <span className="pillstat"><Icon n="clock" size={14} /> 4.8 mi · 14 min</span>
        </div>
        <div className="rides">
          {Object.values(RIDES).map((x) => (
            <button key={x.id} data-fs={`ride-${x.id}`} className={'ride' + (t.ride === x.id ? ' sel' : '')} onClick={() => A.pickRide(x.id)}>
              <CarImg ride={x.id} />
              <div className="rinfo"><b>{x.name}</b><small>{x.mins} min away · <Icon n="user" size={12} /> {x.seats}</small></div>
              <div className="rprice"><b>{money(price(x.id, surge))}</b>{x.id === 'premium' && <span className="faster"><Icon n="bolt" size={10} fill="currentColor" /> Faster</span>}</div>
            </button>
          ))}
        </div>
        <div className="paybar">
          <button className="gbtn paychip"><span className="visa">VISA</span> 4242</button>
          <button className="cta shine" data-fs="request" onClick={() => A.request(price(t.ride, surge), nearby)}>
            <i />Request {r.name}
          </button>
        </div>
      </Sheet>
    </>
  );
}

function Requesting({ t }) {
  return (
    <>
      <MapView pickup radar labels={{ pickup: 'Pickup' }} />
      <div className="scrim" />
      <Sheet>
        <Stepper step={0} />
        <div className="hero-car"><CarImg ride={t.ride} className="" /></div>
        <div className="center" style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <h2 className="h">Finding your driver</h2>
          <p className="sub" style={{ margin: 0 }}>Matching you with nearby {RIDES[t.ride].name} drivers · {money(t.fare)}</p>
        </div>
        <div className="searchbar"><i /></div>
        <button className="gbtn danger" data-fs="cancel-request" onClick={A.riderCancel}>Cancel request</button>
      </Sheet>
    </>
  );
}

function DriverCard({ t }) {
  const r = RIDES[t.ride];
  return (
    <div className="inset carcard">
      <div className="grow">
        <div className="drvrow">
          <Avatar initials={DRIVER.initials} size={46} rating={DRIVER.rating} />
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <b style={{ fontSize: 16 }}>{DRIVER.name}</b>
            <small>{r.car}</small>
          </div>
        </div>
        <span className="plate" style={{ marginTop: 6 }}>{DRIVER.plate}</span>
      </div>
      <CarImg ride={t.ride} />
    </div>
  );
}

function Matched({ t, eta }) {
  return (
    <>
      <MapView route="A" p={t.p} pickup start labels={{ pickup: `Pickup · ${eta} min` }} />
      <div className="scrim" />
      <Sheet>
        <Stepper step={1} />
        <div className="between">
          <div><h2 className="h">{DRIVER.first} is on the way</h2><p className="sub" style={{ marginTop: 4 }}>Meet at {PICKUP}</p></div>
          <span className="eta">{eta}<small>min</small></span>
        </div>
        <DriverCard t={t} />
        <div className="actions">
          <button className="gcircle" aria-label="Message"><Icon n="msg" /></button>
          <button className="gcircle" aria-label="Call"><Icon n="phone" /></button>
          <button className="gcircle" aria-label="Share"><Icon n="share" /></button>
          <button className="gbtn wide danger" data-fs="cancel-trip" onClick={A.riderCancel}>Cancel trip</button>
        </div>
      </Sheet>
    </>
  );
}

function Arrived({ t }) {
  return (
    <>
      <MapView pickup route="A" p={1} labels={{ pickup: 'Your driver is here' }} />
      <div className="scrim" />
      <Sheet>
        <Stepper step={1} />
        <div><h2 className="h">{DRIVER.first} has arrived</h2><p className="sub" style={{ marginTop: 4 }}>{t.pin === TRIP_PIN ? 'PIN verified. Enjoy your ride.' : 'Tell your driver this PIN when you get in'}</p></div>
        <div className={'pin' + (t.pin === TRIP_PIN ? ' ok' : '')}>{TRIP_PIN.split('').map((d, i) => <span key={i}>{d}</span>)}</div>
        <DriverCard t={t} />
        <button className="gbtn danger" data-fs="cancel-trip" onClick={A.riderCancel}>Cancel trip</button>
      </Sheet>
    </>
  );
}

function InTrip({ t }) {
  const pct = Math.round(t.p * 100);
  return (
    <>
      <MapView route="B" p={t.p} drop labels={{ drop: `${t.dest} · 9:58` }} />
      <div className="scrim" />
      <Sheet>
        <Stepper step={2} />
        <div className="tripcard">
          <div className="between">
            <div><small className="kicker" style={{ color: 'rgba(255,255,255,.6)' }}>Arriving</small><div className="h big" style={{ color: '#fff' }}>9:58 <span style={{ fontSize: 20, opacity: .7 }}>AM</span></div></div>
            <div style={{ textAlign: 'right' }}><b style={{ fontSize: 17 }}>{t.dest}</b><br /><small>14 min · 4.8 mi</small></div>
          </div>
          <div className="track"><i style={{ width: `${pct}%` }} /><img src="/cars/top.webp" alt="" style={{ left: `${pct}%` }} /></div>
        </div>
        <div className="actions">
          <button className="gbtn wide"><Icon n="share" size={18} /> Share trip</button>
          <button className="gbtn wide"><Icon n="shield" size={18} /> Safety</button>
        </div>
      </Sheet>
    </>
  );
}

function Complete({ t }) {
  return (
    <div className="full">
      <div className="mesh" />
      <div className="badge"><Icon n="check" size={34} sw={2.6} /></div>
      <div className="center" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        <h2 className="h big">You’ve arrived</h2>
        <p className="sub" style={{ margin: 0 }}>{t.dest} · 9:58 AM</p>
      </div>
      <div className="glass receipt">
        <div><span>Trip fare</span><b>{money(t.fare)}</b></div>
        <div><span>Tip for {DRIVER.first}</span><b>{money(t.tip)}</b></div>
        <div className="tot"><span><span className="visa">VISA</span> 4242</span><b>{money(t.fare + t.tip)}</b></div>
      </div>
      <p className="label">How was {DRIVER.first}?</p>
      <div className="stars">
        {[1, 2, 3, 4, 5].map((n) => <button key={n} data-fs={`star-${n}`} onClick={() => A.rate(n)}><Star on={t.rating >= n} /></button>)}
      </div>
      <div className="chips">
        {[0, 1, 2, 5].map((v) => <button key={v} data-fs={`tip-${v}`} className={'chip' + (t.tip === v ? ' on' : '')} onClick={() => A.tip(v)}>{v ? `$${v}` : 'No tip'}</button>)}
      </div>
      <div className="grow" />
      <button className="cta shine" data-fs="rate-done" onClick={A.riderDone}><i />Done</button>
    </div>
  );
}

function NoDrivers({ t }) {
  return (
    <>
      <MapView pickup radar />
      <div className="scrim" />
      <div className="topbar"><button className="gcircle" data-fs="back" onClick={A.retry} aria-label="Back"><Icon n="back" /></button></div>
      <Sheet>
        <div className="badge warn notice-ico"><Icon n="clock" size={32} /></div>
        <div className="center" style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <h2 className="h">No drivers nearby</h2>
          <p className="sub" style={{ margin: 0 }}>All {RIDES[t.ride].name} drivers are busy right now. Try again in a moment.</p>
        </div>
        <button className="cta" data-fs="retry" onClick={A.retry}>Try again</button>
      </Sheet>
    </>
  );
}

function Cancelled() {
  return (
    <div className="full">
      <div className="mesh warm" />
      <div className="badge warn"><Icon n="x" size={32} sw={2.6} /></div>
      <div className="center" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        <h2 className="h big">Trip cancelled</h2>
        <p className="sub" style={{ margin: 0, maxWidth: 290 }}>Your driver was already on the way, so a cancellation fee applies.</p>
      </div>
      <div className="glass receipt">
        <div className="tot"><span>Cancellation fee</span><b>$5.00</b></div>
      </div>
      <div className="grow" />
      <button className="cta" data-fs="cancel-done" onClick={A.riderDone}>Done</button>
    </div>
  );
}

export default function Rider() {
  const t = useTrip();
  const surge = Number(useTweak('surge', '1'));
  const nearby = String(useTweak('driversNearby', true)) !== 'false';
  const eta = useTweak('eta', '3');
  useEffect(() => { window.Flowstage?.state?.(`Rider · ${t.phase}`); }, [t.phase]);
  useEffect(() => { window.Flowstage?.statusBar?.(null); }, []);

  const done = (t.phase === 'complete' || t.phase === 'cancelled') && t.rDone;
  const phase = done ? 'home' : t.phase;
  return (
    <div className="screen rider">
      {phase === 'home' && <Home />}
      {phase === 'search' && <Search t={t} />}
      {phase === 'choose' && <Choose t={t} surge={surge} nearby={nearby} />}
      {phase === 'requesting' && <Requesting t={t} />}
      {phase === 'arriving' && <Matched t={t} eta={eta} />}
      {phase === 'arrived' && <Arrived t={t} />}
      {phase === 'intrip' && <InTrip t={t} />}
      {phase === 'complete' && <Complete t={t} />}
      {phase === 'nodrivers' && <NoDrivers t={t} />}
      {phase === 'cancelled' && <Cancelled />}
    </div>
  );
}
