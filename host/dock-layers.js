// A Figma-style pair of tabs at the top of the left dock on every tab that has a side panel (Prototype's States, Flow's Flows):
// the tab's own panel, and Layers. Layers is the same Pages + layers panel as Canvas (pages.js, layers.js) on the same board,
// so renaming, hiding, locking and reordering work the same. Picking a screen opens it in Prototype.
// Projects with the original layersDock toggle can still opt out.
import { h } from './util.js';
import { openPage } from './board-core.js';
import { createLayers } from './layers.js';
import { createPages } from './pages.js';
import { canvasPageHash } from './pages-core.js';

export function createDockLayers(ctx) {
  let side = null, bar = null, list = null, watch = null, own = '', layers = null, pages = null;

  const enabled = () => ctx.prefs.tweaks?.layersDock !== false;
  const mode = () => (ctx.prefs.dockMode === 'layers' ? 'layers' : 'sidebar');
  const model = () => ctx.board?.value?.();
  // Before Canvas measures and saves its first layout, offer read-only screen navigation.
  let fallback;
  const pageOf = (value) => openPage(value, ctx.prefs.canvasPage) ?? (fallback ??= {
    items: (ctx.manifest.screens || []).map(({ id }) => ({ type: 'screen', id, screen: id })).reverse(),
  });
  const screenTitle = (id) => (ctx.manifest.screens || []).find((s) => s.id === id)?.title || id;
  let selection = new Set();

  /** The same panels Canvas builds, over the same board; built once per mounted view. */
  function build() {
    pages = createPages(ctx, {
      model, active: () => pageOf(model())?.id,
      open(id) {
        const page = model()?.pages.find((p) => p.id === id);
        if (!page) return;
        ctx.prefs.canvasPage = id; ctx.savePrefs();
        // Tokens, Components and Docs pages live on Canvas; a board page stays here.
        if (page.kind && page.kind !== 'board') ctx.go(canvasPageHash(id));
        else paint();
      },
      selected: () => new Set(),
      branch: () => null,
      refreshBranches: () => {},
      unplaced: () => [],
      items: (page) => page.items,
      link: (id) => ctx.go(canvasPageHash(id)),
    });
    layers = createLayers(list, {
      model, page: pageOf, pages: pages.panel,
      selected: () => selection,
      select(id) {
        const item = pageOf(model())?.items.find((i) => i.id === id);
        if (item?.type === 'screen') ctx.go(`#/prototype?screen=${encodeURIComponent(item.screen)}`);
        else if (item?.type === 'section') ctx.go(canvasPageHash(pageOf(model())?.id || 'main', { section: id }));
      },
      commit: (before, next) => ctx.board.commit(before, next),
      editable: () => !!model() && ctx.board.editable() && !ctx.present,
      screenTitle,
      icons: ctx.design.icons,
      // A screen's own element tree needs Design mode on a live frame; the board rows are what this panel is for.
      screenTree: async () => ({ message: 'Press D (Design) to select layers inside a live screen.' }),
      pickInScreen: async () => {},
    });
  }

  function paint() {
    if (!side) return;
    const on = enabled();
    const layersOn = on && mode() === 'layers';
    side.classList.toggle('dl-on', layersOn);
    bar.hidden = !on;
    list.hidden = !layersOn;
    if (layersOn) {
      if (!layers) build();
      const screen = ctx.view?.selectedScreen?.();
      selection.clear();
      if (screen) for (const item of pageOf(model()).items || []) {
        if (item.type === 'screen' && item.screen === screen) selection.add(item.id);
      }
      pages.panel.hidden = !model();
      pages.paint();
      layers.paint();
    }
    bar.querySelectorAll('.dl-tab').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.mode === mode())));
    ctx.renderTopbar?.();
  }

  function set(m) { ctx.prefs.dockMode = m; ctx.savePrefs(); paint(); }

  /** Put the tabs at the top of a tab's left panel (called each time a view mounts). */
  function attach(aside) {
    detach();
    side = aside;
    own = side.classList.contains('right') ? 'Flows' : 'States';
    const tab = (m, label) => h('button', { type: 'button', class: 'dl-tab', 'data-mode': m, onclick: () => set(m) }, label);
    bar = h('div', { class: 'dl-tabs', role: 'group', 'aria-label': 'Left panel' }, tab('sidebar', own), tab('layers', 'Layers'));
    list = h('div', { class: 'dl-list' });
    const put = () => side.prepend(bar, list);
    put();
    // A view repaints its panel from scratch; keep the tabs on top of whatever it draws.
    watch = new MutationObserver(() => { if (bar.parentNode !== side || side.firstChild !== bar) { watch.disconnect(); put(); watch.observe(side, { childList: true }); } });
    watch.observe(side, { childList: true });
    paint();
  }
  function detach() { watch?.disconnect(); watch = null; layers?.cancel(); pages?.close(); fallback = null; side = bar = list = layers = pages = null; }

  /** The tweak flipped: the tab's own panel redraws without (or with) its title and close button. */
  function refresh() { ctx.view?.repaintSidebar?.(); paint(); }

  return { attach, detach, refresh, enabled, paint, showSidebar: () => set('sidebar') };
}
