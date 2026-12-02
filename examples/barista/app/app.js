// Brew: a tiny coffee-ordering app (phone), a barista queue (desktop) and a kiosk (tablet).
// Plain JS, no build. Every screen is reachable by URL (#/route?seed…) so Flowstage can show it.
// Phone and bar share orders through localStorage + BroadcastChannel, so a flow can drive both.

const DRINKS = [
  { id: 'latte', name: 'Latte', blurb: 'Espresso, steamed milk', price: 4.5, hue: 28 },
  { id: 'flatwhite', name: 'Flat white', blurb: 'Ristretto, velvet milk', price: 4.25, hue: 22 },
  { id: 'coldbrew', name: 'Cold brew', blurb: '18-hour steep, over ice', price: 4.75, hue: 16 },
  { id: 'matcha', name: 'Matcha', blurb: 'Ceremonial grade, oat', price: 5.0, hue: 95 },
  { id: 'cortado', name: 'Cortado', blurb: 'Equal parts espresso + milk', price: 3.75, hue: 30 },
  { id: 'chai', name: 'Chai', blurb: 'House spice blend', price: 4.25, hue: 12 },
];
const SIZES = { S: 0, M: 0.5, L: 1 };
const MILKS = ['Whole', 'Oat', 'Almond'];
const STATUS = ['new', 'preparing', 'ready'];

const fs = window.Flowstage || { tweaks: {}, command() {}, onTweak() {}, onReset() {}, state() {}, target() {} };
const tweak = (k, d) => (fs.tweaks && fs.tweaks[k] !== undefined ? fs.tweaks[k] : d);

// ---------- state ----------
// Seeded URLs (canvas screens) keep their state in memory, apart from the shared store.
let seeded = false;
let mem = null;
const KEY = 'brew:v1';
const blank = () => ({ cart: [], orders: [], name: '', next: 101 });
function load() { if (seeded) return mem; try { return JSON.parse(localStorage.getItem(KEY)) || blank(); } catch { return blank(); } }
function save(s) { if (seeded) { mem = s; return render(); } localStorage.setItem(KEY, JSON.stringify(s)); chan && chan.postMessage('sync'); render(); }
const chan = 'BroadcastChannel' in window ? new BroadcastChannel('brew') : null;
if (chan) chan.onmessage = () => !seeded && render();
window.addEventListener('storage', () => !seeded && render());

// seed format: cart=latte.L.Oat,coldbrew.M.Whole  orders=Sam:latte.L.Oat:preparing;Ana:matcha.M.Oat:new
function parseItem(s) { const [id, size = 'M', milk = 'Whole'] = s.split('.'); const d = DRINKS.find((x) => x.id === id) || DRINKS[0]; return { id, size, milk, price: d.price + SIZES[size] }; }
function seedFrom(q) {
  if (!q.has('cart') && !q.has('orders') && !q.has('name')) { seeded = false; return; }
  seeded = true;
  const s = blank();
  if (q.get('cart')) s.cart = q.get('cart').split(',').map(parseItem);
  if (q.get('name')) s.name = q.get('name');
  if (q.get('orders')) s.orders = q.get('orders').split(';').map((o) => {
    const [name, items, status = 'new'] = o.split(':');
    return { id: s.next++, name, items: items.split(',').map(parseItem), status, at: Date.now() };
  });
  mem = s;
}

