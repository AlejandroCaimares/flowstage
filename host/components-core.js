import { gitRemote } from './git-remote-core.js';
// Story indexes contain metadata; a running preview can also supply prepared args.
import { parseColor } from './tokens-core.js';
import { storyFigmaReference } from './figma-core.js';

const object = (v) => v && typeof v === 'object' && !Array.isArray(v);
const safeKey = (v) => typeof v === 'string' && /^[\w-]+$/.test(v) && !['__proto__', 'prototype', 'constructor'].includes(v);
const plain = /^[\w -]*$/;
export const COMPONENT_BRIDGE = '<script src="./flowstage-bridge.js"></script>';
export const COMPONENT_DEVICE = { id: 'component-preview', label: 'Component preview', kind: 'desktop', os: 'web', chrome: false, w: 320, h: 180 };
export function previewSize(size) {
  if (!Array.isArray(size) || size.length !== 2 || size.some(n => !Number.isFinite(n) || n <= 0)) return null;
  return size.map(n => Math.min(2048, Math.max(48, Math.ceil(n))));
}
export function componentDevice(size) {
  const [w,h] = previewSize(size) || [320,180];
  return { ...COMPONENT_DEVICE, w, h, id: `component-preview@${w}x${h}` };
}
export function parseComponentDevice(id) {
  if (id === COMPONENT_DEVICE.id) return {...COMPONENT_DEVICE};
  const match = /^component-preview@(\d+)x(\d+)$/.exec(id || '');
  return match && previewSize(match.slice(1).map(Number)) ? componentDevice(match.slice(1).map(Number)) : null;
}
export const normalizeTag = tag => String(tag).trim().toLowerCase().replace(/[^\p{L}\p{N}]+/gu,'-').replace(/^-|-$/g,'');
export function storyTags(story) {
  return [...new Set([...(story.tags || []), ...(story.entry?.tags || []), story.entry?.category,
    ...String(story.group || '').split('/'), story.entry?.kind].filter(Boolean).map(normalizeTag).filter(Boolean))];
}
export function matchesStory(story, query) {
  const tags = storyTags(story);
  const text = [story.title, story.group, story.entry?.category, ...tags, story.entry?.summary,
    story.entry?.file, story.importPath, story.id].join(' ').toLowerCase();
  return query.toLowerCase().trim().split(/\s+/).filter(Boolean).every(word => {
    if (!word.startsWith('#')) return text.includes(word);
    const prefix = word.endsWith('*');
    const tag = normalizeTag(word.slice(1, prefix ? -1 : undefined));
    return !!tag && tags.some(t => prefix ? t.startsWith(tag) : t === tag);
  });
}
// Read a declared readiness score from a Markdown heading or a labelled value.
export function readinessScore(markdown) {
  const section=String(markdown || '').match(/^#{1,6}\s+Readiness(?: score)?\s*$([\s\S]*?)(?=^#{1,6}\s|(?![\s\S]))/im)?.[1];
  const label=String(markdown || '').match(/^\s*(?:[-*]\s+)?(?:\*\*)?Readiness(?: score)?(?:\*\*)?:\s*(.+)$/im)?.[1];
  const match=(label || section || '').match(/(\d+(?:\.\d+)?)\s*(?:%|\/\s*(\d+(?:\.\d+)?))/);
  if (!match) return null;
  const value=Number(match[1]), max=match[2] ? Number(match[2]) : 100;
  return max>0 && value>=0 && value<=max ? {value,max} : null;
}
export const isComponentId = (id) => /^(storybook|gallery):.+/.test(id || '');

export function readStoryIndex(index) {
  const modern = object(index?.entries);
  const entries = modern ? index.entries : index?.stories;
  if (!object(entries)) throw new Error('Expected Storybook entries or stories.');
  const seen = new Set();
  return Object.entries(entries).flatMap(([key, entry]) => {
    if (!object(entry) || (entry.type && entry.type !== 'story') || entry.parameters?.docsOnly) return [];
    const id = entry.id || key;
    const title = entry.title || entry.kind;
    if (typeof id !== 'string' || typeof title !== 'string' || !title.trim() || seen.has(id)) return [];
    seen.add(id);
    // parameters.design.url is the Storybook designs-addon convention; a figma field is the same link, written plainly.
    const figma = storyFigmaReference(entry);
    return [{ id: 'storybook:' + id, storyId: id, group: title, title: [entry.name, entry.story].find((name) => typeof name === 'string' && name) || id,
      device: COMPONENT_DEVICE.id, controls: argsToTweaks(entry.args, entry.argTypes),
      ...(object(entry.args) && { args: entry.args }),
      ...(Array.isArray(entry.tags) && { tags: entry.tags.filter(t => typeof t === "string") }),
      ...(object(entry.parameters?.flowstage) && !checkComponentsConfig({catalog:{['storybook:'+id]:entry.parameters.flowstage}}).length && { entry: entry.parameters.flowstage }),
      ...(Array.isArray(entry.builtFiles) && {builtFiles:entry.builtFiles.filter(f=>typeof f==='string')}),
      ...(typeof entry.importPath === 'string' && entry.importPath && { importPath: entry.importPath }),
      ...(figma && { figma }) }];
  });
}

export const componentKinds = {
  primitive: {title:'Primitives',description:'General-purpose controls and visual elements.'},
  product: {title:'Product components',description:'Reusable pieces specific to this product.'},
  block: {title:'Blocks',description:'Compositions that support a complete task.'},
};

export function catalogEntries(stories, catalog) {
  const merged=stories.map(story=>{
    const entry=catalog?.[story.id];
    return entry ? {...story,entry:{...story.entry,...entry}} : story;
  });
  const byId=new Map(merged.map(story=>[story.id,story]));
  return merged.map(story=>{
    const parent=byId.get(story.entry?.of);
    if (!parent) return story;
    const {category,kind}=parent.entry || {};
    return {...story,entry:{category,kind,...story.entry,tags:[...new Set([...storyTags(parent),...(story.entry.tags || [])])]}};
  });
}
export const sectionOf = (story, by) => by === 'category' ? story.entry?.category?.trim() || 'Uncategorized' : componentKinds[story.entry?.kind]?.title || story.group;

export function groupStories(stories, by) {
  const groups = new Map();
  for (const story of stories) {
    const group=sectionOf(story, by);
    if (!groups.has(group)) groups.set(group, []);
    groups.get(group).push(story);
  }
  return by === "category" ? new Map([...groups].sort(([a],[b]) => a.localeCompare(b))) : groups;
}

function encodedArg(value, type) {
  if (value === null) return '!null';
  if (typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value))) return String(value);
  if (typeof value !== 'string') return null;
  if (type === 'color' && /^#[a-f\d]{6}$/i.test(value)) return '!hex(' + value.slice(1) + ')';
  if (plain.test(value)) return value;
  return null;
}

