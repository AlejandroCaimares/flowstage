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
const cup = (d, size = 44) => `<span data-fs-component="Cup" data-fs-swap-prop="Drink icon" data-fs-variant="Drink=${d.name}, Size=${size}" class="cup" style="--h:${d.hue};width:${size}px;height:${size}px"><svg viewBox="0 0 24 24" width="${size * 0.5}" height="${size * 0.5}"><path d="M5 8h12v6a5 5 0 0 1-5 5h-2a5 5 0 0 1-5-5z M17 10h1.5a2.5 2.5 0 0 1 0 5H17" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><path d="M8 3c0 1.5 1.5 1.5 1.5 3M12 3c0 1.5 1.5 1.5 1.5 3" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg></span>`;
const soldOut = (id) => id === 'coldbrew' && tweak('soldOut', false);
let toastT;
function toast(msg) { const t = $('#toast'); if (!t) return; t.textContent = msg; t.classList.add('on'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('on'), 2200); }

// ---------- components: the UI the screens share, in the app's own plain-JS idiom ----------
function backBar(title) {
  return `<header data-fs-component="BackBar" class="bar"><button class="back" data-fs="back" onclick="go('#/menu')" aria-label="Back">‹</button><span>${title}</span><span></span></header>`;
}
function emptyState(message) { return `<p data-fs-component="EmptyState" class="empty">${message}</p>`; }
function drinkRow(d, { out = false } = {}) {
  return `<li data-fs-component="DrinkRow" data-fs-variant="Drink=${d.name}, State=${out ? 'Sold out' : 'Available'}" class="${out ? 'out' : ''}" data-fs="drink-${d.id}" onclick="openDrink('${d.id}')">
    ${cup(d)}
    <div class="grow"><b>${d.name}</b><span>${out ? 'Sold out today' : d.blurb}</span></div>
    <span class="price">${money(d.price)}</span>
  </li>`;
}
function orderLine(item, { size = 40, price = true, milkLabel = true } = {}) {
  return `<li data-fs-component="OrderLine">${cup(drink(item.id), size)}<div class="grow"><b>${drink(item.id).name}</b><span>${item.size} · ${item.milk}${milkLabel ? ' milk' : ''}</span></div>${price ? `<span>${money(item.price)}</span>` : ''}</li>`;
}
function orderBar(s) {
  return `<button data-fs-component="OrderBar" class="cartbar" data-fs="cart-bar" onclick="go('#/cart')">${brewBadge({ text: s.cart.length, count: true })}<span class="grow">View order</span><b>${money(total(s.cart))}</b></button>`;
}
function sizeControl() {
  return `<div data-fs-component="SizeControl" class="seg">${Object.keys(SIZES).map((z) => `<button class="${pick.size === z ? 'on' : ''}" data-fs="size-${z}" onclick="setPick('size','${z}')">${z}<small>${SIZES[z] ? '+' + money(SIZES[z]) : ''}</small></button>`).join('')}</div>`;
}
function milkControl() {
  return `<div data-fs-component="MilkControl" class="opts">${MILKS.map((m) => `<button class="${pick.milk === m ? 'on' : ''}" data-fs="milk-${m.toLowerCase()}" onclick="setPick('milk','${m}')"><i></i>${m}</button>`).join('')}</div>`;
}
function statusRing(o) {
  return `<div data-fs-component="StatusRing" data-fs-variant="State=${o.status}" class="ring ${o.status}" data-fs="status">${o.status === 'ready' ? '✓' : cup(drink(o.items[0].id), 96)}</div>`;
}
function statusTrack(index) {
  return `<ol data-fs-component="StatusTrack" class="track">${['Received', 'Preparing', 'Ready'].map((t, n) => `<li class="${n <= index ? 'on' : ''}"><i></i>${t}</li>`).join('')}</ol>`;
}
function ticket(o, kind) {
  return `<article data-fs-component="Ticket" data-fs-variant="State=${kind}" class="ticket ${kind}" data-fs="order-${o.id}">
    <header><b>#${o.id} · ${o.name}</b><span>${new Date(o.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</span></header>
    <ul>${o.items.map((i) => `<li>${drink(i.id).name} <span>${i.size} · ${i.milk}</span></li>`).join('')}</ul>
    ${kind === 'ready' ? '<span class="done">Waiting for pickup</span>' : primaryButton({
      label: kind === 'new' ? 'Start' : 'Mark ready', fs: (kind === 'new' ? 'start-' : 'ready-') + o.id,
      action: `advance(${o.id})`, small: true, ok: kind === 'preparing',
    })}
  </article>`;
}
function primaryButton({ label, fs, action, disabled = false, small = false, ok = false }) {
  return `<button data-fs-component="PrimaryButton" data-fs-variant="Size=${small ? 'Compact' : 'Regular'}, Tone=${ok ? 'Success' : 'Primary'}" data-fs-text-prop="Label" class="primary${small ? ' sm' : ''}${ok ? ' ok' : ''}" data-fs="${fs}"${disabled ? ' disabled' : ''} onclick="${action}">${label}</button>`;
}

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
      ${brewAvatar({ name: s.name || 'B', account: true })}
    </header>
    ${loyalty ? `<div class="stamps" data-fs="stamps"><div><b>7 of 9 stamps</b><span>2 more for a free drink</span></div><div class="dots">${'<i class="on"></i>'.repeat(7)}${'<i></i>'.repeat(2)}</div></div>` : ''}
    <div class="chips"><span class="on">Coffee</span><span>Tea</span><span>Seasonal</span><span>Pastries</span></div>
    <ul class="drinks">
      ${DRINKS.map((d) => drinkRow(d, { out: soldOut(d.id) })).join('')}
    </ul>
    ${count ? orderBar(s) : ''}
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
    ${backBar(d.name)}
    <div class="hero" style="--h:${d.hue}">${cup(d, 132)}</div>
    <div class="body">
      <h1>${d.name}</h1><p class="sub">${d.blurb}</p>
      <h3>Size</h3>
      ${sizeControl()}
      <h3>Milk</h3>
      ${milkControl()}
    </div>
    <footer class="foot">${primaryButton({ label: `Add to order · ${money(price)}`, fs: 'add', action: `addToOrder('${d.id}')` })}</footer>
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
    ${backBar('Your order')}
    <div class="body">
      ${items.length ? `<ul class="lines">${items.map((i) => orderLine(i)).join('')}</ul>` : emptyState('Nothing here yet.')}
      ${brewTextField({ label: 'Name for the cup', placeholder: 'e.g. Sam', value: s.name, cart: true })}
      <div class="sum"><span>Pickup</span><b>Brew · Main St</b></div>
      <div class="sum"><span>Ready in about</span><b>${tweak('wait', 6)} min</b></div>
      <div class="sum total"><span>Total</span><b>${money(total(items))}</b></div>
    </div>
    <footer class="foot">${primaryButton({ label: 'Place order', fs: 'place', action: 'placeOrder()', disabled: !items.length })}</footer>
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
  if (!o) return `<div class="screen">${emptyState('No order.')}</div>`;
  const i = STATUS.indexOf(o.status);
  const titles = ['We got your order', 'Your drink is being made', 'Ready for pickup'];
  return `
  <div class="screen status s-${o.status}">
    ${backBar(`Order #${o.id}`)}
    <div class="body">
      ${statusRing(o)}
      <h1>${titles[i]}</h1>
      <p class="sub">${o.status === 'ready' ? `At the counter, under <b>${o.name}</b>.` : `About ${tweak('wait', 6)} min · Brew, Main St`}</p>
      ${statusTrack(i)}
      <ul class="lines">${o.items.map((it) => orderLine(it, { size: 36, price: false, milkLabel: false })).join('')}</ul>
    </div>
    ${o.status === 'ready' ? `<footer class="foot">${primaryButton({ label: "I've got it", fs: 'picked', action: "go('#/menu')" })}</footer>` : ''}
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
          ${list.map((o) => ticket(o, k)).join('') || emptyState('No orders')}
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

