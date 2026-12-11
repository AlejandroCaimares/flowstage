# Authoring screens, canvas, flows and tweaks

The manifest is the deliverable reviewers read, so write it like a storyboard, not a test script.

## Screens

- **One state per screen**, named for what the person sees: "Order received", not "status-new-1".
- Cover the story **and** the states around it: empty, loading (frozen), error, offline, permission denied, long content, first-run vs. returning user, the other role's view.
- `notes`: 1–2 sentences on what to notice or what decision it encodes. **Bold** the element. Put open questions here, flagged: "**Open:** pickups in any order?"
- `tag` + `tagTone` mark edge cases (`warn`), ends (`ok`), errors (`danger`), versions (`info`, "V2").
- `links`: every arrow starts on the element that causes the change (`target`). Changes caused by someone else (the bar, dispatch, an agent, a timer) use `style: "dashed"` and a `label` that names the cause.
- Variants of one screen: reuse its `path` with per-screen `tweaks` (`{ "items": "0" }`) instead of writing new code paths.

## Canvas

`canvas.sections` defines the initial rows. After the first layout edit, `flowstage.board.json` controls positions. Edit that file directly to arrange an adopted board. Preserve page and item IDs, and use the [v1 format](../../../docs/manifest.md#editable-canvas-layout). New manifest screens show up in **Unplaced** until moved, so adding a screen does not require a board-file edit. Use section items to group a story. Set member items’ `parent` to the section ID, keep sections at page level, and link to one with `#/canvas?section=<id>`.

- One section per story or actor, read left to right; the happy path on top, then the other actors, then edge cases.
- Section `note`: the device or actor ("Customer app, iPhone 16").
- Use stickies for review notes and text items for headings. Both support bold and inline code. Use the theme-aware named palette and the text size tokens `s`, `m`, `l` and `xl`.
- For image items, paste or drop a file on the local Canvas to create a content-hashed asset. Commit `flowstage-assets/` alongside the board and use `flowstage check` to spot missing and unused files.
- Keep each row under about 8 screens; split long stories into "part 1 / part 2" rows.

## Flows

- A flow proves **one** thing. Title it as an outcome: "Order a latte, phone + bar", "Offer expires while offline".
- `group` puts flows under headings in the sidebar: Happy path, Edge cases, Errors, V2, Agent.
- Step `title`: what the actor does, present tense, 2–5 words ("Places the order"). `say`: what to notice, consequences, rules ("The delivery stays locked until both pickups are done").
- `who`: the actor (Customer, Staff, Admin, Agent, System). `on`: the surface it happens on. Alternate surfaces to show cause → effect.
- Open on a beat with no action ("Opens Brew", hold ~1400) so the viewer gets oriented.
- `hold`: 1400–1800 for routine taps, 2200–3000 after big changes (a screen switch, another device reacting, an agent result).
- Prefer `tap`/`type`/`drag` on real elements; use `cmd` only for what no one on screen does (dispatch sends, an agent finishes, the clock runs out). Add `finger` to a `cmd` when someone on screen does trigger it but the app can't be clicked (canvas renderers).
- `point` + a short hold = "look here" without acting.
- Flow-level `tweaks` set the conditions ("Runs with sold out on"); say so in `blurb`.
- Agentic products: model the agent as an actor with commands (`agentThinks`, `agentProposes`, `agentFails`) and tweaks for its outcome. Steps then read as a conversation: User asks → Agent proposes (cmd) → User approves (tap).

## Tweaks

- A tweak is anything a reviewer will want to flip **while looking**: data volume, role, plan tier, feature flag, version, copy variant, agent success/failure, network (online/offline/slow), locale, brand color.
- `segmented` for 2–4 short options, `select` for more, `toggle` for flags, `range` for amounts, `button` for events (tag it with `on: "<surface>"`).
- Group them: Data, Version, Network, Brand, and one group per actor ("Dispatch (web app)").
- App side: read `Flowstage.tweaks.<key>` when rendering and re-render in `onTweak`. Only use URL placeholders (`{key}`) when the app can only take the value at boot.
- Check a tweak at every value at once with the state grid: `flowstage shot '#/grid?screen=<id>&x=<key>&y=theme' --wait 5000` (one screen, a cell per value; `&xv=a,b` for number, text and color tweaks). Save the useful ones in `"grids"`.

## Tweak requests (a task asking you for a tweak)

People ask for tweaks from the UI: **+ Add tweak** and **Suggest** in the Tweaks panel, and **Make this a tweak** on a layer in Design mode. Each one is a task on the comments pipeline (`flowstage tasks`, `flowstage wait`), with `context.kind: "tweak"` and `context.request`: `"add"`, `"layer"` or `"suggest"`. The task's text is the whole brief: what they asked, a type hint, a suggested key, the group, the screen that was showing, and the keys already taken. Until a tweak with the suggested key is in `flowstage.json` (or the task is resolved), the panel shows the request greyed as "Waiting for agent".

To fulfil an `add` or `layer` request (`flowstage task start #n` first):

1. **Type**: the hint if there is one; else `toggle` for a state or flag, `segmented` for 2–4 named variants, `select` for more, `range` / `number` for amounts, `text` for copy (long names, another language), `color`, `button` for an event. A layer request says which: its text → `text`, its color → `color`, show / hide → `toggle`.
2. **Key**: use the suggested key (camelCase) unless a clearer one fits; never one in the taken list. **Label** in the person's words. **Group**: theirs, else an existing group that fits, else a new short one.
3. **Manifest**: read `flowstage.json` again (the person writes to it from the UI), add the entry with a sensible `default` (the app's current behaviour), then `flowstage check`.
4. **Wire it** in the app's own stack: read `Flowstage.tweaks.<key>` where it renders and re-render in `Flowstage.onTweak` (React: state set from `onTweak`; Vue/Svelte: a reactive store). For a layer, find it by `data-fs`, source file or selector from the task; a show/hide toggle is a condition in the code, not CSS from outside. A `{key}` placeholder in screen paths only when the app reads the value at boot alone. A `button` registers `Flowstage.command`.
5. **Verify**: `flowstage shot '#/grid?screen=<id>&x=<key>' --wait 5000 --out <scratch>/<key>.png` (add `&xv=a,b` for number, text, color) and look: the cells must differ as asked. Fix and repeat until they do.
6. **Report**: `flowstage task done #n "added <key> (<type>, group <group>): what it changes, where it is wired"`. The pending row turns into the real control on its own (the host reloads the manifest); the person accepts with **Looks good**.

A `suggest` request asks for ideas, not code: scan the app (empty / loading / error states, flags, data volume, roles, locale and long text, dates, network, agent outcomes), skip existing keys, and `flowstage task done #n` with a list, one per line: `key · type · what it shows · screens`. Add nothing; the person asks for the ones they want with **+ Add tweak** or a reply.

## Polishing a recorded flow

Record saves steps like `{ "title": "Taps “Latte”", "do": { "tap": "drink-latte" } }` with `say: ""`, plus surfaces at the recorded start paths. To polish:

1. Re-title each step in the actor's voice; add `who` and `on`.
2. Write `say` for steps that change something non-obvious.
3. Replace point targets (`{x,y}`) and `text=` targets with `data-fs` names (add the attribute in the app if it's missing).
4. Merge noise (two taps on the same control), add a first beat with no action, and set `hold` on the big moments.
5. Give the flow a real `id`, `title`, `group` and `blurb`, then run `check` and play it with `shot`.
