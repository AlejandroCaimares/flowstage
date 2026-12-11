// Tweak requests: "add a tweak for …" as a task for the agent, on the same comments pipeline as "Send to agent".
// Shared by the host (Tweaks panel, Design mode) and the CLI. No DOM.
//
// A request is a comment with task: { to: 'agent' } and context: { kind: 'tweak', request: 'add' | 'layer' | 'suggest',
//   ask, type, group, key, keys, screen, path, layer fields (target, tag, text, selector, source, within, rect) }.
// Its text is the whole brief, so an agent reading `flowstage tasks` (or comments.json) needs nothing else.

/** The type hints a person can pick ("auto": the agent picks). */
export const TYPE_HINTS = [
  ['auto', 'Let the agent pick'],
  ['toggle', 'Toggle (on / off)'],
  ['options', 'Options (a few choices)'],
  ['number', 'Number'],
  ['text', 'Text'],
  ['color', 'Color'],
  ['button', 'Button (runs an action)'],
];

const TYPE_BRIEF = {
  toggle: 'toggle (on/off)',
  options: 'options: "segmented" for up to about 4 short choices, "select" for more',
  number: 'number ("range" with min/max/step if a slider reads better)',
  text: 'text',
  color: 'color',
  button: 'button (runs a command the app registers with Flowstage.command)',
};

/** What a Design-mode layer can become. */
export const LAYER_PROPS = {
  text: { type: 'text', what: 'its text' },
  color: { type: 'color', what: 'its color' },
  visibility: { type: 'toggle', what: 'whether it shows' },
  auto: { type: 'auto', what: 'whatever about it is worth varying' },
};

/** A camelCase key from the request ("Show an empty cart" → "emptyCart"), not one already used. */
export function suggestKey(ask, keys = [], suffix = '') {
  const stop = new Set(['a', 'an', 'the', 'show', 'shows', 'showing', 'make', 'let', 'me', 'toggle', 'switch', 'set', 'change', 'control', 'controls', 'of', 'for', 'to', 'and', 'or', 'with', 'this', 'that', 'it', 'its', 'is', 'be', 'when', 'whether', 'how', 'what', 'which', 'tweak', 'add', 'in', 'on', 'my', 'i', 'can', 'want', 'should', 'yet', 'very', 'some', 'state', 'are', 'we', 'you', 'your', 'our', 'do', 'does']);
  // Asides ("(no items yet)") are for the agent, not the key.
  const words = String(ask || '').replace(/\([^)]*\)/g, ' ').toLowerCase().normalize('NFKD').replace(/[^\w\s-]/g, ' ').split(/[\s_-]+/).filter((w) => w && !stop.has(w) && !/^\d+$/.test(w));
  // suffix: what about it ("text", "color"), kept even when the words are many.
  const parts = [...words.slice(0, suffix ? 2 : 3), ...(suffix ? [suffix] : [])];
  let key = parts.map((w, i) => (i ? w[0].toUpperCase() + w.slice(1) : w)).join('') || 'newTweak';
  if (/^\d/.test(key)) key = 't' + key;
  const used = new Set(keys);
  let out = key, n = 2;
  while (used.has(out)) out = key + n++;
  return out;
}

/** Where the person was, in one line: "Prototype · Your order (screen cart, app path #/cart?cart=latte)". */
function whereLine(o) {
  const bits = [];
  if (o.screen) bits.push(`screen "${o.screen}"`);
  if (o.path) bits.push(`app path ${o.path}`);
  return `${o.place || 'Prototype'}${bits.length ? ` (${bits.join(', ')})` : ''}`;
}

/** How the agent checks it: a grid of the screen at two values is one picture. */
function verifyLine(o, key) {
  const screen = o.screen || '<screen id>';
  if (o.type === 'button') return `Verify: flowstage shot '${o.hash || `#/prototype?screen=${screen}&solo=auto`}' --out <scratch>/before.png, then again with --clicks on the new button in the Tweaks panel (T opens it), and compare the two pictures.`;
  const twoValues = o.type === 'toggle' || o.type === 'options' || o.type === 'auto' ? '' : '&xv=<a>,<b>';
  return `Verify at two values: flowstage shot '#/grid?screen=${screen}&x=${key}${twoValues}' --wait 5000 --out <scratch>/${key}.png shows the screen once per value, side by side${o.type === 'auto' ? ' (a number, text or color tweak needs &xv=<a>,<b>)' : ''}. Look at it: the cells must differ the way the request says.`;
}

