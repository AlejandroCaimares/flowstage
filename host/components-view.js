import { createComponentBrowser } from './component-browser.js';
import { componentSet } from './component-set.js';
import { placeOnBoard } from './component-studio.js';
import { canvasFrames } from './canvas-frames.js';
import { newId } from './comments-core.js';
import { componentKinds, sectionOf, componentDevice, matchesStory, COMPONENT_DEVICE, canSetStoryArg, COMPONENT_BRIDGE, formatStoryArgChange, groupStories, preparedStory, storyArgsTaskText } from './components-core.js';
import { compareHash } from './compare-core.js';
import { openLibraryConnect, openStorybookConnect, uploadFiles } from './connect-view.js';
import { fitPreview, resizePreview } from './component-size.js';
import { createFrame } from './frame.js';
import { gridHash } from './grid-core.js';
import { SOURCE_ICONS, emptyState } from './empty-state.js';
import { loadLibrary, openPullDialog } from './library-view.js';
import { menu } from './menu.js';
import { contextMenu } from './context-menu.js';
import { h } from './util.js';
import { pageLayout } from './page-layout.js';
import { pageComments } from './page-comments.js';
import { COMPONENT, pageTree } from './page-tree.js';

const SEARCH = '<svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"><circle cx="7" cy="7" r="4.25"/><path d="m10 10 3.5 3.5"/></svg>';
const TB_SEARCH = '<svg width="18" height="18" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"><circle cx="7" cy="7" r="4.25"/><path d="m10 10 3.5 3.5"/></svg>';
const CLOSE = '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M4 4l8 8M12 4l-8 8"/></svg>';

