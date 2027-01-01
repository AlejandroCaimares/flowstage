# Comments, tasks and agents in the room

## Comments

People press `C` and pin comments on screens and flow steps; they land in `comments.json` next to the manifest. When asked to "fix the comments", run `flowstage comments <dir>` (`--json` for anchors), make the changes, then resolve what you fixed by setting `"resolved": true` in `comments.json` (or add a reply saying what changed). Never delete someone else's comment.

**Comments on a step or a whole flow**: in the Flows panel each step and each flow has a comment button (no pin on a screen). Their anchor has `scope: "step"` (with `step`) or `scope: "flow"`, and their `context` holds the step (title, who, caption, actions) or the flow's step list. Most are about the manifest (order, captions, holds, missing steps) rather than the app's code. Agents: `flowstage comment --flow <id> [--step <n>] "text"`.

Comments from published links: run `flowstage comments pull <dir>` first. Comments from shared copies come back as files: `flowstage comments import <file> --dir <dir>`.

## Review status (sign-off)

People mark each screen and flow **In review**, **Approved** or **Changes requested** in the host (a pill beside the screen's label, on the flow in the Flows panel, on Canvas cards). `flowstage status <dir>` (`--json` for agents) reports where each one stands, who set it and when; **Changed since approved** means its `flowstage.json` entry changed after the approval (code changes aren't detected). Report it when asked "what's approved?"; never set a status yourself. A **Changes requested** sent to the agent is a normal task in `flowstage tasks` (`context.kind: "signoff"`, with the entry): work it like any other; the person reviews again afterwards. The records are comments with a `signoff` field, kept out of `flowstage comments`: don't resolve or delete them.

## Tasks for the agent ("go through my comments")

"Make this orange", "make this button larger", "change this component": people press **Send to agent** on a comment (or **For agent** while writing one), or start it with `@agent` / `@claude`. The comment becomes a task, marked sent, with what was under the pin: the `data-fs` name, tag, text, CSS selector, computed styles, box, the component and source file (React/Vue/Svelte dev builds), the app path and the tweak values.

When the user says **"go through my comments"** (or anything like it: "make the changes I left", "do my comments", "work through the tasks"):

1. `flowstage tasks <dir>` (`--json` for everything) lists the open ones, oldest first, with replies (a reply after your "done" means it came back: read the latest reply first).
2. For each, in order: `flowstage task start #n` (people watching see your cursor on it), find the code from `source.file`, the `data-fs` name or the selector, make the change, then `flowstage shot '<hash from tasks>'` and look at it.
3. `flowstage task done #n "what changed, in one sentence, and where"`. The person accepts it (**Looks good**) or replies to send it back. Never resolve a task yourself.
4. "This" is the element in `context`; scope the change to it (a class or `data-fs` rule), not the whole design system, unless they say "all buttons". Theme colors go through the app's tokens where it has them.
   The person reads `task ask` and `task done` as chat messages (a question marked "Needs your answer"; a result with the screen before and after, taken when you run `task done`, so save your files first), so write them to the person, short and plain.
5. Unclear or a big call (which orange? every button or this one?): `flowstage task ask #n "question"` and move to the next one; don't guess on design decisions.

## Design tasks (from Design mode)

People press `D`, select layers (on a screen or in the Layers panel) and change them in the Design panel (auto layout, size, padding, opacity, radius, visibility, text, type, fill, stroke, shadow), then press **Send to agent to code**. Those changes were only a **preview** laid over the app; the code doesn't have them yet. The task's `context.kind` is `"design"` (older tasks: `"edits"`), and `flowstage tasks` prints each one:

```
layer    h1 “What are we brewing?”  · Prototype · Menu
selector #root > div.screen > header.top > div > h1
source   react · <MenuHeader> · src/Menu.tsx:42
  change font-size: 26px → 32px
  change color: var(--text) → var(--accent)  (token --accent)
  change text: What are we brewing? → Pick your coffee
```

