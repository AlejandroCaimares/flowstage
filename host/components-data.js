import { catalogEntries, argsToTweaks, componentUrl, diffStoryArgs, galleryStories } from './components-core.js';

export function componentCatalog(ctx) {
  let pending;
  const values = new Map();
  const runtime = new Map();
  const api = {
    data: null,
    load(refresh = false) {
      if (!pending || refresh) {
        const config = ctx.manifest.components;
        const load = ctx.static
          ? Promise.resolve({ source: config?.gallery ? 'gallery' : null, stories: config?.gallery ? galleryStories(config) : [] })
          : fetch('__fs/components' + (refresh ? '?refresh=1' : ''), { cache: 'no-store' }).then((response) => response.json());
        const request = pending = load.catch(() => ({ error: 'Could not load the components catalog.' })).then((data) => {
          if (Array.isArray(data?.stories)) data={...data,stories:catalogEntries(data.stories,config?.catalog)};
          if (!Array.isArray(data?.stories) && !data?.error) data = { error: 'Could not read the components catalog.' };
          if (pending === request && (!data.error || !api.data?.stories?.length)) {
            if (refresh) runtime.clear();
            api.data = data;
          }
          return data;
        });
      }
      return pending;
    },
    invalidate() { pending = null; api.data = null; runtime.clear(); },
    story(id) { return api.data?.stories?.find((story) => story.id === id); },
    controls(story) { return runtime.get(story.id)?.controls ?? story.controls; },
    prepared(story, { args, controls }) {
      const previous = runtime.get(story.id);
      if (previous && !diffStoryArgs(previous.args, args).length &&
          JSON.stringify(previous.controls) === JSON.stringify(controls)) return false;
      runtime.set(story.id, { args, controls });
      return true;
    },
    changes(story) {
      const edits = values.get(story.id);
      const saved = runtime.get(story.id)?.args ?? story.args;
      return edits && saved ? diffStoryArgs(saved, { ...saved, ...edits }) : [];
    },
    values(id) { return values.get(id) || {}; },
    set(id, next) {
      if (Object.keys(next).length) values.set(id, next);
      else values.delete(id);
    },
    url(story, device, overrides, settings = ctx.prefs, capture = false) {
      const base = new URL(story.base || api.data?.base || '.', document.baseURI);
      const known = api.controls(story);
      const controls = capture ? [...known, ...argsToTweaks(overrides).filter((t) => !known.some((k) => k.key === t.key))] : known;
      return componentUrl(story, base, (p) => ctx.url(p, device, null, null, settings),
        capture ? overrides : { ...api.values(story.id), ...overrides },
        controls);
    },
  };
  return api;
}
