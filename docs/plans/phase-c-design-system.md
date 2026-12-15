# Phase C: the design system

Follow-up proposal — [Shared design systems, components and generation](design-system-roadmap.md).

Status: ready to build after Phase B (2026-12-11). Owner: Alejandro. Builder: Codex. Reviewer: Claude Code.
Roadmap items: #13 Tokens page, #25 token lint, #6 Components page, #15 where-used map, #16 design-system project type. Integrations: token files, Storybook and Figma.
Depends on: Phase B. Pages have a `kind`, and `"tokens"` and `"components"` are reserved for this phase.

## Why

Flowstage knows an app's screens and flows, but not what they're made of. A designer can't see the colours, type and spacing the app really uses, which components exist, or where each one appears. Nor can they tell whether code and Figma still agree. Phase C makes the design system visible and checkable, from the sources teams already keep: token files, Storybook and Figma.

## Goals

1. **One token model.** It reads token files in the standard formats and the live app's CSS custom properties, and shows them on a **Tokens** page.
2. **Token lint.** It finds hard-coded values in the source that should be tokens.
3. **A Components page** of live components, from **Storybook** when the project has it, or from a generated gallery route when it doesn't.
4. **A where-used map** between components and screens.
5. **Figma.** It pulls Figma variables into the token model and shows where Figma and code disagree, and it links components to their Figma nodes.
6. **A design-system project type**, for a repo that is a design system, not an app.

## Non-goals (Phase C)

- **Other platforms:** Supernova, zeroheight, Specify and Knapsack come later, using the same adapter shape (C2). The owner decided on 2026-12-11 to do token files, Storybook and Figma first.
- **Figma frames as screens:** importing Figma frames as Flowstage screens with the agent writing code is its own project (see the vault note `flowstage-native-preview-and-figma-import`). Phase C only links to Figma and reads from it.
- **Writing to Figma.** Phase C reads Figma and never changes a Figma file. Pushing tokens back is a later, explicit step.
- **Changing token files automatically.** Lint and drift produce agent tasks, as today. The agent edits the code.

## Decisions (owner, 2026-12-11)

- **Phase C integrations, in this order:** token files, then Storybook, then Figma. Supernova and the other platforms come later.
- **The hub is the W3C Design Tokens (DTCG) format.** Every source is read into one normalised model. Figma, Tokens Studio and Style Dictionary all import and export DTCG, so one exchange format covers them.

## Design direction

Follow [`design-direction.md`](design-direction.md):
- **Tokens and Components pages** are board pages. They take the Figma rows for pages, layers and selection, and the token swatches follow Figma's variables panel.
- **Agent-facing pieces** (lint fixes, drift tasks) take the Claude UI rows: "Asking", "Waiting", "Results" and "Tone".
- **Everything else is Flowstage's own.**

Its definition of done applies to every item here.

## Ground rules for the builder

The same as Phases A and B:
- zero runtime dependencies;
- pure logic in `host/*-core.js` or `bin/*.mjs`, with `node:test` tests;
- new POSTs are local-only, Origin-checked and atomic, following `/__fs/screen-notes` or `bin/variants.mjs`;
- user text is escaped;
- every new key gets a free-keys check;
- one branch per item, `phase-c/<n>-<slug>`, in its own worktree under `~/fs-worktrees/`. Never switch branches, stash, reset or clean in `~/Projects/flowstage`. Never push. Never touch `examples/hail/package-lock.json`;
- `bridge/flowstage-bridge.js` and `examples/hail/public/flowstage-bridge.js` stay byte-identical.

Plus:
- **Secrets:**
  - A Figma token comes from the environment (`FIGMA_TOKEN`), or from `~/.flowstage/credentials.json`, mode 0600, written by `flowstage figma login`.
  - It is used only by the server, for outgoing requests.
  - It is never written to project files, `flowstage.json`, exports, published copies, logs or the browser.
  - Requests go only to `api.figma.com` over HTTPS.
- **Network calls are opt-in and explicit.** Nothing talks to Figma unless the project configures it and someone runs a sync or opens the panel that needs it. A failed or missing network shows a clear message, never a broken page.
- **Agent work goes through the existing task pipeline:** comments, `flowstage tasks`, and the pending-row pattern.

---

## C1 (#13, part 1): The token model and token files

### What

**A normalised token model** in `host/tokens-core.js`:
- Each token is `{ path: "color.brand.primary", type, value, modes: { light, dark, … }, aliasOf?, description?, source }`.
- Types are those DTCG defines: `color`, `dimension`, `fontFamily`, `fontWeight`, `duration`, `cubicBezier`, `number`, and the composites `typography`, `shadow`, `border` and `gradient`.
- Aliases (`{color.base.blue.500}`) resolve, and cycles are reported.

