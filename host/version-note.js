// What exactly changed in one thing, in words: the note under the change that was chosen (version-changes.js).
// The server compared what both versions show, element by element (bin/version-details.mjs).
import { h } from './util.js';
import { actionsOf } from './flow-run.js';
import { displayValue, lengthPx } from './tokens-core.js';
import { stepSays } from './version-board-core.js';

const KIND = { text: 'Text', picture: 'Picture', icon: 'Icon', color: 'Text color', bg: 'Background', border: 'Border', radius: 'Corner radius', size: 'Text size', weight: 'Text weight', family: 'Font', style: 'Text style', spacing: 'Letter spacing', leading: 'Line height', shadow: 'Shadow', pad: 'Padding', gap: 'Gap', opacity: 'Opacity', box: 'Size', moved: 'Moved', new: 'Added', gone: 'Removed' };
const SECTION = { color: 'color', bg: 'color', radius: 'radius', size: 'type', weight: 'type', pad: 'spacing', gap: 'spacing' }; // the tokens that may be behind it
const FIRST = 6, NAMES = 3;

let pen;
/** Any color as Chrome writes it, to compare two. */
const plain = (v) => { pen ??= document.createElement('canvas').getContext('2d'); pen.fillStyle = '#000'; pen.fillStyle = String(v); return pen.fillStyle; };
/** '#1f6f54 50%' as CSS. null: no color in it. */
const cssOf = (v) => { const m = /(#[0-9a-f]{6})(?: (\d+)%)?/.exec(v); return m && m[1] + (m[2] ? Math.round(m[2] * 2.55).toString(16).padStart(2, '0') : ''); };

/** The token whose own change explains this one. */
export function tokenBehind(x, tokens) {
  const section = SECTION[x.kind], css = section === 'color';
  if (!section || !x.from || !x.to) return null;
  const same = (value, seen) => value !== undefined && typeof value !== 'object' && (css ? plain(value) === plain(cssOf(seen)) : x.kind === 'weight' ? String(value) === seen : lengthPx(value) !== null && lengthPx(value) + 'px' === seen);
  return tokens.find((t) => t.is === 'changed' && t.section === section && t.values.some((v) => same(v.before, x.from) && same(v.after, x.to))) || null;
}

const value = (kind, v) => {
  const color = ['color', 'bg', 'border'].includes(kind) && cssOf(v), dot = color && h('i', { class: 'vn-dot' });
  if (dot) dot.style.backgroundColor = color;
  return h('span', { class: 'vn-v', title: v || null }, dot || null, kind === 'text' && v ? `“${v}”` : v || 'none');
};
const change = (kind, from, to) => h('span', { class: 'vn-ch' }, value(kind, from), h('span', { class: 'vn-to', role: 'img', 'aria-label': 'to' }, '→'), value(kind, to));
const names = (x) => x.on.slice(0, NAMES).join(', ') + (x.n > NAMES && x.on.length > NAMES ? ' and more' : '');
const line = (title, ...rest) => h('li', null, h('b', null, title), ...rest);

function told(x, { tokens, open }) {
  const t = tokenBehind(x, tokens), many = x.n > 1, title = x.kind === 'color' && x.icons ? (x.icons === x.n ? 'Icon color' : 'Text and icon color') : KIND[x.kind] || x.kind;
  return line(title, x.kind === 'new' || x.kind === 'gone' ? h('span', null, names(x)) : x.kind === 'moved' ? h('span', null, x.to) : x.kind === 'icon' ? null : change(x.kind, x.from, x.to),
    x.kind === 'new' || x.kind === 'gone' || (x.kind === 'text' && !many) ? null : h('small', null, x.kind === 'text' ? `In ${x.n} places` : many ? `In ${x.n} places: ${names(x)}` : names(x) ? `On ${names(x)}` : ''),
    t ? h('small', null, 'From the token ', open ? h('button', { class: 'vn-token', 'data-fs': 'version-note-token', onclick: () => open(t) }, t.path) : h('b', null, t.path)) : null);
}

/** What a flow's step does, and what of that is different. a, b: the step in each version, or none. */
function stepLines(a, b) {
  const does = (s) => s && stepSays(actionsOf(s)), out = [];
  if (a && b) { for (const [title, x, y] of [['What it does', does(a), does(b)], ['Title', a.title, b.title], ['Caption', a.say, b.say]]) if ((x || '') !== (y || '')) out.push(line(title, change('', x || '', y || ''))); } else {
    const s = a || b;
    if (s && does(s)) out.push(line('What it does', h('span', null, does(s))));
    if (s?.say) out.push(line('Caption', h('span', null, s.say)));
  }
  return out;
}

/**
 * row: a row of the list (rowsOf in version-changes.js). one: 'screen' | 'component' | 'token' | 'flow'. tokens: the ones that changed.
 * open(token): go to it, or none. step: { a, b }, a flow's step in each version.
 * seen: where a token's change shows, in words.
 */
export function noteOf(row, { one, tokens = [], open, step, seen }) {
  let say = '', lines = [];
  if (row.t) {
    const { t } = row, said = (v) => (v === undefined ? '' : displayValue(v, t.type));
    say = t.is === 'new' ? 'A new token.' : t.is === 'gone' ? 'This token was removed.' : '';
    lines = t.values.map((v) => line(v.every || !v.modes.length ? 'Value' : `Value in ${v.modes.join(', ')}`, t.is === 'changed' ? change(t.section === 'color' ? 'color' : '', said(v.before), said(v.after)) : value(t.section === 'color' ? 'color' : '', said(v.after ?? v.before))));
    if (t.description) lines.push(line('What it is for', h('span', null, t.description)));
    if (seen) lines.push(line('Where it shows', h('span', null, seen)));
  } else if (row.head) {
    const of = (is) => row.steps.filter((s) => s.is === is).length, parts = [['changed', 'changed'], ['new', 'added'], ['gone', 'removed']].filter(([is]) => of(is)).map(([is, word]) => `${of(is)} ${word}`);
    say = row.is === 'new' ? `A new flow with ${row.steps.length} step${row.steps.length === 1 ? '' : 's'}.` : row.is === 'gone' ? 'This flow was removed.' : `Of ${row.steps.length} steps: ${parts.join(', ')}. Choose a step to see what is different.`;
  } else if (row.is !== 'changed') {
    say = row.step !== undefined ? (row.is === 'new' ? 'A new step.' : 'This step was removed.') : row.is === 'new' ? `A new ${one}. It was not there before.` : `This ${one} was removed.`;
    lines = step ? stepLines(step.a, step.b) : [];
  } else {
    const list = row.what?.list || [];
    lines = [...(step ? stepLines(step.a, step.b) : []), ...list.map((x) => told(x, { tokens, open }))];
    if (!list.length) say = row.what ? 'It looks a little different, but its text, colors and sizes are the same.' : 'It looks different. This app does not tell what is on the screen, so compare the two pictures.';
  }
  const rest = lines.slice(FIRST), more = row.what?.more || 0;
  return h('div', { class: 'vv-note', 'data-fs': 'version-note', role: 'note', 'aria-label': 'What changed' }, say ? h('p', null, say) : null, lines.length ? h('ul', null, ...lines.slice(0, FIRST)) : null,
    rest.length ? h('details', null, h('summary', null, `${rest.length + more} more`), h('ul', null, ...rest), more ? h('small', null, `And ${more} smaller ones.`) : null) : null);
}