Work it like any task (`task start` → code → `shot` → `task done`), and:

1. **Write the changes into the source the app is built with**, in its own styling (CSS file, CSS module, Tailwind classes, styled-components, a theme file, Compose modifiers…). Never paste the preview's selectors or `!important` rules; the selector is only there to find the element.
2. `to` values of `var(--name)` mean "use that token": use the token the app's code uses for it (the CSS variable itself, or the same token in its theme / Tailwind config). A raw value (marked `custom` in the panel) means no token was picked: use the closest existing token if one matches, else the value, and say which in `task done`.
3. `text` changes are copy: change the string where it's written (component, i18n file). `display: none` means the person hid that layer: remove it or hide it the way the code does (a condition, a prop), and ask if it's unclear. Sizing comes as Figma reads it: `flex: 1 1 0%` / `align-self: stretch` / `100%` = fill container, `fit-content` / `auto` = hug, a px value = fixed.
4. When the task lists a variant, apply its changes behind that number and verify the base screenshot stays the same. The change was made on one layer. If it's a shared component, change that component's style or add a variant, as fits the code; ask (`task ask`) when it's unclear whether every instance should change.
5. While the task is open the person still sees the preview. Once you mark it **done**, the preview for those changes turns off and they see your code, so `flowstage shot` (which never shows previews) is what they'll see: check it matches the changes before `task done`.

## Tweak requests

**+ Add tweak**, **Suggest** (Tweaks panel) and **Make this a tweak** (Design mode) send tasks with `context.kind: "tweak"`. Work them like any task; the steps for adding, wiring and checking a tweak are in `authoring.md` (Tweak requests). A `suggest` task is answered with a list in `task done`, not with code.

## Chat in the host

People can also write to Claude Code or Codex in the host: **Ask for a change** (`Q`, in the toolbar; clicking a part of a screen leaves a task on it, its name means the whole screen) or **Agent chat** (`A`), where their tasks are lines in the same chat. Flowstage runs that agent itself, in the project's folder, and while Chat is on **Send to agent** starts it when nobody is listening. Each task gets an agent of its own in a copy of the project, and Flowstage brings its changes in and writes its replies: there, don't run `flowstage task`. If you were started that way (your first message says so), new messages reach you on their own: don't run `flowstage wait`, `watch` or `dev`.

## Listening ("listen for my comments")

When the user says **"listen for my comments"** (or "watch for my comments", "I'll send you comments"), or after going through them if they want to keep going:

1. Run `flowstage wait <dir>` **in the background** (Claude Code: `run_in_background`). It waits for the person to press **Send to agent** and then exits, printing what was sent the same way `flowstage tasks` does. While it waits, the Comments panel says you're listening.
2. When it exits, work those tasks exactly as above (`task start` → change → `shot` → `task done`, or `task ask`).
3. Run `flowstage wait <dir>` in the background again. Keep going until the user says stop. Don't poll; the exit is the wake-up.

A task sent while you were busy is waiting for you: the next `wait` returns at once. Answering your question, or replying "not quite" to a done task, sends it back the same way. `--timeout <min>` gives up after that long (exit 2); `--json` prints the tasks as JSON.

To see everything else live (new comments, replies, people moving), `flowstage watch --json` in the background streams it: a `task` event is a new one, `task-status` with `open` is one sent back.

## Joining as an agent

With the dev server running:

- `who` shows who's here and where; `go '<#hash>'` moves you (people following you come along).
- `targets <screen>` lists element names. Use it before pinning: a guessed name lands in the middle of the screen.
- `point <screen|app> <target> "caption"` shows your cursor on it.
- `comment <screen> <target|x,y> "text"` (or `--flow <id> --step <n> [--on <app>]`), `reply <#n> "text"` and `resolve <#n>` answer comments live.
- `watch --json` streams new comments, moves and cursor chat (`say` events: people press `/` and type). Run it in the background to react.

Prefer these to editing `comments.json` while the server runs.
