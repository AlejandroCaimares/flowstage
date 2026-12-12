---
name: flowstage
description: Prototype · Canvas · Flow workspace on localhost for any app or idea that renders in a browser (HTML, React, Vue, Svelte, Next, Expo web, Flutter web, Compose wasm). Clickable device frames, a canvas of every screen, playable flows where a finger drives the real app, live tweaks, comments, sharing and multiplayer. Use when asked to prototype, mock up, storyboard, demo or "show the flow" of an app without Figma, or when the user says "flowstage".
license: MIT
compatibility: Node.js 22+; Google Chrome for screenshots. Any agent that can run shell commands.
---

# Flowstage

## 0. Find the CLI (once per session)

Take the first that works, and write that command wherever this file says `flowstage` (shell variables don't last between commands in most agents):

1. `flowstage --version` → `flowstage` (Claude Code plugin, `npm i -g flowstage`, or `npm link`).
2. `cd -P "<skill folder>/../.." && pwd` prints a folder with `bin/flowstage.mjs` in it (this skill lives in a Flowstage checkout, often through a link) → `node <that folder>/bin/flowstage.mjs`. The skill folder is the one holding this SKILL.md; in Claude Code it is `${CLAUDE_SKILL_DIR}`.
3. `npx -y flowstage@latest --version` → `npx -y flowstage@latest` (downloads it once).

If none works, tell the user to install it: `npm i -g flowstage`.
`flowstage where` prints Flowstage's own folder, `<root>` below. `references/` is next to this file.

## What it does

Flowstage hosts the user's app in device frames and drives it.
The agent's job is to **build the app** (in the chosen stack) and **fill in `flowstage.json`**: the screens, canvas, flows and tweaks.
The host UI is never edited per project.

- CLI: `flowstage --help` lists every command.
- Manifest reference, the source of truth for every field: `<root>/docs/manifest.md`. Read it before writing a manifest.
- Give every project a `logo`: draw a small square SVG for the product (a simple mark, 40×40 viewBox, one or two colors), save it next to `flowstage.json` as `logo.svg` and set `"logo": "logo.svg"`. Ask the user first if they already have a brand mark, and use theirs.
- Worked example to copy patterns from: `<root>/examples/barista/` (phone + laptop + iPad, seeded URLs, commands, multi-device flow)
- Stack recipes: `references/stacks.md`. Writing good screens, flows and tweaks: `references/authoring.md`.

## Projects on this computer

Every project run with `flowstage dev` is on a list with a port it keeps (`~/.flowstage/projects.json`). Before scaffolding, check whether the user already has it: `flowstage projects --json` (id, name, path, port, running, hosting, tasks, published). `flowstage home` opens them all in the browser (`localhost:4400`); `flowstage scan <folder> --add` finds the ones on disk. Don't pass `--port` to `dev` unless asked: its saved port is what bookmarks and shared links use. "Go through my comments" across projects: the `tasks` count in `projects --json` says which ones have work waiting.

For a macOS Dock launcher, run `flowstage desktop --install --dock` when the user asks to add Flowstage to the Dock. Its icon starts Projects if needed and opens it in the default browser. Interactive `flowstage install-skill` offers this during setup. If you are helping someone install the skill from an agent without an interactive terminal, ask whether they want the Dock launcher and use `install-skill --dock` if they opt in. With `npx`, the launcher keeps its own copy of Flowstage inside the app.

## 1. Fill in the brief (the "props")

Settle these before building. Take them from the request, the repo, and memory; ask only for what changes the build, and use the defaults otherwise.

| prop | default |
|---|---|
| **Product + goal**: what the prototype has to prove | from the request |
| **Stack** | the repo's stack if there is one; otherwise `html` (no build, fastest). `react` when they want components. KMP or Flutter only when asked or when the repo is that. |
| **Where it lives** | a new folder `~/Projects/<name>-flowstage`, or `flowstage/` inside an existing repo |
| **Surfaces / devices** | phone → `iphone-16` (`pixel-9`, `galaxy-s24` when Android matters); web → `laptop` or `desktop`; tablet → `ipad-11`. One `prototype.surfaces` entry per product experience or actor (customer + staff, courier + dispatch), with a human `label` and `fits` or `responsive: true`. |
| **States (screens)** | every distinct state the story needs, edge cases included (empty, error, offline, loading, permission) |
| **Flows** | the happy path first, then the edge cases, each a story of 5–15 steps |
| **Tweaks** | the variables a reviewer will want to flip: data volume, feature flags, roles, version A/B, copy variants, brand color, agent outcome (success/fail) |
| **Visual language** | the user's design system if the project has one (its tokens and components from the code repo); otherwise a clean neutral style |

## 2. Scaffold

```bash
flowstage init <dir> --stack html|react --name "<Product>"
# any other stack: init writes flowstage.json only; wire the app with references/stacks.md
# a design system instead of an app:
flowstage init <dir> --design-system --name "<Design system>"
```

In an existing repo, don't scaffold over it: write `flowstage.json` next to the app, point `app.url`/`app.command` at its dev server (use `{port}`), and add the bridge script.

## 3. Build the app so Flowstage can drive it

Four rules, in any stack:

1. **Every state is a URL.** Screens load straight into a state by seeding it from the URL (`#/cart?items=…`, `?state=offline`). Never "click three times to get there".
2. **Load the bridge first** (`flowstage-bridge.js`; injected automatically with `app.serve`). Pad for the device chrome with `var(--fs-safe-top)` and `var(--fs-safe-bottom)`. Theme from `[data-fs-theme]` or `Flowstage.env.theme`.
3. **Name what flows touch**: `data-fs="place-order"`. On canvas renderers (Compose, Flutter), use `Flowstage.target(name, () => rect)` and drive with commands.
4. **Hooks**: `Flowstage.onReset` (back to the start without a reload), `Flowstage.command(name, fn)` for things that happen off-screen (dispatch sends a job, an agent replies, a webhook lands), `Flowstage.onTweak`.

Several surfaces that must stay in sync (phone + dashboard) share state through `localStorage` + `BroadcastChannel` (same origin), unless the app has a real backend.
Seeded screens keep their state in memory, apart from the shared store (see the barista `seedFrom`).

## 4. Write flowstage.json

Follow `references/authoring.md`: screens (one per state, with notes and links), canvas sections (one row per story or actor), flows (steps that read like a script) and tweaks. "Polish the recorded flow" is in there too.
The user also writes to the manifest from the UI (**Record**, tweaks' **Save as defaults**): read it again before editing it.

Brand-specific token tasks name the brand ("for the Acme brand"): change that brand's file or set only, never the shared ones. A new token names its collection; put it in that collection's file.

Token tasks (context kind `tokens`, from the Tokens page's Send to agent): make each listed change in the token source file it names, in that file's format (DTCG `$value`, Tokens Studio `value`, CSS custom properties…), keep aliases as aliases, and for a rename update every `{alias}` and `var(--…)` that uses the old name. Then run `flowstage tokens --live` and `flowstage check`, and mark the task done.

Design tokens: a **Tokens page** (Pages + → Tokens page) shows them laid out with where each is used. `flowstage tokens [dir]` lists the project's tokens from DTCG, Tokens Studio or Style Dictionary files (`"tokens"` in the manifest, or `tokens/`), with their modes; `--live` checks them against the app's CSS custom properties and lists what is only in code or only in files. Edit the token files, not generated CSS, and run `flowstage check` after (alias cycles and broken references fail it).

Design systems: `"type": "design-system"` in `flowstage.json` declares a project that documents the system rather than an app. There is no app, screens or flows to check; tokens, components and present settings still are. The starter board (`flowstage init <dir> --design-system`) has Tokens, Components and Docs pages. The **Docs** page renders every `docs/**/*.md` file as a card and refreshes live; its renderer escapes all text, drops raw HTML and refuses unsafe URLs, so write ordinary Markdown. Put usage rules, do/don't guidance and component notes under `docs/`, one topic per file, with a `#` title the page can use. See `docs/manifest.md#docs`.

For a demo, set `present.background` to a named preset or hex color, or use `?present=1&bg=light` on the review link. The Present picker remembers the browser choice and can save the project default. Pass `--background light` to `flowstage video` to override that default for a recording and its title card.

After the first Canvas layout edit, the arrangement lives in `flowstage.board.json` next to the manifest. You may edit the board file directly. Read the latest file first, preserve item order and other pages, and run `flowstage check`. See `docs/manifest.md#editable-canvas-layout` for the v1 format and how automatic rows are adopted. To group screens and annotations, add a section and set each member’s `parent` to its item ID. Sections cannot nest. Use sticky notes for short review cues, text for labels, and image items for references. Commit hashed files in `flowstage-assets/` alongside the board. App-rendered boards keep their layout in the app.

### How to write a variant

1. Read the task and `flowstage.json`. Find the variant entry (such as `menu@2`) and its `variantOf` base. The screen keeps its seeded path. Use the exact variant number from the entry, since different screens on one iteration page can have different numbers.
2. Branch on `Flowstage.variant`. Keep the base branch identical to its existing rendering. Plain JS can set the content during render and subscribe if it needs to handle a live change.

   ```js
   function renderHeading() {
     heading.textContent = window.Flowstage?.variant === 2 ? 'Choose a coffee' : 'What are we brewing?';
   }
   renderHeading();
   window.Flowstage?.onVariant(renderHeading);
   ```

   In React, pass the bridge value to the component at startup, or subscribe in an effect if the variant can change without a new page load.

   ```jsx
   const [variant, setVariant] = useState(() => window.Flowstage?.variant ?? null);
   useEffect(() => window.Flowstage?.onVariant(setVariant), []);
   return <h1>{variant === 2 ? 'Choose a coffee' : 'What are we brewing?'}</h1>;
   ```

3. Keep the original `data-fs` targets used by any flows. Run `flowstage check`. Shoot the base before and after the edit with the same device, theme, and tweaks. Compare the PNGs. Shoot the variant with `flowstage shot '#/prototype?screen=menu%402&solo=auto'` and look at it. Play the flow with the corresponding **Iteration** selected. Report what changed and the screenshot paths in the task.

For a **Make variations** task (`context.kind: "variations"`), use the allocated IDs in the task and implement each version behind its assigned number. Follow the brief and its Keep options. The task includes the screen path and any available source hints. Run `flowstage check` and capture the base before and after with the same device, theme and tweaks. Use `flowstage diff` when available and report the percentage of changed pixels (under 0.1%). Otherwise compare the `flowstage shot` PNGs byte for byte and report the result. Capture and inspect each variant. In `flowstage task done`, include the measured base difference and screenshot paths. Give each variant its own line as `menu@2: <what changed>` so Canvas can show the summary on its card.
4. Review two variants in **Compare** from an iteration page or the screen’s **Compare versions** menu. Use Highlight to see the changed regions. For an `app.serve` project, run `flowstage diff menu <dir> --from <baseline-commit> --to working --out <scratch>/menu-diff` to check that the base still renders identically. Read `summary.json` for the measured percentage and look at `diff.png` when it changes. Include the baseline and the measured percentage in the task reply.

## 5. Run and verify (every time)

```bash
flowstage check <dir>
flowstage dev <dir>          # run in the background; host on :4400 (or the next free port)
flowstage shot '#/canvas' --port 4400 --out <scratch>/canvas.png
flowstage shot '#/flow/<id>?step=<last>' --out <scratch>/end.png --wait 8000
flowstage shot '#/flow/<id>?play=1&speed=2' --wait <ms for the whole flow> --out <scratch>/played.png
```

`shot` prints console errors and exceptions; fix every one. Look at each screenshot: the canvas shows every screen in the right state with the arrows starting on the right elements, each flow ends in the expected state, and dark mode works if themes are on.
`--eval "<js>"` runs script in the host page and `--clicks "x,y;x,y"` sends real clicks (for checking Tweaks or Record).
`flowstage shot '#/grid?screen=<id>&x=<tweak>&y=theme'` shows one screen at every value of a tweak in one picture (the state grid).
Green dot above a frame = bridge connected; gray = URL-only.

When they want a video of a flow (for people who won't open Flowstage, a ticket, a slide): `flowstage video <flow-id> <dir> --out <file>.mp4` (or `.gif`, `.webm`; `--all` for every flow). It starts its own server, so the dev server can keep running. A failed step exits non-zero with the step and its message and writes nothing: fix the flow and run it again. Extract a still or two (`ffmpeg -ss 5 -i <file> -frames:v 1 <scratch>/still.jpg`) and look before handing it over. See `references/sharing.md`.

Then give the user the links (`http://localhost:4400/#/prototype`, `#/canvas`, `#/flow/<id>?play=1`) and the command to start it again.
Leave the dev server running for them. Don't publish or upload anything unless they ask.

## 6. Comments, tasks and sharing

Read the reference before doing any of these:

- **Comments and tasks** (`references/comments.md`): "fix the comments", **"go through my comments"** (tasks, including **Design mode** changes to code), **"listen for my comments"**, and joining a running session as an agent.
- **Review status**: "what's approved?", "where's the review at?": `flowstage status [dir]` (`--json`) lists each screen and flow as Draft, In review, Approved, Changes requested or Changed since approved, with who and when. People set it in the host; don't set it for them.
- **A video of a flow** ("record a demo", "make a video of the checkout"): the user records it in their own browser with **Record video** in Present (or `Shift+R`) on localhost; it plays the flow from step 1 and offers the file to download. For a video made from the terminal, use `flowstage video <flow-id>`. See `references/sharing.md`.
- **Sharing** (`references/sharing.md`): working together live (`dev --host`), publishing a link (`flowstage publish --to cloudflare|netlify|vercel|github|gitlab`), or a shared copy (`flowstage export`, the **Share** zip that opens with a double-click). Only when the user asks.

## Gotchas

- Cmd/Ctrl+K opens the command palette for screens, sections, flows and actions. A query with no matches can open a prefilled agent draft.
- Port 5173 is often taken (another dev server may be running there). Always use `{port}` in `app.url`/`app.command`; an app that is "already running" at a fixed port may be someone else's.
- Flow jumps replay every earlier step instantly, so steps must be deterministic: fixed ids (`#101`), no random data, no real timers that a step depends on. Make timers commands instead (`{ "cmd": "expireOffer" }`).
- Button tweaks run in ONE frame (the first that registered the command) unless `on`/`everywhere` is set. Commands that write shared state must not run twice.
- Headless `shot` is real time. For animated playback, give `--wait` the length of the whole flow; for exact frames, use `?step=N`.
- The frame draws the status bar, cutout and nav bar: never draw your own in the app. Pad with `--fs-safe-top/bottom`; over a dark header call `Flowstage.statusBar('light')`.
- The on-screen keyboard is off by default (`"defaults": { "keyboard": true }` turns it on).
- Write surfaces in story order (the actor who starts on the left); the user can rearrange them, and that lives in browser prefs.
- An app that loads its own copy of the bridge (`public/flowstage-bridge.js`) must copy it again after Flowstage updates; Design mode warns when it's stale.
- Canvas keeps up to 12 nearby screens live at zooms of 35% or higher, and shows cached pictures elsewhere. To verify a screen at a low zoom, use `#/canvas?focus=<id>` or open Design and select its card. Export bakes pictures into shared copies when Chromium is available.
- For canvas renderers (Compose/wasm, Flutter web), read `references/stacks.md` for picture mode, `waitForPaint`, and the app-owned Canvas. Call `Flowstage.painted()` after the first real frame so Canvas and screenshot capture can reveal it.
- Native iOS/Android (SwiftUI, Jetpack Compose on Android) cannot be framed. Use their web targets (Compose MP wasm, Expo web, Flutter web) or say so.

## Storybook and components

In Canvas, open Layers and choose **Pages + → Components page**. Set `components.storybook` to an HTTP(S) Storybook URL, a project-relative static build folder, or `{ "command": "npm run storybook -- --ci --port {port}" }`. Story actions open Tweaks for the story’s URL args, its state grid, or Compare. For Design mode, put Flowstage’s `bridge/flowstage-bridge.js` in a Storybook static directory and add `<script src="./flowstage-bridge.js"></script>` to `.storybook/preview-head.html`.

The Components page also shows where components are used: each story card has a **Used on N screens** chip (click it to see and focus those screens), a section’s Canvas toolbar lists the components its screens use, and Design mode shows the selected element’s other screens. The map reads React, Vue and Svelte component names from the bridge; `flowstage components [dir] [--json]` prints it, and canvas-rendered apps (Flutter, Compose) report it as unavailable. `components.renames` maps old names to current ones so story titles keep matching after a rename.

**Developer handoff.** In Design mode, select a layer, hold ⌥/Alt and point at another: red lines show the distances (Figma-style), purple when the distance is a spacing token. **Copy CSS** (beside the layer name) copies the layer's styles with its tokens as `var(--…)` and the resolved value in a comment; sizes the code doesn't set are a comment, not fixed pixels. The Tokens page's **Export** downloads the tokens as W3C design tokens (`.tokens.json`, themes kept) or CSS custom properties, the same as `flowstage tokens export`.

**Accessibility checks.** A screen's actions menu (⋯ on its card, Canvas or Prototype) has **Check accessibility…**: text contrast (WCAG 1.4.3: 4.5:1, large text 3:1), tap targets under 24×24 px (2.5.8; under 44×44 on touch devices is a warning), controls and links without a name, images without `alt`, and fields with only a placeholder. **Show** opens the element in Design mode; **Send fixes to agent** makes one task. `flowstage a11y [dir] [--screen id] [--theme name|all] [--json] [--fix-task]` runs the same checks headless and exits 1 on any failure, so it works in CI. Automated checks catch some problems, not all: still try a keyboard and a screen reader.
When you get an accessibility task, keep the look: fix contrast with existing colour tokens, grow hit areas with padding, prefer visible labels, then re-run `flowstage a11y --screen <id>`.

An app can serve its own component previews with `"components": { "gallery": "#/__components?name={name}", "names": ["Button"] }`. The unconfigured page can create an **Add a components gallery route** task. For that task, build the route, make each named component directly reachable, configure the manifest, and run `flowstage check`. See `docs/manifest.md#components`.

## Figma

Set `"figma": { "file": "<key or URL>", "tokens": { "file": "tokens/figma.tokens.json", "modes": { "Light": "light", "Dark": "dark" } } }` in `flowstage.json`. Figma tokens reach the Tokens page three ways:

1. **REST Variables API** by the local server (`GET /v1/files/:key/variables/local`; Enterprise-only, cached under `.flowstage/figma`, back off on 429, **Refresh Figma** re-reads). A 403 is explained on the page.
2. **An exported DTCG or Figma variables file** at `tokens.file`. No token, no network.
3. **`flowstage figma sync` / “Sync from Figma (via agent)”**, which creates a task for you: use the Figma MCP tool `get_variable_defs`, write the tokens as W3C DTCG at the output path, then run `flowstage check`.

For a sync task, write the DTCG file; never write a Figma personal access token anywhere. For a **drift** task (context `kind: "tokens"`, `figmaDrift: true`), change the code token files to match Figma, or say which side is right where you cannot tell, then run `flowstage tokens --live` and `flowstage check`. The Tokens page has a **Drift** filter and **Send drift to agent** sends every difference as one task.

`flowstage figma login` saves a token from stdin to `~/.flowstage/credentials.json` (mode `0600`); `FIGMA_TOKEN` wins. The token is server-only, for HTTPS calls to `api.figma.com`, and never goes in project files, exports, published copies, logs or the browser.

Stories get **Open in Figma** from `parameters.design.url`, a `figma` field in the index, `figma.components`, or Code Connect (`*.figma.tsx` + `figma.config.json`). With a token, the story card shows the Figma render beside it and **Compare with Figma** diffs the two. See `docs/manifest.md#figma`.
