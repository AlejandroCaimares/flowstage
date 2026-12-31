import { h, copyText } from './util.js';
import { hashOf } from './comments-core.js';
import { matchLive } from './tokens-core.js';
import { openScreenPrompt } from './screen-prompt.js';
import { cssFor } from './handoff-core.js';

export function devHash(anchor, selector, theme, fallback) {
  // Focus one live frame even when the designer selected it on a large board.
  const [base, query] = (anchor ? hashOf(anchor.screen ? { screen: anchor.screen } : anchor) : fallback).split('?');
  const params = new URLSearchParams(query);
  params.set('dev', '1');
  if (anchor?.view === 'flow' && anchor.surface) params.set('surface', anchor.surface);
  if (selector) params.set('layer', selector);
  if (theme) params.set('theme', theme);
  return (base || '#/prototype') + '?' + params;
}

export function componentRef(s, components) {
  const name = s.component || s.source?.components?.[0];
  if (!name) return {};
  const id = name.includes(':') ? name : 'gallery:' + name;
  const entry = components?.catalog?.[id];
  return { name, id, entry, linked: !!s.component && !!entry };
}

export function variableRefs(s, model, theme) {
  const live = Object.fromEntries(Object.entries(s.variables || {}).map(([key, value]) => [key, { [theme]: value }]));
  if (!model?.tokens?.length || !Object.keys(live).length) return [];
  return matchLive(model, live, { prefix: model.cssPrefix }).matched.filter(hit => hit.by === 'name');
}

const round = n => Math.round(n * 10) / 10;
const dimension = s => s.rect && round(s.rect.w) + ' × ' + round(s.rect.h);
const title = str => str.replace(/-/g, ' ').replace(/^./, c => c.toUpperCase());
const section = (label, ...kids) => h('section', null, h('strong', null, label), ...kids);
const hint = text => h('p', { class: 'dv-help' }, text);
const action = (label, onclick, id) => h('button', { class: 'btn', 'data-fs': 'dev-' + id, onclick }, label);
const jump = (label, href) => h('a', { class: 'dv-jump', href }, label, h('span', null, '↗'));
const swatch = value => {
  if (!CSS.supports('color', value)) return null;
  const chip = h('i');
  chip.style.backgroundColor = value;
  return chip;
};

