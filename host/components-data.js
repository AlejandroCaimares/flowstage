import { argsToTweaks, componentUrl, galleryStories } from './components-core.js';

export function componentCatalog(ctx) {
  let pending;
  const values = new Map();
  const runtime = new Map();
  const api = {
    data: null,
    load(refresh = false) {
      if (!pending || refresh) {
        if (refresh) runtime.clear();
        const config = ctx.manifest.components;
        const load = ctx.static
          ? Promise.resolve({ source: config?.gallery ? 'gallery' : null, stories: config?.gallery ? galleryStories(config) : [] })
          : fetch('__fs/components' + (refresh ? '?refresh=1' : ''), { cache: 'no-store' }).then((response) => response.json());
        const request = pending = load.catch(() => ({ error: 'Could not load the components catalog.' })).then((data) => {
          if (pending === request) api.data = data;
          return data;
        });
      }
      return pending;
    },
    invalidate() { pending = null; api.data = null; runtime.clear(); },
    story(id) { return api.data?.stories?.find((story) => story.id === id); },
    controls(story) { return runtime.get(story.id) ?? story.controls; },
    prepared(story, controls) {
      if (!controls.length || JSON.stringify(runtime.get(story.id)) === JSON.stringify(controls)) return false;
      runtime.set(story.id, controls);
      return true;
    },
    values(id) { return values.get(id) || {}; },
    set(id, next) { values.set(id, next); },
    url(story, device, overrides, settings = ctx.prefs, capture = false) {
      const base = new URL(api.data?.base || '.', document.baseURI);
      const known = api.controls(story);
      const controls = capture ? [...known, ...argsToTweaks(overrides).filter((t) => !known.some((k) => k.key === t.key))] : known;
      return componentUrl(story, base, (p) => ctx.url(p, device, null, null, settings),
        capture ? overrides : { ...api.values(story.id), ...overrides },
        controls);
    },
  };
  return api;
}