export function argsToTweaks(args, argTypes) {
  if (!object(args)) return [];
  return Object.entries(args).flatMap(([key, value]) => {
    if (!safeKey(key)) return [];
    const meta = Object.hasOwn(argTypes || {}, key) ? argTypes[key] : {};
    const control = typeof meta?.control === 'string' ? meta.control : meta?.control?.type;
    if (meta?.control === false || control === 'object') return [];
    let type = { boolean: 'toggle', number: 'number', string: 'text' }[typeof value];
    const options = Array.isArray(meta?.options) ? meta.options.filter((v) => v !== null && encodedArg(v) !== null) : [];
    if (options.length && options.includes(value)) type = 'select';
    if (type === 'text' && (control === 'color' || value.startsWith('#'))) {
      const c = parseColor(value);
      if (c && c[3] === 1 && c.slice(0, 3).every((n) => n >= 0 && n <= 255)) {
        value = '#' + c.slice(0, 3).map((n) => Math.round(n).toString(16).padStart(2, '0')).join('');
        type = 'color';
      }
    }
    if (!type || (type === 'number' && !Number.isFinite(value))) return [];
    return [{ key, type, label: typeof meta?.name === 'string' ? meta.name : key, default: value,
      ...(type === 'select' && { options }) }];
  });
}