export function createDevPanel(ctx) {
  let tab = 'Inspect', last;
  const copy = async value => ctx.toast(await copyText(value) ? 'Copied' : 'Could not copy');
  const row = (label, value, raw = value) => value && h('button', {
    class: 'dv-row', title: 'Copy ' + raw, onclick: () => copy(raw),
  }, h('span', null, label), h('code', null, swatch(value), value));

  return function render(panel, s, options) {
    const { name, link, model, match, close, source, nav } = options;
    const m = ctx.manifest;
    const page = kind => ctx.board.value()?.pages.find(p => p.kind === kind && !p.archived)?.id;
    const url = () => new URL(link(), location.href).href;
    const scroll = last === s ? panel.querySelector('.dv-body')?.scrollTop : 0;
    last = s;
    const body = h('div', { class: 'dv-body' });
    const head = h('div', { class: 'dv-head' }, options.modeSwitch(),
      h('small', null, m.__handoff?.version || 'Read only'),
      h('button', { title: 'Exit Dev Mode', onclick: close, 'data-fs': 'dev-close' }, '×'));
    const refs = s ? variableRefs(s, model, ctx.prefs.theme) : [];
    const build = () => {
      const current = options.screen || (!s && ctx.view?.variationTarget?.()?.screen?.id);
      const focus = s && current ? {
        screen: current, selector: s.selector, size: dimension(s), target: s.target, component: componentRef(s, m.components).id,
        bindings: Object.entries(s.tokens || {}).map(([property, variable]) => ({
          property, variable, path: refs.find(hit => hit.name === variable)?.path, value: s.styles[property],
        })),
      } : null;
      openScreenPrompt(ctx, { current, focus, model });
    };
    const footer = h('div', { class: 'dv-foot' },
      action('Copy link', () => copy(url()), 'link'),
      s && action('Copy CSS', () => copy(cssFor(s)), 'css'),
      m.screens?.length > 0 && action('Build screens with an agent', build, 'build'));
    panel.replaceChildren(head, body, footer);
    if (!s) {
      body.append(section('Inspect a component', hint('Hover over a live screen to see dimensions. Click to pin a layer and explore its styles, tokens and references.'),
        hint('Use a screen with the Flowstage bridge for DOM inspection. Pause playback to inspect a flow.')),
        section('Shortcuts', ...[['Measure distance','⌥ + hover'],['Select parent','Esc'],['Select child','Enter'],['Zoom to fit','0']].map(([key, value]) => h('div', { class: 'dv-row' }, key, h('kbd', null, value)))));
      return;
    }

    const ref = componentRef(s, m.components);
    const nested = ref.name && s.componentRoot === false;
    const label = nested ? s.target || s.name || s.label.tag : ref.name || s.target || s.name;
    const properties = s.styles;
    const bindings = Object.entries(s.tokens || {});
    const css = cssFor(s);
    const drift = refs.filter(hit => !hit.same);
    const warning = drift.length ? h('button', { class: 'dv-drift', onclick: () => tabs.querySelector('[data-fs="dev-tokens"]').click() },
      '△  ' + drift.map(hit => hit.name).join(', ') + ' differs from the token file ↗') : null;
    const overview = h('div', { class: 'dv-title' }, h('div', null, name, '  /  ', nested ? ref.name + '  /  ' : '', s.label.tag),
      h('h3', null, ref.name && h('span', null, '◇ '), label),
      h('div', null, nested ? 'Component layer' : ref.linked ? 'Linked component' : ref.name ? 'Component name' : 'Element', '  ·  ', dimension(s), ' px'));
    const tabs = h('div', { class: 'dv-tabs' }, ...['Inspect','Component','Tokens','Code'].map(t =>
      h('button', { 'aria-pressed': String(tab === t), 'data-fs': 'dev-' + t.toLowerCase(),
        onclick: () => { last = null; tab = t; render(panel, s, options); } }, t)));
    body.before(overview, tabs);

    if (tab === 'Inspect') {
      // A matched variable is evidence of a binding. A literal with the same
      // value stays a suggestion in Tokens, never a linked chip here.
      const field = (key, label = title(key), value = properties[key]) => {
        const variable = s.tokens?.[key];
        if (!variable) return row(label, value);
        const hit = refs.find(r => r.name === variable);
        const path = hit?.path || variable;
        return h('div', { class: 'dv-bound' },
          h('span', null, label),
          h('button', { class: 'dv-path', title: 'Copy ' + path, onclick: () => copy(path) }, path),
          h('button', { class: 'dv-value', title: 'Copy rendered value', onclick: () => copy(value) },
            swatch(value), value),
          hit && h('button', { class: 'dv-var', title: 'Copy CSS variable', onclick: () => copy('var(' + variable + ')') }, variable));
      };
      const fields = keys => keys.map(k => field(k));
      const padding = ['top','right','bottom','left'].map(k => properties['padding-' + k]);
      const size = key => s.tokens?.[key] ? field(key) : row(title(key), s.declared[key] || 'auto');
      const sides = ['padding-top','padding-right','padding-bottom','padding-left'];
      const pads = sides.filter(k => s.tokens?.[k]);
      const uniform = pads.length === 4 && pads.every(k => s.tokens[k] === s.tokens[pads[0]] && properties[k] === padding[0]);
      body.append(section('Layout', h('div', { class: 'dv-box', title: 'Padding and rendered border box' },
        h('span', null, padding[0]), h('span', null, padding[3]), h('b', null, dimension(s)), h('span', null, padding[1]), h('span', null, padding[2])),
        uniform ? field(pads[0], 'Padding') : fields(pads),
        size('width'), size('height'), ...fields(['display']),
        /flex|grid/.test(properties.display) && fields(['gap','align-items','justify-content'])),
        section('Appearance', warning, field('background-color', 'Fill'), field('color', 'Text color'), field('border-radius', 'Radius'),
          properties['border-style'] !== 'none' && fields(['border-color','border-width']), field('opacity'),
          properties['box-shadow'] !== 'none' && fields(['box-shadow']), /^glass\(/.test(properties['--glass'] || '') && field('--glass', 'Glass')),
        section('Typography', ...fields(['font-family','font-size','font-weight','line-height','letter-spacing'])),
        section('Element', row('Tag', s.label.tag), row('Role or tag', s.role), row('ARIA label', s.ariaLabel),
          s.disabled && row('Disabled','true'), row('Target', s.target), row('Selector', s.selector),
          s.crumbs.length > 1 && action('Select parent', () => nav('parent'), 'parent')));
    } else if (tab === 'Component') {
      const entry = ref.entry;
      const gallery = page('components');
      body.append(section(ref.linked ? 'Linked component' : ref.name ? 'Component reference' : 'Unlinked element',
        hint(entry?.summary || 'Use data-fs-component on the component root to link it to a catalog entry.'),
        row('Component', ref.name), row('Target', s.target), row('Label', s.label.text),
        row('Source', entry?.file || s.source?.explicit || s.source?.file), row('Symbol', entry?.symbol),
        row('Styles', entry?.styles),
        gallery && entry && jump('Open component', '#/canvas?' + new URLSearchParams({ page: gallery, component: ref.id })),
        !ctx.static && !ctx.guest && action('Jump to source', source, 'source')));
      const steps = [];
      for (const flow of m.flows || []) (flow.steps || []).forEach((step, i) => {
        if (s.target && step.do?.tap === s.target) steps.push(jump(flow.title + ' · ' + (i + 1) + ' ' + step.title, '#/flow/' + encodeURIComponent(flow.id) + '?step=' + (i + 1)));
      });
      if (steps.length) body.append(section('Flows using this tap target', ...steps));
      if (entry?.screens?.length) body.append(section('Catalog screens', ...entry.screens.map(id =>
        jump((m.screens || []).find(sc => sc.id === id)?.title || id, devHash({ screen: id }, null, ctx.prefs.theme)))));
    } else if (tab === 'Tokens') {
      body.append(section('CSS variables', ...(bindings.length ? bindings.flatMap(([key, variable]) =>
        [row(title(key), variable), row('Resolved', properties[key])]) : [hint('No CSS variable binding detected on this layer.')])));
      const paths = [...new Set([...refs.map(hit => hit.path), ...(ref.entry?.tokens || [])])];
      const tokens = page('tokens');
      if (paths.length) body.append(section('Token references',
        ...paths.map(path => {
          const token = model?.tokens?.find(t => t.path === path);
          const hit = refs.find(item => item.path === path);
          const aliases = token?.modeAliasOf?.[ctx.prefs.theme] || token?.aliasOf;
          return h('div', { class: 'dv-token' }, tokens ? jump(path, '#/canvas?' + new URLSearchParams({ page: tokens, token: path })) : row('Token', path),
            hint(hit ? hit.name + (hit.same ? ' · Name and value match' : ' · Name matches, value differs') : 'Declared in the component catalog'),
            hit && row('Live variable', s.variables[hit.name]),
            aliases?.length && row('Alias', aliases.join(' → ')),
            ...Object.entries(token?.modes || {}).map(([mode, v]) => row(mode, typeof v === 'object' ? JSON.stringify(v) : v)),
            row('File', token?.source?.[0]?.file));
        })));
      const suggestions = Object.entries(properties).flatMap(([key, value]) => {
        if (s.tokens[key]) return [];
        const hit = match(key, value);
        return hit ? [row(title(key), hit.tokens.join(', '))] : [];
      });
      if (suggestions.length) body.append(section('Possible matches', hint('Similar values only. No binding detected.'), ...suggestions));
    } else {
      const notes = ['### ' + name + ' / ' + label, s.selector, dimension(s) + ' px', ...bindings.map(([k,v]) => [k, refs.find(r => r.name === v)?.path, v, properties[k]].filter(Boolean).join(' → ')), '[Inspect in Flowstage](' + url() + ')', '', '```css', css, '```'].join('\n');
      body.append(section('CSS from rendered styles', h('pre', null, css),
        action('Copy as Markdown', () => copy(notes), 'markdown')),
        section('References', row('Selector', s.selector), row('File', ref.entry?.file || s.source?.explicit || s.source?.file),
          !ctx.static && !ctx.guest && action('Jump to source', source, 'source')));
    }
    body.scrollTop = scroll || 0;
  };
}
