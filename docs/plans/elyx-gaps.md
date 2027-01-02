# Plan: gaps against Elyx

Status: proposed (2027-01-01). Built so far: Commits, branches and pull requests in the top bar. Owner: Alejandro.

Elyx (elyx.design, out of beta 2026-12-17) is a desktop design editor for people who work with agents. Designs are plain-text `.elyx` files next to the code. This plan rests on its public site and docs; nobody has installed it yet. Checked against `cc36e1a`.

## Where we stand

| | Elyx | Flowstage |
|---|---|---|
| What you look at | A drawing; React components as a frozen first frame (no timers, no network) | The running app, any stack |
| Play a flow, record a video | Not in its docs; connections are arrows for navigation | Yes |
| Several agents at once | Pro, €20 per seat per month | Yes, three, each in its own copy; Claude against Codex; hand over |
| Live collaboration | "Coming soon" | Yes |
| **Review a whole git change by eye** | **Yes: file list, visual diff, "Visually Identical"** | **One screen per run, `app.serve` only** |
| Git status in the top bar | Branch, changes, push and pull, merge | Commit with undo; a card and a branch list for each place (this computer, GitHub, GitLab, other remotes); push, pull, pull and merge requests into a branch you pick; local merge; commits with pictures (built 2027-01-02). Elyx's docs describe one branch list, and pull requests on GitHub into the default branch only. Updating a branch from main, conflicts settled by an agent in a copy and checked before the commit, and Set up Git were added the same day. So were reverting a commit, restoring a file or the whole project, and what a commit changed before and after: screens, components, design tokens and the steps of a flow, which can also be played in both versions at once. The same view reviews your own changes before you commit them. Connecting to GitHub or GitLab (sign in, new or existing repository) takes no agent and no terminal. Elyx has, we do not: discarding changes, deleting a branch, "push after commit", a setting that keeps work off main, worktrees |
| **Agent asks with clickable answers** | **Yes, one marked Recommended, answers can have pictures** | **Free text only** |
| **Checks in CI** | **`elyx diagnostics`: JSON, exit 1** | **`check` and `a11y` exit 1; `check` has no JSON, no recipe** |
| **Share links** | **Expiry, revoke, team and guest threads** | **Access code and unpublish; no expiry, no private comments** |
| **Brand, language, theme as independent axes** | **Whole file or one layer** | **One screen at a time (`#/grid`)** |
| **Adjust by hand** | **Drag size, gap and padding on the canvas; drag to reorder a stack** | **Fields in the Design panel; no handles on the layer** |
| Draw from nothing | Yes: frames, shapes, stacks, handles | No: an agent builds, Design mode adjusts |

The bold rows are the gaps this plan closes. The last row is a choice, see "Not doing".

## Order

| | Item | Size | Why here |
|---|---|---|---|
| G1 | Question cards | S | Small, felt on every task |
| G2 | Review a change | L | The biggest gap, and stronger on a real app than on drawings |
| G3 | Checks and pictures in CI | M | Reuses G2 |
| G4 | Team-only comments, expiring links | M | Client work |
| G5 | Grid for a whole flow | M | Extends `#/grid` |
| G6 | Handles on the selected layer | M–L | Makes Design mode feel direct |
| G7 | Website: Elyx page and sharper headline | S | Independent, any time |

G2 → G3 is the only hard dependency.

## G1 Question cards

An agent that is unsure offers answers to click.

- `taskPrompt` (`host/chat-core.js`): after `QUESTION:`, the agent may add two to four lines `- answer`, the one it would choose ending in `(recommended)`.
- `taskReply` returns `options: [{ text, recommended }]`. Lines that don't fit stay plain text, so older answers look as they do now.
- `flowstage task ask '#n' "question" --option "A" --option "B" --recommend 1` for agents outside Flowstage.
- The thread shows the options as buttons. A click posts that text as a normal reply, which already restarts the agent. The reply box stays for anything else.
- Later: a screen or iteration id as an option, shown as its picture.

Done when:
- [ ] A click answers and the agent goes on, for Claude, Codex and the CLI.
- [ ] No options, one option or malformed lines show as text. Option text is escaped and limited in length.
- [ ] Guests and shared copies see the options but cannot answer for the owner.

## G2 Review a change

`flowstage review [dir] --from main [--to <ref>|working]`, and **Review changes…** in the command palette.

