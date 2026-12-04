# Flowstage — instructions for AI coding agents

Flowstage turns an app idea into a Prototype · Canvas · Flow workspace on localhost. You build the app and fill in `flowstage.json`; you never edit the host UI per project.

**Read first, in this order:**

1. `skills/flowstage/SKILL.md` — the full workflow (brief, build, manifest, verify). Works as a plain instruction file in any agent.
2. `docs/manifest.md` — every `flowstage.json` field. Source of truth.
3. `skills/flowstage/references/stacks.md` — recipes per stack (HTML, React, Vue, Svelte, Next, Expo web, Compose/wasm, Flutter web).
4. `skills/flowstage/references/authoring.md` (also `comments.md`, `sharing.md`) — how to write good screens, flows and tweaks.
5. `examples/barista/` — a complete worked example.

**Commands** (Node ≥ 22, no `npm install`):

```bash
node bin/flowstage.mjs init my-app --stack html   # scaffold
node bin/flowstage.mjs dev my-app --open          # http://localhost:4400
node bin/flowstage.mjs check my-app               # validate flowstage.json — run before you say "done"
node bin/flowstage.mjs shot '#/canvas' --port 4400 --out canvas.png   # screenshot of the RUNNING host; prints console errors
npm test
```

**Rules:** zero runtime dependencies; keep it that way. Every screen must be reachable from a URL. Name tap targets with `data-fs`. Run `check` and look at a `shot` before reporting success.