// ---------- routing ----------
function route() {
  const raw = location.hash.replace(/^#\/?/, '');
  const [p, q] = raw.split('?');
  const parts = p.split('/').filter(Boolean);
  const kind = document.documentElement.getAttribute('data-fs-kind') || (innerWidth > 1000 ? 'desktop' : innerWidth > 700 ? 'tablet' : 'phone');
  const fallback = kind === 'desktop' ? 'queue' : 'menu';
  return { name: parts[0] || fallback, arg: parts[1], q: new URLSearchParams(q || '') };
}
const go = (h) => { location.hash = h; };
window.addEventListener('hashchange', () => { seedFrom(route().q); render(); });

// ---------- helpers ----------
const $ = (s) => document.querySelector(s);
const money = (n) => '$' + n.toFixed(2);
const total = (items) => items.reduce((a, i) => a + i.price, 0);
const drink = (id) => DRINKS.find((d) => d.id === id);
const cup = (d, size = 44) => `<span class="cup" style="--h:${d.hue};width:${size}px;height:${size}px"><svg viewBox="0 0 24 24" width="${size * 0.5}" height="${size * 0.5}"><path d="M5 8h12v6a5 5 0 0 1-5 5h-2a5 5 0 0 1-5-5z M17 10h1.5a2.5 2.5 0 0 1 0 5H17" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><path d="M8 3c0 1.5 1.5 1.5 1.5 3M12 3c0 1.5 1.5 1.5 1.5 3" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg></span>`;
const soldOut = (id) => id === 'coldbrew' && tweak('soldOut', false);
let toastT;
function toast(msg) { const t = $('#toast'); if (!t) return; t.textContent = msg; t.classList.add('on'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('on'), 2200); }

// ---------- screens ----------
const pick = { size: 'M', milk: 'Whole' };
let appliedFor = null;

function menu(s, r) {
  const loyalty = tweak('loyalty', 'none') === 'stamps';
  const count = s.cart.length;
  return `
  <div class="screen menu">
    <header class="top">
      <div><p class="eyebrow">Good morning${s.name ? ', ' + s.name : ''}</p><h1>What are we brewing?</h1></div>
      <button class="avatar" aria-label="Account">${(s.name || 'B')[0]}</button>
    </header>
    ${loyalty ? `<div class="stamps" data-fs="stamps"><div><b>7 of 9 stamps</b><span>2 more for a free drink</span></div><div class="dots">${'<i class="on"></i>'.repeat(7)}${'<i></i>'.repeat(2)}</div></div>` : ''}
    <div class="chips"><span class="on">Coffee</span><span>Tea</span><span>Seasonal</span><span>Pastries</span></div>
    <ul class="drinks">
      ${DRINKS.map((d) => `
        <li class="${soldOut(d.id) ? 'out' : ''}" data-fs="drink-${d.id}" onclick="openDrink('${d.id}')">
          ${cup(d)}
          <div class="grow"><b>${d.name}</b><span>${soldOut(d.id) ? 'Sold out today' : d.blurb}</span></div>
          <span class="price">${money(d.price)}</span>
        </li>`).join('')}
    </ul>
    ${count ? `<button class="cartbar" data-fs="cart-bar" onclick="go('#/cart')"><span class="badge">${count}</span><span class="grow">View order</span><b>${money(total(s.cart))}</b></button>` : ''}
  </div>`;
}

window.openDrink = (id) => {
  if (soldOut(id)) return toast('Cold brew is sold out today');
  pick.size = 'M'; pick.milk = 'Whole';
  go('#/item/' + id);
};

function item(s, r) {
  const d = drink(r.arg) || DRINKS[0];
  // URL choices apply once per URL, so taps can still change them.
  if (appliedFor !== location.hash) { appliedFor = location.hash; if (r.q.get('size')) pick.size = r.q.get('size'); if (r.q.get('milk')) pick.milk = r.q.get('milk'); }
  const price = d.price + SIZES[pick.size];
  return `
  <div class="screen item">
    <header class="bar"><button class="back" data-fs="back" onclick="go('#/menu')" aria-label="Back">‹</button><span>${d.name}</span><span></span></header>
    <div class="hero" style="--h:${d.hue}">${cup(d, 132)}</div>
    <div class="body">
      <h1>${d.name}</h1><p class="sub">${d.blurb}</p>
      <h3>Size</h3>
      <div class="seg">${Object.keys(SIZES).map((z) => `<button class="${pick.size === z ? 'on' : ''}" data-fs="size-${z}" onclick="setPick('size','${z}')">${z}<small>${SIZES[z] ? '+' + money(SIZES[z]) : ''}</small></button>`).join('')}</div>
      <h3>Milk</h3>
      <div class="opts">${MILKS.map((m) => `<button class="${pick.milk === m ? 'on' : ''}" data-fs="milk-${m.toLowerCase()}" onclick="setPick('milk','${m}')"><i></i>${m}</button>`).join('')}</div>
    </div>
    <footer class="foot"><button class="primary" data-fs="add" onclick="addToOrder('${d.id}')">Add to order · ${money(price)}</button></footer>
  </div>`;
}
window.setPick = (k, v) => { pick[k] = v; render(); };
window.addToOrder = (id) => {
  const s = load();
  s.cart.push({ id, size: pick.size, milk: pick.milk, price: drink(id).price + SIZES[pick.size] });
  save(s);
  go('#/menu');
  toast(`${drink(id).name} added`);
};

function cart(s) {
  const items = s.cart;
  return `
  <div class="screen cart">
    <header class="bar"><button class="back" data-fs="back" onclick="go('#/menu')" aria-label="Back">‹</button><span>Your order</span><span></span></header>
    <div class="body">
      ${items.length ? `<ul class="lines">${items.map((i, n) => `<li>${cup(drink(i.id), 40)}<div class="grow"><b>${drink(i.id).name}</b><span>${i.size} · ${i.milk} milk</span></div><span>${money(i.price)}</span></li>`).join('')}</ul>`
        : `<p class="empty">Nothing here yet.</p>`}
      <label class="field"><span>Name for the cup</span><input data-fs="name" placeholder="e.g. Sam" value="${s.name || ''}" oninput="setName(this.value)"></label>
      <div class="sum"><span>Pickup</span><b>Brew · Main St</b></div>
      <div class="sum"><span>Ready in about</span><b>${tweak('wait', 6)} min</b></div>
      <div class="sum total"><span>Total</span><b>${money(total(items))}</b></div>
    </div>
    <footer class="foot"><button class="primary" data-fs="place" ${items.length ? '' : 'disabled'} onclick="placeOrder()">Place order</button></footer>
  </div>`;
}
let nameDraft = null;
window.setName = (v) => { nameDraft = v; };
window.placeOrder = () => {
  const s = load();
  s.name = (nameDraft ?? s.name) || 'Guest';
  const o = { id: s.next++, name: s.name, items: s.cart, status: 'new', at: Date.now() };
  s.orders.push(o); s.cart = []; nameDraft = null;
  save(s);
  go('#/status/' + o.id);
};

function status(s, r) {
  const o = s.orders.find((x) => String(x.id) === r.arg) || s.orders[s.orders.length - 1];
  if (!o) return `<div class="screen"><p class="empty">No order.</p></div>`;
  const i = STATUS.indexOf(o.status);
  const titles = ['We got your order', 'Your drink is being made', 'Ready for pickup'];
  return `
  <div class="screen status s-${o.status}">
    <header class="bar"><button class="back" data-fs="back" onclick="go('#/menu')" aria-label="Back">‹</button><span>Order #${o.id}</span><span></span></header>
    <div class="body">
      <div class="ring ${o.status}" data-fs="status">${o.status === 'ready' ? '✓' : cup(drink(o.items[0].id), 96)}</div>
      <h1>${titles[i]}</h1>
      <p class="sub">${o.status === 'ready' ? `At the counter, under <b>${o.name}</b>.` : `About ${tweak('wait', 6)} min · Brew, Main St`}</p>
      <ol class="track">${['Received', 'Preparing', 'Ready'].map((t, n) => `<li class="${n <= i ? 'on' : ''}"><i></i>${t}</li>`).join('')}</ol>
      <ul class="lines">${o.items.map((it) => `<li>${cup(drink(it.id), 36)}<div class="grow"><b>${drink(it.id).name}</b><span>${it.size} · ${it.milk}</span></div></li>`).join('')}</ul>
    </div>
    ${o.status === 'ready' ? `<footer class="foot"><button class="primary" data-fs="picked" onclick="go('#/menu')">I've got it</button></footer>` : ''}
  </div>`;
}

function queue(s) {
  const cols = [['new', 'New'], ['preparing', 'Preparing'], ['ready', 'Ready']];
  return `
  <div class="screen queue">
    <aside class="nav"><div class="logo">Brew <span>Bar</span></div><a class="on">Queue</a><a>Menu</a><a>Stock</a><a>Reports</a></aside>
    <main>
      <header class="qtop"><div><h1>Order queue</h1><p class="sub">Main St · ${s.orders.filter((o) => o.status !== 'ready').length} open</p></div><div class="pill">Avg wait ${tweak('wait', 6)} min</div></header>
      <div class="cols">${cols.map(([k, t]) => {
        const list = s.orders.filter((o) => o.status === k);
        return `<section class="col"><h2>${t}<span>${list.length}</span></h2>
          ${list.map((o) => `<article class="ticket ${k}" data-fs="order-${o.id}">
            <header><b>#${o.id} · ${o.name}</b><span>${new Date(o.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</span></header>
            <ul>${o.items.map((i) => `<li>${drink(i.id).name} <span>${i.size} · ${i.milk}</span></li>`).join('')}</ul>
            ${k === 'new' ? `<button class="primary sm" data-fs="start-${o.id}" onclick="advance(${o.id})">Start</button>` : k === 'preparing' ? `<button class="primary sm ok" data-fs="ready-${o.id}" onclick="advance(${o.id})">Mark ready</button>` : `<span class="done">Waiting for pickup</span>`}
          </article>`).join('') || `<p class="empty">No orders</p>`}
        </section>`;
      }).join('')}</div>
    </main>
  </div>`;
}
window.advance = (id) => {
  const s = load();
  const o = s.orders.find((x) => x.id === id);
  if (!o) return;
  o.status = STATUS[Math.min(2, STATUS.indexOf(o.status) + 1)];
  save(s);
};

const SCREENS = { menu, item, cart, status, queue };

// ---------- render ----------
function render() {
  const r = route();
  const s = load();
  const view = (SCREENS[r.name] || menu)(s, r);
  document.documentElement.style.setProperty('--accent', tweak('brand', '#6b3f1d'));
  $('#root').innerHTML = view + '<div id="toast"></div>';
  fs.state && fs.state(r.name + (r.arg ? ' · ' + r.arg : ''));
  // The phone sees its order move as the bar works on it.
  const mine = s.orders[s.orders.length - 1];
  if (r.name === 'status' && mine && lastSeen && lastSeen.id === mine.id && lastSeen.status !== mine.status && mine.status === 'ready') toast('Your order is ready');
  lastSeen = mine && { id: mine.id, status: mine.status };
}
let lastSeen = null;

// ---------- Flowstage hooks (no-ops outside Flowstage) ----------
fs.onTweak(() => render());
fs.onReset(() => { if (!seeded) localStorage.setItem(KEY, JSON.stringify(blank())); pick.size = 'M'; pick.milk = 'Whole'; nameDraft = null; location.hash = route().name === 'queue' || document.documentElement.getAttribute('data-fs-kind') === 'desktop' ? '#/queue' : '#/menu'; render(); });
fs.command('advanceNext', () => { const s = load(); const o = s.orders.find((x) => x.status !== 'ready'); if (o) window.advance(o.id); return !!o; });
fs.command('resetOrders', () => { save(blank()); return true; });
fs.command('incomingOrder', ({ name = 'Ana', drink: d = 'matcha' } = {}) => {
  const s = load();
  s.orders.push({ id: s.next++, name, items: [parseItem(`${d}.M.Oat`)], status: 'new', at: Date.now() });
  save(s); return true;
});

seedFrom(route().q);
render();
