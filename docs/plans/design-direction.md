# Design direction for Phases A and B

Owner direction (2026-12-11): draw inspiration from **Figma** (and FigJam) and from **Claude's UI**, *for some things*, not everything. Flowstage keeps its own look. This page says which parts borrow from where.

## Rules

- **Inspiration means patterns and feel, never assets.** Don't copy logos, icons, fonts, illustrations, product names or exact colours from Figma or Anthropic. Draw icons in Flowstage's existing style (`host/design-icons.js`, inline SVG). Use the system font stack Flowstage already uses.
- **Flowstage's tokens stay the source of truth:** `--bg`, `--bg2`, `--stage`, `--line`, `--line2`, `--text`, `--sub`, `--accent`, `--accent-bg`, `--ok`, `--danger` and `--radius` in `host/styles.css`, with their dark-theme values. New colours (the section, sticky and shape palette) are new tokens defined in light and dark, not hard-coded hex in components.
- When Figma and Flowstage disagree on a key or gesture that Flowstage already uses (for example `T` = Tweaks, `S` = panels), **Flowstage wins.** Use the Figma key only where it's free, and document the difference.

## Borrow from Figma / FigJam: the board mechanics

Use these where people's hands already know Figma. Matching it means nothing to learn.

| Area | Take from Figma / FigJam |
|---|---|
| Selection | Blue outline, 8 square handles, size label under the selection while resizing, Shift-click to add, marquee from empty space, Esc to deselect, Enter to go into a section and Shift+Enter to go back out. |
| Moving | Smart guides in a contrasting colour with distance labels between items; arrow nudge 1 px / Shift 10 px; Alt-drag duplicates; Cmd/Ctrl while dragging turns snapping off. |
| Sections | The title as a small label at the section's top-left, outside the frame, coloured with the section; contents move with it; Cmd/Ctrl+Alt+G wraps the selection. |
| Stickies | FigJam-like: square, soft shadow, the author's name small at the bottom, colour picked from a small contextual toolbar that floats above the selection. |
| Contextual toolbar | A small floating bar above the selection with only what applies to it (colour, text size, line style, arrowheads, lock). No big properties panel in Phase A. |
| Tool bar | A floating tool bar at the bottom centre of the Canvas (select, hand, section, sticky, text, shape, connector, image), as in Figma UI3 and FigJam. |
| Layers and pages | The left panel: pages at the top, the layer tree below, with eye and lock on hover, double-click to rename and drag to reorder. |
| Zoom | The zoom % menu at the bottom right; Shift+1 fit all, Shift+2 zoom to selection, Cmd/Ctrl+0 to 100%, pinch and Cmd/Ctrl+scroll. |
| Keys | Figma's single-letter tools where free: `O` ellipse, `L`/`X` connector, `N` sticky (FigJam's `S` is taken by panels; document it), `Shift+A` is **not** auto-layout here. List every board key in README Keys. |
| Compare | B4's onion and swipe follow Figma's compare-changes feel: a calm overlay, one slider, a clear "before / after" label. |

## Borrow from Claude's UI: anything where you talk to the agent