export function createComponentsView(ctx, { pageId, refreshProps }) {
  const catalog = ctx.components;
  const status = h('p', { class: 'muted', role: 'status' });
  const help = h('details', { class: 'cp-help' },
    h('summary', null, 'Enable Design in Storybook'),
    h('p', null, 'Copy the Flowstage bridge into Storybook’s static files and add this line to .storybook/preview-head.html. Rebuild or restart Storybook.'),
    h('code', null, COMPONENT_BRIDGE));
  const nav = h('nav', { class: 'tk-nav', 'aria-label': 'Component groups' });
  const main = h('div', { class: 'tk-main' });
  const usageNote = h('p', { class: 'cp-usage-note', hidden: true });
  const el = h('div', { class: 'tk-view cp-view', hidden: true },
    h('header', { class: 'tk-head' }, h('div', { class: 'tk-title' }, h('h1', null, 'Components'), status, usageNote), help),
    h('div', { class: 'tk-body' }, nav, main));
  const searchBar = h('div', { class: 'tk-searchbar', role: 'search', hidden: true }); // the Board's search: opened from the toolbar
  el.append(searchBar);
  let scheduler, hovered=null, searchOpen=false, focusSearch=false;
  const layout = pageLayout(ctx, el, { change: () => selected?.el, onViewChange:()=>{scheduler?.schedule();paintSearchBar();ctx.renderTopbar?.();},
    navigateView:view=>ctx.go(browser.indexHash(view,search)) });
  main.addEventListener('transitionend',()=>scheduler?.schedule());
  const notice = h('div', { class: 'pgl-notice', role: 'status', hidden: true });
  const jump=h('nav',{class:'cp-jump','aria-label':'Browse component library',hidden:true});
  const browser=createComponentBrowser(ctx,pageId,refreshProps);
  let browseKey=null, search='';
  const grouping = () => ctx.prefs.componentGroup;
  const fit = () => ctx.prefs.componentSize !== 'fixed';
  const switcher = (label, key, options) => h('label',null,label+' ',h('select',{'aria-label':label,
    onchange:event=>{ctx.prefs[key]=event.target.value;ctx.savePrefs();void load();}},
    options.map(([value,title])=>h('option',{value,selected:ctx.prefs[key]===value},title))));
  const groupSwitch = () => switcher('Group by','componentGroup',[['type','Type'],['category','Category']]);
  function filterBoard() {
    const visible = cards.filter(card => matchesStory(card.screen,search));
    const matches = new Set(visible);
    for (const card of cards) card.el.hidden = !matches.has(card);
    for (const section of main.querySelectorAll('.tk-section')) {
      const items = [...section.querySelectorAll('.cp-card')];
      if (items.length) section.hidden = items.every(item=>item.hidden);
    }
    for (const button of jump.querySelectorAll('[data-section]')) button.hidden=!!document.getElementById(button.dataset.section)?.hidden;
    for (const option of jump.querySelectorAll('option[value]')) {
      const card=lookup(option.value);
      if (card) option.hidden=card.el.hidden;
    }
    status.textContent = visible.length+' of '+cards.length+' match';
    for (const count of [jump.querySelector('.cp-match-count'), searchBar.querySelector('.cp-match-count')]) {
      if (count) count.textContent = status.textContent;
    }
    for (const group of main.querySelectorAll('[data-component-group]')) sizeGroup(group);
    layout.reflow();
    scheduler?.schedule();
    refreshTree();
    return visible;
  }
  // ---------- search (Board): a floating bar from the toolbar ----------
  function searchInput() {
    const input=h('input',{class:'tk-search',type:'search',value:search,placeholder:'Search components…','aria-label':'Search components','data-fs':'board-search',
      oninput:()=>{search=input.value;filterBoard();history.replaceState(null,'',browser.indexHash('board',search));ctx.renderTopbar?.();},
      onkeydown:e=>{if(e.key==='Enter'){const card=filterBoard()[0];if(card){setSelection(card);layout.focus(card.el);}}}});
    return input;
  }
  function paintSearchBar() {
    searchBar.hidden = !searchOpen || layout.mode() !== 'board' || el.classList.contains('cp-browsing');
    if (searchBar.hidden) return;
    const typing = searchBar.contains(document.activeElement) && document.activeElement.classList.contains('tk-search');
    searchBar.replaceChildren(
      h('label', { class: 'tk-searchbox' }, h('span', { html: SEARCH, 'aria-hidden': 'true' }), searchInput()),
      h('span', { class: 'cp-match-count', role: 'status' }, status.textContent),
      h('button', { type: 'button', class: 'tk-copy', title: 'Close (Esc)', 'aria-label': 'Close search', html: CLOSE, onclick: () => toggleSearch(false) }));
    if (typing || focusSearch) { searchBar.querySelector('.tk-search')?.focus(); focusSearch = false; }
  }
  function toggleSearch(on = !searchOpen) {
    searchOpen = on; focusSearch = on;
    paintSearchBar();
    ctx.renderTopbar?.(); // the toolbar's Search button shows whether it is open
  }
  function toolbarItems() {
    if (layout.mode() !== 'board' || browseKey !== null || !cards.length) return [];
    return [{ label: 'Search components', key: '/', icon: TB_SEARCH, pressed: searchOpen, dot: !!search.trim(), onclick: () => toggleSearch() }];
  }
  el.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && searchOpen && e.target.closest('.tk-searchbar')) { e.stopPropagation(); toggleSearch(false); return; }
    if (e.key === '/' && !e.target.closest('input, textarea')) { e.preventDefault(); if (layout.mode() === 'board' && browseKey === null) toggleSearch(true); }
  });
  function sizeGroup(group) {
    if(!group || !fit()) return;
    const width=Math.max(0,...[...group.querySelectorAll('.cp-card:not([hidden]) .cv-frame')].map(frame=>parseFloat(frame.style.width) || 0));
    group.style.setProperty('--cp-section-min',width+44+'px');
  }
  function applySize(card, device) {
    resizePreview(card.frame,device,card.frameBox);
    card.pins.style.width=device.w+'px'; card.pins.style.height=device.h+'px';
    const comments=card.pins.querySelector('.cm-layer');
    if(comments){comments.style.width=device.w+'px'; comments.style.height=device.h+'px';}
    card.geometry=(card.geometry || 0)+1;
    sizeGroup(card.el.closest('[data-component-group]'));
    layout.reflow();
  }
  function rememberSize(card,size) {
    card.measured=true;
    card.measurePicture=false;
    ctx.prefs.componentSizes[card.screen.id]={size,hash:card.screen.builtHash,v:2};
    ctx.savePrefs();
  }
  async function measureCard(card) {
    const f = card.frame, iframe = f.iframe;
    if (!fit() || card.screen.entry?.size || card.measuring || card.measured || !f.bridge) return;
    card.measuring=true;
    const current=()=>card.el.isConnected && f.iframe===iframe && f.bridge && fit() && !card.measured;
    try {
      const size=await fitPreview(f,device=>{
        applySize(card,device);
        scheduler?.invalidatePicture(card);
      },current);
      if (size && current()) rememberSize(card,size);
    } finally {card.measuring=false;scheduler?.schedule();}
  }
  el.append(notice,jump,browser.el);
  const treeOpen = new Set(['root']);
  const knownGroups = new Set();
  function refreshTree() {
    for (const story of data?.stories || []) {
      const key='g:'+sectionOf(story,grouping());
      if (!knownGroups.has(key) || story.id===browseKey) treeOpen.add(key);
      knownGroups.add(key);
    }
    ctx.refreshLayers?.();
    if (browseKey && browseKey!=='grid' && browseKey!=='list') requestAnimationFrame(()=>{
      const activeRow=document.querySelector('.cv-layers .lt-row.on');
      activeRow?.scrollIntoView({block:'nearest'});
    });
  }
  pageComments(ctx, el, { view: 'components', pageId }); // the comment cursor works on this page
  el.addEventListener('contextmenu', (e) => {
    if (e.target.closest('.cp-card, input, textarea, select, button, a, .fs-menu')) return;
    e.preventDefault();
    const items = [{ label: 'Reload components', hint: 'R', run: () => load(true) }];
    if (data && canRequestGallery() && !galleryTask()) items.push({ sep: true }, { label: 'Add a components gallery route', run: () => void addGalleryTask() });
    contextMenu({ x: e.clientX, y: e.clientY, label: 'Components page', items });
  });

  let cards = [], selected = null, generation = 0, active = false, currentPage;
  let focusId, data, sending = false, usageUnsub = null;
  let library = null;
  const storyTasks = new Map();
  const canSendStoryTask = () => !ctx.static && !ctx.guest;
  const resize = new ResizeObserver(() => scheduler?.schedule());
  const anchor = (screen) => ({ view: 'canvas', page: pageId(), screen });
  const setSelection = (card) => {
    if (!card || selected === card) return;
    selected?.el.classList.remove('on');
    selected?.name.setAttribute('aria-pressed', 'false');
    selected = card;
    selected.el.classList.add('on');
    selected.name.setAttribute('aria-pressed', 'true');
    refreshTree();
    ctx.tweaksPanel?.refresh();
    refreshProps?.();
    scheduler?.schedule();
  };
  const lookup = (id) => cards.find((card) => card.screen.id === id);
  const values = (card) => catalog.values(card.screen.id);

  function onMessage(event) {
    const card = cards.find((c) => c.frame.iframe?.isConnected && c.frame.iframe.contentWindow === event.source);
    if (!card?.screen.storyId || !card.frame.url) return;
    const url = new URL(card.frame.url);
    if (url.origin !== event.origin) return;
    const story = preparedStory(event.data, { allowCurrentArgs: !url.searchParams.has('args') });
    if (story?.id === card.screen.storyId && catalog.prepared(card.screen, story)) {
      if (catalog.url(card.screen, card.frame.device) !== card.frame.url) scheduler?.refresh(card);
      paintStorySync(card);
      if (selected === card) {ctx.tweaksPanel?.refresh(); refreshProps?.();}
    }
  }

  function cardOf(screen) {
    const saved=ctx.prefs.componentSizes[screen.id];
    const cached=saved?.v===2 && saved?.hash===screen.builtHash ? saved.size : undefined;
    const d = fit() ? componentDevice(screen.entry?.size || cached) : {...COMPONENT_DEVICE};
    const f = createFrame({ device: d, theme: ctx.prefs.theme, chrome: false, defer: true, readyTimeout: ctx.manifest.app?.readyTimeout,
      onEvent(_, msg) {
        if (msg.event === 'ready') {
          ctx.comments.paint();
          paintBridge(card);
          void measureCard(card);
        }
      } });
    f.envExtra = { frozen: false };
    const pic = h('div', { class: 'cv-card-picture', 'aria-hidden': 'true' });
    const frameBox = h('div', { class: 'cv-frame cv-virtual', style: `width:${f.outerW}px;height:${f.outerH}px` }, f.el, pic);
    const pins = h('div', { class: 'cv-pins' },
      ctx.comments.layer({
        get w(){return d.w;}, get h(){return d.h;}, get device(){return d.id;}, key: 'card:' + screen.id, shows: () => screen.id,
        resolve: (target) => f.bridge ? f.rpc('rect', { target }, 1500).then((r) => r ? { x: r.x + r.w / 2, y: r.y + r.h / 2 } : null).catch(() => null) : card.rects?.[target],
        inspect: (x, y, how) => f.bridge ? f.rpc('inspect', { x, y, ...how }, 1500) : null,
        epoch: () => `${scheduler?.epoch()}:${card.geometry ?? 0}:${f.bridge}`,
        anchor: () => anchor(screen.id),
        match: (c) => c.anchor.screen === screen.id && c.anchor.view !== 'flow',
      }),
      ctx.design.layer(f, { anchor: () => anchor(screen.id), name: () => screen.title }));
    const designLayer = pins.querySelector('.ds-layer');
    pins.style.cssText = `width:${d.w}px;height:${d.h}px`;
    frameBox.append(pins);
    const name = h('button', { class: 'cp-name', type: 'button', title: screen.title, 'aria-pressed': 'false',
      onclick: () => { setSelection(card); ctx.openProperties(); } }, screen.title);
    const usage = h('button', { class: 'cp-usage', type: 'button', hidden: true, 'data-fs': 'story-used-' + screen.id,
      onclick: (event) => { event.stopPropagation(); openUsage(card); } });
    const bridge = h('span', { class: 'cp-bridge', hidden: true }, 'Inspection unavailable');
    const signoff = h('span', { class: 'cp-signoff' });
    const figmaImg = h('img', { alt: `Figma render of ${screen.title}` });
    const figmaCap = h('figcaption', null, h('span', { class: 'cp-figma-label' }, 'Figma'), screen.figmaVia === 'code-connect' ? h('span', { class: 'muted' }, ' · Code Connect') : null);
    const figmaFig = h('figure', { class: 'cp-figma-shot', hidden: true }, figmaImg, figmaCap);
    const body = h('div', { class: 'cp-card-body' }, frameBox, figmaFig);
    const openFigma = screen.figma
      ? h('a', { class: 'cp-figma-open', href: screen.figma, target: '_blank', rel: 'noopener', title: 'Open this story in Figma' }, 'Figma reference ↗') : null;
    const actions = menu({ title: 'Story actions', align: 'right', items: [
      {value:'details',label:'Component details'},
      ...(ctx.board.editable() && !ctx.guest ? [{value:'place',label:'Add to board'}] : []),
      ...(screen.storyId || screen.controls?.length ? [{ value: 'args', label: 'Edit args' }, { value: 'grid', label: 'State grid' }] : []),
      ...(screen.figma ? [{ value: 'figma', label: 'Open in Figma' }] : []),
      ...(screen.figmaNodeId ? [{ value: 'figma-compare', label: 'Compare with Figma' }] : []),
      ...(data.stories.length > 1 ? [{ value: 'compare', label: 'Compare with…' }] : []),
      { value: 'preview', label: 'Open preview' },
    ], value: 'actions', onPick: (value) => action(value, card) });
    actions.querySelector('.fs-menu-cur').textContent = '⋯';
    actions.setAttribute('aria-label', 'Story actions');
    const sync = screen.storyId && !screen.external ? storySyncControls(screen) : null;
    const external = screen.external ? h('span', { class: 'tk-badge cp-source-chip', title: 'External · Where-used and Figma links are available for project stories' }, 'External') : null;
    const meta = h('div', { class: 'cp-card-meta' }, usage, external, openFigma, signoff);
    const cardEl = h('article', { class: 'cp-card', 'data-story': screen.id },
      h('div', { class: 'cp-card-head' },
        h('div', { class: 'cp-card-title' }, name,
          h('button',{type:'button',class:'cp-details','data-fs':'component-details','aria-label':'Details for '+screen.title,onclick:()=>action('details',card)},'Details'),actions), meta), body, sync?.el);
    body.append(bridge);
    const card = { measurePicture:fit() && !screen.entry?.size && !cached, el: cardEl, name, usage, bridge, signoff, designLayer, screen, frame: f, pic, frameBox, pins, figmaFig, figmaImg, sync };
    if (screen.axis) card.set=componentSet(ctx,card,{
      select:()=>{setSelection(card);ctx.openProperties();},
      change:(key,value)=>{setStoryValues(card,{...values(card),[key]:value});ctx.tweaksPanel?.refresh();},
      focus:()=>{refreshProps?.(); layout.reflow(); requestAnimationFrame(()=>requestAnimationFrame(()=>{if (card.el.isConnected) layout.focus(card.el);}));},
    });
    cardEl.addEventListener('pointerenter',()=>{hovered=card; scheduler?.schedule();});
    cardEl.addEventListener('pointerleave',()=>{if (hovered===card) hovered=null;});
    frameBox.addEventListener('pointerdown', () => setSelection(card), true);
    cardEl.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      e.stopPropagation();
      setSelection(card);
      const uses = ctx.whereUsed?.storyUses(screen);
      const n = uses?.screens.length || 0;
      const copy = async (text, what) => {
        try { await navigator.clipboard.writeText(text); ctx.toast(`Copied ${what}`, 'info', 1600); } catch { ctx.toast('Could not copy.', 'error'); }
      };
      const items = [
        ...(ctx.board.editable() && !ctx.guest ? [{label:'Add to board',run:()=>placeOnBoard(ctx,screen)}] : []),
        { label: 'Open preview', hint: '↗', run: () => action('preview', card) },
        ...(screen.storyId ? [{ label: 'Edit args', run: () => action('args', card) }, { label: 'State grid', run: () => action('grid', card) }] : []),
        ...(screen.figma ? [{ label: 'Open in Figma', run: () => action('figma', card) }] : []),
        ...(screen.figmaNodeId ? [{ label: 'Compare with Figma', run: () => action('figma-compare', card) }] : []),
        ...(data.stories.length > 1 ? [{ label: 'Compare with…', run: () => action('compare', card) }] : []),
        ...(n ? [{ sep: true }, { label: `Used on ${n} screen${n === 1 ? '' : 's'}`, run: () => openUsage(card) }] : []),
        { sep: true },
        { label: 'Copy story name', hint: screen.title, run: () => copy(screen.group ? `${screen.group} / ${screen.title}` : screen.title, 'the story name') },
      ];
      contextMenu({ x: e.clientX, y: e.clientY, label: screen.title, items });
    });
    if (screen.figmaNodeId) void loadFigmaPicture(card);
    paintStorySync(card);
    return card;
  }

  function storySyncControls(screen) {
    const badge = h('span', { class: 'tk-badge tk-differs' }, 'Changed here');
    const list = h('ul', { class: 'cp-arg-changes', 'aria-label': 'Storybook to Flowstage arg changes' });
    const save = canSendStoryTask() ? menu({ class: 'btn', title: 'Save to story file', items: [
      { value: 'update', label: 'Save to story file' },
      { value: 'new', label: 'Save as new story' },
    ], onPick: (value) => void sendStoryTask(screen, value === 'new') }) : null;
    const reset = h('button', { class: 'btn ghost', type: 'button', 'data-fs': 'story-reset',
      onclick: () => {
        const card = lookup(screen.id);
        if (!card) return;
        setStoryValues(card, {});
        if (selected === card) ctx.tweaksPanel?.refresh();
      } }, 'Reset to Storybook');
    save?.setAttribute('data-fs', 'story-save');
    const el = h('div', { class: 'cp-story-sync', hidden: true }, badge, list,
      h('div', { class: 'cp-story-sync-actions' }, save, reset));
    return { el, badge, list, save, reset };
  }

  function paintStorySync(card) {
    const sync = card?.sync;
    if (!sync) return;
    const changes = catalog.changes(card.screen);
    const task = storyTasks.get(card.screen.id);
    sync.el.hidden = !changes.length && !task;
    sync.badge.hidden = sync.list.hidden = sync.reset.hidden = !changes.length;
    sync.list.replaceChildren(...changes.map((change) => h('li', null, formatStoryArgChange(change))));
    if (sync.save) {
      sync.save.disabled = !!task;
      sync.save.querySelector('.fs-menu-cur').textContent = task === 'sent' ? 'Sent to agent' : task === 'sending' ? 'Sending…' : 'Save to story file';
      sync.save.title = sync.save.textContent;
    }
  }

  function setStoryValues(card, next) {
    // New edits after a send are a new change set: the save button comes back.
    if (storyTasks.get(card.screen.id) === 'sent') storyTasks.delete(card.screen.id);
    catalog.set(card.screen.id, next);
    card.measured=false;
    card.measurePicture=fit() && !card.screen.entry?.size;
    card.set?.paint();
    if (selected===card) refreshProps?.();
    scheduler.refresh(card);
    scheduler.invalidatePicture(card);
    paintStorySync(card);
  }

  async function sendStoryTask(screen, newStory) {
    if (!canSendStoryTask() || storyTasks.has(screen.id)) return;
    const changes = catalog.changes(screen);
    if (!changes.length) return;
    const author = ctx.comments.author() || null, at = new Date().toISOString();
    const comment = {
      id: newId(), anchor: anchor(screen.id), author, created: at,
      text: storyArgsTaskText(screen, changes, { newStory, storybook: data.mcp?.storybook }),
      context: { kind: 'components', request: newStory ? 'new-story' : 'update-story', storyId: screen.storyId },
      task: { to: 'agent' },
    };
    storyTasks.set(screen.id, 'sending');
    paintStorySync(lookup(screen.id));
    const ok = await ctx.comments.apply([{ op: 'add', comment }, { op: 'send', id: comment.id, to: 'agent', by: author, at }]);
    if (ok) {
      storyTasks.set(screen.id, 'sent');
      ctx.comments.sentToast?.(1, 'Story changes sent', ctx.mp?.listening?.() || []);
    } else {
      storyTasks.delete(screen.id);
      ctx.toast('Could not send the story task.', 'error');
    }
    paintStorySync(lookup(screen.id));
  }

  /** The Figma render is a cache-backed local picture; without one the story keeps its full width. */
  async function loadFigmaPicture(card) {
    const node = card.screen.figmaNodeId;
    try {
      const r = await fetch('__fs/figma/images?ids=' + encodeURIComponent(node)).then((x) => x.json());
      const src = r?.images?.[node];
      if (!src) { card.figmaFig.title = r?.error || r?.message || 'No Figma picture yet. Refresh Figma on the Tokens page.'; return; }
      await new Promise((resolve, reject) => { card.figmaImg.onload = resolve; card.figmaImg.onerror = reject; card.figmaImg.src = src; });
      card.figmaFig.hidden = false;
      card.el.classList.add('has-figma');
      scheduler?.schedule();
    } catch { /* the Figma link still works without a picture */ }
  }

  function paintBridge(card) {
    card.bridge.hidden = !card.frame.loaded || card.frame.bridge;
    card.bridge.title = 'Add the Flowstage bridge to inspect layers.';
  }

  function paintUsageNote() {
    const state = ctx.whereUsed?.status();
    let text = '';
    if (!ctx.manifest.screens?.length) text = 'Usage needs app screens.';
    else if (state?.reason === 'canvas') text = 'Where-used isn’t available for canvas-rendered apps.';
    else if (state && !state.available && state.reason === 'none' && state.complete) {
      text = 'No named components found. The map reads React, Vue and Svelte component names from a dev build.';
    } else if (state && !state.available && state.reason === 'unscanned' && state.complete) {
      text = 'The screens could not be read. Check that the app loads and that it includes the Flowstage bridge.';
    } else if (state && !state.complete) text = `Reading components from screens… ${state.scanned} of ${state.total}`;
    usageNote.hidden = !text;
    usageNote.textContent = text;
  }

  function paintUsage() {
    const state = ctx.whereUsed?.status();
    for (const card of cards) {
      const uses = ctx.whereUsed?.storyUses(card.screen);
      if (card.screen.external || !ctx.manifest.screens?.length || !uses || !state?.complete || !['ok', 'unmatched'].includes(uses.status)) { card.usage.hidden = true; continue; }
      const n = uses.screens.length;
      card.usage.hidden = false;
      card.usage.textContent = n ? `Used on ${n} screen${n === 1 ? '' : 's'}` : 'Not used';
      card.usage.classList.toggle('none', !n);
      card.usage.disabled = !n;
      card.usage.title = n ? `Screens using ${uses.names.join(', ')}` : `No screen uses ${uses.names.join(', ') || 'this component'} yet`;
    }
    paintUsageNote();
  }

  function openUsage(card) {
    const uses = ctx.whereUsed?.storyUses(card.screen);
    if (!uses?.screens.length) return;
    const picker = menu({ title: `Screens using ${uses.names.join(', ')}`,
      items: uses.screens.map((screen) => ({ value: screen.id, label: screen.title, group: 'Screens using this component' })),
      onPick: (id) => ctx.go('#/canvas?' + new URLSearchParams({ focus: id })) });
    card.usage.after(picker);
    picker.classList.add('cp-usage-picker');
    picker.open();
    const observer = new MutationObserver(() => {
      if (picker.getAttribute('aria-expanded') === 'false') { observer.disconnect(); picker.remove(); }
    });
    observer.observe(picker, { attributes: true, attributeFilter: ['aria-expanded'] });
  }
  function paintFrames() {
    for (const card of cards) paintBridge(card);
    ctx.comments.paint();
  }
  function onComments() {
    for (const card of cards) card.signoff.replaceChildren(ctx.signoff.pill('screen', card.screen.id));
    if (active && data && !data.error && !data.stories.length && !data.source && !data.sources?.length) paintEmpty();
  }

  function action(value, card) {
    const sc = card.screen;
    setSelection(card);
    if (value === 'details') ctx.go(browser.detailHash(sc.id));
    if (value === 'place') placeOnBoard(ctx,sc);
    if (value === 'args') ctx.openTweaks();
    if (value === 'preview') window.open(catalog.url(sc, card.frame.device), '_blank', 'noopener');
    if (value === 'figma') window.open(sc.figma, '_blank', 'noopener');
    if (value === 'figma-compare') ctx.go(compareHash([sc.id, 'figma:' + sc.id], pageId()));
    if (value === 'grid') {
      const controls = catalog.controls(sc);
      const axis = controls.find((t) => t.type === 'toggle' || t.options?.length) || controls[0];
      if (!axis) return ctx.toast('This story has no editable URL args.');
      const grid = { screen: sc.id, x: axis.key, ...(!axis.options && axis.type !== 'toggle' && { xv: [String(axis.default)] }) };
      ctx.go(gridHash(grid) + '&page=' + encodeURIComponent(pageId()));
    }
    if (value === 'compare') {
      const picker = menu({ title: 'Compare stories', items: data.stories.filter((s) => s.id !== sc.id)
        .map((s) => ({ value: s.id, label: s.title, group: s.group })), onPick: (id) => ctx.go(compareHash([sc.id, id], pageId())) });
      card.name.after(picker);
      picker.classList.add('cp-compare-picker');
      picker.open();
      const observer = new MutationObserver(() => {
        if (picker.getAttribute('aria-expanded') === 'false') { observer.disconnect(); picker.remove(); }
      });
      observer.observe(picker, { attributes: true, attributeFilter: ['aria-expanded'] });
    }
  }

  const canRequestGallery = () => !!ctx.manifest.app && !ctx.static && !ctx.guest && !data?.source;
  const galleryTask = () => ctx.comments.all().findLast((c) => c.context?.kind === 'components' &&
    c.context.request === 'gallery' && c.anchor.page === pageId() && !c.resolved);
  const screensTask = () => ctx.comments?.all?.().findLast((c) => c.context?.kind === 'components' &&
    c.context.request === 'from-screens' && c.anchor.page === pageId() && !c.resolved);
  const filesTask = () => ctx.comments?.all?.().findLast((c) => c.context?.kind === 'components' &&
    c.context.request === 'from-files' && c.anchor.page === pageId() && !c.resolved);
  /** How a task that was sent from here stands. */
  const standing = (c) => ({ working: 'The agent is working on it', waiting: 'Waiting its turn', question: 'The agent has a question', choose: 'Two versions to pick from', done: 'Ready to review', stuck: 'The agent got stuck', stopped: 'Stopped' }[ctx.comments.stateOf?.(c)] || 'Sent, not started yet');
  const projectScreens = () => (ctx.manifest.screens || []).filter((s) => !s.external);
  /** One task: pull reusable components out of the screens already built. */
  async function addFromScreensTask() {
    if (!canSendStoryTask() || screensTask()) return;
    const author = ctx.comments.author() || null, at = new Date().toISOString();
    const c = { id: newId(), anchor: { view: 'components', page: pageId() }, author, created: at,
      context: { kind: 'components', request: 'from-screens' }, task: { to: 'agent' },
      text: 'Make reusable components from the screens already in this project. Extract repeated UI into components in the app’s own stack and idioms, then add a gallery route where each component opens by name (for example, #/__components?name={name}). Set components.gallery and components.names in flowstage.json, load the Flowstage bridge, and run flowstage check.' };
    sending = true;
    paintEmpty();
    const ok = await ctx.comments.apply([{ op: 'add', comment: c }, { op: 'send', id: c.id, to: 'agent', by: author, at }]);
    sending = false;
    if (!ok) ctx.toast('Could not send the components task.', 'error');
    if (active) paintEmpty();
  }
  /** Pull the library's Storybook and docs, then read the catalog again. */
  function pullComponents() {
    if (!library?.diff || ctx.static || ctx.guest) return;
    openPullDialog(library, { onPull: async () => {
      const r = await fetch('__fs/library/pull', { method: 'POST' }).then((x) => x.json()).catch(() => null);
      if (!r?.ok) return r?.error || 'Could not pull.';
      library = await loadLibrary();
      await load(true);
      return true;
    } });
  }
  function connectLibrary() {
    openLibraryConnect({ onConnected: async (r) => {
      await load(true);
      ctx.toast(`Connected to ${r?.system?.name || 'the design system'}${r?.copied?.length ? ` · ${r.copied.length} files copied` : ''}`);
    } });
  }
  function connectStorybook() {
    openStorybookConnect({ onConnected: async () => {
      await load(true);
      ctx.toast('Storybook connected');
    } });
  }
  /** Uploaded component source or a Markdown brief: save it, then one task to wire it into the app and a gallery. */
  async function addComponentFiles() {
    const r = await uploadFiles({ accept: '.ts,.tsx,.js,.jsx,.md,text/markdown', endpoint: '__fs/components/upload' });
    if (!r) return;
    if (r.error) { ctx.toast(r.error, 'error'); return; }
    const author = ctx.comments?.author?.() || null, at = new Date().toISOString();
    if (ctx.comments) {
      const c = { id: newId(), anchor: { view: 'components', page: pageId() }, author, created: at,
        context: { kind: 'components', request: 'from-files', files: r.files }, task: { to: 'agent' },
        text: `Add the uploaded component files (${r.files.join(', ')}) to the app and a components gallery. Put the code into the app’s own component structure, make each component open by name in a gallery route, set components.gallery and components.names in flowstage.json, load the Flowstage bridge, and run flowstage check.` };
      const ok = await ctx.comments.apply([{ op: 'add', comment: c }, { op: 'send', id: c.id, to: 'agent', by: author, at }]);
      if (!ok) ctx.toast('Files saved, but the component task could not be sent.', 'error');
      else ctx.comments.sentToast?.(1, `Component task sent: ${r.files.length} file${r.files.length === 1 ? '' : 's'}`, ctx.mp?.listening?.() || []);
    }
    await load(true);
  }
  function paintEmpty() {
    if (ctx.static && !data?.source) {
      main.replaceChildren(h('div', { class: 'tk-empty' }, h('h2', null, 'Open the project to view components'),
        h('p', null, 'The live Flowstage workspace can load Storybook or an app gallery.')));
      return;
    }
    const task = galleryTask(), fromScreens = screensTask(), fileTask = filesTask(), canAsk = canRequestGallery();
    const screens = projectScreens(), sources = data?.sources || [], src = data?.source;
    const openTask = (c) => (e) => ctx.comments.openThread(c.id, e.currentTarget);
    const actions = [
      fileTask
        ? { icon: SOURCE_ICONS.files, pending: true, label: 'Adding component files', detail: fileTask.context?.files?.join(', ') || 'Waiting for the agent.', thread: fileTask.id, onclick: openTask(fileTask) }
        : { icon: SOURCE_ICONS.files, label: 'Add component files', detail: 'Pick .tsx, .ts, .js, .jsx or a Markdown brief; the agent wires it in.', onclick: addComponentFiles },
      screens.length
        ? { icon: SOURCE_ICONS.screens, primary: !fromScreens, pending: !!fromScreens,
          label: fromScreens ? standing(fromScreens) : 'Make components from the screens',
          detail: fromScreens ? 'Make components from the screens. Click to open the task.' : `Extract the repeated UI on ${screens.length} screen${screens.length === 1 ? '' : 's'} into components and a gallery.`,
          thread: fromScreens?.id, onclick: fromScreens ? openTask(fromScreens) : addFromScreensTask }
        : null,
      canAsk
        ? (task ? { icon: SOURCE_ICONS.gallery, pending: true, label: standing(task), detail: 'Add a components gallery. Click to open the task.', thread: task.id, onclick: openTask(task) }
          : { icon: SOURCE_ICONS.gallery, label: 'Add a components gallery route', detail: 'A route where each component opens by name.', onclick: addGalleryTask })
        : null,
      { icon: SOURCE_ICONS.storybook, label: src === 'storybook' ? 'Storybook' : 'Connect Storybook', detail: src === 'storybook' ? 'No stories found in the Storybook index.' : 'Paste a Storybook URL or a build folder.', onclick: connectStorybook },
      { icon: SOURCE_ICONS.library, label: sources.length ? 'External sources' : 'External Storybooks', detail: sources.length ? `${sources.length} connected. Add more with components.sources.` : 'Add components.sources in flowstage.json.', disabled: !sources.length },
      library?.connected
        ? { icon: SOURCE_ICONS.library, label: `From ${library.system?.name || 'your library'}`, detail: library.error || library.missing || (library.upToDate ? 'Up to date.' : 'Pull the Storybook build and docs.'), onclick: pullComponents, disabled: !!(library.error || library.missing || library.upToDate) }
        : { icon: SOURCE_ICONS.library, label: 'Connect a design system', detail: 'Pick one on this computer, or add it by folder or URL.', onclick: connectLibrary },
    ];
    main.replaceChildren(emptyState({
      tag: 'Components',
      title: src ? 'No components found' : 'Connect a component source',
      copy: src === 'gallery' ? 'List the components the gallery route can render in components.names.'
        : src === 'storybook' ? 'Add stories to your Storybook, or bring components in from another source.'
          : 'Import components from a source you already have, or make them from the screens in this project.',
      actions,
      footer: screens.length ? null : h('div', { class: 'tk-empty-foot' }, h('p', { class: 'muted' }, 'Components can also come from an app-owned gallery. See docs/manifest.md#components.')),
    }));
  }

  async function addGalleryTask() {
    if (!canRequestGallery() || sending || galleryTask()) return;
    const author = ctx.comments.author() || null, at = new Date().toISOString();
    const c = { id: newId(), anchor: { view: 'components', page: pageId() }, author, created: at,
      context: { kind: 'components', request: 'gallery' }, task: { to: 'agent' },
      text: 'Add a components gallery route to the app. Each component should open directly by name (for example, #/__components?name={name}). Set components.gallery and components.names in flowstage.json, load the Flowstage bridge, and run flowstage check.' };
    sending = true;
    paintEmpty();
    const ok = await ctx.comments.apply([{ op: 'add', comment: c }, { op: 'send', id: c.id, to: 'agent', by: author, at }]);
    sending = false;
    if (!ok) ctx.toast('Could not send the gallery task.', 'error');
    if (active && data && !data.source && !data.error) paintEmpty();
  }

  function release() {
    browser.clear();
    el.classList.remove('cp-browsing');
    scheduler?.close();
    scheduler = null;
    usageUnsub?.();
    usageUnsub = null;
    usageNote.hidden = true;
    resize.disconnect();
    for (const card of cards) {
      ctx.design.removeLayer(card.designLayer);
      card.frame.destroy();
    }
    cards = [];
    selected = null; hovered=null;
    jump.replaceChildren(); jump.hidden=true;
    nav.replaceChildren();
    main.replaceChildren();
  }
  function focus(id) {
    const card = lookup(id);
    if (!card) return;
    setSelection(card);
    if (card.set && new URLSearchParams(location.hash.split('?')[1]).get('expanded')==='1') card.set.expand(true);
    else layout.focus(card.el);
  }

  async function load(refresh = false, restart = false) {
    const id = ++generation;
    const previous = selected?.screen.id;
    status.textContent = 'Loading components…';
    notice.hidden = false;
    notice.textContent = cards.length ? 'Refreshing components…' : 'Loading components…';
    if (restart) await fetch('__fs/components/retry', { method: 'POST' }).catch(() => {});
    if (!active || id !== generation) return;
    const result = await catalog.load(refresh);
    if (!active || id !== generation) return;
    if (result.error && cards.length) {
      status.textContent = 'Showing the previous catalog';
      notice.replaceChildren(result.error + ' ', h('button', { class: 'btn', onclick: () => load(true, result.restartable && !ctx.guest && !ctx.static) }, 'Retry'));
      return;
    }
    notice.hidden = true;
    release();
    data = result;
    ctx.tweaksPanel?.refresh();
    help.hidden = true;
    nav.hidden = true;
    if (data.error) {
      ctx.refreshLayers?.();
      status.textContent = '';
      main.replaceChildren(h('div', { class: 'tk-empty' }, h('h2', null, 'Could not load components'),
        h('p', null, data.error),
        h('button', { class: 'btn', onclick: () => load(true, data.restartable && !ctx.guest && !ctx.static) }, 'Retry')));
      return;
    }
    status.textContent = data.stories.length ? `${data.stories.length} ${data.source === 'storybook' ? (data.stories.length === 1 ? 'story' : 'stories') : (data.stories.length === 1 ? 'component' : 'components')}` : '';
    help.hidden = data.source !== 'storybook' || !data.stories.length;
    const sources = data.sources || [];
    if (!data.stories.length && !sources.length) {
      ctx.refreshLayers?.();
      library = ctx.static || !ctx.manifest?.library ? null : await loadLibrary();
      return paintEmpty();
    }
    if (browseKey!==null && data.stories.length) {
      el.classList.add('cp-browsing');
      browser.show(data,browseKey);
      refreshTree();
      ctx.tweaksPanel?.refresh();
      refreshProps?.();
      ctx.renderTopbar();
      return;
    }
    nav.hidden = false;
    function renderGroup(parent, title, stories, heading = 'h2') {
      const prefix='cp-'+String(title).toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'');
      const id=document.getElementById(prefix) ? prefix+'-'+encodeURIComponent(title)+'-'+parent.id : prefix;
      const group = h('section', { class: 'tk-section', 'data-component-group':title, id }, h(heading, null, title));
      nav.append(h('button', { class: 'tk-nav-item', onclick: () => group.scrollIntoView({ block: 'start' }) },
        title, h('span', { class: 'tk-count' }, String(stories.length))));
      const kind=grouping()==='type' && stories[0]?.entry?.kind;
      if (kind && componentKinds[kind]) {
        group.dataset.kind=kind;
        group.firstChild.append(h('span',{class:'cp-total'},stories.length));
        group.append(h('p',{class:'cp-description'},componentKinds[kind].description));
      }
      const entries = stories.map(cardOf);
      cards.push(...entries);
      group.append(h('div', { class: 'cp-grid' }, ...entries.map((card) => card.el)));
      parent.append(group);
    }
    if (data.ownError) main.append(h('p', { class: 'muted' }, data.ownError, ' ',
      h('button', { class: 'btn', onclick: () => load(true) }, 'Retry')));
    const projectStories = data.stories.filter((story) => !story.external);
    if (sources.length && projectStories.length) main.append(h('h2', null, data.source === 'gallery' ? 'App gallery' : 'Project Storybook'));
    const groups=groupStories(projectStories,grouping());
    const preferred=grouping()==='type' ? Object.values(componentKinds).map(k=>k.title) : [];
    for (const title of new Set([...preferred,...groups.keys()])) {
      if (groups.has(title)) renderGroup(main,title,groups.get(title),sources.length ? 'h3' : 'h2');
    }
    for (const source of sources) {
      const section = h('section', { class: 'cp-source tk-section', id: 'source-' + source.id },
        h('header', null, h('h2', null, source.name), h('span', { class: 'tk-badge cp-source-chip' }, 'External')));
      main.append(section);
      if (source.message) {
        const detail = h('p', { class: 'muted', role: 'status' }, source.message);
        section.append(detail);
        if (source.action && (ctx.guest || ctx.static)) continue;
        const command = source.command && h('pre', null, source.command);
        if (command) section.append(command);
        if (!source.action) {
          section.append(h('button', { class: 'btn', onclick: () => load(true) }, 'Retry'));
          continue;
        }
        const label = { clone: 'Clone repository', enable: 'Open Storybook', start: 'Start Storybook once' }[source.action];
        const button = h('button', { class: 'btn', onclick: async () => {
          button.disabled = true;
          detail.textContent = source.action === 'clone' ? 'Cloning repository…' : 'Opening Storybook…';
          try {
            const response = await fetch('__fs/components/source', { method: 'POST', body: JSON.stringify({
              id: source.id, action: source.action, command: source.command,
            }) });
            if (!response.ok) throw new Error((await response.json()).error || 'Could not open the source.');
            await load(true);
          } catch (error) { detail.textContent = error.message; button.disabled = false; }
        } }, label);
        section.append(button);
        continue;
      }
      for (const [title, stories] of groupStories(data.stories.filter((story) => story.sourceId === source.id),grouping())) renderGroup(section, title, stories, 'h3');
    }
    const sections=[...main.querySelectorAll('[data-component-group]')];
    if (sections.length || sources.length) {
      jump.hidden=false;
      const go=(text,run)=>h('button',{type:'button','data-fs':'browse-'+text.toLowerCase().replaceAll(' ','-'),onclick:run},text);
      jump.append(go('All',()=>layout.fit()));
      for (const group of sections) {
        const button=go(group.dataset.componentGroup,()=>layout.focus(group));
        button.dataset.section=group.id; jump.append(button);
      }
      const picker=h('select',{'aria-label':'Find component','data-fs':'find-component'},
        h('option',{value:''},'Find component…'),sections.map(group=>h('optgroup',{label:group.dataset.componentGroup},
          cards.filter(card=>group.contains(card.el)).map(card=>h('option',{value:card.screen.id},card.screen.title)))));
      picker.onchange=()=>{
        const card=lookup(picker.value);
        if (card) { setSelection(card); layout.focus(card.el); }
        picker.value='';
      };
      jump.prepend(switcher('Size','componentSize',[['fit','Fit'],['fixed','320 × 180']]),groupSwitch(),h('span',{class:'cp-match-count',role:'status'}));
      jump.append(picker);
    }
    el.dataset.size=fit()?'fit':'fixed';
    if (!cards.length) return;
    filterBoard();
    scheduler = canvasFrames(ctx, el.querySelector('.tk-body'), {
      liveLimit:16,
      cards: () => cards.filter(c=>!c.el.hidden), zoom: () => 1, forced: () => {
        const bounds=el.querySelector('.tk-body').getBoundingClientRect();
        const sets=cards.filter(c=>{
          if (!c.set) return false;
          const rect=c.el.getBoundingClientRect();
          return rect.left>=bounds.left && rect.right<=bounds.right && rect.top>=bounds.top && rect.bottom<=bounds.bottom;
        });
        return [selected,hovered,...sets].filter(c=>c && !c.el.hidden);
      },
      eligible: () => true, waitForPaint: false, pictures: !ctx.static,
      url(card) { return catalog.url(card.screen, card.frame.device); },
      pictureArgs: values,
      // Gallery components of a known size, unchanged, share a sheet.
      quick: (card) => !!card.screen.entry?.size && card.screen.id.startsWith('gallery:') && !card.screen.external && !card.screen.base && fit() && !Object.keys(values(card)).length,
      onPictureSize(card,size) {
        if (!card.measurePicture || !fit()) return;
        applySize(card,componentDevice(size));
        rememberSize(card,size);
      },
      paint: paintFrames,
      onLoad(card) { card.frame.iframe.title = card.screen.title; paintBridge(card); void measureCard(card); },
    });
    resize.observe(main); resize.observe(el.querySelector('.tk-body'));
    setSelection(lookup(previous || focusId) || cards.find(c=>!c.el.hidden) || cards[0]);
    if (selected?.set && new URLSearchParams(location.hash.split('?')[1]).get('expanded')==='1') selected.set.expand(true);
    else if (previous || focusId) requestAnimationFrame(() => requestAnimationFrame(()=>layout.focus(selected?.el)));
    else if (sections.length && layout.mode()==='board') requestAnimationFrame(()=>requestAnimationFrame(()=>{
      // A big library opens as an overview, not on its first component.
      if (cards.length>24) layout.fit(); else layout.focus(sections.find(section=>!section.hidden) || main);
    }));
    scheduler.schedule();
    usageUnsub = ctx.whereUsed?.subscribe(paintUsage) || null;
    paintUsage();
    void ctx.whereUsed?.ensure();
    onComments();
    ctx.comments.paint();
    ctx.renderTopbar();
  }

  main.addEventListener('scroll', () => { scheduler?.schedule(); ctx.comments.rescale(); ctx.design.rescale(); }, { passive: true });
  return {
    el, onComments, toolbarItems, selectedStory: () => selected,
    expandStory(id) { const card=lookup(id); if (!active || !card?.set) return false; card.set.expand(true); return true; },
    open(params) {
      if (el.dataset.layout !== layout.mode()) layout.sync();
      const query=params || new URLSearchParams(location.hash.split('?')[1]);
      focusId=query.get('focus');
      search=query.get('q') || '';
      paintSearchBar();
      const view=query.get('view');
      const next=query.get('component') || (!focusId && (view==='grid' || view==='list') ? view : null);
      if (active && data && currentPage === pageId() && browseKey===next) { if (params && focusId) focus(focusId); if(browseKey!==null) {browser.clear();browser.show(data,browseKey);} else filterBoard(); return; }
      browseKey=next;
      if (!active) addEventListener('message', onMessage);
      active = true;
      currentPage = pageId();
      el.hidden = false;
      void load(!catalog.data);
    },
    close() {
      if (!active) return;
      active = false;
      el.hidden = true;
      generation++;
      focusId = null;
      removeEventListener('message', onMessage);
      release();
      ctx.tweaksPanel?.refresh();
    },
    get board() { return browseKey===null ? layout : null; },
    // Grid and detail routes don't mount board cards. Their tree comes from the full catalog.
    layerTree() {
      if (!active || !data?.stories?.length) return null;
      if (browseKey!==null) {
        const groups=[...groupStories(data.stories.filter(s=>matchesStory(s,new URLSearchParams(location.hash.split('?')[1]).get('q') || '')),grouping())].map(([title,stories])=>({
          id:'g:'+title,title,el:browser.el,
          leaves:stories.map(s=>({id:s.id,title:s.title})),
        }));
        return pageTree(ctx,treeOpen,{title:'Components',leafIcon:COMPONENT,groups,selectedId:browseKey,
          tools:layout.viewToggle(browseKey),
          fit:()=>browser.showGroup(),
          focus:(_,node)=>node.leaves ? browser.showGroup(node.title) : ctx.go(browser.detailHash(node.id)),
        });
      }
      if (!cards.length) return null;
      const byGroup = new Map();
      for (const card of cards.filter(c=>!c.el.hidden)) {
        const g = sectionOf(card.screen,grouping()) || 'Components';
        if (!byGroup.has(g)) byGroup.set(g, []);
        byGroup.get(g).push({ id: card.screen.id, title: card.screen.title, el: card.el, card });
      }
      const groups = [...byGroup].map(([g, leaves]) => ({ id: 'g:' + g, title: g, leaves, el: leaves[0]?.el.closest('[data-component-group]') }));
      return pageTree(ctx, treeOpen, { title: 'Components', leafIcon: COMPONENT, groups, selectedId: selected?.screen.id,
        focus: (target, node) => { if (node?.card) setSelection(node.card); layout.focus(target, { maxZoom: 1 }); }, fit: () => layout.fit(), tools: layout.viewToggle() });
    },
    reload() { focusId = selected?.screen.id || focusId; return load(true); },
    onTheme() { if (browser.el.isConnected && browseKey!==null && active) browser.theme(); scheduler?.reload(cards); for (const card of cards) card.set?.paint(); },
    onToolChange() { scheduler?.schedule(); },
    tweaks() {
      if (active && browseKey!==null) return browser.tweaks();
      if (!active || !selected) return null;
      const card = selected;
      const set = (next) => setStoryValues(card, next);
      const controls = catalog.controls(card.screen);
      return { title: card.screen.title, controls, values: values(card), states:card.set, reset: () => set({}),
        set(key, value) {
          const control = controls.find((entry) => entry.key === key);
          if ((!card.screen.storyId && control) || canSetStoryArg(value, control)) set({ ...values(card), [key]: value });
          else {
            ctx.toast('Storybook URL text accepts letters, numbers, spaces, underscores and dashes.', 'error');
            ctx.tweaksPanel?.refresh();
          }
        } };

    },
  };
}
