# Phase A: the editable board

Status: ready to build (2026-12-11). Owner: Alejandro. Builder: Codex. Reviewer: Claude Code.
Roadmap items: #9 board foundation, #10 sections, #11 stickies/text/images, #21 shapes and connectors, #27 board navigation.

## Why

Today the Canvas is generated from `flowstage.json`: `canvas.sections` are fixed rows, nothing has a saved position, nothing can be moved. Every later feature people expect from a design board needs things to stay where you put them: pages and iterations (Phase B), tokens and components pages (Phase C), pasted images with hotspots (Phase E). Phase A turns the Canvas into a board you can arrange and annotate, without breaking any existing project.

## Goals

1. Screens, sections and notes on the Canvas can be moved, and stay where they were put, across reloads, machines and git.
2. A project that never touches the board looks exactly as it does today.
3. People can annotate the board the way they do in FigJam: sections, stickies, text, images, shapes, connectors.
4. Agents can read and write the board as a plain JSON file.
5. A large board stays fast to navigate: layers, snapping, a command palette.

## Non-goals (Phase A)

- Pages (Phase B #5). The file format must already allow them (below), but the UI shows one page.
- Guests editing the board (Phase E #29). Guests see the board read-only.
- Editing the app's screens themselves (Design mode already does that).
- `canvas.render: "app"` projects: the app owns its board. Leave that mode unchanged and say so in the docs.

## Decisions already made

- **Board state lives in its own committed file, `flowstage.board.json`, next to `flowstage.json`.** Dragging things never rewrites the manifest.
- **Phase A comes before Phase D.**
- **Pasted images go in a committed `flowstage-assets/` folder next to the manifest.**

## Design direction

Follow [`design-direction.md`](design-direction.md): board mechanics borrow from Figma and FigJam, anything where you talk to the agent borrows from Claude's UI, and the rest stays Flowstage's own. Its definition of done applies to every item here.

## Ground rules for the builder

- Zero runtime dependencies. Node ≥ 22. Vanilla JS in `host/`, ES modules.
- Keep pure logic in `host/*-core.js` (no DOM) with `node:test` tests in `scripts/*.test.mjs`, like `host/signoff-core.js` and `host/grid-core.js`. `npm test` must pass.
- Every new POST that writes to disk:
  - is local-only (add it to the guest-refused list in `bin/flowstage.mjs`, around line 315);
  - goes through the existing cross-site Origin check;
  - writes atomically (temp file + rename).
- Render user text only through `md()` / `esc()` in `host/util.js` (they escape HTML). Never `innerHTML` raw user text.
- **Never move a live app `<iframe>` to another DOM parent. Reparenting reloads it.** Board items are absolutely positioned siblings inside `.cv-board`. Section membership is data, not DOM nesting.
- Check shortcuts against the existing keymap before adding one. Keys taken today: `1 2 3 A C D F H P R T V S Z + = 0`, arrows, Space, Home, Esc, Shift+R. The global handler in `host/app.js` (around line 565) ignores keys pressed with Cmd or Ctrl, so a Cmd/Ctrl shortcut needs an explicit exception there.
- The repo's `.gitignore` ignores `*.png`. Add `!examples/*/flowstage-assets/**` so example assets get committed.
- Work on one branch per item (`phase-a/<n>-<slug>`), one or more commits per item, **in its own worktree: `git worktree add ~/fs-worktrees/<branch-slug> main -b <branch>`. Never switch branches, stash, reset or clean in `~/Projects/flowstage`**: the owner keeps uncommitted work there. Never push. Never touch `examples/hail/package-lock.json`.
- Update docs as you go: `docs/manifest.md` (or a new `docs/board.md` linked from it), README (features and Keys), `skills/flowstage/SKILL.md` and the relevant `skills/flowstage/references/*.md`, so agents know the board file exists and how to edit it.

---

## A1 (#9): Board foundation

### What

A saved, editable layout for the Canvas, stored in `flowstage.board.json`.

### File format, v1

```json
{
  "version": 1,
  "pages": [
    {
      "id": "main",
      "name": "Board",
      "items": [
        { "id": "s-menu", "type": "screen", "screen": "menu", "x": 0, "y": 0 },
        { "id": "sec-1", "type": "section", "x": -40, "y": -80, "w": 1400, "h": 980, "title": "Order a drink" },
        { "id": "st-1", "type": "sticky", "x": 1500, "y": 0, "w": 240, "h": 240, "text": "Check copy", "color": "yellow", "parent": "sec-1" }
      ]
    }
  ]
}
```

- Coordinates are board pixels at zoom 1, rounded to integers.
- A screen item has no `w`/`h`: its size comes from its device.
- Common optional fields on every item: `z` (stacking order), `parent` (section id), `locked`, `hidden`, `name` (layers panel label).
- Item ids are unique within the file. Generate them short and readable (`st-3f9a`), not UUIDs.
- Write stable JSON: two-space indent, a fixed key order per item type, items kept in their existing order with new ones appended. A one-item move must be a one-line git diff wherever possible.
- `pages` is an array from day one, even though Phase A shows only the first page.

### How it behaves

- **No board file** (every project today): the Canvas lays out exactly as now, from `canvas.sections` rows. Nothing is written.
- **The first edit adopts the layout.**
  1. The current auto layout is materialised:
     - every screen at its current position;
     - every `canvas.sections` row becomes a section item sized to its contents;
     - the "Other" row becomes a section too.
  2. Then the edit is applied and the file is written.
- **New screens added to the manifest after adoption** are placed automatically in an "Unplaced" strip to the right of everything. They are not written until moved.
- **Screens removed from the manifest:** their items are skipped on load and dropped on the next save. `flowstage check` warns about them.
- **Notes under screens** (`screen.notes`) keep rendering under their card and move with it.
- **Manifest `links` arrows** follow moved cards. They are recomputed from the card positions.

### Editing

- Click selects. Shift-click adds to the selection. Dragging on empty board space with the select tool draws a marquee. Keep the current pan gestures (Space-drag, H hand tool, trackpad).
- Drag moves the selection. Arrow keys nudge 1 px, Shift+arrow 10 px.
- Delete/Backspace removes non-screen items. On a screen it does nothing except a toast: "Screens come from flowstage.json. Hide it instead (layers panel)."
- Undo and redo: Cmd/Ctrl+Z and Cmd/Ctrl+Shift+Z, 100 steps per session, covering every board change. Design mode already uses Cmd+Z while it is open; route the keys to whichever is active.
- Double-click on a screen still opens it in Prototype. Comment pinning, Design mode and the Grid button keep working on moved cards.

### Saving and syncing

- `POST /__fs/board`, local-only:
  - The body is the whole file plus `base`, a hash of the version the client last loaded.
  - Debounce 400 ms.
  - On a `base` mismatch (the file changed on disk, for example an agent edit or `git pull`), answer 409. The client reloads the board and shows "The board changed on disk; reloaded." Nothing older than the last debounce window may be lost.
- The dev server watches `flowstage.board.json`, as it watches the manifest, and broadcasts `board`. Other open tabs reload the board without resetting their pan and zoom. A tab ignores the echo of its own write.
- `GET` serves the board to guests and to shared copies. Both are read-only: no drag handles, no edit UI.
- `flowstage export` and the published copy include `flowstage.board.json` and `flowstage-assets/`.

### `flowstage check`

It validates the board file:
- version;
- unique ids;
- known item types;
- finite numbers;
- `parent` points at an existing section;
- screen items reference screens that exist (a warning, not an error).

### Definition of done (A1)

- [ ] Every example (`barista`, `hail`, `runner`, `runner-real`) with no board file renders pixel-identical to `main` before the change. Compare `flowstage shot '#/canvas'` PNGs.
- [ ] Moving one screen writes `flowstage.board.json`. After a reload the screen is where it was left, and every other screen is where the auto layout had it.
- [ ] Moving a live card does **not** reload its iframe. Count the frame `ready` events before and after a drag: they must be equal.
- [ ] Undo/redo of moves works across 20 consecutive edits, and redo is cleared by a new edit.
- [ ] Editing the file by hand while the dev server runs updates an open Canvas within 1 s, keeping pan and zoom.
- [ ] Concurrent change: with the file edited on disk mid-drag, the client gets a 409, reloads and shows the toast. No crash, no silent overwrite.
- [ ] A guest (network `--host` with an access code) sees the arranged board and cannot move anything. `POST /__fs/board` from a guest returns 403.
- [ ] An exported or published copy shows the arranged board read-only.
- [ ] Manifest `links` arrows, notes, sign-off pills, comment pins and the Grid button all follow a moved card.
- [ ] `flowstage check` reports a bad board file clearly. Unit tests cover the validator, adopt (auto layout → items), placement of unplaced screens, and stable serialisation (one move = small diff).
- [ ] Docs describe the file format and the adopt rule. SKILL.md tells agents they may edit the board file directly.

---

## A2 (#10): Sections as free frames

### What

Sections stop being rows. They become frames you can draw, move, resize, colour and title, and whatever is inside moves with them.

### Item

`{ "type": "section", "x", "y", "w", "h", "title", "note"?, "color"? }`

`color` is one of a fixed named palette of 8: `gray, red, orange, yellow, green, blue, purple, pink`. Each has light and dark theme values. No free hex.

### Behaviour

- **Membership:** when an item is dropped, it belongs to the topmost section containing its centre. That sets or clears `parent`.
  - Moving a section moves its members.
  - Resizing a section does not move members. A member partly outside stays a member until it is moved.
  - No nested sections in v1: dropping a section into another does not nest it.
- **Creating a section:**
  - a toolbar button, then drag a rectangle;
  - or **Section from selection** with Cmd/Ctrl+Alt+G (as in Figma), which wraps the selection with 40 px padding.
- **Editing:** double-click the title to edit it in place. Eight resize handles. A **Fit to contents** action.
- **Order:** sections draw beneath every other item. Among sections, the larger one is beneath.
- **Navigation:** a Sections menu in the Canvas toolbar lists them and zooms to the one picked. `#/canvas?section=<id>` links to one.
- On adopt, `canvas.sections` rows become section items (A1), so existing projects get real sections on their first edit.

### Definition of done (A2)

- [ ] Drawing a section, dropping screens and stickies in, and dragging the section moves all of them. No iframe reloads.
- [ ] Section from selection, resize, recolour, rename, fit to contents and delete all work. Deleting a section keeps its members in place and clears their `parent`.
- [ ] A dragged-out item leaves the section, and a dropped-in one joins it (unit-tested membership rule).
- [ ] The section colours read well in light and dark themes (screenshots looked at).
- [ ] `#/canvas?section=<id>` opens zoomed to that section.
- [ ] Every change is undoable.

---

## A3 (#11): Stickies, text and images

### Items

- `sticky`: `{ text, color, w, h }`. Default size 240×240, palette as for sections, text through `md()`.
- `text`: `{ text, size: "s" | "m" | "l" | "xl", w }`. Height grows with the text.
- `image`: `{ src: "flowstage-assets/<hash>.<ext>", w, h, alt }`.

### Creating

- **Stickies and text:** toolbar buttons, plus free keys. Suggested: **N** for a sticky at the pointer. Text uses the toolbar unless a free key is found (`T` is Tweaks). **X** is kept for connectors (A4), as in FigJam. Check every key against the keymap first.
- **Editing text:** double-click (or Enter on the selection) edits in place with a plain textarea. Esc or a click outside commits. An empty sticky or text is deleted on commit.
- **Images:** paste (Cmd/Ctrl+V) or drop image files onto the board. They land at the pointer, scaled to at most 800 px on the longer side.

### Image storage

`POST /__fs/asset`, local-only:
- Accepted: png, jpeg, gif, webp, svg, 10 MB max. Anything else gets 415.
- Saved as `flowstage-assets/<first 16 hex of sha256>.<ext>`, so the same image is stored once.
- The path is built only from the hash and an allow-listed extension; never use a client-supplied name or path.
- Serving `flowstage-assets/*`:
  - send `X-Content-Type-Options: nosniff`;
  - send SVG with `Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'`;
  - draw images on the board only with `<img>` (an `<img>` never runs an SVG's scripts).
- Guests and copies show images read-only.
- `flowstage check` lists asset files no board item uses. Nothing deletes them automatically.

### Definition of done (A3)

- [ ] Create, edit, move, resize, recolour and delete stickies and text. Markdown bold and code render, raw HTML shows as text (test `<img onerror>` in a sticky).
- [ ] Pasting a screenshot from the clipboard and dropping a file both land an image at the pointer. Pasting the same image twice stores one file.
- [ ] A 20 MB file and a `.html` renamed `.png` are refused with a clear message. The type check uses magic bytes, not only the extension.
- [ ] Opening an SVG with an embedded `<script>` directly at its asset URL does not run the script (CSP header checked).
- [ ] An exported or published copy shows the images.
- [ ] Every change is undoable. Tests cover the asset naming, the type sniffing and the validator additions.

---

## A4 (#21): Shapes and connectors

### Items

- `shape`: `{ shape: "rect" | "ellipse" | "diamond", w, h, fill, stroke, text? }`. Colours from the palette, plus `none`.
- `connector`: `{ from, to, label?, line: "straight" | "elbow", style: "solid" | "dashed", head: "arrow" | "none" }`.
  - `from` and `to` are either `{ "item": "<id>", "side"?: "top" | "right" | "bottom" | "left" }` or `{ "x": 0, "y": 0 }`.
  - With no `side`, the nearest side is chosen.

### Behaviour

- **Drawing a connector:** drag from a selected item's edge handle to another item, or to empty space for a free end.
- **Attached connectors** follow their items when the items move.
- **Elbow routing:** orthogonal with at most 2 bends in v1. No obstacle avoidance.
- **Labels:** double-click a connector to label it. The label sits at its midpoint.
- **Deleting an item** turns its attached connector ends into free points at their last position. The connector is not deleted.
- Draw connectors in one SVG layer. Keep them visually distinct from the manifest's `links` arrows (those stay, with the existing Arrows toggle).

### Definition of done (A4)

- [ ] Rect, ellipse and diamond: create, resize, fill and stroke, a text label inside.
- [ ] A connector between two screens, a screen and a sticky, and a section and a shape follows both ends while either moves.
- [ ] Straight and elbow lines, dashed style, arrow or no head, and a label all render in light and dark (screenshots looked at).
- [ ] Deleting an attached item leaves the connector with a free end. Undo restores the attachment.
- [ ] Unit tests for anchor-point maths and elbow routing.

---

## A5 (#27): Board navigation

### What

- **Layers panel:** a left panel on the Canvas (reuse the floating-panel pattern of States and Flows; check which key is free, as `S` is taken).
  - It shows a tree of sections with their members, then the loose items.
  - Click selects and zooms to the item. Double-click renames (`name`).
  - Eye and lock toggles (`hidden`, `locked`). Locked items can't be selected on the board, only in the panel.
  - Drag to reorder `z`.
- **Snapping:** a moving item snaps to other items' edges and centres within 6 screen px, with guide lines drawn. Hold Cmd/Ctrl while dragging to turn snapping off. An optional 8 px grid snap, as a pref.
- **Command palette** (Cmd/Ctrl+K):
  - fuzzy search over screens, sections, flows and stickies' text, plus actions (new sticky, new section, fit, toggle notes and arrows, open Prototype or Flow);
  - Enter runs, Esc closes;
  - keyboard-only operable.
- **Zoom shortcuts:** Shift+1 fits everything and Shift+2 zooms to the selection (Figma conventions), next to the existing F.

### Definition of done (A5)

- [ ] The layers panel reflects every item. Rename, hide, lock and reorder are all undoable and saved.
- [ ] Snap guides appear and items align exactly (unit-test the snap maths). Cmd/Ctrl disables snapping.
- [ ] The palette finds a screen by a fuzzy title in under 50 ms on 200 items, and works with no mouse.
- [ ] Screen-reader basics: board items are focusable with role and label, the palette is a combobox listbox, and the panel tree uses tree roles.

---

## Phase A definition of done

- [ ] A1–A5 done, each on its own branch, each reviewed and merged by Claude Code.
- [ ] `npm test` passes, with new tests for every `*-core.js` module. No new dependencies.
- [ ] Performance on a board of 60 screens with 40 stickies, 10 images and 20 connectors in Chrome on an M-series Mac:
  - pan and zoom median frame time ≤ 20 ms, measured over a scripted 5 s pan via CDP tracing or `requestAnimationFrame` sampling;
  - dragging one item never reloads an iframe.
- [ ] Security:
  - `/__fs/board` and `/__fs/asset` are refused for guests (403) and for cross-site POSTs;
  - the asset path can't escape `flowstage-assets/`;
  - SVG scripts are inert;
  - user text is escaped.
- [ ] Back-compat: every example with no board file is pixel-identical to before. Every example adopts cleanly on its first edit.
- [ ] Shared copies (export, publish) show the arranged board read-only.
- [ ] Docs updated: file format, keys, the agent guide.
- [ ] Not verified items listed honestly in each hand-off report.

## Hand-off report format (per item)

The branch and commit hashes, files changed, the test count, what was verified end to end (with the commands run and the screenshots looked at), what was only unit-tested, what was not verified, and any design choice the owner should confirm.