**Readers for token files**, configured in `flowstage.json` and auto-detected when absent:

```json
"tokens": { "files": ["tokens/**/*.json"], "format": "auto", "modes": { "light": "tokens/light.json", "dark": "tokens/dark.json" } }
```

- **DTCG:** `$value`, `$type`, `$description`, group-level `$type` inheritance, and aliases.
- **Tokens Studio:**
  - single-file and multi-file layouts;
  - `value` and `type` without the `$`;
  - `$themes` and `$metadata` for sets and modes;
  - its math expressions resolved where simple, and flagged otherwise.
- **Style Dictionary:** `value`, nested categories, `attributes`, and `{ref.path}` references.
- **Auto-detection** reads the shape of the file. With `"format"`, the format is forced.

**Live tokens from the app:**
- The bridge reports the CSS custom properties on `:root` and on `[data-theme]` or `.dark` roots, with their computed values in each theme.
- The host matches them to file tokens by name (`--color-brand-primary` ↔ `color.brand.primary`, configurable by `tokens.cssPrefix`) and by value.

**CLI:**
- `flowstage tokens [dir] [--json]` lists the model, with its sources and any problems.
- `flowstage tokens export [dir] --format dtcg|css` writes DTCG JSON or CSS custom properties.

`flowstage check` validates the `tokens` field and reports alias cycles and unknown references.

### Definition of done (C1)

- [ ] Fixtures for each format in `scripts/fixtures/tokens/`: a small DTCG set, a Tokens Studio multi-file export with `$themes`, and a Style Dictionary set. All three normalise to the same model; that is tested.
- [ ] Aliases resolve across files. A cycle is reported with its path.
- [ ] **Live tokens:**
  - barista's CSS custom properties are read through the bridge;
  - each one is matched to a file token by name or by value, or listed as "in code only";
  - every file token the app doesn't use is listed as "in files only".
- [ ] `flowstage tokens export --format dtcg` round-trips: export, then read back, gives the same model.
- [ ] The bridge copies are identical. Docs: a `tokens` section in `docs/manifest.md` and a SKILL.md section.

---

## C2 (#13, part 2): The Tokens page

### What

A board page of `kind: "tokens"`, added from the pages menu (**New page → Tokens**). It shows the token model:
- **Colours** as swatches, grouped by path, with each mode side by side (light | dark). Aliases show their chain.
- **Type:** each typography token rendered as a specimen line ("The quick brown fox") at its real size and weight.
- **Spacing and radius** as measured bars and rounded squares.
- **Shadows** on a sample card.
- **A source badge** on each token: file, code, Figma (after C6), or several. Drift between sources is marked (see C6).
- **A filter** by group or type, and a search that the Cmd+K palette also uses.
- **Selecting a token** shows where it is used: the screens whose live CSS reads that custom property. This comes from the bridge, by scanning computed styles of named elements.

The page is read-only for tokens; the values come from their sources. It is still a board page, so stickies, text and connectors can be added around it for review.

### Definition of done (C2)

- [ ] A Tokens page on barista shows its colours, type, spacing, radius and shadows, in light and dark. Screenshots of both themes looked at.
- [ ] Mode columns follow the project's themes. An alias shows its chain, and a broken alias is shown as an error, never a crash.
- [ ] Clicking a colour lists the screens that use it, and clicking a screen zooms to it on the Canvas.
- [ ] The Cmd+K palette finds tokens by path ("brand primary") and jumps to them.
- [ ] Guests and static copies see the page read-only. An export includes the token model as `__fs/tokens.json`.

---

## C3 (#25): Token lint

### What

`flowstage tokens lint [dir] [--json] [--fix-task]` scans the app's source for hard-coded values that match a token:
- **Files:** CSS, SCSS, CSS-in-JS template literals and style objects in `.js/.jsx/.ts/.tsx`, and `.vue`/`.svelte` style blocks.
- **Values:** colours (hex, rgb, hsl, normalised and compared within a small tolerance), px or rem dimensions matching spacing and radius tokens, font sizes, and shadows.
- **Each finding:** file, line, the value, the token it matches, and a confidence:
  - **exact** when the value is the same;
  - **near** when it is within tolerance;
  - **ambiguous** when several tokens match. List them all.
- **Ignores:** comments, `// flowstage-lint-ignore` lines, `tokens.lint.ignore` globs, and the token files themselves.
- `--fix-task` creates one agent task (through the comment-task pipeline) listing the findings, with the instruction to replace each value with its token in the codebase's own idiom (`var(--x)`, a theme object, and so on).

