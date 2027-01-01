// Before and after pictures of a screen an agent changed: one pair per task or chat answer, in .flowstage/tasks.
// "before" is taken when the work is handed over, "after" when the agent says it is done.
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { takePicture } from './diff.mjs';

const SIDES = ['before', 'after', 'claude', 'codex'];

export function createTaskPictures({ dir, shoot, screenOf, tweaks = async () => ({}), settle = 700 }) {
  const folder = path.join(dir, '.flowstage', 'tasks');
  const busy = new Map(); // file -> the picture being taken
  const fileOf = (id, side) => path.join(folder, `${crypto.createHash('sha1').update(String(id)).digest('hex').slice(0, 20)}-${side}.png`);
  const exists = (file) => fs.access(file).then(() => true, () => false);

  function take(id, side, screen, theme, wait) {
    const file = fileOf(id, side);
    const work = Promise.resolve(busy.get(file)).then(async () => {
      if (side === 'before' && await exists(file)) return; // what it looked like when the work began
      if (wait) await new Promise((r) => setTimeout(r, wait)); // the saved files reach the app first
      const s = await screenOf(screen);
      if (!s) return;
      const shot = await shoot(s, theme || 'light', await tweaks());
      await fs.mkdir(folder, { recursive: true });
      const part = `${file}.${crypto.randomUUID()}`;
      await fs.copyFile(shot, part);
      await fs.rename(part, file);
    }).catch(() => {}).finally(() => { if (busy.get(file) === work) busy.delete(file); });
    busy.set(file, work);
    return work;
  }

  return {
    before: (id, screen, theme) => take(id, 'before', screen, theme, 0),
    after: (id, screen, theme) => take(id, 'after', screen, theme, settle),
    /** The comments changed: start the pictures their tasks need. */
    onOps(store, ops) {
      for (const op of Array.isArray(ops) ? ops : []) {
        if (op?.op === 'delete' && !op.parent) { for (const side of SIDES) fs.rm(fileOf(op.id, side), { force: true }).catch(() => {}); continue; }
        const c = store.comments.find((x) => x.id === op?.id);
        if (!c?.task || !c.anchor?.screen) continue;
        if (op.op === 'send' || (op.op === 'task' && op.status === 'working')) this.before(c.id, c.anchor.screen, c.theme);
        else if (op.op === 'task' && op.status === 'done') this.after(c.id, c.anchor.screen, c.theme);
      }
    },
    /** One agent's version of a screen, from its own copy of the project (folder). Resolves when there is nothing more to wait for. */
    async version(id, agent, folder, { screen, theme, signal }) {
      const file = fileOf(id, agent);
      await fs.rm(file, { force: true });
      const m = JSON.parse(await fs.readFile(path.join(folder, 'flowstage.json'), 'utf8')), s = (m.screens || []).find((x) => x.id === screen), app = m.app || {};
      const own = !!(app.command || app.argv?.length);
      // An app on a fixed address would show the project itself, not this copy.
      if (!s || (own ? !/\{port\}/.test(app.url || '') : /^https?:/.test(app.url || ''))) return;
      const cache = await fs.mkdtemp(path.join(os.tmpdir(), 'flowstage-version-'));
      try {
        const png = await takePicture(folder, cache, screen, { device: s.device || m.defaults?.device || 'iphone-16', theme: theme || 'light', tweaks: { ...await tweaks(), ...s.tweaks } }, signal, { app: own });
        await fs.mkdir(path.dirname(file), { recursive: true });
        await fs.writeFile(file, png);
      } finally { await fs.rm(cache, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 }); }
    },
    /** The picture's file, once it is there. Nothing when one of the two is missing or nothing visible changed. */
    async file(id, side) {
      // To pick from: each agent's version, and the screen as it is now.
      const alone = side === 'now' ? 'before' : side === 'claude' || side === 'codex' ? side : null;
      if (alone) return (await exists(fileOf(id, alone))) ? fileOf(id, alone) : null;
      const both = [fileOf(id, 'before'), fileOf(id, 'after')];
      await Promise.all(both.map((f) => busy.get(f)));
      const [a, b] = await Promise.all(both.map((f) => fs.readFile(f).catch(() => null)));
      return a && b && !a.equals(b) ? both[side === 'after' ? 1 : 0] : null;
    },
  };
}
