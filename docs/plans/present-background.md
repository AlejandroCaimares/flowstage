# Small feature: Present background

Status: ready to build (2026-12-11). Owner: Alejandro. Builder: Codex. Reviewer: Claude Code. Branch: `present-background`.

## Why

Present mode always shows the prototype on near-black (`#0d0d10`, `host/styles.css` `html.present`). For a client demo or a recording, people want the background to match the brand or the slide deck the demo sits in: light, a brand colour, a soft gradient.

## What

A **Background** control in the Present controls (`paintHud()` in `host/app.js`, next to Frame / No frame):

- **Presets:** Dark (default, today's `#0d0d10`), Light (`#f4f4f6`), Gray (`#2a2a30`), and four soft gradients (pick tasteful ones; define them as tokens in `styles.css`, light-on-dark and dark-on-light balanced).
- **Brand:** offered when the manifest sets `present.background` (below), or when a tweak of type `color` has key `brand`. It uses that colour.
- **Custom:** a colour picker with a hex field.

It's a small popover of swatches, like Figma's fill picker: a swatch grid, then the custom row. See `docs/plans/design-direction.md`.

**Where the choice lives:**
- **Per browser:** `ctx.prefs.presentBackground`, remembered like `presentFrame`.
- **Project default:** an optional manifest field `"present": { "background": "#hex" | "<preset name>" }`.
  - Used when the person hasn't picked one.
  - Validated by `flowstage check`: a preset name or a `#rgb` / `#rrggbb` hex.
  - Included in exported copies.
  - **Save as project default** in the popover writes it, local-only (add the POST to the guest-refused list, atomic write, Origin check as usual).
- **URL:** `?bg=<preset or hex without #>` on a present link, like `?present=1` and `?theme=`.

**Readability on any background:**
- Present controls, the player bar, the caption pill and the hint keep their own backgrounds, so they read on any colour. Check them on Light and on a bright brand colour.
- The laptop window chrome and device bodies already have their own colours. Check the frame shadow still reads on Light; soften it on light backgrounds if needed.
- "No frame" mode: the app sits directly on the background. Add a subtle 1 px edge when contrast is low (the computed luminance difference between the app's edge and the background is under a threshold), or always a faint shadow. Pick one and say which.

**Recordings use it:**
- **Record video** (`host/record.js`) records whatever is on screen, so it already follows.
- **`flowstage video`** gets `--background <preset|hex>`, passed as `?bg=`. Without the flag it uses the manifest's `present.background` if set, else Dark. The opening card uses the same background, and its text colour flips to dark on light backgrounds.

## Definition of done

- [ ] All presets, Brand (when available) and Custom work. The choice survives a reload. `?bg=` works and wins over the saved choice for that visit.
- [ ] Save as project default writes `present.background`. A guest's POST is refused with 403. `flowstage check` rejects `"present": { "background": "blue-ish" }`.
- [ ] Screenshots, looked at, of: Dark, Light, one gradient and a bright brand colour; each with a frame and with No frame; the caption visible; on a phone + laptop flow. Note anything that reads badly and fix it.
- [ ] `flowstage video order-latte examples/barista --background light` produces a light video, with a dark-text opening card (check a still at 1 s and one at 10 s).
- [ ] Pure logic (parse and validate the background value, pick the card text colour from luminance) is in a `host/*-core.js` with `node:test` tests. `npm test` passes. No new dependencies.
- [ ] Docs: `docs/manifest.md` (`present.background`), README (Present section and `flowstage video --background`), `skills/flowstage/SKILL.md` and `references/sharing.md`.
- [ ] Hand-off report in the Phase A format, naming the design-direction row it follows.