**In Design mode:** when a selected element's value matches a token but isn't using it, the property row shows a hint ("matches `color.brand.primary`"). It uses the same matcher.

### Definition of done (C3)

- [ ] The matcher (colour normalisation and tolerance, dimension units, ambiguity) is unit-tested in `host/token-lint-core.js`.
- [ ] On a barista copy, with a few planted hard-coded values, lint finds each one with the right token and confidence, and doesn't flag token definitions or ignored lines. Report the counts.
- [ ] `--fix-task` creates one task that `flowstage tasks --json` shows with every finding.
- [ ] The Design mode hint appears on a planted element. Screenshot looked at.

---

## C4 (#6): The Components page, with Storybook

### What

A board page of `kind: "components"` (**New page → Components**), with one live frame per component story.

**Storybook source.** Configure the Storybook in `flowstage.json`:

```json
"components": { "storybook": "http://localhost:6006" }
```

- The value can be a running Storybook URL, a static build folder (`storybook-static/`), or `{ "command": "npm run storybook -- --ci --port {port}" }`, which Flowstage starts the way it starts `app.command`.
- Flowstage reads `index.json` (Storybook 7+). It falls back to `stories.json` (6.4+).
- It groups entries by `title` into sections, one card per story.
- Each card is a frame of `iframe.html?id=<story-id>&viewMode=story`, using the B3 live-frame budget and pictures.
- A story's `args` become the card's tweaks, editable in the Tweaks panel, where Storybook's URL args allow it (`&args=`).

**Without Storybook.** A project can point `components.gallery` at a route in its own app that renders components by name (`#/__components?name={name}`). The plan for a generated gallery is left to the agent, as a task Flowstage can create ("Add a components gallery route").

**Design mode inside stories.** If the Storybook preview loads the Flowstage bridge, Design mode and layer trees work on story frames too. Document the one-line `.storybook/preview-head.html` snippet. Without the bridge, story frames show but can't be inspected, and the page says so.

**Board behaviour.** Each story card behaves like a screen card on the board: comments, sign-off, Compare (B4) between two stories, and grid for args.

### Definition of done (C4)

- [ ] **A Storybook fixture** (a tiny static `storybook-static/` with an `index.json` and a few stories, or the real Storybook of a small example) shows on a Components page, grouped by title, with live frames.
- [ ] Reading `index.json` and `stories.json` is unit-tested, as is the args-to-tweaks mapping.
- [ ] **With the bridge snippet:** Design mode selects a layer inside a story.
- [ ] **Without the bridge:** the page explains how to add it.
- [ ] **Robustness:** a Storybook that is down shows a clear message with a Retry button. The B3 cap of 12 live frames holds on a 60-story fixture.
- [ ] Docs: `components` in `docs/manifest.md`, and a Storybook section in SKILL.md and README.

---

## C5 (#15): Where-used map

### What

**Index which components each screen uses:**
- For React, Vue and Svelte apps, the bridge reports the component tree of named elements, through the source hints Design mode already reads.
- The index maps component name ↔ screens, and updates when screens reload.
- Story components (C4) are matched by name to the index.

**Show it:**
- **On the Components page,** each story card gets a "Used on N screens" chip. Clicking it lists the screens and highlights them on the Canvas.
- **On the Canvas,** a section's menu lists the components its screens use.
- **In Design mode,** the selected element's component shows its other uses.

**CLI:** `flowstage components [dir] [--json]` prints the map.

**Canvas renderers:** for apps where the tree can't be read, such as Flutter or Compose on a canvas, the map says it isn't available.

### Definition of done (C5)

- [ ] On barista (or a small React fixture with named components), the map lists each component's screens correctly. Spot-check three by hand, and report.
- [ ] The map logic (merging per-screen trees, name matching, renames) is unit-tested.
- [ ] The chips, the section menu entry and the Design mode line are screenshotted and looked at.

---

## C6: Figma

### What

**Connect.** Configure the Figma file in `flowstage.json`:

```json
"figma": { "file": "<file key or URL>", "tokens": { "collections": ["Primitives", "Semantic"], "modes": { "Light": "light", "Dark": "dark" } } }
```

`flowstage figma login` stores a personal access token (see the secrets rule). A token from the environment wins.

**Variables to tokens.** There are three ways in, all ending in the C1 model, with `source: "figma"`:

1. **REST Variables API** (`GET /v1/files/:key/variables/local`).
   - Figma limits this to Enterprise plans. On a 403, say so plainly and offer the two routes below.
   - Map collections to groups and modes to Flowstage themes.
   - Resolve aliases, convert colours (RGBA floats) and numbers to DTCG.
