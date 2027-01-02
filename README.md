# Flowstage

**Prototype · Canvas · Flow for any app that runs in a browser.** With no ties to one stack.

![Flowstage showing the Brew example: floating tabs, States/Flows and Tweaks panels](docs/screenshot.png)

- **Prototype**: the live app in real device frames (phone, tablet, laptop). With several apps, a switch at the top shows them **side by side** or **one at a time**; double-clicking a screen on the canvas opens just that app. Drag a device by its label (or use ‹ ›) to put the apps in any order. The chrome floats over the stage: **States** (Prototype) and **Flows** (Flow) open as a panel on the left, **Tweaks** as a panel on the right; the stage and the project logo recentre between them. Set a `logo` in `flowstage.json` for the header mark; **Record** turns your clicks into a flow.
  Phones and tablets get realistic device frames: iPhone (Dynamic Island or home button), Pixel and Galaxy (punch-hole, gesture or 3-button nav), iPad and Pixel Tablet, each with its own status bar.
- **Canvas**: every state of the app on a pan/zoom board with nearby live screens and cached pictures, with notes under each and arrows from the exact element you tap. Drag cards into place locally to save the arrangement in [`flowstage.board.json`](docs/manifest.md#editable-canvas-layout). Draw sections to group cards, add sticky notes and Markdown text, and paste or drop reference images. Add a [User flows page](docs/manifest.md#user-flows) to see each flow as a section with a screen for every step. Guests and shared copies see the saved layout.
- **Flow**: press play and watch a finger drive the real app step by step, with captions, 0.5–2× speed, jump to any step, and several devices in one flow (customer phone + staff laptop).
- **Comments**: press `C` and click anywhere on a screen to pin a comment, on a canvas screen, a prototype state or a flow step. In the Flows panel, the comment button on a step or a flow leaves a note on that whole step or the whole flow. Threads, replies and Resolve. They're saved in `comments.json` next to the manifest, where an agent can read them (`flowstage comments`).
- **Sign-off**: every screen and flow has a review status (Draft, In review, Approved, Changes requested) with who set it, when and a note; an approval reads **Changed since approved** once its manifest entry changes, a "changes requested" note can go to the agent as a task, and `flowstage status` lists it all.
- **Chat with Claude or Codex**: press `A`, pick an agent and describe the change. Flowstage runs Claude Code or Codex on your computer, in the project's folder, and the app reloads as it saves files. It is told which screen you are looking at. One button in the message box sets the agent, the model and how much it reasons. When an answer changed that screen, the chat shows it before and after. Press the microphone to dictate (Chrome, Edge and Safari; some browsers send the audio to their maker to turn it into text). **Connected** beside an agent means it is installed and signed in; it uses your own plan. It edits files without asking first; commands outside what it is allowed to run are refused. The sidebar says which is which: **Chat** is one conversation about the whole project; a **Task** is one change, with its own agent, its own thread and a status. Chat works only on your own computer, never for guests or on published copies. While Chat is on, **Send to agent** starts the agent too.
- **Several agents at once**: every task gets an agent of its own, up to three at work together, and you can keep asking. They show in a row above the toolbar and as a ring around the screen they are changing: blue while one works, amber when it needs your answer, green when it is ready to review. Two never change the same screen at once; the later one waits and starts on its own. Each works in its own copy of the project (in `~/.flowstage/agents`, removed when you accept or close the task), and Flowstage merges its changes into your files when it finishes. Where a change meets a newer one in the same lines, your version stays and the agent sorts it out. Each agent uses your plan.
- **Both, or the other one**: pick **Both** where you choose the agent, and Claude and Codex each make a version of what you ask, in their own copies. The task shows the two side by side; click a picture to compare them with the screen as it is now, then **Keep** one. Nothing in your project changes before that. Any task can also change hands: **Hand over to Codex** (or Claude) when one got stuck, was stopped, or the result isn't right. It goes on from the files as they are and reads the thread. Pictures need an app Flowstage can start on a free port (`{port}` in `app.url`) or serve itself.
- **Ask for a change**: press `Q` (or the button at the end of the toolbar). The message box takes the toolbar's place: write what should change, or click the part of a screen you mean and write beside it. What you typed comes along, and the agent is told which element, styles and source file you clicked. `Esc` closes it.
- **Change one part**: press `E` (or `A`, which opens the chat too) and point. The smallest thing under the pointer is outlined: a title, a price, an icon, a button. `↑` and `↓` make it larger or smaller. For the whole screen, click its name. Click it, write what should change, `Enter`. It works at any Canvas zoom: a screen that only shows its picture starts its app when you point at it. The arrows beside the message box change the part after you clicked.
- **Ask the agent**: click **Send to agent** on a comment (or **For agent** while you write it), or start it with `@agent`, and it becomes a task: "make this orange", "make this button larger", "change this component". Flowstage records what's under the pin (the element, its styles, and the component and source file where the framework exposes them). With Chat on, it starts right away. To use an agent in your terminal instead, tell it **"listen for my comments"** and each one you send starts it right away (it waits with `flowstage wait`); or leave several and tell it **"go through my comments"**: it works through them one at a time (`flowstage tasks`, `flowstage task start|ask|done`), and you see its cursor on each one. Each task ends with a note on what changed, which you accept with **Looks good** or reply to send back.
- **Design**: press `D` (or **Design** in the header) and select any layer, on a live screen or in the **Layers** panel, to change it in a Figma-style **Design** panel: auto layout (direction, alignment, gap, padding, hug / fill / fixed size, clip), appearance (opacity, corner radius, show / hide), typography (text, font, weight, size, line height, letter spacing, alignment), fill, stroke and effects. Pick from the app's own tokens (its CSS custom properties) or type any value. Design changes are a **preview**: they sit on top of the app in Flowstage, and the code doesn't change. **Send to agent to code** turns them into one task, and your agent writes them into the code in whatever language and framework the app uses, with your tokens. When it's done, the preview turns off so you review the real code.
- **Together**: `flowstage dev my-idea --host` lets people on your network (or through a tunnel) open your workspace with an access code. Everyone sees who's here, each other's cursors on the screens, and comments as they're posted; click someone's avatar to follow them through screens and flow steps.
- **Publish**: press **Share** › **Publish** on Cloudflare, Netlify, Vercel, GitHub Pages or GitLab Pages (or run `flowstage publish --to cloudflare`). It puts the shared copy online and prints a link and an access code. People open the link, type the code (or use the link with the code in it), and comment; their comments save on the host and come back into your `comments.json` (`flowstage comments pull`, or on their own while `flowstage dev` runs). It uses the host's own CLI through `npx` with your login; the first time, the card shows a **Log in** button that opens the host's login page. GitHub and GitLab Pages are static: they can't check a code or save comments, so Flowstage **encrypts the copy with the code** instead (AES-GCM, key from the code; 12 characters, or your own passphrase with `--code "a few words"`; the host holds only scrambled files and an unlock page, and the link with `#code=…` opens it directly). `--open` skips that for a plain open link. Comments come back as files. `flowstage unpublish --to gitlab --yes` takes a link down (GitHub: deletes `gh-pages`; GitLab: replaces the copy with a "no longer published" page); Share › **Unpublish** does the same. GitHub gets the `gh-pages` branch; GitLab gets a `flowstage-pages` branch with a `.gitlab-ci.yml` whose `pages` job publishes it (GitLab runs it on its CI; the link is under Deploy › Pages). On **Cloudflare** the link is also live: people who open it see each other (avatars, cursors, follow, `/` cursor chat) and new comments appear at once, through a small room (a Durable Object) that comes with the publish.
- **Video**: `flowstage video <flow-id>` records a flow as an MP4 (with a chapter per step), WebM or GIF for people who won't open Flowstage: headless Chrome plays it in Present with the captions and the finger, after a short title card, and ffmpeg encodes it. `--all` records every flow. Nothing is uploaded; check the video before you share it, it shows whatever the app showed.
- **Share**: `flowstage export` writes a shared copy as plain files for any static host. People open a link and get Prototype, Canvas, Flow and the comments so far; they comment in their browser and send back a file that you merge in with `flowstage comments import`.
- **Commits, branches and pull requests**: the branch you are on is in the top bar, with the next step beside it. When something changed, press **Commit** or `Cmd/Ctrl+S`: the description is already filled in from the tasks your agents finished. It is optional: left empty, it says which files changed. **Review and commit** (`Cmd/Ctrl+Enter`) shows your changes before and after first, over the whole window, and you commit from there. To skip that, press **Commit to** your branch below it: it asks if you are sure. Then **Commit to** this branch, or **Commit to new branch**, which names the branch from your description. New files that look private (`.env`, keys) are left out unless you tick them. Your project's own commit checks still run. **Undo commit** keeps your changes, and works until you push or restart Flowstage.
  After a commit there is a card for each place: **This computer**, and every repository you are connected to (GitHub, GitLab, another server or a folder), with its name, such as `acme/brew`. Each step says where it goes: **Merge** into a branch on this computer, **Push** to the branch in that repository, **Pull** from it, and **Pull request** (GitHub) or **Merge request** (GitLab) into the branch you pick there. A request pushes first, then opens their page with the form filled in, for you to check and send. **Branches** lists each place's branches the same way. Click one that is only on GitHub or GitLab to get a copy here; **Refresh** looks for new ones.
  **Update from main** brings what is new on `main` into your branch, and can be undone. When two branches changed the same lines, your project stays as it is: **Ask Claude to merge** (or Codex) combines them in a copy, or you pick one side for each file, and you check the result, with the screen before and after, before you commit it.
  **Connect to GitHub** or **GitLab** signs you in in your browser, then makes a new repository (private unless you choose public) or lists the ones you have. Nothing is sent until you press **Push**. It uses GitHub's and GitLab's own free tools, [`gh`](https://cli.github.com) and [`glab`](https://docs.gitlab.com/cli/), which keep the sign-in; Flowstage sees no password and writes no token to a file. **Use an address instead** connects any other server, with the sign-in Git already has. **Connections** lists what is connected, and **Disconnect** removes only the connection.
  A project without Git gets a **Set up Git** button, which also asks for the name and email Git needs.
  **Going back**: click a commit in **Commits** to see it over the whole window, with two sections on one board, **Before** and **After**. **Screens** shows the whole canvas of each version, arranged as it was then; **Flows** shows a whole flow twice, each step above itself; **Components** (from your [gallery](docs/manifest.md#components)) and **Tokens** show the ones that changed. What changed is outlined and the rest is fainter. Choose a change in the list and a note under it says exactly what is different: which words, colors, sizes or corners, from what to what, where, and the token behind it. Move and zoom as on the Canvas, and click a picture to see it before and after at full size, with what changed beside it; the arrow keys go to the next change. **Canvas | Play** at the top switches to a split screen that plays a flow in both versions at once, each really running: **Play both**, step by step or from step to step that differs (`Space`, `←` `→`, `N`), or play one side on its own. Steps and flows that are new, removed or changed are marked, and the side that has no such step waits. The panel on the left lists what the open tab found: click one to go to it, switch between **Before** and **After** there, and in **Play** to play that step. **Go back to this version** makes the whole project as it was then, **Revert this commit** takes out only what that commit did, and **Restore** brings back one file. Each makes a new commit, so nothing is lost and you can undo it; comments always stay. An app that runs at a fixed address (no `{port}` in `app.url`) has no pictures of older versions. Switching branches with uncommitted changes offers to commit them first. It never force-pushes and never deletes a branch. Committing, pulling and merging wait while an agent is working. Only on your own computer, never for guests or on published copies.

The app can be anything that renders in a browser: plain HTML/CSS, React, Vue, Svelte, Next, Expo web, KMP Compose/wasm, Flutter web.
Flowstage loads it in iframes and talks to it through a small bridge script. All of it is described in one file, `flowstage.json`.

```
flowstage init my-idea --stack html     # or react; any other stack gets a manifest only
flowstage init acme-ui --design-system  # a design system: Tokens, Components and Docs pages
flowstage dev my-idea --open            # http://localhost:4400
flowstage check my-idea                 # validate flowstage.json
flowstage shot '#/flow/<id>?step=3'     # headless screenshot + console errors (for agents)
flowstage video order-latte my-idea     # a flow as order-latte.mp4 (needs Chrome and ffmpeg)
flowstage export my-idea --zip          # a shared copy: plain files for any static host
flowstage comments my-idea              # the open comments, for you or an agent
```

Try the example: `node bin/flowstage.mjs dev examples/barista --open` (a coffee app: phone ordering + barista queue on a laptop + iPad kiosk, 13 screens, 4 flows, 7 tweaks).

Or the ride-sharing example, a React + Vite app: `(cd examples/hail && npm install) && node bin/flowstage.mjs dev examples/hail --open` (a rider app and a driver app side by side on two phones, 19 screens, 4 flows, 8 tweaks).

To try version control on an app with a history: `node examples/hail-versions.mjs` unpacks the same ride-sharing app as a git project of its own, beside this folder: 6 commits, a second branch, and a change that waits to be reviewed and committed. It prints how to open it. `--reset` puts it back at its start.

## How it fits together

```
flowstage.json ──► host (localhost:4400) ──iframe──► your app (any stack)
                     Prototype · Canvas · Flow         └─ flowstage-bridge.js
                     Tweaks · Record                      taps, types, drags, commands,
                                                          targets, tweaks, theme, safe areas
```

What the app has to do:

1. **Every state reachable from a URL.** Screens are URLs (`#/cart?cart=latte.L.Oat`), so the canvas can show them frozen and side by side.
2. **Load the bridge** (`/__fs/bridge.js`, or a copy in the project) before the app's own code. Static apps served by Flowstage get it injected.
3. **Name what flows touch**: `data-fs="add"` in the DOM, or `Flowstage.target("add", …)` for canvas renderers.
4. Optional: `Flowstage.onReset` (instant jumps), `Flowstage.command` (steps that happen off-screen, such as "dispatch sends an offer"), `Flowstage.onTweak`.

Without the bridge, the canvas and URL-only flows (`goto`, finger at `{x,y}`) still work.

## Your projects

Every project you run with `flowstage dev` goes on a list (`~/.flowstage/projects.json`) with **a port of its own that it keeps**: Brew is always `:4401`, Hail always `:4402`. Bookmarks, the layout your browser remembers and links you've shared keep working.

```
flowstage home --open                 # all of them in one page, like a file browser (localhost:4400)
flowstage projects                    # the list: port, running or stopped, hosted, tasks waiting (--json for agents)
flowstage scan ~/Projects --add       # find the ones already on disk
flowstage add ./my-app · flowstage remove ./my-app
```

The home page shows each project's status, comments and agent tasks, and how it's shared. Each card shows a picture of one of its screens (the dev server takes it in the background; **Set as cover** on the canvas picks which one). It shows the folders as they are on disk: **New folder** makes a real folder, and **Move to folder…** (or dragging a card onto a folder) moves the project's folder, after you confirm. **Add a location** watches another folder (`~/Code`). From a card's menu you can start or stop a project in the background, host it on your network, or publish it. Each project still runs as its own `flowstage dev` on its own port. Inside a project, click its name in the header to switch to another one (⌘⇧P: all projects).

If something else holds a project's port, home tells you which program, and offers the next free port for this time only. Projects started in a terminal stay yours to stop there.

On macOS, `flowstage desktop --install` creates `~/Applications/Flowstage.app` with the Flowstage icon. Add `--dock` to pin it, or drag the app from Finder to the Dock. Clicking it starts Projects if needed and opens the local dashboard in your default browser. You can also open Projects with `flowstage desktop`.

The launcher uses your global install or local checkout, so rerun the installer if you move it. When installed through `npx`, the launcher keeps its own copy of Flowstage inside the app.

## Share a copy

Click **Share** in the header: **Export**, then **Download zip** (or **Open the copy** to look at it first). The same from a terminal:

```
flowstage export my-idea                     # → my-idea/flowstage-export/  (--out <folder>, --zip for one file to upload)
flowstage serve my-idea/flowstage-export     # look at it locally first
```

The copy is the host, the app's files with the bridge already in them, the manifest and the comments so far. Every path in it is relative, so it works from any folder on any static host (GitHub Pages, Netlify, Vercel, an S3 bucket, an internal static host).

**Send the zip as is.** It downloads as `<Name> prototype.zip` and unzips to a folder of the same name:

```
Brew prototype/
  Open on Mac.command
  Open on Windows.bat
  How to open.txt
  files/              ← the copy (the same as the export folder) and the small servers the launchers use
```

Whoever gets it double-clicks **Open on Mac** or **Open on Windows**. That starts a small server on their machine and opens the prototype in their browser, with nothing to install: it uses Node if there is one, otherwise Perl (built into macOS) or PowerShell (built into Windows). Each project always opens on the same port, so comments saved in the browser are still there next time. Opening `index.html` straight from the folder can't work (browsers don't run modules from `file://`), so that page points back to the launchers. The first time on a Mac, macOS asks the viewer to allow the downloaded launcher (System Settings → Privacy & Security → Open Anyway). The export folder itself stays a plain website for hosting; only the zip has the launchers.

- **The app needs static files.** `app.serve` projects already have them. For an app that runs from a dev server (`app.url`), build it first and point the export at the build: `--app dist` (or `"app": { "build": "dist" }`, or `app.watch`).
- **Canvas pictures**: export bakes one picture per screen and theme when Chromium is available. Screen cards use those pictures on the shared Canvas. `--pictures` keeps the Canvas in picture mode, as does `canvas.render: "image"`. Prototype and Flow stay live.
- **Viewers can play and explore, but not edit.** They use Prototype, Canvas, Flow, themes and tweaks; Record, Save as defaults and Retake are hidden.
- **Comments in a copy** are saved in the viewer's browser. **Download my comments** in the Comments panel saves a file; send it back and run `flowstage comments import <file> --dir my-idea`. Importing the same file twice changes nothing. `--no-comments` leaves your comments out of the copy.

## Pages and iterations

Open **Layers** (L) on the Canvas to add, rename, drag, duplicate, or delete pages. Use the toolbar’s page switcher to move between pages, or link to one with `#/canvas?page=<id>`. The browser remembers the last page.

Use **Duplicate as iteration** on a page or through the command palette for selected screens. Review the resulting screens on the Canvas or in Prototype. Pick **Iteration** in Flow to run all devices with that variant. Use `flowstage video <flow-id> [dir] --iteration 2` to record it. When you choose a final version, **Promote to base…** sends a task to your agent. After reviewing the result, **Clean up variants** points the board back to the base screens and moves dropped pages to Archive. See the [manifest guide](docs/manifest.md#pages-and-iterations).

On a Canvas card or Prototype label, open **Screen actions → Make variations…**. You can also find **Make variations** in the command palette. Give the agent a direction, choose two to four versions, and select what to keep. Flowstage opens an iteration page with the versions side by side and sends one task through `flowstage tasks`. While it is pending, use **Cancel request** on a card or in the page menu to remove the task, page and placeholder screens.
### Compare versions

On an iteration page, select two to four screen cards and click **Compare**. You can also open a screen’s **Compare versions** menu in Canvas or Prototype. Live frames share the first screen’s device and the current theme and Tweaks values. With two screens on a live Flowstage server, use **Onion**, **Swipe**, or **Highlight** to see the percent and regions of changed pixels. **Pick this** opens the iteration’s Mark final confirmation.

```bash
flowstage diff menu my-idea --from HEAD~1 --to HEAD --out ./menu-diff
flowstage diff menu my-idea --from HEAD  # compare against working files
```

The command uses Chrome and supports `app.serve` projects. It uses the baseline screen’s device and effective tweaks and the baseline project’s theme for both captures. The output directory defaults to `./flowstage-diff` and contains `before.png`, `after.png`, `diff.png`, and `summary.json`. The summary includes the percent of changed pixels and the bounding boxes in capture pixels. Changes of up to 16 per channel count as unchanged.

## Design tokens

Add a **Tokens page** from the **+** beside Pages (in Layers): your design tokens laid out like a design-system doc. Colours (ramps and semantic colours with light and dark side by side), typography specimens, spacing and radius drawn to size, shadows and motion. Click a token for its CSS variable, values per mode, alias chain, contrast and the screens that use it (**Find where tokens are used** loads each screen once). Filters show what differs between the token files and the app's CSS, and what is only in one of them. Cmd+K finds tokens by name.

**One category per page.** Colours, Typography, Spacing & sizes, Effects, Motion, Radius, Borders and Icons each get their own page from the left nav; inside one, tokens are grouped by collection and then by name. Search and the filters look across every category. **Icons** shows the project's SVG icons (folders named `icons/`, or `"tokens": { "icons": ["src/assets/icons/**/*.svg"] }`; `false` turns it off), by set, at 16–48 px, plus icon tokens. `#/canvas?page=<tokens page>&section=effect` opens a category directly.

**Brands, themes and collections.** A multi-brand system shows one brand at a time, with a brand switcher; each brand has any number of themes (Light, Dark, High contrast…) side by side. Brands come from a Figma collection named Brand (its modes are the brands), Tokens Studio theme groups (a group named Brand), `[data-brand=…]` blocks in CSS, folders named `brands/<name>/`, or `"tokens": { "brands": { "acme": ["tokens/acme/**"] } }`. Tokens are grouped by collection (primitives first, then semantic, then component) when the files say so: Figma collections, Tokens Studio sets, files named like primitives/core/semantic, or `"collections": { "core": "primitive", "ui": { "kind": "semantic", "files": ["tokens/ui/**"] } }`. Each section opens to its groups, as deep as the names go. **Effects** are drop shadows, inner shadows, layer blur and background blur, each drawn the way it looks; shadows show every layer and can be edited layer by layer.

**Suggest changes to the agent.** **New token**, or select one and **Edit** (name, type, a value per mode with a colour picker, description) or **Suggest removing**. Suggestions show on the page (New, Edited, Renamed, Removed, the old value struck through) without touching your files, and gather in a tray at the bottom: add a note and **Send to agent** for one task that lists every change, the file it lives in and what to update for a rename. Once you accept the agent's work, the suggestions clear and the page shows the files as they are. They are kept in `.flowstage/token-edits.json` until then.

It reads W3C DTCG, Tokens Studio, Style Dictionary, Figma's variables export (`Collection.Mode.tokens.json`), Material Theme Builder (`material-theme.json`) and CSS files (`:root`, Tailwind v4 `@theme`, `.dark` / `[data-theme]` / `prefers-color-scheme`), and the running app's own CSS custom properties: design systems that ship only CSS variables (Polaris, Primer, Radix, Open Props…) show up without any token file.

Point Flowstage at your token files (W3C DTCG, Tokens Studio or Style Dictionary) with `"tokens"` in `flowstage.json`, or keep them in `tokens/`. `flowstage tokens` lists them with their light and dark values; `flowstage tokens --live` checks them against the CSS custom properties the running app actually uses, and lists what is only in code and only in files. `flowstage tokens export --format css` writes them as custom properties.

### Components and Storybook

Choose **Pages + → Components page** in Canvas Layers. Set `components.storybook` in `flowstage.json` to a running URL, a static build such as `storybook-static/`, or `{ "command": "npm run storybook -- --ci --port {port}" }`. Story cards are grouped by component and use Canvas comments and review status. The story actions open Tweaks for URL args, a state grid, or Compare.

To inspect a story in Design, place `flowstage-bridge.js` from Flowstage in a Storybook static directory and add `<script src="./flowstage-bridge.js"></script>` to `.storybook/preview-head.html`. A project can also configure an [app-owned gallery](docs/manifest.md#components).

Each story card's **Used on N screens** chip reads the named components from every screen's live tree (React, Vue or Svelte); clicking it lists those screens and focuses them on the Canvas. A section's toolbar lists its screens' components, Design mode shows the selected element's other uses, and `flowstage components` prints the map from a terminal. Canvas-rendered apps (Flutter, Compose) report that the map is unavailable.

**Developer handoff.** In Design mode, select a layer, hold ⌥/Alt and point at another: red lines show the distances (Figma-style), purple when the distance is a spacing token. **Copy CSS** (beside the layer name) copies the layer's styles with its tokens as `var(--…)` and the resolved value in a comment; sizes the code doesn't set are a comment, not fixed pixels. The Tokens page's **Export** downloads the tokens as W3C design tokens (`.tokens.json`, themes kept) or CSS custom properties, the same as `flowstage tokens export`.

**Accessibility checks.** A screen's actions menu (⋯ on its card, Canvas or Prototype) has **Check accessibility…**: text contrast (WCAG 1.4.3: 4.5:1, large text 3:1), tap targets under 24×24 px (2.5.8; under 44×44 on touch devices is a warning), controls and links without a name, images without `alt`, and fields with only a placeholder. **Show** opens the element in Design mode; **Send fixes to agent** makes one task. `flowstage a11y [dir] [--screen id] [--theme name|all] [--json] [--fix-task]` runs the same checks headless and exits 1 on any failure, so it works in CI. Automated checks catch some problems, not all: still try a keyboard and a screen reader.

### Design systems

`flowstage init acme-ui --design-system` makes a project whose product is the design system, not an app. Its manifest sets `"type": "design-system"`, so `flowstage check` does not ask for an app, screens or flows; tokens, components and present settings are still checked. The starter board has a **Tokens** page, a **Components** page (picked up from `storybook-static/` when it exists) and a **Docs** page.

The **Docs** page renders every Markdown file under `docs/`, one card per document, with a sidebar to jump between them. Add a file and it appears; edits refresh live. The renderer escapes all text, never passes raw HTML through, and only links to `http(s)`, `mailto:`, in-page anchors and project-relative paths, so a design system can be written by anyone and shared safely. See [the manifest guide](docs/manifest.md#docs).

### Figma

Connect a Figma file with `"figma"` in `flowstage.json` ([all fields](docs/manifest.md#figma)). Tokens come from the REST Variables API, from an exported DTCG file at `figma.tokens.file`, or from **Sync from Figma (via agent)**, which asks the agent to write that file through the Figma MCP. The Variables API is Enterprise-only: on a 403 the Tokens page says so and offers the other two routes. The Tokens page marks **drift** between Figma and code per mode, has a **Drift** filter, and **Send drift to agent** sends every difference as one task. Responses are cached under `.flowstage/figma`; **Refresh Figma** re-reads now.

No Figma account handy? Save the design with **File → Save local copy** and choose the `.fig` file under **New project** in Home (or drop it on the page, or run `flowstage figma import Shop.fig`). The whole file becomes an editable project, with its screens, components, variables and styles, without a token or network. See [the details](docs/manifest.md#figma).

`flowstage figma login`, or the token field in Home’s Figma import, saves a personal access token in `~/.flowstage/credentials.json` (mode `0600`); `FIGMA_TOKEN` wins. The token stays on this computer, is used only by the server for HTTPS calls to `api.figma.com`, and is never written to project files, exports, published copies or logs. The server never sends a saved token to the browser.

A story with `parameters.design.url`, a `figma` field, `figma.components`, or a Code Connect link gets **Open in Figma**. With a token, its Figma render appears beside the live story, and **Compare with Figma** diffs the two.


## Present

In Prototype or Flow, press `P` or click the Present button. **Frame** and **No frame** control the device chrome. **Background** offers three solids, four gradients, a custom color, and **Brand** when your project supplies one. Flowstage remembers your choice in this browser. Owners can save the displayed background as the project default. A link with `?present=1&bg=light` or `?present=1&bg=ffde59` opens with that background.

Use `flowstage video order-latte examples/barista --background light` for a recording with a light stage and matching title card. The CLI uses the [project's Present default](docs/manifest.md#present) or Dark when the flag is omitted.

## Record a video

Press **Record video** in Present (top right, with the present controls) or the round button in the Flow player bar, or `Shift+R` in Prototype or Flow. It records in the browser you're using, with nothing to install:

1. The browser asks what to share. Chrome and Edge offer **this tab** first; Firefox and Safari list windows and screens (a hint says **Pick this window**).
2. Flowstage switches to Present, counts 3-2-1 (the count isn't recorded), then plays the flow from step 1 to the end and stops a second later. On Prototype there's no flow to play: it records what you do until you stop.
3. Stop early with `Esc`, `Shift+R`, the **Stop** pill (top right; it shows only while the mouse moves, so a still mouse keeps it out of the video), or the browser's own **Stop sharing**.
4. A sheet shows the video with its length and size: **Download** saves `<project>-<flow>.mp4` (Safari, newer Chrome) or `.webm`, **Discard** throws it away. Nothing is uploaded. The video shows whatever was on screen, so check it before you share it.

While it records, none of Flowstage's own controls are on screen; the app, the finger and the captions are. Recording needs a desktop browser on `localhost` or `https`: guests on a plain-http Wi-Fi link (`dev --host`) and phones don't get the button, and Present says to use the computer's own screen recorder instead (`Cmd+Shift+5` on a Mac, `Win+Alt+R` on Windows).

## Work on it together

```
flowstage dev my-idea --host            # prints http://<your-ip>:4400/?key=<code>; send that link
```

- **Who's here**: avatars in the header. **Cursors**: everyone's pointer with their name, on the same spot of the same screen whatever their window size or zoom. **Follow**: click an avatar and you go where they go: the same tab, screen, canvas view, app state and flow step (one step ahead plays with the finger). Take the mouse or press a key to stop.
- **Cursor chat**: press `/` and type; your words ride on your cursor for everyone, live as you type. `Enter` leaves them up for a few seconds, `Esc` clears them. Agents running `flowstage watch` hear it too.
- **Access code**: a new one each start, in the link (`--key <code>` keeps one; `--no-key` turns it off). The link sets a cookie and drops the code from the address bar. Your own machine never needs it.
- **Guests look and comment.** Record, Save as defaults, Share and Retake stay with you, and the server refuses them from anyone else. Guests name themselves when they join; they can delete only their own comments.
- **Outside your network**: run a tunnel to `http://localhost:4400` (for example `cloudflared tunnel --url http://localhost:4400`) and add `/?key=<code>` to its link. Requests through a tunnel count as guests.
- **Apps on their own dev server** (`app.url` on localhost): guests load the app through Flowstage, on a port of its own (your port + 1000, or `--proxy-port <n>`), behind the same access code. Hot reload (Vite, Next) comes through too, and the app's dev server can stay on localhost. Through a tunnel, see [Open on a phone or tablet](#open-on-a-phone-or-tablet).

People stay connected only while your dev server runs. For a copy that works without your machine, export one (below).

### Open on a phone or tablet

Choose **Share → Open on device** (top right) and scan the QR code with the phone's camera. The phone shows the app alone, full screen, at its real size (no Flowstage chrome, no drawn device frame), and keeps in step with you:

- **This screen drives** (default): the phone shows the screen you pick in Prototype, and the flow step you play in Flow (with the caption at the bottom; no finger).
- **Phone drives**: your window follows the phone as it is tapped, its frame at the phone's size (the sheet lists it: "Sam's iPhone · 393×852").

The phone's tab on the right edge switches between the two, reloads the app or leaves. If the server isn't on the network yet, the sheet puts it there with an access code (anyone on your Wi-Fi who has the code can open it; it stays on until the server stops). The phone needs to be on the same Wi-Fi; otherwise use a tunnel. Camera, location and clipboard need HTTPS (a tunnel or `tailscale serve`). `#/device?screen=<id>` opens a screen directly. "Add to Home Screen" from the device view opens it without the browser bar.

### Agents in the room

An agent (Claude Code, Codex, any agent that runs commands, or a script) joins the same workspace from the terminal on your machine. It shows up as **✦ Claude**, **✦ Codex** (named after the agent it runs in; `--as` or `FLOWSTAGE_AGENT_NAME` to change it) in the avatars, with a purple cursor and pins, and you can follow it like anyone else. The commands find the running dev server themselves (`--port` or `--url` to choose one; `--as <name>` for another name).

```
flowstage who                                   # who is here, where, what their cursor is over
flowstage go '#/flow/order-latte?step=3'        # take everyone following it there
flowstage targets cart                          # the element names on a screen
flowstage point cart place "This one?"          # point at an element with a caption (--clear hides it)
flowstage comment cart place "Say the price"    # a pin on an element (or x,y), on a screen…
flowstage comment --flow order-latte --step 3 --on phone size-L "Lags a frame"   # …or on a flow step
flowstage reply '#2' "Fixed: the button reads the price now"
flowstage resolve '#2'                          # --reopen undoes it
flowstage tasks                                 # comments left "For agent", with the element under each pin
flowstage task start '#3'                       # …then done '#3' "what changed", or ask '#3' "which orange?"
flowstage watch [--json]                        # a live feed of comments, replies, joins and moves
```

Points and pins on an element are found by each browser on its own screen, so they land on the button at any size. An element is a `data-fs` name, a registered target, `text=Place order` or a CSS selector; a pin whose element is gone shows dashed in the middle of its screen. Only this machine can join as an agent; agents stay for 10 minutes after their last command (`watch` keeps one present).

## Comments

Press `C` (or **Comments** in the header) and click anywhere on a screen to leave a comment. A pin goes on that spot of that state:

- **Canvas** and **Prototype**: the pin belongs to the screen, so it shows wherever that screen is on stage. A prototype state that isn't a listed screen keeps its own URL.
- **Flow**: the pin belongs to the flow, after that step, on that device. It shows while the flow rests there.

The panel lists the threads (Open · Resolved · All), the one written in last first, each with its newest reply. Clicking one goes to its screen or step and opens the thread, ready for your reply.

A thread floats beside its pin. **Keep in the sidebar** (in its header) moves it to the panel on the right, where it stays open while you use the app, move the Canvas or change tabs; **Float beside the design** moves it back. What you are typing moves with it, and threads keep opening where you last put one.

A thread reads like a chat: what you wrote on the right, everyone else on the left. In a task you also see where it stands: the agent working, a question that **needs your answer** (your reply sends it back), and, when it says it's done, the screen **before and after**, with **Looks good** to accept it or **Not quite** to say what to change. Click a picture to look closer. (Pictures need Chrome, and are kept in `.flowstage/tasks/`.)

**Comments** are for people. **Send to agent** moves one to **Agent chat**, and its thread goes on there. To ask the agent directly, press **Ask for a change** (`Q`), or open **Agent chat** (`A`) to write beside what was said before. In both you can click the part of a screen you mean. Tasks with an agent, or waiting for you, are listed at the top of the chat, what needs you first; finished ones sit in the chat by when they last changed. In a task's thread you can see what its agent is doing and **Stop** it, or **Try again** when it got stuck. Names come from `git config user.name` locally, or are asked once in a copy.
`comments.json` is plain JSON that people and agents can edit by hand (the host reloads it). `flowstage comments [dir] [--all] [--json]` prints them with their screen, coordinates and device, so you can say "fix the open comments" to an agent; with the dev server running, it can answer with `reply` and `resolve` (above).

## Design mode

Press `D`. **Layers** opens on the left (the selected screen's layer tree, like Figma's: frames, stacks, text, images, buttons, inputs) and **Design** on the right. Select a layer by clicking it on a screen in Prototype, on Canvas (live screens), or in Flow (while it's paused), or by clicking its row in Layers. `Esc` selects the parent, `Enter` the first child, the eye on a row hides or shows it. Wheel over a screen scrolls the app.

- **Zoom**: always on, with or without Design mode. Pinch (or `⌘`-scroll), `+` / `−`, or the zoom control at the bottom left zooms into the stage in Prototype and Flow; drag the empty stage to pan, `0` or **Fit** goes back. On Canvas it uses the canvas zoom. In Design mode a click or double-click on Canvas selects a layer instead of opening the screen in Prototype.
- **Fields** work like Figma's: drag a field's label or icon sideways to scrub the number (`Shift` for ×10), arrow keys nudge, `Alt`-click the label to undo that change.
- **Tokens**: the token button in a field lists the app's CSS custom properties of the right kind (colors for colors, lengths for sizes), the ones that already match first. A value set by a token shows as its name; the link button detaches it to a plain value. Values typed by hand are allowed; the changes list marks them `custom`.
- **Preview, not code**: design changes are kept in `.flowstage/edits.json` and laid over the app by the bridge (a stylesheet, and text swaps). Every screen that shows the changed layer gets them, and a badge on the screen says how many changes there are that aren't in the code. `⌘Z` / `⇧⌘Z` undo and redo. Nothing in your source changes until an agent writes it.
- **Send to agent to code**: one task (a comment) with every change: the layer, its selector, the component and source file where the framework exposes them, and each property's old and new value (`var(--token)` when it's a token). Add a note for the agent if you like. The agent codes it in the app's own stack (`flowstage tasks` shows the changes). When it says it's done, the preview turns off for those changes so you see the real code; **Looks good** clears them, a reply sends them back and turns the preview on again.
- It needs the bridge and a DOM. Apps drawn on a canvas (Compose/wasm, Flutter web) have no layers to select. Picture-mode canvas screens and published copies can't be designed on.

The Canvas shows every screen at any zoom. Up to 12 nearby screens run live at 35% zoom or higher; the other cards show a small cached picture, and a full one when they are drawn large. Use **Design** to wake a selected card at any zoom, or open a screen’s tree in **Layers** to zoom to it and read the app’s layers.

## Keys

`Cmd/Ctrl+K` opens the command palette. Search screens, sections, flows, or actions. Use the arrow keys to choose, Enter to run, and Esc to return to where you were. A query with no matches can open a prefilled agent draft on a live project.

In **Make variations**, `Enter` sends the direction, `Shift+Enter` starts a new line, and `Esc` closes the dialog.

`1` `2` `3` switch tabs · `D` Design · `+` `-` `0` zoom (Prototype and Flow) · `C` Comments · `A` Agent chat · `Q` Ask for a change · `E` Change one part · `T` Tweaks · `Cmd/Ctrl+S` Commit · `/` cursor chat · `R` reload frames · Flow: `Space` play/pause, `←` `→` step, `Home` restart, `S` hides the Flows panel (a player bar takes its place on stage) · `P` Present (Prototype and Flow): full screen, no chrome, `←` `→` walk the screens or steps, `F` full screen again, `Esc` leaves · `Shift+R` record a video (Prototype and Flow; `Esc` or `Shift+R` stops) · Canvas: `F` fit, `+` `-` zoom, `V` select, `H` hand tool, `Space` + drag or middle-button drag to pan, double-click a screen to open it in Prototype.

On an editable Canvas, click or drag a marquee to select and hold `Shift` to extend the selection. Use `Esc` to deselect, the arrow keys to nudge 1 px (`Shift` + arrows for 10 px), and `Delete` / `Backspace` to remove selected board items. `Cmd/Ctrl+Z` undoes the last edit and `Cmd/Ctrl+Shift+Z` redoes it. While Design mode is open, these shortcuts apply to Design mode. In Canvas, `Cmd/Ctrl+Alt+G` wraps the selection in a section. `Enter` selects a section’s members and `Shift+Enter` selects the parent section. Press `N` to start a sticky at the pointer, or use the **Sticky note** and **Board text** tools and click to place one. Double-click or press `Enter` on a sticky or text item to edit. Press `Esc` or click outside to save. `Cmd/Ctrl+V` pastes an image at the pointer. You can also drop image files onto the Canvas. `O` starts a shape (rectangle, ellipse or diamond; pick the kind and colour in its bar, double-click to write in it). `X` starts a connector: drag from one item to another, or to empty space for a free end. Click a connector to switch straight/elbow, solid/dashed and arrow/no head; double-click or `Enter` labels it. Connectors follow their items; deleting an item deletes the connectors attached to it (undo brings both back). **Tidy up** (`Ctrl+Alt+T`, bottom left) spaces things evenly: with a section selected it tidies inside that section and fits the section to its contents (several sections are also stacked), with two or more items selected just those, and with nothing selected the whole page. `F` or `Shift+1` fits the whole board on screen. `Shift+2` zooms to the selection. Dragging snaps to other items' edges and centres, with pink guides; hold `Cmd/Ctrl` to drag freely. `L` opens **Layers** on the left, in Design mode's style: sections with their members, then everything else, front first. Open a screen's arrow to see its own layers (the live app's tree, as deep as you go); click one to open Design on it. Click a row to select and zoom to it (locked items can only be picked here), double-click to rename, use the eye and lock to hide or lock, and drag rows to change what sits in front. Section titles stay the same size on screen at any zoom. Double-click the notes under a screen to edit them (Markdown; `Esc`, `Cmd/Ctrl+Enter` or a click outside saves). They're written to that screen's `notes` in `flowstage.json`, from the machine running Flowstage only; a screen with no notes shows **Double-click to add a note** on hover.

In Compare, use the arrow keys on the focused Onion or Swipe slider. The usual board Undo and Redo shortcuts apply to **Pick this**.

## Deep links

`#/prototype?screen=cart` · `#/prototype?screen=cart&solo=auto` (only that app) · `?solo=all` · `#/canvas?focus=cart` · `#/compare?screens=menu,menu@2` · `#/canvas?z=0.5&x=0&y=0` · `#/flow/order-latte?step=8` · `#/flow/order-latte?play=1&speed=2` · `#/prototype?app=phone&path=%23%2Fcart` (one app at any path) · `#/flow/order-latte?present=1` · `#/prototype/menu?present=1` (open in Present; the browser only goes full screen after a key or click, so it offers `F`) · `#/device` · `#/device?screen=cart` (the app alone, full screen, for a phone: see [Open on a phone or tablet](#open-on-a-phone-or-tablet))

Reference: [docs/manifest.md](docs/manifest.md). Agent skill: [skills/flowstage/SKILL.md](skills/flowstage/SKILL.md).

## Install

Needs Node ≥ 22, nothing else (Google Chrome for `shot`, `targets` and canvas pictures). Flowstage works in any agent that reads skills (the open `SKILL.md` format) and can run shell commands.

**Claude Code, as a plugin**: the skill plus a `flowstage` command on Claude's PATH.

```
/plugin marketplace add AlejandroCaimares/flowstage
/plugin install flowstage@flowstage
```

**Codex, Cursor, OpenCode, Gemini CLI, Copilot, Windsurf (or Claude Code without the plugin)**: put the skill where your agents read skills.

```bash
npx -y flowstage install-skill                 # every agent installed on this machine
npx -y flowstage install-skill --agent codex   # or some: claude, codex, opencode, cursor, gemini, copilot, windsurf, all
npx skills add AlejandroCaimares/flowstage -g -a codex   # or with the open skills installer
```

Codex reads `~/.agents/skills`. A copied skill runs Flowstage through `npx`, or through `flowstage` on your PATH after `npm i -g flowstage`. `install-skill --remove` takes it out again.

On macOS, the terminal installer asks whether to add Flowstage to the Dock. Press Enter to install only the skill. For a scripted install that the user has opted into, use `install-skill --dock`.

**From a clone**: the skill is linked, so `git pull` updates it.

```bash
git clone https://github.com/AlejandroCaimares/flowstage flowstage && cd flowstage
node bin/flowstage.mjs install-skill      # links skills/flowstage into every agent installed here
npm run example                           # or: node bin/flowstage.mjs dev examples/barista --open
```

Open http://localhost:4400. Start your own project with `flowstage init my-app --stack html` (or `react`, or any name for a manifest only), then `flowstage dev my-app`. If you move the folder, run `install-skill` again. `npm link` puts `flowstage` on your PATH.

`npm test` boots the host on the example and checks the manifest, the served modules, the bridge, the logo, `init`/`check` for every stack, `install-skill` for each agent, the skill's format and the plugin manifests, comments, export, hosting and the agent commands. `claude plugin validate .` checks the plugin.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) and [AGENTS.md](AGENTS.md).

## License

MIT. See [LICENSE](LICENSE).