/** The task text for a request. o: { request, ask, type, group, key, keys, groups, place, screen, path, layer, prop } */
export function tweakTaskText(o) {
  const keys = o.keys || [];
  const keyList = keys.length ? keys.join(', ') : 'none yet';
  const lines = [];
  if (o.request === 'suggest') {
    lines.push('Suggest tweaks for this app.');
    if (o.ask) lines.push(`Note from the person: ${o.ask}`);
    lines.push('');
    lines.push(`Look through the app's code and screens for states a reviewer would want to flip while looking: empty / loading / error states, feature flags, data volume (none, one, many), roles or plan tiers, locale and long text, dates and times, network (offline, slow), agent success or failure. Skip what is already a tweak: ${keyList}.`);
    lines.push(`Showing when asked: ${whereLine(o)}.`);
    lines.push('');
    lines.push('Reply with a short list, one per line: key · type · what it shows · which screens it matters on. Do not add any yet; the person asks for the ones they want.');
    lines.push('Reply with: flowstage task done #<n> "<the list>" (the list is the reply).');
    return lines.join('\n');
  }
  const key = o.key || suggestKey(o.ask, keys);
  if (o.request === 'layer') {
    const p = LAYER_PROPS[o.prop] || LAYER_PROPS.auto;
    lines.push(`Make this layer a tweak: ${p.what}.${o.ask ? ` ${o.ask}` : ''}`);
    const L = o.layer || {};
    const el = [L.tag ? `<${L.tag}>` : null, L.text ? `“${String(L.text).slice(0, 80)}”` : null, L.target ? `[data-fs="${L.target}"]` : null].filter(Boolean).join(' ');
    if (el) lines.push(`Layer: ${el}${L.within && L.within.length ? ` in ${L.within.join(' › ')}` : ''}`);
    if (L.selector) lines.push(`Selector (to find it, not to style with): ${L.selector}`);
    if (L.source && (L.source.file || (L.source.components || []).length)) lines.push(`Source: ${[L.source.framework, (L.source.components || []).map((n) => `<${n}>`).join(' in '), L.source.file].filter(Boolean).join(' · ')}`);
    if (o.prop === 'color' && L.color) lines.push(`Its color now: ${L.color}`);
    if (o.prop === 'visibility') lines.push('Off should hide the layer the way the code hides things (a condition or a prop), not with CSS from outside.');
  } else {
    lines.push(`Add a tweak: ${o.ask}`);
  }
  lines.push('');
  const type = o.type && o.type !== 'auto' ? o.type : null;
  lines.push(`Type: ${type ? TYPE_BRIEF[type] || type : 'you pick: toggle, segmented, select, range, number, text, color or button, whichever fits the request'}`);
  lines.push(`Key: ${key} (suggested; use a clearer camelCase key if one fits, but not one of: ${keyList})`);
  lines.push(`Group: ${o.group ? o.group : `pick one that fits${o.groups && o.groups.length ? ` (existing: ${o.groups.join(', ')})` : ''}`}`);
  lines.push(`Showing when asked: ${whereLine(o)}`);
  lines.push('');
  lines.push('To do:');
  lines.push(`1. Add the entry to "tweaks" in flowstage.json: key, label, type, group, default (plus options / min / max / step as the type needs; see docs/manifest.md, tweaks). Read the file first: the person may have changed it.`);
  lines.push(`2. Wire the app so the value changes what shows: read Flowstage.tweaks.${key} when rendering and re-render in Flowstage.onTweak (a {${key}} placeholder in screen paths only if the app can read it at boot alone).${!type || type === 'button' ? ' A button tweak: register the command with Flowstage.command.' : ''}`);
  lines.push('3. Run flowstage check.');
  lines.push(`4. ${verifyLine({ ...o, type: type || 'auto' }, key)}`);
  lines.push(`5. flowstage task done #<n> "added ${key} (type, group): what it changes, where it is wired".`);
  return lines.join('\n');
}

/** The default comment text a person sees in the Agent panel (the first line is the request). */
export const titleOf = (c) => String(c.text || '').split('\n')[0];

/**
 * Tweak requests still waiting: open tasks whose key has not shown up in the manifest.
 * Returns [{ c, status: 'sent' | 'open' | 'working' | 'question' | 'done', label }], oldest first.
 */
export function pendingTweaks(comments, m) {
  const have = new Set((m.tweaks || []).map((t) => t.key));
  const out = [];
  for (const c of comments || []) {
    const k = c.context;
    if (!c.task || c.resolved || !k || k.kind !== 'tweak') continue;
    if (k.request !== 'suggest' && k.key && have.has(k.key)) continue;
    const st = c.task.status === 'open' && c.task.sent ? 'sent' : c.task.status;
    out.push({ c, status: st, label: k.request === 'suggest' ? 'Suggest tweaks' : k.ask || titleOf(c) });
  }
  return out;
}
