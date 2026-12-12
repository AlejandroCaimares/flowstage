# Phase D: bring your own code

Status: ready to build (2026-12-12). Owner: Alejandro. Builder: Codex. Reviewer: Claude Code.
Roadmap items: #1 import a local repo, #12 import from GitHub/GitLab, #2 find existing screens, #17 import components from another repo, #18 code view.
Base: `feat/story-sync` (`dcea17e`) — Phases 0, A, B and C plus two-way sync. Local `main` is behind it until the reviewer merges.

## Why

Today Flowstage works best when an agent builds the app *for* Flowstage: someone writes `flowstage.json` by hand, screen by screen. Most people already have an app. Phase D lets them point Flowstage at a folder or a Git URL and get a working Canvas of their real screens in a minute, without editing their code.

## Goals

1. **Import a local folder** (#1): detect the stack and dev command, write a starting `flowstage.json`, register the project.
2. **Import from a Git URL** (#12): clone, then do #1. Cloned code is untrusted until the user says otherwise.
3. **Find existing screens** (#2): read the app's router and propose screens and seed flows; the user picks which to add.
4. **Components from another repo** (#17): the Components page can show a second source, such as a shared design-system repo's Storybook.
5. **Code view** (#18): a read-only file tree and file viewer; selecting a layer in Design mode jumps to its source when that can be found.

## Non-goals (Phase D)

- Building or changing the user's app code. Import writes `flowstage.json` (and nothing else in the repo) unless the user asks the agent for more through the existing task pipeline.
- Editing code in the Code view. It is read-only.
- Native (iOS/Android) previews and Figma import (#19). Those are Phase E.
- Private-repo auth flows. `git clone` uses whatever credentials the user's git already has; Flowstage never asks for or stores a Git token.

## Ground rules for the builder

Same as Phases A–C (`phase-c-design-system.md`, "Ground rules"):
- zero runtime dependencies; pure logic in `host/*-core.js` or `bin/*-core.mjs` with `node:test` tests and fixtures under `scripts/fixtures/`;
- new POSTs are local-only, Origin-checked and atomic (follow `/__fs/screen-notes` or `bin/variants.mjs`); network guests get 403 on every new write and on every new read that exposes source code;
- user text is escaped; every new manifest key gets a `check` rule and a free-keys check;
- `bridge/flowstage-bridge.js` and `examples/hail/public/flowstage-bridge.js` stay byte-identical;
- **never** switch branches, stash, reset or clean in `~/Projects/flowstage` (another agent is working there live). Work only in `~/fs-worktrees/d-own-code`. Never push. Never touch `examples/hail/package-lock.json`;
- follow `design-direction.md`: board/page mechanics follow Figma; anything that talks to the agent follows the Claude UI rows; everything else is Flowstage's own. Patterns only, no copied assets.

Plus, for Phase D:
- **Run nothing from an imported repo without consent.** Detecting a stack reads files only. No `npm install`, no dev command, no `postinstall`, no git hooks run until the user confirms. A cloned repo's project entry carries `trusted: false` in `~/.flowstage/projects.json`; starting its dev server or installing dependencies asks first (CLI: interactive prompt or `--yes`; Home: a confirm sheet naming the exact command).
- **Shell-free process spawning.** `execFile`/`spawn` with argument arrays, never a shell string built from repo or user input. Validate Git URLs (https or ssh, no `-` leading args, no `ext::`/`file::` transports; pass `--` before the URL).
- **Source never leaves the machine by accident.** Code view reads are local-only, refused for network guests, absent from `export`/`publish` output, and skip secrets (`.env*`, `*.pem`, `*.key`, `id_*`, `credentials*`, `.npmrc`, `.git/`), `node_modules`, and anything `.gitignore` excludes. Add a test that greps an export and a published copy for a planted secret file.
- Import must never overwrite an existing `flowstage.json`. If one exists, import says so and offers `flowstage check`.

---

## D1 (#1): Import a local folder

### What
- `flowstage import <dir> [--dry-run] [--json] [--port N]` and a Home **Import a folder** action (uses the existing `pickFolder`).
- `bin/detect-core.mjs`: given a file reader, returns `{ stack, framework, packageManager, devCommand, devPort, appUrl, confidence, reasons[] }`. Cover: Next (app and pages router), Vite + React/Vue/Svelte, SvelteKit, Nuxt, Astro, Remix/React Router v7, Create React App, Expo (web), Angular, plain static HTML, Flutter web (`pubspec.yaml`), Compose wasm (Gradle). Package manager from the lockfile (npm, pnpm, yarn, bun). Dev port from the framework default, overridden by scripts (`--port`), `vite.config.*` `server.port`, or `.env` `PORT` (read the key only, never log other values). Monorepos: detect workspaces and ask which app (CLI: list + `--app <path>`; Home: picker).
- Writes a starting `flowstage.json` that follows `docs/manifest.md` and `skills/flowstage/references/stacks.md` (app command/url, one placeholder screen at `/`, devices). Runs `check` on it. Registers it with `addProject`.
- `--dry-run` prints the manifest and the reasons without writing.

### Definition of done (D1)
- [ ] Detection fixtures for every stack listed (a minimal folder each under `scripts/fixtures/detect/`), plus a pnpm monorepo with two apps, plus an unknown folder (falls back to "static or unknown", low confidence, clear message).
- [ ] Importing barista's folder copy and the hail example produces a manifest that passes `check`; a real `dev` + `shot '#/canvas'` of the imported hail copy shows the app (consent given via `--yes`).
- [ ] Existing `flowstage.json` is never overwritten (test).
- [ ] Nothing in the repo runs during detection (test: a fixture whose `package.json` has a `preinstall`/`prepare` that would create a marker file; marker must not exist after import).

## D2 (#12): Import from GitHub/GitLab

### What
- `flowstage import <git-url> [--into <dir>] [--branch <b>]` and a Home **Import from Git** field. Accepts GitHub/GitLab/Bitbucket/any https or ssh git URL; also `owner/repo` shorthand for GitHub.
- Clones `--depth 1` (plus `--branch` when given) into `~/Flowstage Projects/<repo>` by default (add it as a location), suffixing `-2`, `-3` on collision. Shows progress. Then runs D1 on the clone.
- Marks the project `trusted: false`. The first `dev`, install, or Home Start shows the command and asks. `flowstage trust <project>` and a Home button flip it.
- Offers dependency install with the detected package manager only after consent; `--ignore-scripts` is not used by default but is offered as an option and recorded in the project entry.

### Definition of done (D2)
- [ ] URL validation tests: accepts https/ssh/shorthand; rejects `ext::`, `file://`, leading `-`, spaces/newlines, non-git schemes.
- [ ] Clone of a local bare repo fixture (no network in tests) → D1 runs → project registered with `trusted: false`.
- [ ] One real clone of a small public repo verified by hand (record which), then `dev` refused without consent and allowed with `--yes`.
- [ ] Home flow screenshotted light and dark: field, progress, untrusted badge, confirm sheet.

## D3 (#2): Find existing screens

### What
- `bin/routes-core.mjs`: static, best-effort route discovery from source files (no bundler, no running the app):
  - Next `app/` (route groups `(x)`, parallel `@x` skipped, `[id]`/`[...slug]`/`[[...slug]]` dynamic, `layout`/`loading`/`error`/`not-found` noted), Next `pages/`;
  - Expo Router `app/`; SvelteKit `src/routes`; Nuxt `pages/`; Astro `src/pages`; Remix/React Router v7 file routes;
  - react-router (`createBrowserRouter([...])`, `<Route path>` JSX) and Vue Router (`routes: [...]`) by light parsing of literal paths only.
- Dynamic routes become screens that need sample params; the review UI asks for a value (prefilled from any literal link found in the code, e.g. `href="/orders/42"`).
- Seed flows: collect literal `href`/`to`/`router.push('/x')`/`<Link href>` targets per route file and propose flows along the link graph (longest simple paths from `/`, capped at 5 flows × 8 steps). Mark them "suggested" until accepted.
- `flowstage screens find [--json] [--write]` and a Canvas **Find screens** sheet (Pages/Layers area, Figma row): tick routes, fill params, preview a shot per row, **Add** writes screens (and accepted flows) to the manifest through a new local-only POST. Existing screens with the same URL are shown as "already added".
- Auth-gated routes: if a shot redirects to a login URL, show "needs sign-in" and point to the existing tweaks/`app.url` mechanisms; don't try to log in.

### Definition of done (D3)
- [ ] Fixtures per router style with expected route lists (unit tests), including dynamic segments and route groups.
- [ ] On an imported Next app fixture with ≥ 6 routes: find → tick 4 → Add → Canvas shows 4 live screens; one suggested flow plays end to end.
- [ ] Writes are refused for network guests (403) and cross-site (403).

## D4 (#17): Components from another repo

### What
- Manifest `components.sources: [{ name, path | url | git }]` in addition to the project's own Storybook. A source may be a folder (built `storybook-static` or a running Storybook URL) or a Git URL (cloned via D2 rules, `trusted: false`, never started automatically — a built `storybook-static` is preferred; otherwise ask before running its Storybook).
- Components page groups by source with a source chip; where-used (C5) and Figma links (C6) keep working for the project's own stories and show "external" for others.
- `check` validates sources; unreachable sources show a clear message, never a broken page.

### Definition of done (D4)
- [ ] Two-source fixture (own Storybook + a second `storybook-static` folder) renders both groups; story ids that collide are namespaced, not dropped.
- [ ] Screenshot light and dark. Existing C4 tests still pass unchanged.

## D5 (#18): Code view

### What
- Page kind `code` (Pages + menu): left file tree (respecting the skip/secret rules above), right read-only viewer with line numbers, a minimal zero-dependency highlighter (strings, comments, keywords, tags for JS/TS/JSX/CSS/HTML/JSON/Vue/Svelte), search in file, and `?file=&line=` links. Large files (> 512 KB) show a notice instead of content.
- **Jump to source** from Design mode's selected layer, best first:
  1. `data-fs` name or a `data-fs-src="file:line"` attribute if the app has one;
  2. React fiber `_debugSource` (React ≤ 18 dev builds) via the bridge;
  3. component name → file via the C5 where-used index;
  4. text search for the element's literal text in source files.
  The viewer says which method found it ("matched by component name") and offers the other candidates.
- Read endpoint `GET /__fs/code?...` is local-only, path-normalised inside the project root (reject `..`, symlinks out of the root, absolute paths), and never included in export/publish.

### Definition of done (D5)
- [ ] Path traversal and symlink-escape tests; secret files never listed or served (test); guest 403; export/publish contain no source (test with planted `.env`).
- [ ] On barista and the imported Next fixture: select a layer → Code view opens at a plausible file:line; the method label is shown. Screenshot light and dark.

---

## Order

D1 → D2 → D3 → D5, with D4 anytime after D1 (it only needs C4 and D2's clone rules). Build them in that order on stacked branches in `~/fs-worktrees/d-own-code`: `phase-d/1-import-local`, `phase-d/2-import-git`, `phase-d/3-find-screens`, `phase-d/4-external-components`, `phase-d/5-code-view`, each created from the previous one's tip. Commit at the end of each item with a normal descriptive message.

## Phase D definition of done

- [ ] D1–D5 done, each reviewed by Claude Code, merged one at a time.
- [ ] From a clean `~/.flowstage` (`FLOWSTAGE_HOME` temp dir): import a local Next fixture and a cloned public repo, find screens, play a seed flow, open Code view from a selected layer; all screenshotted light and dark.
- [ ] Nothing from an imported repo ran without consent (tests above).
- [ ] No source or secrets in exports, published copies or logs (tested).
- [ ] `npm test` passes, no new dependencies, bridge copies identical.

## Hand-off report format (per item)

Branch and commit hashes, files changed, test count, what was verified end to end (commands run and screenshots looked at), what was only unit-tested, what was not verified, which design-direction row each UI piece follows, and any design choice the owner should confirm.

## Open questions for the owner

- Default clone folder: `~/Flowstage Projects/` (proposed) or the first existing location.
- Install dependencies with lifecycle scripts on by default (proposed, after consent), or `--ignore-scripts` by default.
- Should "Find screens" also run automatically right after an import (proposed: yes, opening the sheet, nothing written until Add)?
