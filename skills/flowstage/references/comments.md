# Comments, tasks and agents in the room

## Comments

People press `C` and pin comments on screens and flow steps; they land in `comments.json` next to the manifest. When asked to "fix the comments", run `flowstage comments <dir>` (`--json` for anchors), make the changes, then resolve what you fixed by setting `"resolved": true` in `comments.json` (or add a reply saying what changed). Never delete someone else's comment.

**Comments on a step or a whole flow**: in the Flows panel each step and each flow has a comment button (no pin on a screen). Their anchor has `scope: "step"` (with `step`) or `scope: "flow"`, and their `context` holds the step (title, who, caption, actions) or the flow's step list. Most are about the manifest (order, captions, holds, missing steps) rather than the app's code. Agents: `flowstage comment --flow <id> [--step <n>] "text"`.

Comments from published links: run `flowstage comments pull <dir>` first. Comments from shared copies come back as files: `flowstage comments import <file> --dir <dir>`.

## Tasks for the agent ("go through my comments")

"Make this orange", "make this button larger", "change this component": people press **For agent** on a comment, or start it with `@agent` / `@claude`. The comment becomes a task with what was under the pin: the `data-fs` name, tag, text, CSS selector, computed styles, box, the component and source file (React/Vue/Svelte dev builds), the app path and the tweak values.

When the user says **"go through my comments"** (or anything like it: "make the changes I left", "do my comments", "work through the tasks"):

1. `flowstage tasks <dir>` (`--json` for everything) lists the open ones, oldest first, with replies (a reply after your "done" means it came back: read the latest reply first).
2. For each, in order: `flowstage task start #n` (people watching see your cursor on it), find the code from `source.file`, the `data-fs` name or the selector, make the change, then `flowstage shot '<hash from tasks>'` and look at it.
3. `flowstage task done #n "what changed, in one sentence, and where"`. The person accepts it (**Looks good**) or replies to send it back. Never resolve a task yourself.
4. "This" is the element in `context`; scope the change to it (a class or `data-fs` rule), not the whole design system, unless they say "all buttons". Theme colors go through the app's tokens where it has them.
5. Unclear or a big call (which orange? every button or this one?): `flowstage task ask #n "question"` and move to the next one; don't guess on design decisions.

To pick them up live instead, keep `flowstage watch --json` running in the background: a `task` event is a new one, `task-status` with `open` is one sent back.

## Joining as an agent

With the dev server running:

- `who` shows who's here and where; `go '<#hash>'` moves you (people following you come along).
- `targets <screen>` lists element names. Use it before pinning: a guessed name lands in the middle of the screen.
- `point <screen|app> <target> "caption"` shows your cursor on it.
- `comment <screen> <target|x,y> "text"` (or `--flow <id> --step <n> [--on <app>]`), `reply <#n> "text"` and `resolve <#n>` answer comments live.
- `watch --json` streams new comments, moves and cursor chat (`say` events: people press `/` and type). Run it in the background to react.

Prefer these to editing `comments.json` while the server runs.
