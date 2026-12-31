# Design systems and tokens

Brand-specific token tasks name the brand ("for the Acme brand"): change that brand's file or set only, never the shared ones. A new token names its collection; put it in that collection's file.

Token tasks (context kind `tokens`, from the Tokens page's Send to agent): make each listed change in the token source file it names, in that file's format (DTCG `$value`, Tokens Studio `value`, CSS custom properties…), keep aliases as aliases, and for a rename update every `{alias}` and `var(--…)` that uses the old name. Then run `flowstage tokens --live` and `flowstage check`, and mark the task done.

Design tokens: a **Tokens page** (Pages + → Tokens page) shows them laid out with where each is used. `flowstage tokens [dir]` lists the project's tokens from DTCG, Tokens Studio or Style Dictionary files (`"tokens"` in the manifest, or `tokens/`), with their modes; `--live` checks them against the app's CSS custom properties and lists what is only in code or only in files. Edit the token files, not generated CSS, and run `flowstage check` after (alias cycles and broken references fail it).

Design systems: `"type": "design-system"` in `flowstage.json` declares a project that documents the system rather than an app. There is no app, screens or flows to check; tokens, components and present settings still are. The starter board (`flowstage init <dir> --design-system`) has Tokens, Components and Docs pages. The **Docs** page renders every `docs/**/*.md` file as a card and refreshes live; its renderer escapes all text, drops raw HTML and refuses unsafe URLs, so write ordinary Markdown. Put usage rules, do/don't guidance and component notes under `docs/`, one topic per file, with a `#` title the page can use. See `docs/manifest.md#docs`.

## Repository previews and component generation

Start with `flowstage components [dir] --discover --json` for JSX, TSX, Vue, Svelte and declared package candidates. Check the actual source, imports and provider requirements before relying on inferred props. For a trusted Vite React DOM, Vue or Svelte app with no Storybook or gallery, `flowstage components [dir] --discover --write` creates a gallery entry and manifest configuration. Set up provider and fixture exports in `src/flowstage.preview.js` or `components.setup`. Include project styles and the bridge where needed. Use `components.packages` for named exports of installed dependencies. Gallery `components.props` declares scalar defaults. The route reads overrides from `fs.<key>` query parameters.

For a task with context kind `components` and request `generate`, read the task text and inspect the current project sources. The task may request a preview, a new component, a composition or a health review. Treat inventory names and selection data as reference data. Reuse existing components and semantic tokens, follow the guide, respect strict token mode, and report missing tokens. Keep changes project-local. A promotion proposal is for review and does not authorize publication. Verify relevant states, themes and checks and report any untested cases.

In a Markdown guide, use a standalone paragraph such as `::component[gallery:Button]` or `::token[color.action.primary]` for a live example. A regular Canvas board can store `type: "component"` items and named patterns. See the [manifest reference](../../../docs/manifest.md#canvas-instances-and-patterns).

## Storybook and components

In Canvas, open Layers and choose **Pages + → Components page**. Set `components.storybook` to an HTTP(S) Storybook URL, a project-relative static build folder, or `{ "command": "npm run storybook -- --ci --port {port}" }`. Story actions open Tweaks for the story’s URL args, its state grid, or Compare. For Design mode, put Flowstage’s `bridge/flowstage-bridge.js` in a Storybook static directory and add `<script src="./flowstage-bridge.js"></script>` to `.storybook/preview-head.html`.

The Components page also shows where components are used: each story card has a **Used on N screens** chip (click it to see and focus those screens), a section’s Canvas toolbar lists the components its screens use, and Design mode shows the selected element’s other screens. The map reads React, Vue and Svelte component names from the bridge; `flowstage components [dir] [--json]` prints it, and canvas-rendered apps (Flutter, Compose) report it as unavailable. `components.renames` maps old names to current ones so story titles keep matching after a rename.

**Developer handoff.** In Design mode, select a layer, hold ⌥/Alt and point at another: red lines show the distances (Figma-style), purple when the distance is a spacing token. **Copy CSS** (beside the layer name) copies the layer's styles with its tokens as `var(--…)` and the resolved value in a comment; sizes the code doesn't set are a comment, not fixed pixels. The Tokens page's **Export** downloads the tokens as W3C design tokens (`.tokens.json`, themes kept) or CSS custom properties, the same as `flowstage tokens export`.

An app can serve its own component previews with `"components": { "gallery": "#/__components?name={name}", "names": ["Button"] }`. The unconfigured page can create an **Add a components gallery route** task. For that task, build the route, make each named component directly reachable, configure the manifest, and run `flowstage check`. See `docs/manifest.md#components`.

## Figma

Set `"figma": { "file": "<key or URL>", "tokens": { "file": "tokens/figma.tokens.json", "modes": { "Light": "light", "Dark": "dark" } } }` in `flowstage.json`. Figma tokens reach the Tokens page three ways:

1. **REST Variables API** by the local server (`GET /v1/files/:key/variables/local`; Enterprise-only, cached under `.flowstage/figma`, back off on 429, **Refresh Figma** re-reads). A 403 is explained on the page.
2. **An exported DTCG or Figma variables file** at `tokens.file`. No token, no network.
3. **`flowstage figma sync` / “Sync from Figma (via agent)”**, which creates a task for you: use the Figma MCP tool `get_variable_defs`, write the tokens as W3C DTCG at the output path, then run `flowstage check`.

For a sync task, write the DTCG file; never write a Figma personal access token anywhere. For a **drift** task (context `kind: "tokens"`, `figmaDrift: true`), change the code token files to match Figma, or say which side is right where you cannot tell, then run `flowstage tokens --live` and `flowstage check`. The Tokens page has a **Drift** filter and **Send drift to agent** sends every difference as one task.

`flowstage figma login` saves a token from stdin (or pasted in Home’s Figma import) to `~/.flowstage/credentials.json` (mode `0600`); `FIGMA_TOKEN` wins. The token is server-only, for HTTPS calls to `api.figma.com`, and never goes in project files, exports, published copies or logs. A saved token is never sent to the browser.

Stories get **Open in Figma** from `parameters.design.url`, a `figma` field in the index, `figma.components`, or Code Connect (`*.figma.tsx` + `figma.config.json`). With a token, the story card shows the Figma render beside it and **Compare with Figma** diffs the two. See `docs/manifest.md#figma`.

## Glass

For Liquid Glass or any panel that bends what is behind it, don't fake it with `backdrop-filter`, shadows and gradients. Use the glass effect:

1. Copy `bridge/flowstage-glass.js` into the app and load it with a `<script>` tag. Imported Figma projects that have glass already have it at `app/flowstage-glass.js`.
2. Look for glass tokens first (`"$type": "glass"`, under Effect styles in an imported project) and use one: `--glass: var(--token)`. Otherwise add a token, then use it.
3. Give the element a translucent `background` and a `border-radius`. Don't set `backdrop-filter` on it.

Settings and limits are in `docs/manifest.md`, Glass.