Use these wherever the person writes in words for the agent to act on: Make variations (B2), + Add tweak and Suggest (#40), Send to agent, the command palette's free-text mode, and pending agent work.

| Area | Take from Claude's UI |
|---|---|
| Asking | One large, calm text box as the centre of the dialog, with a placeholder that teaches by example ("Try a denser list with bigger photos"), a few suggestion chips under it, Enter to send and Shift+Enter for a new line. Options (how many, what to keep) are small controls under the box, not a form. |
| Tone | Plain, warm, short sentences in every agent-facing string: "I'll make 3 versions of Menu. The original stays as it is." No jargon in the UI ("variant 2" is fine; "flag-backed" is not). |
| Waiting | Pending agent work shows a quiet, slow shimmer on the placeholder card and a one-line status ("Waiting for the agent"), not a spinner. Respect reduced motion: no shimmer, a static label. |
| Results | When the agent finishes, a short summary card per variant ("v2: denser list, photos 1.5× larger") with the picture, like a reply, not a toast. |
| Side panel | The Compare view (B4) and task details may open as a right-side panel beside the board, like Claude's artifact panel: the board stays visible on the left, and the panel can expand to full width. |
| Surfaces | Generous padding, soft radii (use `--radius` and a larger `--radius-lg` token for dialogs), few borders, hierarchy from spacing and weight rather than lines. Use this for dialogs and panels, not the board chrome. |
| Palette, free text | In Cmd+K, typing something that matches nothing offers "Ask the agent: …" as the last row, which turns it into a task, so the palette doubles as a composer. |

## Keep as Flowstage's own

- The colours, fonts, header, tabs (Prototype · Canvas · Flow), Present mode, the player bar and the device frames.
- Comments, sign-off pills and the Grid button, which work the same on moved cards.
- The dark stage in Present and in recordings.

## Definition of done (applies to every A and B item with UI)

- [ ] Each new UI piece names, in its hand-off report, which row above it follows (or "Flowstage's own").
- [ ] Screenshots in light and dark theme, looked at, for every new panel, toolbar, dialog and board item.
- [ ] No copied third-party assets; icons are Flowstage's own SVG; colours come from tokens.
- [ ] Keys: no collision with the existing keymap; every new key is in README Keys.

## Reference implementation: figcraft

Owner direction (2026-12-11): look at **[storytold/figcraft](https://github.com/storytold/figcraft)** for anything useful. It's an open-source, clean-room reimplementation of Figma-style design and collaboration, in Rust, dual-licensed MIT/Apache-2.0.

**How to use it:**
- **Read it for behaviour and edge cases.** Its `*_tests.rs` files are the most valuable part: turn the cases that apply into our `node:test` cases.
- **Porting a small algorithm to JS is allowed.** Examples: snapping, fractional z-order keys, elbow routing. Credit it with a comment at the top of the function (`// Adapted from storytold/figcraft <path> (MIT/Apache-2.0)`) and add a line to a `NOTICE` file in the repo root, creating it if missing.
- **Never copy** its brand, icons, fonts or images (`docs/brand`, `assets`). Don't add it as a dependency: Flowstage stays zero-dependency JS.
- **Paths can move.** Search its tree if one below is gone, and say in the hand-off report what you used.

**Where to look, by item:**

| Our item | figcraft paths |
|---|---|
| A1 undo/redo | `crates/collab/src/history.rs`, `crates/engine/src/history_behaviour_tests.rs`, `crates/engine/src/batch_undo_snapshot_tests.rs` (one drag = one undo step) |
| A1 stable z-order and item order | `crates/collab/src/frac.rs` + `frac_tests.rs`: fractional indexing, so a reorder changes one item's key, not every item (smaller git diffs) |
| A1/A5 selection | `crates/engine/src/cmd/edit/select.rs`, `crates/engine/src/multi_select_depth_tests.rs` (click depth into sections) |
| A2 sections | `crates/engine/src/cmd/section.rs`, `crates/doc/src/section_tone.rs` + tests (section colours that work in light and dark) |
| A3 images | `apps/figcraft-web/src/pasted.rs` (paste handling), `crates/engine/src/canvas/image_hit.rs` |
| A4 connectors | `crates/engine/src/boards/board/connectors.rs`, `crates/engine/src/board_connector_tests.rs`, `crates/engine/src/connector_anywhere_tests.rs` |
| A5 snapping and guides | `crates/engine/src/canvas/snap.rs`, `crates/engine/src/canvas/guides.rs`, `crates/engine/src/guide_snap_tests.rs`, `grid_object_snap_tests.rs`, `frame_guides_tests.rs` |
| B1 pages | `crates/engine/src/cmd/page.rs`, `crates/engine/src/live_opening_page_tests.rs` |
| B4 visual diff | `crates/doc/src/diff_tests.rs`, `crates/collab/src/diff.rs` (a structural diff, useful beside our pixel diff) |
| B5 branches | `crates/engine/src/branch_tests.rs`, `branch_versions_tests.rs`, `branch_live_tests.rs`, `crates/collab/src/merge.rs`, `crates/engine/src/cmd/file/version.rs` |
| Agent features (B2, #40) | `crates/agent/src/brief.rs` (how it briefs the agent), `crates/mcp` |
| Later, Phase E #29 multiplayer | `crates/collab/*` (change, merge, journal, board sync) |