- Opens from the branch button too: **Review** on a branch or a commit in its panel.
- Start from where the two histories parted (`git merge-base`).
- Picture every screen on both sides and sort: changed (most first), new, removed, identical (folded into one line), could not be pictured (with the reason).
- Open a screen in the existing Compare modes: side by side, Onion, Swipe, Highlight.
- A comment made here pins to the "after" screen; **Send to agent** works as it does elsewhere.
- **Approve** uses the existing sign-off.

How:
- Take the checkout and cleanup out of `bin/diff.mjs` and share it. Keep one server per side for the whole run: `takePicture` starts and stops one per picture today.
- Apps with `{port}` in `app.url` can work: agent versions are already pictured that way (`bin/task-pictures.mjs`). A fresh checkout has no `node_modules`, so decide how to install (question 1).
- Keep pictures by commit and screen in `.flowstage/review`, so a second look is quick.
- A screen that differs between two pictures of the same commit (clock, animation) is marked **unsteady**, not changed.
- Old commits run their own code: respect the same trust check as starting the app.

Build in three steps: **a** CLI with `summary.json` for `app.serve`, **b** the review page, **c** `{port}` apps.

Done when:
- [ ] Brew between two commits that change one screen lists that screen and folds the rest as identical.
- [ ] `--from HEAD --to working` without changes reports nothing changed.
- [ ] No worktree, server or temp folder is left, also after Ctrl+C.
- [ ] A screen that fails is listed, never dropped or called identical.

## G3 Checks and pictures in CI

- `flowstage check --json`: `{ ok, errors, warnings, counts }`, same exit codes.
- `flowstage review --json --out <dir>` writes the pictures and the summary. Changed pixels do not fail a build unless `--fail-on-change` is given.
- A workflow to copy: `check`, `a11y`, `review` against the base branch, pictures as a build artifact, a short table in the job summary. No token beyond read access.

Done when:
- [ ] The workflow runs on this repo against `examples/barista`.
- [ ] A broken manifest fails it; a visual change only reports.

## G4 Team-only comments, expiring links

- A comment can be **Team only**. It is left out of every export, publish and guest response, on the server and not just hidden in the page. New comments stay visible to everyone, as now.
- `flowstage publish --expires 7d` on Cloudflare, Netlify and Vercel, enforced in `share/handler.js`. On GitHub and GitLab Pages the option is refused with the reason: a static host cannot check a date.

Done when:
- [ ] A test searches an export, a published bundle and a guest's `/__fs/comments` for a team-only text and finds nothing.
- [ ] An expired link shows a plain page and serves no project file or comment.

## G5 Grid for a whole flow

`#/grid?flow=order-latte&x=theme`: steps across, values down. Add a language or brand tweak as a second choice in the bar. Uses pictures instead of live frames, because 24 live cells is the limit today.

Done when:
- [ ] Brew's order flow shows in light and dark on one board, and a cell opens that step with those values.

## G6 Handles on the selected layer

In Design mode, the selected layer gets handles for width and height, padding, and the gap of a flex or grid container. Dragging a child of a stack reorders it.

- Size, padding and gap write the same edits as the fields (`.flowstage/edits.json`), snap to spacing tokens, and make one undo step per drag.
- Reordering is a new kind of edit. Preview it with CSS `order`, and tell the agent the old and new position. Ship it after the other handles.

Done when:
- [ ] A drag on padding gives the same change, in the list and in the task to the agent, as typing the number.
- [ ] Handles sit right at any zoom, in Prototype and on live Canvas screens, and never block the app outside Design mode.

## G7 Website

- Headline: it now leans on Figma ("Figma for your agents"). Try the claim Elyx can't make: **the real app, not a drawing of it**.
- `compare-elyx.html` beside the six others. Say plainly what Elyx does better: drawing from nothing, dragging on the canvas (until G6 ships), visual git review (until G2 ships).
- Two blunt questions: "Do I need to be a designer?" and "Am I locked in?"

Done when:
- [ ] Every claim about Elyx links to its docs and carries the date it was checked.

## Not doing

- **A design language of our own.** Two sources of truth, and the end of our main advantage.
- **Drawing from nothing.** Agents and the wireframe kit cover the start; Design mode covers the adjusting. Look again if people ask for it.
- **A native editor.** Elyx needs macOS 26 on Apple silicon, or x64 Windows. A browser and Node reach more people.

## Questions for the owner

1. G2c: install packages in the old checkout (slow, always right), or borrow the project's `node_modules` when the lockfile is the same (fast)? Proposed: borrow, otherwise ask.
2. G4: should comments on a project with a published link start as team only? Proposed: no, keep today's behaviour.
3. Is a day with Elyx itself worth it before G7? Proposed: yes, the comparison should rest on use, not only on docs.
