// "Check accessibility…" in a screen's actions menu (#34): scan the live frame through the bridge,
// show the findings, open one in Design mode, or send the failures to the agent as one task.
import { A11Y_RULES, a11yTaskText, evaluateA11y, summarize } from './a11y-core.js';
import { newId } from './comments-core.js';
import { h } from './util.js';

const SPARK = '<svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true"><path fill="currentColor" d="M8 1l1.6 4.4L14 7l-4.4 1.6L8 13l-1.6-4.4L2 7l4.4-1.6z"/></svg>';

/** The menu item; `target` is the same { screen, frame } the Screen actions menu gets. */
export function a11yItems(ctx, target) {
  if (!target?.screen || ctx.manifest.canvas?.render === 'app') return [];
  return [{ group: 'Check', value: 'a11y', label: 'Check accessibility…', run: () => openA11y(ctx, target) }];
}

// `withFrame(fn)` runs fn on a live frame (the Canvas mounts one for a card that shows a picture);
// `pick(node)` opens that element in Design. Prototype frames are always live, so the defaults do.
export async function openA11y(ctx, { screen, frame, withFrame, pick }) {
  withFrame ||= (fn) => (frame?.bridge ? fn(frame) : null);
  pick ||= (node) => ctx.design.pickInScreen(frame, node);
  const title = screen.title || screen.id;
  const device = frame?.device || ctx.device?.(screen.device);
  const touch = device ? device.kind !== 'desktop' : true;
  const theme = ctx.prefs?.theme;
  const body = h('div', { class: 'a11y-body', 'aria-live': 'polite' }, h('p', { class: 'vr-intro' }, 'Checking…'));
  const send = h('button', { class: 'btn primary a11y-send', type: 'button', hidden: true, html: SPARK + '<span>Send fixes to agent</span>' });
  const again = h('button', { class: 'btn', type: 'button', onclick: () => scan() }, 'Check again');
  const close = h('button', { class: 'btn', type: 'button', onclick: () => dialog.close() }, 'Close');
  const dialog = h('dialog', { class: 'vr-dialog a11y-dialog', 'aria-labelledby': 'a11y-title', onclose: () => dialog.remove(),
    onkeydown: (e) => e.stopPropagation() },
    h('h2', { id: 'a11y-title' }, `Accessibility · ${title}`),
    body, h('footer', null, again, close, send));
  document.body.append(dialog);
  dialog.showModal();
  let fails = [];

  async function scan() {
    body.replaceChildren(h('p', { class: 'vr-intro' }, 'Checking…'));
    send.hidden = true;
    const raw = await withFrame((f) => f.rpc('a11y', {}, 8000)).catch((e) => ({ error: e.message }));
    if (!dialog.isConnected) return;
    if (raw === null) { body.replaceChildren(h('p', { class: 'vr-error', role: 'alert' }, 'This screen has no Flowstage bridge, so it can’t be checked.')); return; }
    if (!raw || raw.error) { body.replaceChildren(h('p', { class: 'vr-error', role: 'alert' }, raw?.error?.includes('Unknown op') ? 'This app has an older Flowstage bridge. Run `flowstage dev` again to update it.' : 'Could not read the screen.')); return; }
    const findings = evaluateA11y(raw, { touch });
    const sum = summarize(findings);
    fails = findings.filter((f) => f.severity === 'fail');
    const where = [theme && `${theme} theme`, touch ? 'touch device' : 'pointer device'].filter(Boolean).join(' · ');
    const head = sum.total
      ? h('p', { class: 'vr-intro' }, h('strong', null, sum.fails ? `${sum.fails} to fix` : 'Nothing to fix'), sum.warns ? ` · ${sum.warns} to check by eye` : '', ` · ${where}`)
      : h('p', { class: 'vr-intro' }, h('strong', null, 'No problems found'), ` · ${where}. Automated checks catch some issues, not all: still try it with a keyboard and a screen reader.`);
    const groups = Object.entries(A11Y_RULES).map(([rule, meta]) => {
      const list = findings.filter((f) => f.rule === rule);
      if (!list.length) return null;
      return h('section', { class: 'a11y-group' },
        h('h3', null, meta.title, h('small', null, ` WCAG ${meta.wcag} · ${meta.level}`)),
        h('ul', null, ...list.map((f) => h('li', { class: 'a11y-row ' + f.severity },
          h('span', { class: 'a11y-sev', 'aria-label': f.severity === 'fail' ? 'Fails' : 'Check' }, f.severity === 'fail' ? '✗' : '!'),
          f.fg && f.bg ? h('span', { class: 'a11y-swatch', title: `${f.fg} on ${f.bg}`, style: `color:${f.fg};background:${f.bg}` }, 'Aa') : null,
          h('span', { class: 'a11y-text' }, f.name ? h('b', null, f.name) : null, f.name ? ' ' : null, f.message),
          f.node != null && ctx.design?.pickInScreen ? h('button', { class: 'btn ghost small', type: 'button', onclick: () => show(f) }, 'Show') : null))));
    }).filter(Boolean);
    body.replaceChildren(head, ...groups, ...(raw.truncated ? [h('p', { class: 'vr-intro' }, 'Large screen: only the first 600 elements of each kind were checked.')] : []));
    send.hidden = !fails.length || ctx.static || ctx.guest;
  }

  async function show(f) {
    dialog.close();
    const ok = await pick(f.node);
    if (!ok) ctx.toast('Could not open that layer in Design.');
  }

  send.addEventListener('click', async () => {
    if (!fails.length) return;
    send.disabled = true;
    const author = ctx.comments.author() || null, at = new Date().toISOString();
    const comment = {
      id: newId(), anchor: { view: 'canvas', screen: screen.id }, author, created: at,
      text: a11yTaskText(title, fails, { theme }),
      context: { kind: 'a11y', screen: screen.id, theme, findings: fails.map(({ rule, name, message, fg, bg }) => ({ rule, name, message, fg, bg })) },
      task: { to: 'agent' },
    };
    const ok = await ctx.comments.apply([{ op: 'add', comment }, { op: 'send', id: comment.id, to: 'agent', by: author, at }]);
    send.disabled = false;
    if (!ok) { ctx.toast('Could not send the task.', 'error'); return; }
    ctx.comments.sentToast?.(1, 'Accessibility fixes sent', ctx.mp?.listening?.() || []);
    dialog.close();
  });

  scan();
}
