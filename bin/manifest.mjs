import path from 'node:path';
import { checkComponentsConfig } from '../host/components-core.js';
import { checkTokensConfig } from '../host/tokens-core.js';
import { isBleed } from '../host/devices.js';
import { checkManifestType, isDesignSystem } from '../host/docs-core.js';
import { checkFigmaConfig } from '../host/figma-core.js';
import { checkMcpConfig } from '../host/sync-core.js';
import { checkGrids } from '../host/grid-core.js';
import { checkVariants } from '../host/variants-core.js';
import { checkPresent } from '../host/present-background-core.js';

/** Problems a person or an agent should fix, as strings. Empty = fine. */
export function checkManifest(m) {
  const errs = [], warns = [];
  if (!m || typeof m !== 'object') return { errs: ['Manifest is not an object'], warns };
  errs.push(...checkManifestType(m));
  for (const [id, d] of Object.entries(m.devices || {})) if (d?.bleed !== undefined && !isBleed(d.bleed)) errs.push(`devices.${id}.bleed must be four sizes in px: left, top, right, bottom`);
  for (const s of Array.isArray(m.screens) ? m.screens : []) if (s?.clip !== undefined && typeof s.clip !== 'boolean') errs.push(`screen "${s.id}": clip must be true or false`);
  if (m.library?.sourceRoot !== undefined && (typeof m.library.sourceRoot !== 'string' || !path.isAbsolute(m.library.sourceRoot))) errs.push('library.sourceRoot must be an absolute local folder');
  // A design system is the opposite of an app: there is no app to run and no screens or flows to review. Only the
  // design-system bits below (tokens, components, grids, present) apply. An app manifest is unchanged.
  const designSystem = isDesignSystem(m);
  if (m.app?.argv !== undefined && (!Array.isArray(m.app.argv) || !m.app.argv.length ||
    m.app.argv.some((arg) => typeof arg !== 'string' || !arg || arg.includes('\0')) || m.app.command)) {
    errs.push('app.argv must be a nonempty array of arguments, used without app.command');
  }
  if (!designSystem && (!m.app || (!m.app.url && !m.app.serve))) errs.push('app.url (a running dev server) or app.serve (a folder to serve) is required');
  if (!designSystem) {
    errs.push(...checkVariants(m.screens || []));
    const screens = new Map((m.screens || []).map((s) => [s.id, s]));
    (m.screens || []).forEach((s, i) => {
      if (s.figmaNodeId !== undefined && (typeof s.figmaNodeId !== 'string' || !/^\d+:\d+$/.test(s.figmaNodeId))) errs.push(`screens[${i}].figmaNodeId must be a Figma node ID such as "12:34"`);
      if (s.figmaFile !== undefined && (typeof s.figmaFile !== 'string' || !/^[A-Za-z0-9]{6,}$/.test(s.figmaFile))) errs.push(`screens[${i}].figmaFile must be a Figma file key`);
      if (s.figmaImportTask !== undefined && (typeof s.figmaImportTask !== 'string' || !/^[a-z0-9-]{1,100}$/i.test(s.figmaImportTask) || !s.figmaNodeId)) errs.push(`screens[${i}].figmaImportTask must name a task for a Figma-linked screen`);
      if (!s.id) errs.push(`screens[${i}] has no id`);
      if (s.path == null) errs.push(`screen "${s.id}" has no path (the URL that shows this state)`);
      (s.links || []).forEach((l) => {
        if (!screens.has(l.to)) errs.push(`screen "${s.id}" links to unknown screen "${l.to}"`);
        if (l.target == null && l.at == null && !l.label) warns.push(`screen "${s.id}" → "${l.to}": no target or at; the arrow starts at the screen's edge`);
      });
    });
    for (const sec of (m.canvas && m.canvas.sections) || []) {
      for (const id of sec.screens || []) if (!screens.has(id)) errs.push(`canvas section "${sec.title}" lists unknown screen "${id}"`);
    }
    if (m.cover && !screens.has(m.cover)) errs.push(`cover is unknown screen "${m.cover}"`);
  }
  errs.push(...checkGrids(m), ...checkPresent(m.present), ...checkTokensConfig(m.tokens), ...checkComponentsConfig(m.components), ...checkFigmaConfig(m.figma), ...checkMcpConfig(m.mcp));
  const ACTIONS = ['goto', 'tap', 'type', 'drag', 'scroll', 'cmd', 'wait', 'tweak', 'reset', 'point'];
  if (!designSystem) (m.flows || []).forEach((f) => {
    if (!f.id) errs.push('a flow has no id');
    if (!f.steps || !f.steps.length) errs.push(`flow "${f.id}" has no steps`);
    const surfaces = new Set((f.surfaces || [{ id: 'main' }]).map((s) => s.id));
    (f.steps || []).forEach((st, i) => {
      const where = `flow "${f.id}" step ${i + 1}`;
      if (!st.title) warns.push(`${where} has no title`);
      if (st.on && !surfaces.has(st.on)) errs.push(`${where} is on unknown surface "${st.on}"`);
      const acts = Array.isArray(st.do) ? st.do : st.do ? [st.do] : [];
      acts.forEach((a) => {
        const k = Object.keys(a).find((x) => ACTIONS.includes(x));
        if (!k) errs.push(`${where}: action ${JSON.stringify(a)} has none of ${ACTIONS.join(', ')}`);
        if (a.on && !surfaces.has(a.on)) errs.push(`${where}: action on unknown surface "${a.on}"`);
      });
    });
  });
  return { errs, warns };
}
