# Phase E: finish the roadmap

Status: ready to build (2026-12-12). Owner: Alejandro. Builder: Codex. Reviewer: Claude Code.
Roadmap items: #23 setup-browser, #28 export PNG/PDF, #38 link previews, #26 responsive set, #35 image hotspots, #39 starter kits, #29 multiplayer board editing, #19 Figma import.
Base: `integrate/c-d` (`880bf15`), which is local `main` (Phase C) plus Phase D. Phase D is still under owner testing, so keep Phase E changes away from D's files where you can.

## Why

Phases 0–D made Flowstage a working design workspace on top of real code. Phase E closes the roadmap: it removes the last setup hurdle (no Chrome), gets work out of Flowstage in the formats people pass around (PNG, PDF, link previews), fills the board-editing gaps designers expect from Figma (responsive sets, hotspots, starter kits, editing together), and starts from Figma designs as well as from code.

## Non-goals (Phase E)

- **Native iOS/Android previews** (Simulator/Emulator streaming). That is a separate project in the vault note `flowstage-native-preview-and-figma-import`.
- **Figma writes.** Figma import reads Figma; it never changes a Figma file.
- **Hosted multiplayer.** Editing together works over the existing local/LAN/tunnel host, not a Flowstage cloud.

## Ground rules for the builder