// ---------- component gallery: #/__components?name=… ----------
function buttonPreview() {
  const params = new URLSearchParams(location.search);
  const enabled = (key, fallback=false) => (params.get('fs.'+key) ?? String(fallback)) === 'true';
  const state = params.get('fs.state') || 'Default';
  const loading = state === 'Loading';
  const text = document.createElement('span');
  text.setAttribute('data-fs-text-prop','Label');
  text.textContent = params.get('fs.label') || 'Add to order';
  const icon = loading ? '<span class="brew-spinner" aria-hidden="true"></span>' : enabled('icon',true)
    ? '<svg data-fs-visible-prop="Leading icon" aria-hidden="true" width="16" height="16" viewBox="0 0 16 16"><path d="M8 2v12M2 8h12" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>' : '';
  const button = primaryButton({label:icon+text.outerHTML,fs:'preview-button',small:enabled('small'),ok:enabled('ok'),
    disabled:loading || state==='Disabled',action:'previewClick(this)'});
  const style = ['Hover','Pressed','Focus','Loading'].includes(state) ? state.toLowerCase() : 'normal';
  return `<div class="brew-button ${style}${enabled('fullWidth') ? ' wide' : ''}">${button}<output aria-live="polite"></output></div>`;
}
function previewClick(button) {
  const output = button.nextElementSibling;
  const count = Number(output.dataset.count || 0)+1;
  output.dataset.count = count;
  output.textContent = count===1 ? 'Clicked' : 'Clicked × '+count;
  clearTimeout(output.timer);
  output.timer = setTimeout(()=>output.textContent='',1200);
}
let previewStep = 0;
function nextPreviewStep() { previewStep = (previewStep+1)%3; render(); }
function blockPreview(name) {
  const action = (label,onclick)=>primaryButton({label,action:onclick,fs:'block-action',small:true});
  const sample = parseItem('latte.L.Oat');
  const content = {
    DrinkBuilder:()=>sizeControl()+action('Add latte · '+money(DRINKS[0].price+SIZES[pick.size]),"toast('Latte added')"),
    OrderSummary:()=>'<ul class="lines">'+orderLine(sample)+'</ul>'+action('Place order · '+money(sample.price),"toast('Order confirmed')"),
    PickupProgress:()=>statusTrack(previewStep)+action(['Start preparing','Mark ready','Start over'][previewStep],'nextPreviewStep()'),
  };
  return '<div class="brew-block">'+content[name]()+'</div>';
}
const GALLERY = {
  ...primitiveGallery,
  DrinkBuilder: {title:'Drink builder',render:()=>blockPreview('DrinkBuilder')},
  OrderSummary: {title:'Order summary',render:()=>blockPreview('OrderSummary')},
  PickupProgress: {title:'Pickup progress',render:()=>blockPreview('PickupProgress')},
  Cup: { title: 'Cup', render: () => `<div class="gallery-row">${cup(DRINKS[0])}${cup(DRINKS[3], 72)}${cup(DRINKS[4], 96)}</div>` },
  DrinkRow: { title: 'Drink row', render: () => `<ul class="drinks">${drinkRow(DRINKS[0])}${drinkRow(DRINKS[2], { out: true })}</ul>` },
  PrimaryButton: { title: 'Primary button', render: buttonPreview },
  OrderLine: { title: 'Order line', render: () => `<ul class="lines">${orderLine(parseItem('latte.L.Oat'))}${orderLine(parseItem('matcha.S.Whole'))}</ul>` },
  OrderBar: { title: 'Order bar', render: () => orderBar({ cart: [parseItem('latte.L.Oat')] }) },
  SizeControl: { title: 'Size control', render: () => `<h3>Size</h3>${sizeControl()}` },
  MilkControl: { title: 'Milk control', render: () => `<h3>Milk</h3>${milkControl()}` },
  StatusRing: { title: 'Status ring', render: () => `<div class="gallery-status">${statusRing({ status: 'preparing', items: [parseItem('latte.L.Oat')] })}</div>` },
  StatusTrack: { title: 'Status track', render: () => statusTrack(1) },
  Ticket: { title: 'Queue ticket', render: () => `<section class="col">${ticket({ id: 101, name: 'Sam', status: 'new', at: Date.now(), items: [parseItem('latte.L.Oat')] }, 'new')}</section>` },
  BackBar: { title: 'Back bar', render: () => backBar('Your order') },
};

