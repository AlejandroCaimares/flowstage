# Phase B: pages and iterations

Status: ready to build after Phase A (2026-12-11). Owner: Alejandro. Builder: Codex. Reviewer: Claude Code.
Roadmap items: #5 pages, #30 variations from the agent, #36 canvas speed at scale, #24 visual diff, #14 iterations as git branches.
Depends on: Phase A (`flowstage.board.json` with `pages`, board editing, undo, the layers panel).

## Why

Designers explore. Today a Flowstage project shows one version of each screen. To try three takes on the menu you edit the code and lose the previous take. Phase B lets a team:
- keep several iterations side by side;
- ask the agent for variations;
- compare them, including pixel by pixel;
- pick a final one and have the agent make it the real code.

It builds on the Phase A board.

## Goals

1. Pages, like Figma pages, to organise a board: Explorations, Final, Archive.
2. **Duplicate as iteration:** a page of variant screens that render different code, while the original screens keep rendering exactly as before.
3. **Make variations:** the agent produces N variants of a screen from a short brief.
4. Compare iterations side by side and as a visual diff. Mark one **Final** and promote it.
5. The board stays fast with hundreds of screens across pages.
6. Back an iteration with a real git branch, for changes too big for a flag.

## Non-goals (Phase B)

- Tokens and Components pages (Phase C). Leave room for them with a page `kind`.
- Guests creating pages or variants. Read-only for guests, as in Phase A.
- Merging branches automatically without the owner confirming.

## Decisions already made (confirmed by the owner, 2026-12-11)

- **Iterations ship as pages with flag-backed variants first (B1–B4), then git-branch-backed iterations (B5). B5 is in scope.**
- **The variant convention:** a variant screen renders the same app with a variant number passed in, and the app branches on it (below). The agent writes that branch.
- **Variant screens are real entries in `flowstage.json` `screens`.** That way Prototype, flows, comments, sign-off, the grid and video all work on them for free.
- **After a promotion, dropped iteration pages are archived, not deleted.**

## Design direction

Follow [`design-direction.md`](design-direction.md). In Phase B that means:
- pages, the compare overlay and the layers panel follow Figma;
- **Make variations** (B2), pending agent cards and the Compare side panel follow Claude's UI.

Its definition of done applies to every item here.

## Ground rules for the builder