The same as Phases A–D (`phase-c-design-system.md` "Ground rules", `phase-d-own-code.md` "Ground rules"), especially:
- **Zero runtime dependencies.** Node ≥ 22 built-ins only; no `npm install`, no CDN scripts. Headless Chrome over CDP (`bin/cdp.mjs`) is the only renderer.
- Pure logic in `host/*-core.js` or `bin/*-core.mjs`, with `node:test` tests and fixtures under `scripts/fixtures/`.
- New POSTs are local-only, Origin-checked and atomic unless this spec says a guest may write. User text is escaped. Every new manifest or board key gets a `check` rule.
- `bridge/flowstage-bridge.js` and `examples/hail/public/flowstage-bridge.js` stay byte-identical.
- Work **only** in `~/fs-worktrees/e-phase`. Never touch `~/Projects/flowstage` (it holds another session's uncommitted work). Never push. Never touch `examples/hail/package-lock.json`. Use `FLOWSTAGE_HOME` set to a temp dir for anything that would touch `~/.flowstage`.
- Follow `design-direction.md`: board mechanics follow Figma/FigJam; anything that talks to the agent follows the Claude UI rows; everything else is Flowstage's own.
- Nothing downloads or uploads without the user asking for that exact action.

---

## E1 (#23): `flowstage setup-browser`

- `flowstage setup-browser [--yes] [--channel stable]`: download chrome-headless-shell for this OS/arch from the official **Chrome for Testing** JSON endpoints (`googlechromelabs.github.io/chrome-for-testing/...`), into `~/.flowstage/browser/<version>/`. Ask first, showing the size and the destination (CLI prompt, or `--yes`).
- Verify the download (size from the endpoint; refuse redirects off `storage.googleapis.com`/the endpoint's hosts), unzip with a zero-dependency reader (`zlib.inflateRawSync` over the zip central directory) and refuse entries that escape the folder (`..`, absolute paths, symlinks).
- `findChrome()` (`bin/browsers.mjs`) checks it **last**, after every installed browser and `CHROME_PATH`. `flowstage setup-browser --remove` deletes it.
- Every "No Chrome found" message points to `flowstage setup-browser`.
- **Done when:** the version JSON and zip parsing are unit-tested from fixtures, path-escape zip entries are refused (test), `findChrome` order is tested, and one real download on this Mac is verified by hand if the sandbox allows network (otherwise listed under "not verified").

## E2 (#28): Export a page or section as PNG or PDF

- Canvas: a page's ⋯ menu and a section's toolbar get **Export as PNG** / **Export as PDF**. CLI: `flowstage export-image [dir] [--page id] [--section id] [--format png|pdf] [--scale 2] [--theme name] [--out file]`.
- Render with headless Chrome: PNG via `Page.captureScreenshot` with a clip around the items' bounds (live frames settled, like `video`), PDF via `Page.printToPDF` with a page size fitting the board, one PDF page per section when exporting a whole page.
- **Done when:** PNG dimensions and PDF page count are asserted for barista; screenshots of both looked at; light and dark.

## E3 (#38): Link previews for shared copies

- `flowstage export` and `publish` write Open Graph and Twitter card tags (`og:title`, `og:description`, `og:image`, `twitter:card=summary_large_image`) into the exported `index.html`, plus a 1200×630 `preview.png` rendered from the project cover (or the first screen) with the project name.
- Deep links (`#/flow/<id>`, `#/canvas?focus=`) can't change meta tags (hash URLs), so one preview per copy is fine; say so in the docs.
- Access-code-protected copies must not leak the preview of protected content: when a copy has an access code, the preview is a neutral card (logo + project name only).
- **Done when:** tags and image size are tested on an export; the protected-copy case is tested.

## E4 (#26): Responsive set

- Screen actions ⋯ → **Responsive set…**: pick devices/breakpoints (presets: phone, tablet, laptop, desktop, or custom widths). Adds a section on the current page with the same screen at each size, side by side, labelled with the width. Board items reference the screen with a per-item device override (no manifest duplication).
- `check` validates overrides; Prototype/Flow are unaffected.
- **Done when:** barista `menu` as a 4-size set renders live; moving/deleting the section works with undo; screenshots light and dark.

## E5 (#35): Clickable hotspots on pasted images

- Select an image item → **Add hotspot**: draw a rectangle on the image, link it to a screen, a page, or a URL. Hotspots are stored on the image item (relative coordinates, so resizing keeps them). Present mode and a new **Play** button on the image make hotspots clickable; Canvas shows them on hover in edit mode.
- Lets a team prototype from screenshots or sketches before code exists, mixed with real screens.
- **Done when:** create, resize image, follow a hotspot to a screen and back, delete; undo works; screenshots.

## E6 (#39): Starter kits

- `flowstage init --kit <name>` and Pages + → **Starter kit…** insert a kit onto a board page: **Wireframe kit** (grey-box shapes, stickies, common UI blocks as shapes), **Common flows** (onboarding, sign-in, checkout as sections of placeholder image items with hotspots, using E5), **Device sets** (frames for phone/tablet/laptop/desktop).
- Kits are JSON in `templates/kits/` (board items only), validated by `check` rules, inserted as one undo step at the viewport centre.
- **Done when:** each kit inserts, validates, undoes; screenshots.

## E7 (#29): Multiplayer board editing

- Today guests follow and comment; only the host edits the board. Add an **edit access level**: `dev --host` prints two codes (view, edit), or the Device/Share sheet offers "Let guests edit the board". Guests with the edit code may write **`flowstage.board.json` only** — never the manifest, tokens, code, comments of others, or files.
- Conflict rule: the board store already sends a base revision (stale base → 409). Make it per-item: a write carries the items it changed with their base versions; the server merges non-overlapping item changes and returns 409 only when the same item changed since the base; the client then reloads that item and re-applies the user's change if it still applies, else shows "Changed by <name>". Live presence (cursors, who is editing what) reuses the existing room/multiplayer channel.
- Security: edit code is separate from view code, rate-limited, revocable from the host UI; guest writes are size-capped and validated by the same board `check`.
- **Done when:** two browser contexts edit different items at once without loss; the same item → 409 → reconciled; a view-code guest still gets 403; a guest can't write the manifest (403); tests for the merge core.

## E8 (#19): Figma import

- **Start a project from Figma frames** (web stacks only): Home → **New from Figma…** or `flowstage figma import <file-url> [--frames ids] [--into dir] [--stack react|html|vue|next]`.
- Flowstage reads the frames (REST with the existing token rules from C6 when available — file read is not Enterprise-only; otherwise the agent route through the Figma MCP: `get_metadata`, `get_design_context`, `get_screenshot`, `get_variable_defs`), then creates an **agent task** per frame (Claude UI row) to write real source in the chosen stack using the project's tokens and components. It fills `flowstage.json` itself: frames → screens, prototype connections → flows, variants/modes → tweaks, Figma variables → tokens (C1 model).
- Each screen keeps a link to its Figma node (C6 `figmaNodeId`), so **Compare with Figma** works from day one, and the screen is "pending agent" until the task is done.
- For an existing project (from D1/D2), the same import adds the frames as new screens on a new page instead of a new project.
- Token rules from C6 apply unchanged: token never in project files, exports, logs or the browser; requests only to `api.figma.com` over HTTPS; network only on explicit action.
- **Done when:** from a recorded Figma REST fixture (file JSON + images), import produces a valid manifest, screens with node links, flows from prototype connections, tokens from variables, and one task per frame; the MCP route produces the right task text; no token leak (test); the real REST/MCP route is listed as not verified unless the owner gives a token.

---

## Order

E1 → E2 → E3 (export path), then E4 → E5 → E6 (board), then E7, then E8. Stacked branches in `~/fs-worktrees/e-phase`: `phase-e/1-setup-browser`, `phase-e/2-export-image`, `phase-e/3-link-previews`, `phase-e/4-responsive-set`, `phase-e/5-hotspots`, `phase-e/6-starter-kits`, `phase-e/7-multiplayer-edit`, `phase-e/8-figma-import`, each from the previous tip. Commit at the end of each item with a normal message.

## Phase E definition of done

- [ ] E1–E8 done, reviewed by Claude Code, merged one at a time.
- [ ] `npm test` passes, no new dependencies, bridge copies identical.
- [ ] No secrets or protected content in exports, previews, published copies or logs (tested).
- [ ] Screenshots light and dark for every UI piece.

## Hand-off report format (per item)

Branch and commit hashes, files changed, test count, what was verified end to end (commands + screenshots looked at), what was only unit-tested, what was not verified, which design-direction row each UI piece follows, and owner decisions to confirm.

## Open questions for the owner

- E7: should edit access be per session (a code that expires when `dev` stops, proposed) or saved per project?
- E8: default stack when the repo is empty: React + Vite (proposed) or plain HTML?
- E3: preview card style: cover screenshot (proposed) or a branded card?
