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

- One section per story or actor, read left to right; the happy path on top, then the other actors, then edge cases.
- Section `note`: the device or actor ("Customer app, iPhone 16").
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

## Polishing a recorded flow

Record saves steps like `{ "title": "Taps “Latte”", "do": { "tap": "drink-latte" } }` with `say: ""`, plus surfaces at the recorded start paths. To polish:

1. Re-title each step in the actor's voice; add `who` and `on`.
2. Write `say` for steps that change something non-obvious.
3. Replace point targets (`{x,y}`) and `text=` targets with `data-fs` names (add the attribute in the app if it's missing).
4. Merge noise (two taps on the same control), add a first beat with no action, and set `hold` on the big moments.
5. Give the flow a real `id`, `title`, `group` and `blurb`, then run `check` and play it with `shot`.