The same as Phase A: zero dependencies, `*-core.js` plus tests, local-only atomic writes for new POSTs, escaped user text, no iframe reparenting, a free-keys check, one branch per item (`phase-b/<n>-<slug>`) in its own worktree under `~/fs-worktrees/` (never switch branches, stash, reset or clean in `~/Projects/flowstage`), never push. Plus:
- **Agent work goes through the existing task pipeline.** That means comments with Send to agent, `flowstage tasks`, and the pending-row pattern from `host/tweak-requests.js` (#40). Do not add a second channel.
- The bridge file `bridge/flowstage-bridge.js` has a vendored copy at `examples/hail/public/flowstage-bridge.js`. Keep the two byte-identical.

---

## B1 (#5): Pages and Duplicate as iteration

### Pages

- `flowstage.board.json` `pages[]` gets a UI:
  - a page list at the top of the layers panel, plus a compact page switcher in the Canvas toolbar;
  - add, rename, reorder (drag), duplicate, and delete (with a confirm that names how many items go);
  - `#/canvas?page=<id>` links to a page;
  - the last-open page is remembered per browser.
- **Page fields:** `{ id, name, kind: "board", iteration?: {...} }`. `kind` is always `"board"` in Phase B; Phase C adds `"tokens"` and `"components"`.
- **Screens on several pages:** a screen may appear on several pages. Each placement is its own item.
- **Unplaced screens** (A1) land on the first page only.

### Duplicate as iteration

On a page, or on a selection of screens, **Duplicate as iteration**:

1. Creates a page named `<page name> · Iteration <n>`, with `iteration: { of: "<source page id>", n, status: "exploring" }`.
2. For each screen in the selection (or on the page), creates a **variant screen** in `flowstage.json` through a local-only `POST /__fs/variants`. A variant screen is:
   ```json
   { "id": "menu@2", "variantOf": "menu", "variant": 2, "title": "Menu · v2", "path": "<same as menu>", "device": "<same>", "tweaks": { "<same>": "…" }, "notes": "<same>" }
   ```
   The id is `<screen id>@<n>`. `n` is the next free number for that screen.
3. Copies the page's other items (sections, stickies and so on) with new ids and the same layout, with screen items pointing at the variant ids.

**Rendering a variant.** When a frame loads a screen that has `variant`:
- the env sent to the app (see `ctx.env` and `envExtra` in `host/app.js` and `host/canvas.js`) carries `variant: n`;
- the bridge exposes it as `Flowstage.variant` (number, or `null` for base screens), sets `data-fs-variant="<n>"` on `<html>`, and fires `Flowstage.onVariant(cb)` when it changes;
- URL placeholders support `{variant}`, like tweak placeholders.

**Until the agent writes variant code, a variant renders identically to its base.** That's expected: the page is a place to design in. Design-mode edits and comments made on `menu@2` become agent tasks scoped to variant 2.

**Iteration status:**
- `exploring` → `final` | `dropped`, set from the page's menu.
- **Mark final** on an iteration page sets that page `final` and the other iterations `of` the same source `dropped`, with a confirm.
- Show the status as a chip on the page tab.

**Promote final.** On a `final` iteration page, **Promote to base…** creates one agent task:
- make variant n the default rendering for these screens;
- delete the code of the dropped variants;
- remove the `variant` branches that are no longer needed.

Then, after the owner approves the task's result, a host action **Clean up variants** does three things:
- removes the variant screen entries from `flowstage.json`;
- repoints that page's items at the base screens;
- archives the dropped pages to an `Archive` page group. Pages are kept, not deleted, unless the user deletes them.

**`flowstage check`** validates variant screens: `variantOf` exists, `variant` is an integer ≥ 2, the id matches `<base>@<n>`, no duplicates, and no variant of a variant.

### Definition of done (B1)

- [ ] Add, rename, reorder, duplicate and delete pages, all undoable. `#/canvas?page=` works. Guests can switch pages but not edit them.
- [ ] Duplicate as iteration on barista's menu page creates the page and `menu@2` (and so on). Prototype, Flow (B1 adds an **Iteration** picker to the Flow view that loads every frame with that variant), Grid, comments, sign-off and `flowstage video` all work on `menu@2`.
- [ ] `Flowstage.variant` is `2` inside `menu@2` and `null` in `menu`. A test app branches on it and the canvas shows the difference.
- [ ] The base screens render pixel-identical before and after variants exist. Compare `shot` PNGs.
- [ ] Mark final, Promote to base (task text unit-tested) and Clean up variants work end to end on barista with a hand-written variant.
- [ ] The two bridge copies are identical. Docs updated, including a "how to write a variant" section for agents in SKILL.md.

---

## B2 (#30): Make variations with the agent

### What

On a screen (its Canvas card menu, or the Prototype label), **Make variations…** opens a dialog with:
- **How many:** 2, 3 or 4.
- **Direction:** free text, for example "denser list, bigger photos" or "try a dark hero".
- **Keep:** checkboxes for copy, layout and brand colours.

### Behaviour

1. It runs B1's Duplicate as iteration for that one screen, N times. One iteration page holds all N variants side by side in a section titled with the brief.
2. It creates **one agent task**, through the existing comment-task pipeline, that lists:
   - the variant ids;
   - the brief;
   - the convention (branch on `Flowstage.variant`, never change base rendering);
   - where the screen's code lives, if known (the design-mode source hints, if any);
   - and what to verify (below).
3. The variant cards show a **pending agent** badge until the task is marked done, with the same clearing rule as #40's pending tweak rows.

### What the task text tells the agent to do

- Implement each variant behind `Flowstage.variant === n` (or a `{variant}` path).
- Run `flowstage check`.
- Run `flowstage shot` on the base screen before and after its changes. The PNGs must be byte-identical or under a 0.1% pixel difference (use B4's diff when it exists). Report the numbers.
- Shoot each variant, and reply on the task with the pictures' paths and one line per variant on what changed.

### Definition of done (B2)

- [ ] The dialog creates the iteration page, the variants and the task. `flowstage tasks --json` shows the task with every field above.
- [ ] Task text builder unit-tested (`host/variations-core.js` or extend `tweak-requests.js`).
- [ ] An end-to-end dry run on barista's menu with a human (or an agent) completing the task: three variants render differently and the base is unchanged by the check above. Report the measured diff.
- [ ] Cancelling a pending request removes the placeholder variants and page, after a confirm.

---

## B3 (#36): Canvas speed at scale

### Why here

Iterations multiply screens. Chrome keeps about 16 WebGL contexts, and every live frame costs memory. The Canvas needs to virtualise before Phase B ships.

### What

- **Live frames only where they're useful:** a card gets a live iframe only when it intersects the viewport (plus a margin of half a viewport) **and** the zoom is ≥ 0.35. There's a hard cap of 12 live frames. Past the cap, the cards nearest the viewport centre win. Unmount by least-recently-visible.
- **Everywhere else, a picture:** the card shows the server's cached picture (the existing `render: "image"` pipeline: `/__fs/shot.png`, `.flowstage/shots/`). Take pictures on demand and in the background, with the existing concurrency. With no picture yet, a skeleton in the device outline.
- **Swap without a flash:** keep the picture up until the live frame says `ready`, then cross-fade (no fade with reduced motion).
- **Static copies** use pictures baked at export time where they exist.
- Comment pins, sign-off pills, Grid and Design-mode selection keep working. Design mode forces the selected card live.

### Definition of done (B3)

- [ ] A synthetic fixture project with 150 screens across 3 pages, at most 6 of them wasm/WebGL, generated by a script in `scripts/`:
  - at no point more than 12 live iframes (measured);
  - pan/zoom median frame time ≤ 20 ms over a scripted 5 s pan in Chrome on an M-series Mac;
  - first paint of the board shell ≤ 1.5 s with pictures cached.
- [ ] No WebGL "context lost" warnings in the console during a full pan of the fixture.
- [ ] Scrolling a card into view goes picture → live with no blank frame (checked on a screencast, frame by frame).
- [ ] Unit tests for the choose-live-frames function (viewport, zoom, cap, priority).

---

## B4 (#24): Visual diff

### What

- **Compare view** `#/compare?screens=menu,menu@2[,menu@3,menu@4]`, opened from an iteration page (select 2–4 cards → **Compare**) or from a screen's menu (compare with its variants):
  - **Side by side:** live frames, same device, theme and tweaks, labels, sign-off pills, and a **Pick this** button (= Mark final for that variant's iteration).
  - **Diff** (two screens only), made from the server's pictures of both at the same settings:
    - **Onion:** an opacity slider.
    - **Swipe:** a divider.
    - **Highlight:** changed pixels tinted magenta over a dimmed base. A per-channel tolerance of 16 absorbs antialiasing.
    - The page shows "% of pixels changed" and the bounding boxes of the changed regions.
- **Across commits (CLI):** `flowstage diff <screen> [dir] --from <git ref> [--to <ref>|working] [--out dir]`.
  1. Makes a temporary `git worktree` of each ref (`git worktree add --detach`, run with execFile and argument arrays, refs validated with `git rev-parse --verify`).
  2. Serves it and shoots the screen at the same settings.
  3. Writes `before.png`, `after.png` and `diff.png` plus a JSON summary, then removes the worktrees.
  4. v1 supports projects whose app Flowstage serves itself (`app.serve`). For `app.url` / `app.command` projects it prints a clear "not supported yet" and exits 2.

### Definition of done (B4)

- [ ] The diff maths (`host/diff-core.js`) is unit-tested: identical images give 0%, one changed pixel is counted once, the tolerance absorbs a ±10 channel change, and boxes merge correctly.
- [ ] In the Compare view, all three modes render (screenshots looked at). Pick this marks final.
- [ ] `flowstage diff` on barista between two commits that change the menu shows the change. With `--from HEAD --to working` and no changes it shows 0%. No worktrees are left behind, even on Ctrl+C (cleanup on SIGINT tested).
- [ ] A bad ref gives a clear error and exit 1. A ref like `--upload-pack=x` is refused before git runs.

---

## B5 (#14): Iterations backed by a git branch (last)

### What

For changes too big for a `variant` flag, an iteration page can be **backed by a branch**: **Back with a branch…** on an iteration page.

**Creating it:**
1. Refuses unless the project folder is a git repo with a clean enough state: it explains if there are uncommitted changes, and never stashes them silently.
2. Creates a worktree outside the project, at `~/.flowstage/worktrees/<project id>/<page slug>`, on a new branch `flowstage/<page slug>` from HEAD. Branch names are sanitised to `[a-z0-9-]`.
3. Starts a second app server from that worktree, using the project's own `app` config. For `app.command` projects, run the project's install step first and show its progress; that can take minutes.
4. Screens on that page load from the branch's server. `Flowstage.variant` stays `null` there: the branch *is* the variant.

**Working on it:**
- Agent tasks created on that page include the worktree path, so agents edit there.
- The page shows the branch name, commits ahead, and uncommitted changes.

**Make final (branch):**
1. Shows `git diff --stat main...flowstage/<slug>`.
2. After the owner confirms, merges the branch into the current branch: fast-forward if possible, otherwise a merge commit. On conflict it stops and leaves everything as it was, with instructions.
3. Never pushes.

**Drop (branch):** after a confirm, removes the worktree and deletes the branch, but **refuses** if the worktree has uncommitted changes or the branch has commits not merged anywhere, unless the owner ticks "discard N commits".

### Definition of done (B5)

- [ ] On a scratch git repo copy of barista: back with a branch → edit in the worktree → the page shows the difference live → Make final merges → the page returns to base rendering. Then a second iteration → Drop, which refuses while dirty and works after a confirm.
- [ ] All git calls use execFile with argument arrays. No shell strings. Refs and branch names validated. Unit tests for name sanitising and command building.
- [ ] Every endpoint is local-only. Nothing pushes. Worktrees are cleaned up on drop, and `flowstage doctor` (or `check`) lists orphaned ones.

---

## Phase B definition of done

- [ ] B1–B5 done and merged, each reviewed by Claude Code.
- [ ] `npm test` passes, new pure modules tested, no new dependencies.
- [ ] Base screens unchanged by anything in Phase B (pixel comparison on every example).
- [ ] The scale budget from B3 is met with the iteration pages in use.
- [ ] Security:
  - new POSTs are local-only, Origin-checked and atomic;
  - git is invoked safely;
  - guests read-only;
  - nothing is uploaded or pushed.
- [ ] Docs:
  - pages, iterations, the variant convention (with a code example for React and for plain JS), Compare/diff, `flowstage diff`, and B5 if built;
  - the agent guide explains how to implement a variant and how to verify the base is unchanged.
- [ ] A hand-off report per item in the Phase A format.

## Open questions

None. All answered by the owner on 2026-12-11 (see Decisions).