function gallery(s, r) {
  const name = r.q.get('name');
  if (!name) return `
  <div class="screen gallery">
    <header class="bar"><span>Components</span><span></span></header>
    <div class="body">
      <h1>Components</h1>
      <p class="sub">${Object.keys(GALLERY).length} pieces used by the Brew screens.</p>
      <div class="gallery-grid">${Object.entries(GALLERY).map(([key, c]) => `<a class="gallery-card" data-fs="component-${key}" href="#/__components?name=${encodeURIComponent(key)}"><b>${key}</b><span>${c.title}</span></a>`).join('')}</div>
    </div>
  </div>`;
  const c = GALLERY[name];
  if (!c) return `<div class="screen gallery gallery-item">${emptyState('No such component.')}</div>`;
  if (name === 'PrimaryButton') return buttonPreview();
  if (Object.hasOwn(primitiveGallery,name) || ['DrinkBuilder','OrderSummary','PickupProgress'].includes(name)) return c.render();
  return `<div class="screen gallery gallery-item"><div class="gallery-stage">${c.render()}</div></div>`;
}

const SCREENS = { menu, item, cart, status, queue, __components: gallery };

// ---------- render ----------
function render() {
  const r = route();
  const s = load();
  document.documentElement.classList.toggle('catalog-preview',r.name==='__components' && !!fs.env?.catalogPreview);
  const view = (SCREENS[r.name] || menu)(s, r);
  document.documentElement.style.setProperty('--accent', tweak('brand', '#6b3f1d'));
  $('#root').innerHTML = view + '<div id="toast"></div>';
  if (r.name==='__components') {
    connectPrimitive();
    const target=document.querySelector('.brew-block,.brew-button .primary,.gallery-stage > :first-child,.pr-stage :is([data-fs="preview-control"],.pr-badge,.pr-avatar,progress,[role=tablist],fieldset,.empty)');
    target?.setAttribute('data-fs-spec','');
  }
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
