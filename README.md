# Flowstage

**Prototype · Canvas · Flow for any app that runs in a browser.** With no ties to one stack.

![Flowstage showing the Brew example: floating tabs, States/Flows and Tweaks panels](docs/screenshot.png)

- **Prototype**: the live app in real device frames (phone, tablet, laptop). With several apps, a switch at the top shows them **side by side** or **one at a time**; double-clicking a screen on the canvas opens just that app. Drag a device by its label (or use ‹ ›) to put the apps in any order. The chrome floats over the stage: **States** (Prototype) and **Flows** (Flow) open as a panel on the left, **Tweaks** as a panel on the right; the stage and the project logo recentre between them. Set a `logo` in `flowstage.json` for the header mark; **Record** turns your clicks into a flow.
  Phones and tablets get realistic device frames: iPhone (Dynamic Island or home button), Pixel and Galaxy (punch-hole, gesture or 3-button nav), iPad and Pixel Tablet, each with its own status bar.
- **Canvas**: every state of the app as a frozen live screen on a pan/zoom board, with notes under each and arrows from the exact element you tap, like a Figma board.
- **Flow**: press play and watch a finger drive the real app step by step, with captions, 0.5–2× speed, jump to any step, and several devices in one flow (customer phone + staff laptop).

The app can be anything that renders in a browser: plain HTML/CSS, React, Vue, Svelte, Next, Expo web, KMP Compose/wasm, Flutter web.
Flowstage loads it in iframes and talks to it through a small bridge script. All of it is described in one file, `flowstage.json`.

```
flowstage init my-idea --stack html     # or react; any other stack gets a manifest only
flowstage dev my-idea --open            # http://localhost:4400
flowstage check my-idea                 # validate flowstage.json
flowstage shot '#/flow/<id>?step=3'     # headless screenshot + console errors (for agents)
```

Try the example: `node bin/flowstage.mjs dev examples/barista --open` (a coffee app: phone ordering + barista queue on a laptop + iPad kiosk, 13 screens, 4 flows, 7 tweaks).

## How it fits together

```
flowstage.json ──► host (localhost:4400) ──iframe──► your app (any stack)
                     Prototype · Canvas · Flow         └─ flowstage-bridge.js
                     Tweaks · Record                      taps, types, drags, commands,
                                                          targets, tweaks, theme, safe areas
```

What the app has to do:

1. **Every state reachable from a URL.** Screens are URLs (`#/cart?cart=latte.L.Oat`), so the canvas can show them frozen and side by side.
2. **Load the bridge** (`/__fs/bridge.js`, or a copy in the project) before the app's own code. Static apps served by Flowstage get it injected.
3. **Name what flows touch**: `data-fs="add"` in the DOM, or `Flowstage.target("add", …)` for canvas renderers.
4. Optional: `Flowstage.onReset` (instant jumps), `Flowstage.command` (steps that happen off-screen, such as "dispatch sends an offer"), `Flowstage.onTweak`.

Without the bridge, the canvas and URL-only flows (`goto`, finger at `{x,y}`) still work.

## Use it with your agent

Flowstage is built to be driven by a coding agent: you describe the app, the agent builds it and writes `flowstage.json`, `check` validates it, `shot` lets the agent look at its own result.

| Agent | Setup |
|---|---|
| **Claude Code** | `node bin/flowstage.mjs install-skill`, then start a new session and ask: *"prototype a coffee ordering app with flowstage"*. |
| **Codex, Cursor, Gemini CLI, Copilot, Aider, anything else** | Open the cloned repo (or point the agent at it). [`AGENTS.md`](AGENTS.md) tells it where to start; [`skill/SKILL.md`](skill/SKILL.md) is the full workflow in plain Markdown, so you can also paste or attach it as a rule/instruction file. |

Prompt ideas: *"Mock up a habit tracker, phone only, with an empty state and a streak-lost flow."* · *"Storyboard how our agent asks for approval, as a flow with a tweak for approve/reject."*

## Keys

`1` `2` `3` switch tabs · `T` Tweaks · `R` reload frames · Flow: `Space` play/pause, `←` `→` step, `Home` restart · Canvas: `F` fit, `+` `-` zoom, drag to pan, double-click a screen to open it in Prototype.

## Deep links

`#/prototype?screen=cart` · `#/prototype?screen=cart&solo=auto` (only that app) · `?solo=all` · `#/canvas?focus=cart` · `#/canvas?z=0.5&x=0&y=0` · `#/flow/order-latte?step=8` · `#/flow/order-latte?play=1&speed=2`

Reference: [docs/manifest.md](docs/manifest.md). Agent skill: [skill/SKILL.md](skill/SKILL.md).

## Install

Needs Node ≥ 22 (and Google Chrome for `flowstage shot`). No `npm install`.

```bash
git clone https://github.com/AlejandroCaimares/flowstage && cd flowstage
node bin/flowstage.mjs install-skill      # links the Claude Code skill into ~/.claude/skills (new session to load it)
npm run example                           # or: node bin/flowstage.mjs dev examples/barista --open
```

Open http://localhost:4400. Start your own project with `node bin/flowstage.mjs init my-app --stack html` (or `react`, or any name for a manifest only), then `flowstage dev my-app`. If you move the folder, run `install-skill --force` again. Optional: `npm link` puts `flowstage` on your PATH.

`npm test` boots the host on the example and checks the manifest, the served modules, the bridge, the logo, `init`/`check` for every stack, and `install-skill`.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Stack recipes, device frames and examples are the easiest way in.

## License

MIT. See [LICENSE](LICENSE).
