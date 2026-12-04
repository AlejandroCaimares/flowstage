# Contributing

Thanks for helping. Flowstage is small on purpose: **zero dependencies**, plain ES modules, Node ≥ 22.

## Setup

```bash
git clone https://github.com/AlejandroCaimares/flowstage && cd flowstage
npm test                 # boots the host on examples/barista and checks everything
npm run example          # http://localhost:4400
```

## Guidelines

- No runtime dependencies. If you think you need one, open an issue first.
- Anything that changes `flowstage.json` fields must update `docs/manifest.md` and `skills/flowstage/SKILL.md` in the same PR.
- Add or extend a test in `scripts/smoke.test.mjs` for new CLI commands or host routes.
- Keep examples generic (no private products, data or brand marks).
- Run `node bin/flowstage.mjs check examples/barista` before opening a PR.

## Good first contributions

- Stack recipes in `skills/flowstage/references/stacks.md` (Angular, Solid, Astro, SwiftUI-web, …).
- New device frames.
- More examples (a SaaS dashboard, an agentic chat product, a marketing site).
- Install paths for other agents (Cursor rules, Codex, Gemini CLI, Copilot).

## Reporting bugs

Include your Node version, OS, the `flowstage.json` (or a trimmed copy) and the output of `flowstage shot` if relevant.