2. **An exported file:** Figma's own variables export, or a Tokens Studio or other plugin export in DTCG. Point `figma.tokens.file` at it. No API is needed.
3. **The agent:** **Sync from Figma (via agent)** creates a task telling the agent to use the Figma MCP (`get_variable_defs`) and write a DTCG file at `figma.tokens.file`. Flowstage then reads it as route 2.

**Drift.** The Tokens page marks tokens whose Figma value differs from the code value, or which exist on only one side. Comparisons are per mode, and colours use C3's tolerance.
- A **Drift** filter shows only those.
- **Send drift to agent** creates one task listing every difference, with the instruction to bring code in line with Figma, or to say which side is right where it can't tell.

**Components and Figma.**
- A story with `parameters.design.url` (the Storybook designs-addon convention), or a `figma` field in its manifest entry, gets **Open in Figma**.
- **Figma's picture beside the live story:** this uses the REST images API (`GET /v1/images/:key?ids=…`). It works on all plans with a token, and is cached under `.flowstage/figma/`. Compare (B4) can diff the story against the Figma render; Onion and Swipe are the useful modes.
- **Code Connect:** if a repo has Code Connect files (`*.figma.tsx`, `figma.config.json`), read their component ↔ node mapping to fill in the links automatically.

**Rate limits and caching.** Cache responses with their `lastModified`, back off on 429, and give the cache a manual Refresh.

### Definition of done (C6)

- [ ] **Unit tests (`host/figma-core.js`):**
  - Figma variables JSON → DTCG: collections, modes, aliases, colours, numbers;
  - the drift comparison;
  - Code Connect parsing;
  - all from recorded fixtures, with no network in tests.
- [ ] **The REST route against a real file, if the owner provides a token and an Enterprise file.** If not, it is verified against a local mock server that serves recorded responses, including the 403 and 429 cases.
- [ ] **The export-file route:** with a DTCG export, the Tokens page shows Figma as a source, and a planted difference shows as drift. Screenshot looked at.
- [ ] **The agent route:** creates a task whose text names the MCP tool, the output path and the format. That text is unit-tested.
- [ ] **Open in Figma and the side-by-side picture** work on a story with `parameters.design.url` (live if there's a token, otherwise a mock).
- [ ] **The token never leaks.** Grep the export, the published copy, the logs and the browser network panel for it; none contain it. A test covers the credentials file mode.
- [ ] Docs: `figma` in `docs/manifest.md`, a Figma section in SKILL.md, and README.

---

## C7 (#16): The design-system project type

### What

`flowstage init --design-system` (and `"type": "design-system"` in `flowstage.json`) is for a repo that is a design system:
- It has Tokens, Components and Docs pages.
- It needs no `screens` or `flows`; `flowstage check` relaxes those rules for this type.
- It has a Docs page kind that renders Markdown files from the repo (`docs/**/*.md`) as board cards.
- It shows a starter board: a Tokens page, a Components page from Storybook, and a Docs page.

### Definition of done (C7)

- [ ] `flowstage init --design-system` in a scratch folder with tokens and a Storybook fixture opens to the three pages and passes `flowstage check`.
- [ ] An app project is unchanged by the new type. This is tested.
- [ ] Docs updated.

---

## Order and parallel work

C1 → C2, then C3 and C4 in parallel, then C5 → C6 → C7. C6 also needs C4, for the story links. Each item gets its own worktree and branch, and the reviewer merges them one at a time.

## Phase C definition of done

- [ ] C1–C7 done and merged, each reviewed by Claude Code.
- [ ] On barista:
  - a Tokens page from its CSS and a token file;
  - a Components page from a Storybook fixture;
  - where-used chips;
  - lint findings;
  - Figma drift from an export file;
  - all screenshotted in light and dark.
- [ ] No secrets in project files, exports, published copies or logs. This is tested.
- [ ] `npm test` passes, with no new dependencies, and the bridge copies are identical.

## Hand-off report format (per item)

The branch and commit hashes, files changed, the test count, what was verified end to end (with the commands run and the screenshots looked at), what was only unit-tested, what was not verified, which design-direction row each UI piece follows, and any design choice the owner should confirm.

## Open questions

- **Figma access:** which Figma plan the owner's files are on. Enterprise allows the REST Variables route; otherwise the export and agent routes cover it. And whether to test against a real file.
- **Storybook:** whether the owner has a project with Storybook to test against, or whether a fixture is enough.
- **Where-used beyond React:** whether Vue and Svelte where-used is needed now, or React first.