export const canSetStoryArg = (value, control) => !!control && encodedArg(value, control.type) !== null && (!control.options || control.options.includes(value));

export function storybookBase(input) {
  if (!/^https?:\/\//i.test(input)) throw new Error('Use an HTTP or HTTPS Storybook URL.');
  const url = new URL(input);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error('Use an HTTP or HTTPS Storybook URL.');
  url.hash = url.search = '';
  if (/\/(iframe|index)\.html$/.test(url.pathname)) return new URL('./', url).href;
  if (!url.pathname.endsWith('/')) url.pathname += '/';
  return url.href;
}

export function storyUrl(base, storyId, controls = [], values = {}) {
  const url = new URL('iframe.html', base);
  url.searchParams.set('id', storyId);
  url.searchParams.set('viewMode', 'story');
  const args = controls.flatMap(({ key, type, options }) => {
    if (!safeKey(key) || !Object.hasOwn(values, key) || !canSetStoryArg(values[key], { type, options })) return [];
    return [key + ':' + encodedArg(values[key], type)];
  });
  if (args.length) url.searchParams.set('args', args.join(';'));
  return url.href;
}

export function componentUrl(story, base, appUrl, values, controls = story.controls) {
  if (story.storyId) return storyUrl(base, story.storyId, controls, values);
  const path = appUrl(story.path);
  if (!story.args) return path;
  const url = new URL(path);
  for (const { key } of controls) if (safeKey(key) && Object.hasOwn(values,key)) url.searchParams.set('fs.' + key, values[key]);
  return url.href;
}

export function galleryStories({ gallery, names = [], props = {}, generated = [], sets = {}, groups = {} }) {
  return [...new Set(names)].map((name) => ({ id: 'gallery:' + name, title: name, group: sets[name]?.group || (Object.hasOwn(groups,name) && groups[name]) || 'Gallery',
    ...(sets[name] && {axis:sets[name].axis}),
    path: generated.includes(name) ? '/flowstage-'+name+'.html' : gallery.replaceAll('{name}', encodeURIComponent(name)), device: COMPONENT_DEVICE.id, controls: argsToTweaks(props[name], sets[name] && Object.fromEntries(Object.keys(props[name] || {}).map(key=>[key,{
      name:sets[name].labels?.[key], options:key===sets[name].axis ? sets[name].options : sets[name].choices?.[key],
    }]))),
    ...(Object.hasOwn(props,name) && { args:props[name] }) }));
}

export function checkComponentsConfig(config) {
  if (config === undefined) return [];
  if (!object(config)) return ['components must be an object'];
  const errors = [];
  const { storybook, gallery, names, sources } = config;
  if (storybook !== undefined) {
    if (typeof storybook === 'string' && storybook.trim()) {
      if (/^[a-z][\w+.-]*:/i.test(storybook)) {
        try { storybookBase(storybook); } catch { errors.push('components.storybook must use an HTTP or HTTPS URL without credentials'); }
      } else if (storybook.startsWith('/') || storybook.includes('\\') || storybook.split('/').includes('..')) {
        errors.push('components.storybook folder must be relative to the project');
      }
    } else if (!object(storybook) || typeof storybook.command !== 'string' || !storybook.command.includes('{port}')) {
      errors.push('components.storybook must be a URL, a static folder or a command containing {port}');
    }
  }
  if (gallery !== undefined) {
    const origin = 'https://flowstage.invalid';
    try {
      if (typeof gallery !== 'string' || !gallery.includes('{name}') || new URL(gallery, origin).origin !== origin ||
          /^[\s]*[\w+.-]+:/.test(gallery)) throw new Error();
    } catch { errors.push('components.gallery must be an app route containing {name}'); }
  }
  if (config.catalog !== undefined && (!object(config.catalog) || Object.entries(config.catalog).some(([id,entry])=>
    !isComponentId(id) || !object(entry) || (entry.kind!==undefined && !Object.hasOwn(componentKinds,entry.kind)) ||
    (entry.size!==undefined && !previewSize(entry.size)) ||
    (entry.category!==undefined && (typeof entry.category!=='string' || !entry.category.trim())) ||
    (entry.of!==undefined && (!isComponentId(entry.of) || entry.of===id)) ||
    (entry.status!==undefined && typeof entry.status!=='string') ||
    (entry.summary!==undefined && typeof entry.summary!=='string') ||
    ['file','styles','doc'].some(key=>entry[key]!==undefined && (typeof entry[key]!=='string' || !entry[key] || /^(?:\/|[a-z]+:)|\\|(?:^|\/)\.\.(?:\/|$)/i.test(entry[key]))) ||
    (entry.symbol!==undefined && (typeof entry.symbol!=='string' || !/^[a-zA-Z_$][\w$]*$/.test(entry.symbol))) ||
    ['parts','tokens','screens','tags'].some(key=>entry[key]!==undefined && (!Array.isArray(entry[key]) || entry[key].some(v=>typeof v!=='string' || !v.trim()))) ||
    (Array.isArray(entry.parts) && entry.parts.some(v=>v===id || !isComponentId(v))))))
    errors.push('components.catalog needs preview IDs and valid optional kind, size, category, tags, of, summary, parts and tokens');
  if (config.sets !== undefined && (!object(config.sets) || Object.entries(config.sets).some(([name,set])=>
    !object(set) || !safeKey(set.axis) || !Array.isArray(set.options) || set.options.length<2 || set.options.length>16 ||
    new Set(set.options).size!==set.options.length || !set.options.includes(config.props?.[name]?.[set.axis]) ||
    set.options.some(v=>typeof v!=='string' || !plain.test(v) || !v.trim()) ||
    (set.group!==undefined && typeof set.group!=='string') ||
    (set.choices!==undefined && (!object(set.choices) || Object.values(set.choices).some(list=>!Array.isArray(list) || !list.length || list.some(v=>typeof v!=='string')))) ||
    (set.labels!==undefined && (!object(set.labels) || Object.values(set.labels).some(label=>typeof label!=='string'))))))
    errors.push('components.sets needs an axis with a default prop, 2–16 unique state names and optional lists of choices');
  if (config.groups !== undefined && (!object(config.groups) || Object.values(config.groups).some(group=>typeof group!=='string' || !group.trim())))
    errors.push('components.groups must map component names to group names');
  if (config.generated !== undefined && (!Array.isArray(config.generated) || config.generated.some(name=>typeof name!=='string' || !/^[A-Z]\w*$/.test(name))))
    errors.push('components.generated must list generated component names');
  if (config.framework !== undefined && !['react','vue','svelte'].includes(config.framework)) errors.push('Unknown components.framework');
  if (config.setup !== undefined && (typeof config.setup !== 'string' || !/^[\w.-][\w./-]*\.[jt]sx?$/.test(config.setup) || config.setup.split('/').includes('..')))
    errors.push('components.setup must be a project-relative JavaScript or TypeScript module');
  if (config.packages !== undefined && (!object(config.packages) || Object.entries(config.packages).some(([pkg,names])=>
    !/^(?:@[\w.-]+\/)?[\w-][\w.-]*$/.test(pkg) || !Array.isArray(names) || names.some(name=>typeof name!=='string' || !/^[A-Z]\w*$/.test(name)))))
    errors.push('components.packages must map package names to named component exports');
  if (config.props !== undefined && (!object(config.props) || Object.values(config.props).some(row => !object(row) ||
    Object.entries(row).some(([k,v]) => !safeKey(k) || !['string','number','boolean'].includes(typeof v))))) {
    errors.push('components.props must map component names to scalar defaults');
  }
  if (names !== undefined && (!Array.isArray(names) || names.some((name) => typeof name !== 'string' || !name.trim()))) {
    errors.push('components.names must be a list of component names');
  }
  if (sources !== undefined) {
    const names = new Set();
    if (!Array.isArray(sources) || sources.length > 30) errors.push('components.sources must be a list of up to 30 Storybook sources');
    else for (const [index, source] of sources.entries()) {
      const where = `components.sources[${index}]`;
      const locators = ['path', 'url', 'git'].filter((key) => object(source) && Object.hasOwn(source, key));
      if (!object(source) || typeof source.name !== 'string' || !source.name.trim() || source.name.length > 100 ||
          names.has(source.name.trim().toLowerCase()) || locators.length !== 1 ||
          Object.keys(source).some((key) => key !== 'name' && !locators.includes(key))) {
        errors.push(where + ' needs a unique name and one of path, url or git');
        continue;
      }
      names.add(source.name.trim().toLowerCase());
      if (source.path !== undefined && (typeof source.path !== 'string' || !source.path.trim() || /[\x00-\x1f]/.test(source.path))) errors.push(where + '.path must be a folder path');
      if (Object.hasOwn(source, 'url')) {
        try { storybookBase(source.url); } catch { errors.push(where + '.url must be an HTTP(S) Storybook URL without credentials'); }
      }
      if (Object.hasOwn(source, 'git') && !gitRemote(source.git)) errors.push(where + '.git must be an HTTPS or SSH Git URL');
    }
  }
  return errors;
}

export function preparedStory(data, { allowCurrentArgs = true } = {}) {
  if (typeof data === 'string') {
    try { data = JSON.parse(data); } catch { return null; }
  }
  if (data?.key !== 'storybook-channel' || data.event?.type !== 'storyPrepared') return null;
  const story = data.event.args?.[0];
  if (typeof story?.id !== 'string') return null;
  const args = object(story.initialArgs) ? story.initialArgs : allowCurrentArgs ? story.args : null;
  if (!object(args)) return null;
  return { id: story.id, args, controls: argsToTweaks(args, story.argTypes) };
}

function sameArg(a, b) {
  if (a === b) return true;
  if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length && a.every((value, i) => sameArg(value, b[i]));
  if (!object(a) || !object(b)) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((key) => Object.hasOwn(b, key) && sameArg(a[key], b[key]));
}

export function diffStoryArgs(saved, edited) {
  return [...new Set([...Object.keys(saved), ...Object.keys(edited)])].flatMap((name) => {
    const before = Object.hasOwn(saved, name) ? saved[name] : undefined;
    const after = Object.hasOwn(edited, name) ? edited[name] : undefined;
    if (Object.hasOwn(saved, name) === Object.hasOwn(edited, name) && sameArg(before, after)) return [];
    return [{ name, before, after }];
  });
}

export function formatStoryArgChange({ name, before, after }) {
  const format = (value) => value === undefined ? '(not set)' : JSON.stringify(value);
  return `${name}: ${format(before)} → ${format(after)}`;
}

export function storyArgsTaskText(story, changes, { newStory = false, storybook } = {}) {
  const identity = `${story.group} / ${story.title} (id: ${story.storyId})`;
  const instruction = newStory
    ? 'Add a new named story export in the same *.stories.* source file. Use a descriptive, unused export name, start from the existing story, and apply the changes to the new story’s args. Keep the existing story intact.'
    : 'Update the existing story’s args in its *.stories.* source file.';
  const location = storybook
    ? `Use the Storybook MCP${storybook.server ? ` (server ${JSON.stringify(storybook.server)})` : ''} to find the story file and check the story renders after the change.`
    : 'Find the story file by its importPath.' + (story.importPath ? '' : ' If the index omits it, use the story title and id to locate the source.');
  return [
    `Story: ${identity}`,
    ...(story.importPath ? [`importPath: ${story.importPath}`] : []),
    '',
    instruction,
    location,
    '',
    ...changes.map((change) => '- ' + formatStoryArgChange(change)),
    '',
    'Rebuild Storybook (or tell the owner to) so Flowstage reads the new args.',
  ].join('\n');
}
