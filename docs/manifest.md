# flowstage.json reference

One file describes everything Flowstage shows. The app itself can be any stack that renders in a browser.
Edits reload the host live; `flowstage check` validates the file.

```jsonc
{
  "type": "design-system", // optional: a design system instead of an app
  "name": "Brew",
  "logo": "logo.svg",    // optional mark in the header + tab icon
  "cover": "menu",       // optional: the screen pictured on its card in the projects home
  "app": { … },          // where the app runs
  "defaults": { … },     // starting device and theme
  "themes": ["light", "dark"],
  "devices": { … },      // optional custom devices
  "prototype": { … },    // optional: several devices side by side
  "tweaks": [ … ],       // live controls (Tweaks panel)
  "screens": [ … ],      // states of the app, each one a URL
  "canvas": { … },       // how screens are laid out on the board
  "components": { … },   // Storybook or an app-owned component gallery
  "present": { … },      // optional default stage background
  "flowDefaults": { "hold": 1800 },
  "flows": [ … ],        // playable stories: steps a finger performs
  "grids": [ … ]         // optional: saved state grids (one screen across tweak values)
}
```

## type

Optional. Omit it for an app project. Set `"type": "design-system"` for a design system: a project that documents tokens, components and usage rather than an app with screens. There is no app to run and no screens or flows to review, so `flowstage check` does not require `app`, `screens`, `flows`, variants, canvas sections or a cover. Tokens, components, grids and present settings are still checked. `flowstage init <dir> --design-system` writes this manifest with a starter Tokens, Components and Docs board.

**Existing design system.** In Projects, choose **New project → Import a design system**. Review the root folder before creating the board. Flowstage uses the same token discovery as the Tokens page, Markdown under `docs/`, and the index in `storybook-static/`. It creates `flowstage.json` and `flowstage.board.json` in place without starter content. Finding a Storybook index does not guarantee its previews load. For a remote Storybook, set `components.storybook` after import. For a folder that already has a manifest, choose **Open a folder** and add any missing pages in **Layers → Pages → +**. To copy a shared system into a different app, use the [library](#library) instead.

**Page layout.** Tokens, Docs and Components share a Board or List preference in the browser. Use the labeled buttons or focus one and press the left or right arrow. Board is the default. An explicit `pageBoard` toggle set to false limits these pages to List. The separate `tokenRows` tweak still selects the token table or outlined rows. Document expansion, the board camera and temporary story args live in the current tab. Reloading restores the layout preference and saved frame positions.

## logo

Optional. The mark shown beside the project name in the header (and as the tab icon). One of:
an image file next to `flowstage.json` (`"logo.svg"`, png, jpg, webp), an `http(s)` or `data:` URL, inline SVG (`"<svg …>…</svg>"`), or a short emoji or letters (`"☕"`). Square marks read best; it renders about 20px tall. Without it Flowstage shows its two-screen mark. An agent can draw the SVG and save it next to the manifest.

## cover

Optional. The id of the screen shown as the project's picture on its card in the projects home (`flowstage home`). Without it, the first screen of the canvas. The dev server takes the picture in the background (it needs Chrome, like canvas pictures) a moment after it starts and again after changes, into `.flowstage/cover.png`. On the canvas, **Set as cover** on a screen's title writes this field.

## app

Imported apps can use `app.argv` to start a dev server directly. Give the executable first, then each argument as a separate string, such as `["npm", "run", "dev", "--", "--port", "{port}"]`. Use either `argv` or `command`. Flowstage substitutes `{port}` in each argument.

| key | meaning |
|---|---|
| `serve` | A folder Flowstage serves at `/app/` (static HTML/CSS/JS, or a build output such as `dist/`). The bridge is injected into every HTML page, and the app is same-origin with the host. |
| `url` | A dev server that is already running, or that `command` starts: `"http://localhost:{port}"`. |
| `command` | Starts the app's dev server: `"npx vite --port {port} --strictPort"`, `"./gradlew :app:wasmJsBrowserDevelopmentRun"`, `"flutter run -d web-server --web-port {port}"`. |
| `cwd` | Where `command` runs, relative to the manifest. |
| `port` | First port to try for `{port}` (default 5180). `{port}` is replaced with a free port in `url` and `command`. |
| `start` | The path the prototype opens: `"#/home"`, `"/"`, `"?screen=menu"`. |
| `readyTimeout` | ms to wait for the bridge after the page loads (default 1800). Raise it for slow wasm apps. |
| `waitForPaint` | `true`: canvas pictures wait for the app to call `Flowstage.painted()` (canvas renderers whose first frame comes late). |
| `watch` | With `url`: a build output folder to watch (`"../dist"`). A change reloads the frames and retakes canvas pictures, as edits under `serve` do. |
| `build` | With `url`: the static build `flowstage export` copies into a shared copy (`"dist"`). Defaults to `watch`; `--app <folder>` overrides both. |
| `entry` | With `serve`: the page paths are resolved against, inside the folder (`"sandbox.html"`). Default: the folder's `index.html`. An export sets it from `url`'s path. |

Use `serve` or `url`, not both.

## Paths

Every `path` (screens, surfaces, `goto`) is resolved against the app:

- `#/cart?x=1` sets the hash (hash-routed apps)
- `?screen=cart` sets the query
- `/settings` is a path from the app's root
- `http://…` is used as it is

Placeholders are filled before loading: `{theme}`, `{device}`, `{kind}` (phone/tablet/desktop), `{variant}` (the iteration number, or empty on a base screen unless a tweak supplies it), and any tweak key (`{items}`).
A path that uses a placeholder is reloaded when that value changes; otherwise changes go through the bridge with no reload.

## devices

Presets:

| kind | ids |
|---|---|
| phone | `iphone-16`, `iphone-16-pro`, `iphone-16-pro-max`, `iphone-se` (home button), `pixel-9`, `galaxy-s24` (3-button nav) |
| tablet | `ipad-11`, `ipad-11-land`, `ipad-mini`, `pixel-tablet` |
| desktop | `laptop` (1280×800), `desktop` (1440×900), `desktop-wide` (1920×1080) |

Phone and tablet frames have a metal rim, a black bezel, side buttons, and the OS's own status bar (iOS: time and icons either side of the Dynamic Island; iPadOS: time + date; Android: time left, icons right), its cutout (island or punch-hole) and its navigation (home indicator, gesture pill or 3 buttons). Over a phone or tablet the pointer is a fingertip.

Custom:

```json
"devices": {
  "kiosk": { "label": "Kiosk", "w": 1080, "h": 1920, "kind": "tablet", "radius": 24, "safeTop": 0, "safeBottom": 0 },
  "watch": { "extends": "iphone-se", "w": 198, "h": 242, "radius": 40, "label": "Watch" }
}
```

`kind` picks the frame (phone and tablet get a body; desktop gets a browser window) and finger vs. cursor.
A custom device can also set `os` (`ios`, `ipados`, `android`), `cutout` (`island`, `punch`, `none`), `nav` (`indicator`, `gesture`, `buttons`, `home-button`), `bezel`, `finish` (`titanium`, `black`, `silver`, `pixel`, `galaxy`) and `buttons`; `extends` copies them from a preset.
**Clip content.** A frame from Figma can have layers that reach past its edge, like a phone's body around its screen. An imported device keeps how far they reach in `bleed` (px: left, top, right, bottom). `"clip": false` on the screen shows them, on every view and in its pictures; without it they are cut at the edge. The frame keeps its size and place either way. An import follows Figma's own **Clip content** setting. To change it, use the screen's **…** menu, a right-click on Canvas, or the Design panel with the whole screen selected. Screens with nothing past their edge don't offer it. Projects imported before this need a new import.

The frame draws the status bar, cutout and navigation. The app should pad for them with
`var(--fs-safe-top)` and `var(--fs-safe-bottom)`, which the bridge sets. The status bar's ink follows the theme; a screen with a dark header calls `Flowstage.statusBar('light')` (`'dark'`, or `null` to follow the theme again).

An on-screen keyboard (iOS or Gboard style) is off by default. Turn it on with `"defaults": { "keyboard": true }`, or `"keyboard": true` on one device.

## prototype

```json
"prototype": { "surfaces": [
  { "id": "phone", "label": "Customer app", "path": "#/menu" },
  { "id": "bar", "label": "Bar", "device": "laptop", "path": "#/queue" }
] }
```

Omit it for one device that follows the device picker. A surface without `device` follows the picker.
With several surfaces, the Prototype tab shows **All | <app> | …** pills: click an app to show only it, **+** adds another app side by side, **×** takes one away (remembered; `?apps=phone,bar`, `?solo=auto`).
Each app has its own device picker above its frame (Prototype only; Canvas and Flow use the devices written here). It lists the sizes that fit the app: `"fits": ["phone", "tablet"]`, or `"responsive": true` for a website whose breakpoints you want to check (every size). Without either, a phone or tablet app lists phones and tablets, and a desktop app lists web sizes. "Show every size…" in the picker allows a one-off check. For a single-app project, put `"responsive": true` on `prototype`. Opening a screen from the canvas shows only its own surface. Declare one surface per product experience (phone app, web dashboard, kiosk, admin). A screen on a device that no surface covers gets a surface of its own automatically (labelled with the device name), so every experience can be picked from the switch. The **States** button left of the tabs (or `S`) opens and closes the list of states as a floating left panel; **Tweaks** (or `T`) opens the right one.

**Order**: drag a device by the grip on its label, or use the ‹ › arrows that show when you hover it, to put the apps in the order you want. The Prototype order is shared by the app switch; each flow remembers its own order. Both are saved in the browser, not in the manifest.

## tweaks

Live controls in the Tweaks panel (T). Values reach the app as `Flowstage.tweaks`, `onTweak` callbacks,
`[data-fs-*]` attributes, or URL placeholders. **Save as defaults** writes the current values back here.

| type | fields |
|---|---|
| `toggle` | `default: true/false` |
| `segmented` | `options: ["a","b"]` or `[{ "value": "a", "label": "A" }]`, at most about 4 short options |
| `select` | `options`, for longer lists |
| `range` | `min`, `max`, `step` |
| `number`, `text`, `color` | `default` |
| `button` | `cmd`, `args`, `on` (the surface id it runs in; default: the first frame that registered `cmd`), `everywhere: true` |

All of them take `key`, `label`, `group` (a section heading), `help` and `reload: true` (reload instead of sending the change through the bridge).

**Asking the agent for one**: on your own dev server the Tweaks panel has **+ Add tweak** (what it should control, an optional type and group) and **Suggest** (the agent replies with a list of states worth a tweak); Design mode has **Make this a tweak** on a selected layer (its text, color, or show / hide). Each is a task for the agent, like **Send to agent** (`flowstage tasks`, `flowstage wait`), and shows in the panel greyed, "Waiting for agent", until a tweak with the suggested key is in this file or the task is closed. The panel has the button even when `tweaks` is empty.

## screens

```json
{ "id": "cart", "title": "Your order", "path": "#/cart?cart=latte.L.Oat",
  "device": "iphone-16", "number": "4", "tag": "Edge case", "tagTone": "warn",
  "tweaks": { "soldOut": true },
  "notes": "One field. **Bold**, `code` and line breaks work.",
  "links": [{ "to": "status", "target": "place", "label": "Place order", "style": "dashed" }] }
```

- A screen is one **state** the URL can open with nothing else to do. Seed state from the URL (`?cart=…`), never from clicks.
- `device` defaults to the device picker. `tweaks` override the global tweaks for this screen only.
- `tagTone`: `ok`, `warn`, `danger`, `info`.
- `links` draw canvas arrows. `target` is where the arrow starts: a bridge target (see below) or `{ "x": 120, "y": 300 }` in device px (`at` also takes `{x,y}`).
  With no target the arrow leaves from the screen's edge. `style`: `dashed` (something else causes it) or `muted`.

### Variant screens

A variant is a screen entry with `variantOf` pointing to a base screen and a numeric `variant` of at least 2. Its ID is `<base id>@<variant>`. Each screen ID must be unique. Variants always point directly to a base screen.

```json
{ "id": "menu@2", "variantOf": "menu", "variant": 2, "title": "Menu · v2", "path": "#/menu" }
```

Start with the same path, device, and tweaks as the base. The bridge exposes `Flowstage.variant` before the app starts, with `null` for base screens. It also sets `data-fs-variant` on `<html>` when a variant is active. `Flowstage.onVariant(fn)` calls `fn(numberOrNull)` on changes and returns an unsubscribe function. Use `{variant}` in a path if the app reads the version from the URL.

Variant IDs work in Prototype, Canvas, Grid, and screen reviews. In Flow, choose **Iteration** or open `#/flow/<flow-id>?iteration=2` to run every device in that flow with variant 2. Record it with `flowstage video <flow-id> [dir] --iteration 2`.

Open `#/compare?screens=menu,menu@2` with two to four screen IDs. The first is the Before screen for a two-screen diff and supplies the shared device. The active theme and Tweaks values apply to every screen. An optional `page` names the source Canvas page and disambiguates **Pick this** when a variant appears on several iteration pages. **Pick this** uses the existing iteration status fields in `flowstage.board.json`.

`flowstage diff <screen> [dir] --from <ref> [--to <ref>|working] [--out dir]` uses the baseline manifest’s device, theme, and effective tweak values for both captures. Its `summary.json` records the capture settings, resolved commits (or `working`), dimensions, channel tolerance, changed and total pixel counts, percentage, and bounding boxes. Each box uses `x`, `y`, `width`, and `height` in capture pixels, with the origin at the top left.


## canvas

```json
"canvas": { "sections": [{ "title": "Order a drink", "note": "Customer app", "screens": ["menu", "item", "cart"] }],
            "gap": 120, "frozen": true }
```

Each section starts as a row. Screens not listed go into a last "Other" row. On the first layout edit, Flowstage saves the current arrangement to `flowstage.board.json` next to the manifest. See [Editable Canvas layout](#editable-canvas-layout). `frozen` (default true) turns off CSS transitions and animations in canvas frames.

At 35% zoom or higher, Canvas loads screens within the viewport plus half a viewport of margin on each side, up to 12. Cards nearest the viewport centre get priority. Away from that area or at smaller zooms, cards show a cached picture. Every card on the page gets a small one, on-screen cards first; a card drawn larger than its small picture gets a full one. After an edit, the old picture stays until the new one is ready. Without Chrome there are no pictures, so up to 12 cards run live at any zoom. Live screens start once panning or zooming stops. When a card goes live, its picture fades out once the app is ready. With reduced motion, the swap is immediate. Design mode can keep a selected card live at any zoom, within the same cap.

Cards that are off screen or too small to read are drawn together on one GPU canvas (WebGL 2), so panning and zooming stay smooth with thousands of screens. They still take clicks, drags and comment pins, and become ordinary cards when you zoom in. While you zoom out, live screens show their picture until you stop, except one you are designing. A browser without WebGL 2 shows ordinary cards throughout.

Flowstage takes pictures in a headless Chromium browser and stores them in `.flowstage/shots/`. The current page fills its picture cache in the background, starting with the cards nearest the viewport. Set `CHROME_PATH` to choose a browser. App changes under `app.serve` or `app.watch` invalidate the cache. `settle` (ms, default 800) gives late fonts and other content time to load before capture. `concurrency` (default 3) limits parallel captures. For canvas renderers, set `app.waitForPaint` and call `Flowstage.painted()` when the first content is drawn. Add `.flowstage/` to `.gitignore`.

Set `"render": "image"` to start every card in picture mode, including at high zoom. **Retake pictures** clears the cache for that project. In either mode, double-click a card to open it live in Prototype. Shared copies prefer pictures baked at export time using default tweaks, one per screen and theme, with live fallback for missing pictures on a standard Canvas.

`"render": "app"` with `"path": "#…"` hands the whole Canvas tab to the app: one live frame at the size of the stage, loading `path` (resolved like a screen's path). Use it when the app already draws its own board of every screen in one instance (a Compose/Flutter canvas): live, smooth, one app running. The app owns pan, zoom and layout; Flowstage keeps the header, Tweaks, theme and an **Arrows · Notes** toolbar, which reach the app as the tweaks `canvasArrows` / `canvasNotes` (true/false). The **F** key sends the command `boardFit`. To open a screen in Prototype on double-click, the app calls `Flowstage.emit('open', { screen: '<screen id>' })` (add `version: n` to try the id `v<n>-<screen>` first). `sections`, `notes` and `links` in the manifest are not drawn in this mode, but Prototype and Flow still use them.

### Editable Canvas layout

On the local Canvas, use the cursor tool to click a card, Shift-click another card, or drag from empty space to select several items. Drag the selection or nudge it with the arrow keys (hold Shift for 10 px). Use the hand tool (H), Space-drag, middle-button drag, or the trackpad to pan. Escape clears the selection. Delete or Backspace removes selected sections, stickies, text and images. Screens are defined in the manifest. Cmd/Ctrl+Z and Cmd/Ctrl+Shift+Z undo and redo up to 100 board edits in the current browser session. Design mode uses the same keys for its own undo history while it is open.

Before the first layout edit, the Canvas uses the manifest rows and there is no board file. The first edit adopts the current card positions and converts each explicit manifest row, including **Other**, into a section. Screens added to the manifest later appear under **Unplaced** to the right of the arrangement on the first page if they have no placement on any page. Moving an unplaced screen adds it to the file. Removed screens are skipped, flagged by `flowstage check`, and cleaned up on the next save. Notes, comment pins, review pills and manifest arrows travel with the cards.

Commit `flowstage.board.json` next to `flowstage.json`. It is plain JSON and can be edited directly. Save your changes while Flowstage is running to refresh open canvases in place. The browser saves completed edits after 400 ms of inactivity. If a disk change conflicts with a pending edit, Flowstage reloads the disk version and shows a message. Guests and shared copies can view the arranged Canvas. Export and publish include the file and the project's `flowstage-assets/` directory. With `canvas.render: "app"`, the app controls the board and ignores this layout.

```json
{
  "version": 1,
  "pages": [
    {
      "id": "main",
      "name": "Board",
      "kind": "board",
      "items": [
        {"id":"s-menu","type":"screen","x":0,"y":0,"screen":"menu","parent":"sec-1"},
        {"id":"sec-1","type":"section","x":-40,"y":-80,"w":1400,"h":980,"title":"Order a drink"},
        {"id":"st-1","type":"sticky","x":1500,"y":0,"w":240,"h":240,"text":"Check copy","color":"yellow"},
        {"id":"txt-1","type":"text","x":1500,"y":280,"w":320,"text":"**References**","size":"l"},
        {"id":"img-1","type":"image","x":1500,"y":360,"w":640,"h":360,"src":"flowstage-assets/0123456789abcdef.png","alt":"Order screen"},
        {"id":"shp-1","type":"shape","x":1500,"y":800,"w":200,"h":120,"shape":"diamond","fill":"blue","stroke":"blue","text":"Paid?"},
        {"id":"con-1","type":"connector","from":{"item":"s-menu"},"to":{"item":"shp-1","side":"left"},"line":"elbow","style":"dashed","head":"arrow","label":"checkout"}
      ]
    }
  ]
}
```

Use `"kind": "tokens"` for a Tokens page, `"kind": "components"` for a [Components page](#components) or `"kind": "docs"` for a [Docs page](#docs). Page IDs are unique, and item IDs are unique across all pages. Older pages without `kind` are treated as board pages. Each screen placement has its own item ID, so the same screen can appear on multiple pages. Item coordinates are integer board pixels at 100% zoom and can be negative. Screen items take their size from their device. Sections, stickies and images have positive integer dimensions. Sections can have a `title` and a Markdown `note`. All items support optional `z`, `locked`, `hidden` and `name`. Screens, stickies, text and images can set `parent` to a section ID on the same page. Sections sit beneath their contents, with larger sections behind smaller ones. Equal-area sections follow `z` and then file order. Flowstage keeps item order, appends new items and writes one item per line to make moves easy to review in Git.

#### Pages and iterations

Pages are at the top of **Layers** (L). Use **+** to add a page, double-click to rename it, or drag to change the order. The page’s menu also offers rename, move, duplicate, and delete. Each edit takes one board undo. Use the compact switcher in the Canvas toolbar or search for **Go to page** in the command palette. `#/canvas?page=<id>` opens a specific page. The browser remembers the last page. Guests can switch pages.

**Duplicate as iteration** in the page menu copies its layout with new variant screens. The command palette action copies only the selected screens when there is a selection, with the sections they are in and whatever else sits inside those sections. Other sections and loose items stay behind. Connectors come along when all their ends do. Flowstage assigns the next available variant number for each base screen. A page’s `iteration` records its source page ID in `of`, its own number in `n`, and its `status` as `exploring`, `final`, or `dropped`.

**Make variations** creates two to four entries for the same base screen and places them in a section named for the brief. A page created this way has an optional `iteration.request` field containing the comment ID in `comments.json`. That task has `context.kind: "variations"` and records the page, base screen and path, brief, keep options, generated IDs and numbers, and available source hints. Cancelling a pending request removes the entries, page and task.


**Mark final** drops the other open iterations from the same source. **Promote to base…** sends one task asking the agent to make the chosen versions the defaults. Open **View promotion task** and accept the agent’s result with **Looks good**. Then **Clean up variants** removes the retired screen entries, points their placements back to the base screens, and puts dropped pages under **Archive**. Their layouts stay on the board. The final page records `iteration.promoted: true`, and pages under Archive have `archived: true`.

A Code page uses `kind: "code"`. Add it from Pages + in the local workspace. File and line links use `#/canvas?page=<page>&file=<path>&line=<number>`. For a layer with an explicit source location, set `data-fs-src="src/Button.tsx:24"` in the app. Code pages and source viewer data are omitted from shared copies.

#### User flows

A `flow` item shows one of the project's [flows](#flows) on the board: a section with a screen for every step, left to right, each with its number, title, `who` and `say`. Choose **User flows page** in the Pages **+** menu for a page with every flow, or right-click a board and choose **Add user flows** for the ones it doesn't have yet.

```json
{"id":"flow-ride","type":"flow","x":40,"y":40,"flow":"ride"}
```

The board stores only the flow's ID and position; its size and steps come from `flowstage.json`, so editing a flow updates the board. Each picture shows the app *after* that step, on the device the step is `on`. If the first step already does something, a **Start** screen (step 0) comes before it. A solid arrow starts where the finger touched the screen; a dashed arrow means the story moves to another device. **View in Flow**, beside the flow's title and on the step under the pointer, opens it there; double-clicking a step does the same. In Flow, **View on canvas** goes the other way, to the step on stage. If no page shows the flow yet, it is added to the page that has the others, or to a new User flows page. Link to a flow or a step with `#/canvas?flow=ride&step=3`.

The pictures come from headless Chrome, which plays the flow once with the current theme and tweaks. They are retaken when the app changes. If a step can't be played, it and the steps after it say why. Exported copies include the pictures of flows that are on a board.

#### Sections

Choose **Draw section** in the bottom toolbar and drag on the Canvas. Select board items and use **Section from selection** in the **Sections** menu or press Cmd/Ctrl+Alt+G to wrap them with 40 px of padding. Select a section, then use its eight handles, color swatches, or **Fit to contents**. Double-click its label to rename it. Press Enter on a selected section to select its members, or Shift+Enter on a member to select its section.

Dropping an item assigns it to the topmost section containing its center. For screen cards, membership uses the device frame and fitting includes the notes. Moving a section carries its members. Resizing and fitting keep their positions and membership. Deleting the section clears membership and leaves the items in place. Sections do not nest. Section colors are theme-aware named tokens: `gray`, `red`, `orange`, `yellow`, `green`, `blue`, `purple`, and `pink`. The default is `gray`.

Pick a section in the **Sections** menu to zoom to it, or link directly with `#/canvas?section=sec-1`.

#### Shapes and connectors

A `shape` has `shape` (`rect`, `ellipse` or `diamond`), a size, an optional Markdown `text`, and `fill` and `stroke` from the section colours or `none`. A `connector` has no box of its own: `from` and `to` are each `{ "item": "<id>" }` (optionally with `"side": "top" | "right" | "bottom" | "left"`; without it, the side facing the other end) or a free point `{ "x": 0, "y": 0 }`. Optional `line` (`elbow`, the default, or `straight`; elbows bend at most twice), `style` (`solid` or `dashed`), `head` (`arrow` or `none`) and `label`. Connectors don't belong to sections. They follow their items; deleting an item deletes its connectors, and so does removing a screen from the manifest. They are drawn in ink, apart from the blue arrows of the manifest's `links`.

#### Stickies, text and images

- **Sticky notes** use `w`, `h`, Markdown `text`, a named `color` from the section palette, and an optional `author`. They start at 240 × 240 in yellow. Drag a handle to scale a selected note and pick its color in the floating toolbar.
- **Text** uses a positive integer `w`, Markdown `text`, a `size` of `s`, `m`, `l` or `xl`, and optional `color` from the same palette. Text starts at size `m`. Drag a side handle to change the width. Height comes from the contents.
- **Images** use `w`, `h`, `alt` text and a `src` of the form `flowstage-assets/<16 lowercase SHA-256 hex characters>.<ext>`. Paste a clipboard image or drop a file onto the Canvas. The long side starts at 800 board pixels or less. The local server accepts PNG, JPEG, GIF, WebP and SVG up to 10 MB, using the file contents to identify its type. Identical bytes share one file. Commit the asset directory with the board. `flowstage check` reports missing and unused assets. Files stay on disk when their last board item is removed.

Choose **Sticky note** or **Board text** in the bottom toolbar and click the Canvas to place it, or press **N** for a sticky at the pointer. Double-click a note or text item or press **Enter** with it selected to edit. **Esc** or a click outside saves the text. Saving a blank edit removes the item. Bold, inline code and line breaks render in notes and text. HTML displays as literal text.

When hosting an export on your own server, serve `flowstage-assets/` with the image MIME types and `X-Content-Type-Options: nosniff`. Serve its SVG files with `Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'`. Flowstage’s dev server, export preview, zip launchers and `flowstage serve` set these headers.

## present

Optional. Set `"present": { "background": "mist" }` to choose the project's Present background. The presets are `dark` (default), `light`, `gray`, `dawn`, `mist`, `dusk`, and `lagoon`. Use `#rgb` or `#rrggbb` for a solid custom color. Shared copies include this default.

The **Background** picker remembers the browser's choice. **Brand** uses the project background when set, or the current value of the `brand` tweak when its type is `color`. An owner can use **Save as project default** to write the currently displayed preset or color to the manifest. A link like `#/flow/order-latte?present=1&bg=light` or `#/flow/order-latte?present=1&bg=ffde59` overrides the browser preference for that visit. `flowstage video --background` accepts the same presets and hex colors. Without the flag, the CLI uses the project default or Dark.

## tokens

Optional. Where the project's design tokens are, for `flowstage tokens` (and the Tokens page, Phase C):

```json
"tokens": { "files": ["tokens/**/*.json"], "format": "auto", "modes": { "dark": "tokens/brew.dark.tokens.json" }, "cssPrefix": "" }
```

- **files**: paths or globs, relative to the manifest. JSON token files and CSS files (custom properties on `:root`, Tailwind v4 `@theme`, theme selectors and `prefers-color-scheme`) both work. Figma's variables export (`<Collection>.<Mode>.tokens.json`) gives one mode per file; Material Theme Builder's `material-theme.json` gives a mode per scheme. Without `tokens`, Flowstage looks in `tokens/`, `design-tokens/`, `properties/` and at any `*.tokens.json`, and finds Tokens Studio folders (with `$metadata.json` or `$themes.json`) wherever they are.
- **format**: `auto` (default), `dtcg` (W3C Design Tokens: `$value`, `$type`, group `$type` inherited, `{a.b}` aliases), `tokens-studio` (`value`/`type`, sets and `$themes`, simple math like `{space.sm} * 2`) or `style-dictionary` (`value`, `{a.b}` references; types inferred from paths and values). All three read into one model.
- **modes**: a theme name → the file with that theme's values. Without it, a file named `…dark…` or `…light…` is that mode, and with only a dark file the base is light. Tokens Studio `$themes` are modes.
- **cssPrefix**: when the app's custom properties carry a prefix (`--ds-color-bg` for `color.bg`).
- **lint.ignore**: paths or globs relative to the manifest, such as `["src/vendor/**"]`.

`flowstage tokens --live` reads the app's CSS custom properties in each theme and matches them: by name (`color.bg` → `--color-bg`, or `--bg` when that's unique), then colours by value. `flowstage tokens export --format dtcg|css` writes one DTCG file (modes kept in `$extensions`) or CSS custom properties. `flowstage check` reports alias cycles and unknown references as errors.

`flowstage tokens lint [dir] [--json] [--fix-task]` reports hard-coded colours, spacing, radii, font sizes and shadows that match a token. It scans CSS, SCSS, static styles in JavaScript or TypeScript, and Vue and Svelte style blocks. It skips token source files, CSS custom property declarations, comments, and lines with a `flowstage-lint-ignore` comment. It uses the first brand's values across all token themes and reports the brand. Pixel and rem lengths are compared using 16px per rem. Numeric lengths in JS style objects are treated as pixels. A finding is exact, near (up to 2 RGB levels per channel and 0.01 alpha), or ambiguous (all matching paths are shown). Running lint reports findings without changing source files. `--fix-task` creates one agent task when there are findings. Design mode uses the active theme of the same model to hint at matches on unbound properties.

## grids

A state grid shows one screen once per value of a tweak, side by side, to catch edge cases (empty, loading, error, light and dark, long text, locales). Open one with **Grid** beside a screen's label in Prototype or on its card in Canvas, or by URL:

```
#/grid?screen=cart&x=soldOut&y=theme          // x across, y down (optional)
#/grid?screen=cart&x=wait&xv=2,10,20          // explicit values, comma separated
```

An axis is a tweak key, or `theme` (the `themes` above, unless a tweak is itself keyed `theme`). Values: `toggle` → off, on · `segmented` / `select` → its options · `range` → min, default, max · `number`, `text`, `color` → only with `xv` / `yv`. A `button` is never an axis. `xv` / `yv` also narrow any axis to some of its values.

Each cell is the screen with its own `tweaks` and the cell's values on top (the cell wins). Cells are live frames, or the server's pictures when `canvas.render` is `"image"`. At most 24 cells (Chrome keeps about 16 WebGL contexts); more asks you to narrow it. It pans and zooms like the canvas; **double-click a cell** to open that screen in Prototype with those values (the theme becomes the theme, the tweak values go into the Tweaks panel; the link is `#/prototype?screen=<id>&tweaks=<json>`, whose values win over the screen's own).

**Save** in the grid's bar writes the grid here, and saved grids are listed in the bar:

```json
"grids": [
  { "screen": "cart", "x": "soldOut", "y": "theme", "title": "Sold out, both themes" },
  { "screen": "status", "x": "wait", "xv": [2, 20] }
]
```

`screen` and `x` are required; `y`, `xv`, `yv` (lists or comma-separated strings) and `title` are optional. `flowstage check` reports an unknown screen, an unknown or button tweak, a value axis without values, and grids over 24 cells.

## flows

```json
{ "id": "order-latte", "group": "Happy path", "title": "Order a latte",
  "blurb": "What this flow proves.",
  "surfaces": [{ "id": "phone", "device": "iphone-16", "path": "#/menu" }, { "id": "bar", "device": "laptop", "path": "#/queue" }],
  "tweaks": { "soldOut": true },
  "reset": "reload",
  "steps": [
    { "on": "phone", "who": "Customer", "title": "Picks a latte", "say": "Caption under the stage.", "do": { "tap": "drink-latte" }, "hold": 1800 }
  ] }
```

- `surfaces`: one or more devices playing at once (default: one, at `app.start`, on the picker's device). They play left to right in this order until someone drags them into another one.
- `tweaks`: values for this flow only.
- `reset`: how a flow goes back to its start for Restart and jumps. Default: the app's `Flowstage.onReset` handler if it has one, else reload each frame. The handler also runs when a flow is opened, so nothing the app saved earlier leaks into it. `"reload"` always reloads.
- A step's `do` is one action or a list. Action keys can also sit on the step itself: `{ "title": "…", "tap": "add" }`.
- `on`: the surface the step happens on; an action can carry its own `on`.
- `hold`: ms the step stays on screen at 1× (default `flowDefaults.hold`, else 1800).
- `who` labels the actor (Customer, Barista, Dispatch, System, Agent).

`flowstage video <id> [dir]` records a flow as a video (`--format mp4|webm|gif`, `--size 1920x1080`, `--speed 2`, `--theme dark`, `--no-card`, `--all`); each step's `title` becomes a chapter of the MP4, and the flow's `title` and `blurb` open it on a title card. It plays `#/flow/<id>?present=1` (add `&theme=dark` for a theme) and reads the player's state from `window.__fsFlow` (`{ id, total, done, busy, playing, ready, ended, error: { step, message }, starts, play() }`; a `fs-flow` event on `window` carries each change), which any script driving the host headless can use too.

### Actions

| action | does |
|---|---|
| `{ "tap": target }` | Finger moves, presses, and the bridge clicks the real element. `then: path` navigates afterwards (for apps with no bridge). |
| `{ "type": target, "text": "Sam" }` | Taps the field and types one letter at a time (`delay` ms per letter, `append: true`). |
| `{ "drag": target, "to": target \| { "dx": 0, "dy": -200 }, "duration": 800 }` | Press, move, release (reorder, swipe, slider). |
| `{ "scroll": true \| target, "by": 300 }` | Scrolls the biggest scroll area, or the one around the target. |
| `{ "goto": path }` | Navigates (inside the running app when only the hash changes). |
| `{ "cmd": "name", "args": {}, "finger": target }` | Runs a command the app registered. `finger` shows a tap on that target first (use it for canvas renderers). |
| `{ "point": target }` | The finger moves there and stays: "look at this". |
| `{ "wait": 600 }` | A pause. |
| `{ "tweak": "key", "value": v }` | Changes a tweak mid-flow. |
| `{ "reset": true }` | Reloads the step's surface at its start path. |

### Targets

In order of preference:

1. `"add"`: a `data-fs="add"` attribute in the DOM, or a name the app registered with `Flowstage.target("add", el | () => rect)`.
2. `"text=Place order"`: the smallest visible element that contains the text.
3. Any CSS selector: `"#place"`, `".cartbar button"`.
4. `{ "x": 200, "y": 640 }`: a point in device px (canvas renderers, apps with no bridge).

## The bridge (inside the app)

Load `flowstage-bridge.js` before the app's code (`serve` injects it). It does nothing outside Flowstage.

```js
Flowstage.active                    // true inside Flowstage
Flowstage.tweaks                    // { key: value }
Flowstage.env                       // { device: {id, kind, w, h, safeTop, safeBottom}, theme, tweaks, instant, frozen }
Flowstage.onTweak((key, value, all) => …)  // returns an unsubscribe function
Flowstage.onEnv((env) => …)
Flowstage.onReset(async () => …)    // put the app back at its start; makes jumps instant
Flowstage.command('sendOffer', async (args, { instant }) => …)
Flowstage.target('accept', () => element | { x, y, w, h })
Flowstage.state('Waiting for order')       // shown above the device
Flowstage.statusBar('light')        // white status bar ink over a dark header; null follows the theme
Flowstage.painted()                 // first real frame is drawn (canvas renderers; see app.waitForPaint)
Flowstage.painted({ settled: true }) // drawn, with fonts and pictures loaded: canvas pictures skip the canvas.settle wait
```

CSS hooks on `<html>`: `data-fs` (inside Flowstage), `data-fs-theme`, `data-fs-device`, `data-fs-kind`, `--fs-safe-top`, `--fs-safe-bottom`.
During jumps and on the canvas, transitions and animations are switched off.

## comments.json

Comments live next to the manifest, in `comments.json`, written by the host (`C`, click a screen) and by `flowstage comments import`. It is plain JSON, safe to edit by hand or by an agent; the host reloads it.

```jsonc
{
  "comments": [
    {
      "id": "cmx7p…",
      "anchor": { "view": "canvas", "screen": "cart", "x": 200, "y": 420 },  // device px on that screen
      "text": "Total should show tax separately.",
      "author": "Ana", "created": "2026-12-03T10:00:00Z", "theme": "light", "device": "iphone-16",
      "resolved": false,
      "replies": [{ "id": "r…", "text": "Agreed.", "author": "Cy", "created": "…" }]
    }
  ]
}
```

`anchor` is where the pin sits: `screen` (Canvas, or Prototype on a listed screen), or `surface` + `path` (a prototype state that isn't a listed screen), or `flow` + `step` + `surface` (a flow after that many steps). `view` is the tab it was left in, which is where clicking it in the panel goes. `scope` marks a comment with no pin: `step` or `flow` (a note in the Flows panel), `screen` (a review status, below).

A shared copy saves each viewer's changes as a list of operations (`add`, `reply`, `resolve`, `edit`, `delete`). **Download my comments** saves them as `{ "flowstage": "comments", "ops": [ … ] }`, and `flowstage comments import` applies them. Each operation applies once, so importing a file again does nothing.

### Review status (sign-off)

Each screen and flow has a review status: **Draft** (nothing recorded) → **In review** → **Approved** or **Changes requested** (and back to Draft). People set it from the status pill (Prototype: beside **Grid** on the screen's label; Flow: the flow's row in the Flows panel and the player bar; Canvas: each card's title). The States and Flows lists and the Canvas show a dot per screen or flow, and a summary ("2 approved · 1 changes requested · 8 draft") that narrows the list to one status when clicked.

Every change is one comment in `comments.json` with a `signoff` field, added with the usual `add` operation. That is why it works wherever comments do (guests on `--host`, published links and `comments pull`, shared copies and `comments import`) with no new file or sync. Records are never edited: the newest one per screen or flow is its status, the older ones are its history.

```jsonc
{
  "id": "s…",
  "anchor": { "view": "prototype", "screen": "cart", "scope": "screen" },   // a flow: { "view": "flow", "flow": "order-latte", "scope": "flow" }
  "text": "Make the size buttons 44px tall.",                              // the note: optional, required for "changes"
  "author": "Ana", "created": "2026-12-03T10:00:00Z", "resolved": false, "replies": [],
  "signoff": { "of": "screen", "status": "changes", "hash": "0e59e8311d8969", "title": "Your order" },  // status: review | approved | changes | draft
  "task": { "to": "agent", "status": "open", "sent": "…" },              // when "Changes requested" was also sent to the agent
  "context": { "kind": "signoff", "of": "screen", "id": "cart", "title": "Your order", "entry": { … } }
}
```

`hash` is a hash of the screen's or flow's entry in `flowstage.json` (as stable JSON, key order ignored) when it was recorded. If that entry changes after an approval (a new path, a step, a caption, notes), the status shows as **Changed since approved** instead of Approved. Only the manifest entry is compared: a change to the app's own code does not show up this way, so re-review after code changes yourself. **Changes requested** needs a note, and can go to the agent as a task (the same as **Send to agent**: `flowstage tasks` lists it, with the entry it was about). Sign-off records stay out of the Comments panel, pins and `flowstage comments`; `flowstage status [dir] [--json]` lists every screen and flow with its status, who set it, when, and whether an approval went stale.

## components

Add a **Components page** from **Pages → +** in the Canvas Layers panel. Its board page has `"kind": "components"`.

Configure one Storybook source in `flowstage.json`.

```jsonc
"components": { "storybook": "http://localhost:6006" }
// or a static build inside the project:
"components": { "storybook": "storybook-static/" }
// or start Storybook with Flowstage, from the project directory:
"components": { "storybook": { "command": "npm run storybook -- --ci --port {port}" } }
```

Flowstage reads `index.json` (Storybook 7+) or `stories.json` (6.4+), groups stories by title, and opens each story through `iframe.html`. For a URL, allow Flowstage to embed the preview and use an address that reviewers can reach. Command-backed Storybook uses a free port beginning at 6006 and runs while `flowstage dev` is open. Static folders use assets relative to their build directory. Use **Retry** if Storybook is still starting or unavailable.

Story actions offer Compare, a state grid, and **Edit args** in the Tweaks panel. Flowstage reads args supplied by the index or published by the running preview. It supports toggle, number, text, select and solid hex colour controls when the preview accepts URL overrides. Text overrides use Storybook’s letters, numbers, spaces, underscores and dashes. Changes live in the current Flowstage tab. The story card uses the usual comments and review status.

For Design mode and layer trees, copy `bridge/flowstage-bridge.js` from Flowstage into a Storybook static directory (one of `staticDirs`), so it serves beside `iframe.html`. Add the following line to `.storybook/preview-head.html`, then rebuild or restart.

```html
<script src="./flowstage-bridge.js"></script>
```

Without the bridge, story previews still load and the page explains how to enable inspection.

For an app-owned gallery, omit `storybook` and list the component names the app route can render. Flowstage URL-encodes each name into the route.

```json
"components": { "gallery": "#/__components?name={name}", "names": ["Button", "Order status"] }
```

The **Add a components gallery route** action on an unconfigured page creates an agent task for this setup.

Add external Storybooks with `components.sources`. Each entry has a unique `name` and one of `path`, `url`, or `git`.

```json
{ "sources": [
  { "name": "Shared UI", "path": "../shared-ui/storybook-static" },
  { "name": "Partner UI", "url": "https://ui.example.com/storybook/" },
  { "name": "Web UI", "git": "team/web-ui" }
] }
```

A folder points to a build or to a folder containing `storybook-static`. Git sources offer cloning, then opening a built Storybook or explicitly running its Storybook command. The Components page keeps external stories in their own groups. Where-used and Figma links apply to project stories.

### Where-used map

Each story card shows **Used on N screens**, read from the live component tree of every screen through the bridge. The map reads React (fiber `displayName` and source file), Vue (`__vueParentComponent`) and Svelte (`__svelte_meta`) names; apps without the bridge have no tree, and apps drawn on a canvas (`"canvas": { "render": "app" }`, Flutter, Compose) report the map as unavailable. Story titles match component names by their leaf (`Button`, or `Buttons/Button` → `Button`), then through Storybook groups and `story.component`. Rename a component without losing its history with:

```json
"components": { "storybook": "…", "renames": { "Btn": "Button", "IconButton/BaseButton": "Button" } }
```

The key is the old name, the value the current one; both sides match component titles, story titles and file basenames after normalization. Clicking the chip lists the screens and focuses them on the Canvas. A section’s toolbar lists the components its screens use, and Design mode shows the selected element’s component and its other screens. `flowstage components [dir] [--json]` prints the same map from a terminal (it starts Flowstage and uses headless Chrome). The index refreshes whenever a visible screen reloads in Canvas or Components.

### Discovering React components

Choose **Scan repository** in the Components toolbar or run `flowstage components [dir] --discover --json`. The host scans named JSX and TSX exports and Vue and Svelte single-file components without importing code. This is a heuristic scan of literal props, simple local types, JSX names and inline CSS variable references. Re-exports, computed styles, type composition and providers may require manual setup. Hidden directories, dependencies, build outputs, tests and symbolic links are skipped. The scan bounds directory depth, file count, total bytes and individual file size. Check `truncated` before using the results as an inventory.

For a React DOM, Vue or Svelte app served from a Vite project root, choose **Create Vite gallery** or run `flowstage components [dir] --discover --write`. This creates `flowstage-gallery.html` and adds the route, names and sample props to the manifest. It refuses to replace an existing gallery, Storybook config or HTML entry. Opening previews executes project code. Review the candidate list and use trusted projects. Add your global style imports, providers, fixtures and bridge to the entry as needed. Complex required props may cause a candidate to be skipped. **Request live preview** queues a project agent task for custom setup.

Flowstage infers the framework from package dependencies. Set `components.framework` to `react`, `vue` or `svelte` in mixed projects. The Vite project needs its corresponding framework plugin. List named package exports in `components.packages`, for example `{"@team/ui":["Avatar","Button"]}`. The app must declare and install the package. Flowstage generates lazy imports and leaves dependency management to the project.

The generator detects `src/flowstage.preview.js` or uses the project-relative module in `components.setup`. Import global CSS there. A default export wraps React children, installs a Vue plugin or returns a Svelte context Map. The optional named export `fixture({name,theme,props})` can return additional props or a promise. Fixture props take precedence over controls.

An app gallery may declare scalar props. The app reads overrides from the outer query string, e.g. `new URLSearchParams(location.search).get('fs.label')`. Generated galleries handle this automatically. For a hash route the query comes before the hash.

```json
"components": {
  "gallery": "#/preview?name={name}",
  "names": ["Button"],
  "props": { "Button": { "label": "Continue", "disabled": false } }
}
```

**Component details** in a preview menu shows a resizable preview, controls, board and screen matches, related guides and possible JSX sources. Name matches are suggestions. **Generate component** queues a task with token paths, preview IDs, library references and selected checks. A project agent must process the task. Preparing a library proposal does not publish changes.

For static apps and Vite roots, **Generate component** → **Build from token template** writes a reusable Web Component and an HTML preview. Choose a button, card or badge, two file-backed color tokens and optional dimension tokens. Review the contrast samples for each mode. The component uses project CSS variables. The preview embeds the current token values. Changes to token files require refreshing that CSS snapshot. Flowstage registers the name in `components.generated` so its dedicated HTML route can coexist with another gallery. Files are created exclusively.

**Compare visual baseline** in component details captures a fresh image with Chrome. Save approved versions and compare against a selected version, adjusting per-channel tolerance. Images are local to this machine under the Flowstage home directory, grouped by project, preview, theme and prop overrides.

### Component grid and detail pages

Components opens on **Board**, the expandable canvas. Choose **Grid** for searchable previews or **List** for compact rows with descriptions and state counts. Link directly to the grid with `#/canvas?page=page-components&view=grid`. Click a card or row to open its live preview, properties, states, usage, specs, code and documentation. The Components link returns to the layout you came from. Link directly to the list with `#/canvas?page=page-components&view=list`. Gallery apps can check `window.Flowstage?.env?.catalogPreview` to render a transparent background inside grid cards. To deep-link to a preview, use a URL such as `#/canvas?page=page-components&component=gallery%3APrimaryButton`. The board is available at `#/canvas?page=page-components&view=board`.

Add these optional fields to a `components.catalog` entry.

| Field | Meaning |
| --- | --- |
| `file` | Project-relative implementation file, such as `app/app.js`. |
| `symbol` | Function, class or variable declaration to locate in that file, such as `primaryButton`. |
| `styles` | Project-relative stylesheet path. |
| `screens` | Array of manifest screen IDs where this component is used. These appear as declared references. Framework matches are labeled separately. |

The Code tab shows a bounded excerpt with line numbers. The location link opens the project Code page. File contents are restricted to the local host. For unmapped components, Flowstage can use a Storybook import path or a unique repository discovery match. Specs read the rendered element in same-origin previews. Mark the representative element with `data-fs-spec` for accurate measurements. Other previews still show declared props and token references when available.

### Dev Mode and developer handoff

Use **</>** on the bottom toolbar in Prototype, on a live Canvas board or in a paused Flow. Switch between **Design** and **Dev** in the inspector header to keep the current selection. Hover for dimensions, click to pin, then hold Option or Alt and point at another layer to measure. Double-click to inspect a nested element. Esc moves up and Enter moves down. Inspection needs the bridge and a DOM. Refresh any app-owned copy of the bridge to pick up component labels and live variables.

Give each instance a stable, unique target and mark its component root. For example, Brew uses `<button data-fs="place" data-fs-component="PrimaryButton">` with the catalog entry `gallery:PrimaryButton`. A full catalog ID also works. **Component** lists the entry's file, symbol, stylesheet, declared screens and recorded steps that tap that target. A framework name alone is a hint. **Inspect** pairs each detected binding with its CSS variable and rendered value. Click a token name, variable or value to copy it. Nested layers retain the reference to their closest component. **Tokens** compares live CSS variables with file tokens by name and separates value suggestions from declared references. **Code** generates CSS from the browser snapshot and offers a Markdown summary.

**Copy link** captures the screen or flow step, selected layer and theme on the current host. A Canvas selection opens in a focused Prototype. For example, [Brew's order button](#/prototype?screen=cart&solo=auto&dev=1&layer=%5Bdata-fs%3D%22place%22%5D) uses a stable target. DOM paths can change when an app is rebuilt. A localhost link works on the host machine.

**Build screens with an agent** opens a screen picker and prompt preview. The current screen starts selected when known. Add instructions and copy the prompt for any coding agent. The prompt includes screen links, catalog entries, tap targets, token references and the inspected layer's bindings when available. Links point to the current host. Local project owners can also use **Send to agent** to create one task for the selected screens. A listening agent or an agent processing `flowstage tasks` picks it up. Shared copies offer copying only.

Choose **Share → Developer handoff**, select **Export ZIP** or **Publish page** and enter an optional version label. Both open in Dev Mode at the shared view and include the static app build, project manifest, available tokens, docs and board assets. Comments default to off. Including comments adds a snapshot without live sync.

For **Publish page**, select a hosting provider, review access and choose **Publish handoff**. Copy the link once the deployment finishes. Publishing replaces the current page on that provider. If you keep an existing access code, earlier recipients can use it. From the CLI, use `flowstage publish . --to netlify --handoff --handoff-version v1` and optionally `--include-comments`.

Local design previews, browser-only tweak choices, private code browsing and external Storybook servers are excluded. Verify the exported copy before sharing. Dev Mode is an inspection interface and does not provide access control. The local preview follows the newest export. Keep the downloaded ZIP for each release.

### Component library categories

The optional `components.catalog` maps stable gallery or Storybook IDs to entries. A `primitive` is a general-purpose control or display element, a `product` component knows about your app's data, and a `block` combines pieces into a larger task. Unassigned previews keep their source group. To classify a project preview, open **Details**, choose its library category and save.

```json
"catalog": {
  "gallery:PrimaryButton": {"kind": "primitive", "tokens": ["color.accent"]},
  "gallery:SizeControl": {"kind": "product", "summary": "Choose a drink size."},
  "gallery:DrinkBuilder": {
    "kind": "block",
    "summary": "Choose a size and preview the price.",
    "parts": ["gallery:SizeControl", "gallery:PrimaryButton"]
  }
}
```

The board navigation focuses a category or individual preview. **Details** links to declared parts and their parents, lists token references, and offers preview sizing, placement and visual history. The `parts` list documents composition. The project supplies the live implementation of each block. Brew includes three examples in `examples/barista/app/app.js` and the primitive gallery in `examples/barista/app/primitives.js`.

### Component previews and metadata

On the Components Board, **Size** selects Fit (default) or 320 × 180. Fit requests the
rendered bounds from the bridge, including scrollable content. It remembers the size
per story in browser preferences. Set `size: [480, 260]` on a catalog entry to specify
a preview size. Dimensions are bounded to 48–2048 pixels.

Catalog entries may omit `kind`. Use `category` for an area such as Checkout,
`tags` for an array of additional labels, and `of` for the preview ID of the parent
component. Category and Type grouping are available on the Board, Grid and List.
Story title path segments, category and kind also become tags. Tags are normalized to
lowercase with dashes. Search accepts multiple words, exact tags such as `#checkout`
and tag prefixes such as `#check*`. A filtered view can be shared with
`#/canvas?page=page-components&view=grid&q=%23checkout`.

Metadata can be declared in a Storybook index entry's `parameters.flowstage`, or in
a JSON source annotation in the indexed story file:

```js
/** @flowstage {"category":"Checkout","tags":["Payment"],"status":"ready","size":[480,260]} */
```

Explicit catalog values override source metadata. A `doc` field can identify a
Markdown document by project-relative path. Matching documents appear in Specs
and Docs, including Markdown anatomy diagrams, usage guidance and readiness details.
Connected libraries can specify `library.sourceRoot` as an absolute local directory
allow-listed for reading source files. Source requests remain local and use the
usual file restrictions.

Static Storybook index entries may supply `builtFiles`, a list of relative built
asset paths used by the story. Flowstage uses story bundle hashes and args to reuse
unchanged pictures. When a story bundle cannot be identified, the build fingerprint
is used to keep previews current.

### Expandable component sets

`components.groups` files gallery components without a set under a heading of your choice: `{"Avatar": "People"}`.

For a gallery component, declare the prop that selects its interaction state in `components.sets`. The gallery route must read the corresponding `fs.*` query values and render each state. A set can have 2–16 unique state names, including the default value from `props`.

```json
"components": {
  "gallery": "#/__components?name={name}",
  "names": ["PrimaryButton"],
  "props": { "PrimaryButton": { "state": "Default", "label": "Add to order", "icon": true } },
  "sets": {
    "PrimaryButton": {
      "axis": "state",
      "group": "Actions",
      "options": ["Default", "Hover", "Pressed", "Focus", "Disabled", "Loading"],
      "labels": { "state": "State", "label": "Label", "icon": "Leading icon" }
    }
  }
}
```

Choose **Show 6 states** to compare live previews. Click a state name to select it. The control inside each preview remains interactive. Edit the other props on the board or in **Properties** (I). **Collapse** keeps the selected state and prop values. Catalog changes last for the current session. Use **Add to board** to save an independent instance in the board file. Expanding a placed instance leaves its saved dimensions and surrounding layout intact.

### Canvas instances and patterns

Use **Insert components** on a normal board to drag or click a preview, choose **Add to board** on a component, or right-click a blank spot and choose **Add component**. Drag the header to move the instance. Right-click the header to configure or duplicate it. Dimensions, scalar arguments and theme stay with the board item. Theme support depends on the preview reading the environment. A missing catalog entry leaves a placeholder. Static exports can render available gallery routes.

```json
{"id":"cmp-checkout","type":"component","story":"gallery:Button","name":"Checkout","x":60,"y":100,"w":360,"h":240,"theme":"dark","args":{"label":"Pay now"}}
```

Select several component instances and right-click **Save pattern**. The board's optional top-level `patterns` array stores each pattern's `id`, `name` and `instances` with relative positions and no item IDs or parents. Right-click **Insert pattern** to place an independent copy with fresh IDs. **Create component from selection** sends the layout and props to the agent for implementation.

After saving a pattern, use **Create screens from patterns** on a regular board. Select patterns in playback order and enter a flow title. Flowstage writes one HTML file per pattern, links consecutive screens and registers a flow with URL steps. Frames load the project's gallery routes with their props and theme. At narrow widths they stack in pattern order. This requires a static app served from within the project or a Vite root. External Storybook stories need project gallery routes first.

## docs

Add a **Docs page** from **Pages → +** in the Canvas Layers panel. Its board page has `"kind": "docs"`.

The page renders every Markdown file under the project's `docs/` folder, one card per file, newest edits appear live, and the sidebar lists the documents. Flowstage's renderer escapes all text, never passes raw HTML through, and only links to `http(s)`, `mailto:`, in-page anchors and project-relative paths. A document's title is its first `#` heading, else its first line, else its file name. Add a file under `docs/` and it appears; remove it and it goes away.

### Design lint in the host

Choose **⋯ → Lint** in the top bar to scan the project. Select a finding to open its preview, token or guide. Expand a repeated suggestion to review each location. **Send** queues one occurrence. **Send 5**, for example, sends five matching locations as a single task to check for a shared fix. Search narrows the group to matching locations. **Send all** groups every unsent finding across filters into one task. **Rescan** checks the previews again after edits.

The scan checks broken token aliases, local Markdown document links and rendered styles matching the selected brand and theme. Projects without file tokens use the preview’s CSS variables. Native controls such as buttons are suggested for review when a matching catalog component exists and the bridge cannot identify it in the component hierarchy. Plain HTML can identify a shared control with `data-fs-component="Button"`.

To check an explicit usage rule, add a paragraph like this to a Markdown file under `docs/`. The inline code is a CSS selector for elements that violate the rule. The rest is the message shown in the sidebar.

~~~markdown
Lint `button:not([type])` Set a button type so a form does not submit by accident.
~~~

Lint reads the first 600 elements in each listed screen and local catalog preview through the Flowstage bridge. It checks visible declarations in accessible stylesheets and inline styles. It reports incomplete coverage in the sidebar. Source-only ignore patterns and comments apply to the CLI scan.

### Editing and live examples

Use **New guide** to create a Markdown file in `docs/` from a component, token, flow or blank template. Right-click an existing guide to edit Markdown with a preview. Saves compare against the loaded text and reject conflicting edits. Use Cmd/Ctrl+K to find text across documents or open a catalog entry. Relative Markdown links support simple heading fragments.

Use one directive per paragraph, separated by blank lines. Component embeds use the catalog ID or a matching name. Use the ID for ambiguous names. Variants match a catalog group. Token embeds use file-backed tokens. Screens and flows can open in their respective views or play inside a guide on demand.

```md
::component[gallery:Button]

::variants[Actions/Button]

::token[color.action.primary]

::screen[checkout]

::flow[place-order]
```

**Design system health** on Tokens, Components and Docs reports missing board previews, missing guide embeds, duplicate literal token values and missing mode entries. These are review suggestions. Existing Lint and accessibility scans cover the rendered app. **Compare contrast** on a color token compares an opaque pair across modes. **Explore impact** follows downstream aliases, inline CSS variable references in JSX and TSX and inferred component consumers. Run a screen usage scan to include live CSS matches. For a color with a matched custom property, try a temporary root-level override in a same-origin preview. Nested declarations may take precedence. Closing the dialog discards the trial. **Platform values and scale** copies resolved color expressions for CSS, SwiftUI, Compose and Flutter. The DTCG ramp uses the selected mode as step 500, mixed with white or black in sRGB. It preserves opacity and rounds to 8-bit channels. Review the contrast of final pairs before use.


## figma

Connect a Figma file for Figma-sourced tokens and Figma links on stories. Everything here is optional; without it the Tokens and Components pages work as before.

```jsonc
"figma": {
  "file": "AbC123fileKey",              // or https://www.figma.com/design/AbC123fileKey/Name
  "tokens": {
    "file": "tokens/figma.tokens.json", // export file (route 2); also where the agent writes (route 3)
    "collections": ["Primitives", "Semantic"], // read in this order; all collections when omitted
    "modes": { "Light": "light", "Dark": "dark" }, // Figma mode → Flowstage theme; unmapped modes become a theme
    "kinds": { "Primitives": "primitive", "Semantic": "semantic" } // collection → grouping, when names do not say
  },
  "components": { "Button": "https://www.figma.com/design/AbC123fileKey/Name?node-id=12-34" },
  "library": {
    "PrimaryButton": {
      "kind": "set",
      "key": "publishedComponentSetKey",
      "properties": { "State": "Interaction", "Label": "Caption" }
    }
  },
  "codeConnect": "figma.config.json",  // or a list of globs, or false to turn it off
  "cache": { "folder": ".flowstage/figma" }
}
```

`flowstage check` validates these fields.

**Plugin library mappings.** Each optional `figma.library` entry uses the exact `data-fs-component` name and a published Figma key. Use `kind` of `component` or `set`. The optional `properties` map renames Flowstage axes and properties to match the library. Node URLs under `figma.components` remain story references. File-specific mappings made in the plugin take priority. In-place variant switches require an exact combination in the original set. Explicit axes on the component’s `data-fs-variant` attribute can return to Design as preview drafts. Unique `data-fs` names on Auto Layout siblings enable reviewed order changes from the app. The plugin reads responsive layout and spacing from rendered CSS without extra manifest fields. See [component export annotations](../figma-plugin/README.md#components-and-library-reuse).

**Three ways in.** All end in the same token model, with the Figma value kept beside the code value.

1. **REST Variables API** — `GET /v1/files/:key/variables/local`, read by the local server. Figma limits it to Enterprise plans. On a 403 the Tokens page says so plainly and offers the export-file and agent routes. Responses are cached in `cache.folder` (default `.flowstage/figma`) with their `Last-Modified`; a 429 backs off, and **Refresh Figma** on the Tokens page re-reads now.
2. **An exported file** — Set `figma.tokens.file` to a DTCG export or a local Variables API response containing `meta.variableCollections` and `meta.variables`. Keep raw API JSON outside token globs, for example in `design/variables.json`. For separate `Collection.Mode.tokens.json` exports, use [token discovery](#tokens). No network and no token. This route wins whenever the file exists, so a static published copy reads the file too.
3. **The agent** — **Sync from Figma (via agent)** creates one task that names the Figma MCP tool `get_variable_defs`, the output path and DTCG. The agent writes `tokens.file`; Flowstage reads it as route 2.

**The token stays on this computer.** `flowstage figma login` reads a personal access token from stdin, and the Figma import dialog in Home accepts one pasted there; both store it in `~/.flowstage/credentials.json` (mode `0600`; `FIGMA_TOKEN` wins). Only the server reads it, only for HTTPS requests to `api.figma.com`. A token pasted in Home goes once from that page to the server on this computer, is checked with Figma, then saved. The page doesn’t keep it, and the server never sends a saved token to a browser. It is never written to the project, `flowstage.json`, exports, published copies, logs or the cache. `flowstage figma logout` removes it; `status` says where the token comes from without printing it.

**Drift.** The Tokens page compares Figma with the code per mode, with C3's colour tolerance, and marks tokens that differ or exist on one side. The **Drift** filter shows only those; **Send drift to agent** creates one task listing every difference.

**Stories.** A Storybook story with `parameters.design.url` (the designs addon), a `figma` field in its index entry, an entry in `figma.components`, or a Code Connect link (`*.figma.tsx`, read through `figma.config.json`) gets **Open in Figma**. Its card also shows the Figma render beside the live story; that uses the REST images API and is cached in the same folder. **Compare with Figma** opens Compare with the story and its render, so Onion and Swipe show the difference. Without a token the link and Code Connect still work; the picture waits for one.

**From a .fig file.** In Figma, choose **File → Save local copy**. In Home, choose **New project → Choose a .fig file**, or drop the file on the page, then **Create project**. From a terminal, run `flowstage figma import Shop.fig --into ~/Projects`. No token, link or network is needed, and the file is read only on this computer. Every top-level frame on every page comes in as an editable screen, at its place on the Canvas, with its section. **More options → Choose frames** (or `--frames <id,id>`) brings in fewer. The file’s library comes too:

- **Components** fill the [Components page](#components). Variant properties become props, with every variant to pick.
- **Variables**, with their modes, become project tokens. A Light and a Dark mode become the project’s themes.
- **Styles** for color, text and effects are saved in `tokens/figma-styles.tokens.json` and shown on the Tokens page. When a file keeps its glass inside components instead of sharing it as a style, each different glass becomes a token under **Glass in components**.

Text keeps its mixed styles, blend modes, masks, blurs and glass are reproduced in CSS, and click links between screens work. Text in a font that isn’t installed is drawn from the outlines stored in the file, so it looks right but doesn’t reflow; Flowstage names those fonts after the import. Glass comes in with its own settings and bends what is behind it, in Safari as well as Chrome (see [Glass](#glass)). Linear burn has no exact CSS equivalent and is approximated. A large file makes a large project (roughly 100 MB for 800 detailed screens), with each screen’s layers in `app/screens/`. The project’s `importedFrom` records the file name. It isn’t connected to Figma afterwards: to bring in later changes, import a new copy. FigJam and Slides files aren’t supported. Newer files need Node 22.15 or later.

**Commands.** `flowstage figma login | logout | status | pull | sync [dir]`.

## Glass

Glass is an effect of its own, separate from blur and shadow. One value holds its settings, with the names Figma uses:

```css
.card { --glass: glass(light 315deg 60%, refraction 80, depth 30, dispersion 20, frost 12, splay 0); }
```

| Setting | Range | What it does |
| --- | --- | --- |
| `light` | angle, 0–100% | Where the light on the edge comes from, and how bright it is |
| `refraction` | 0–100 | How strongly it bends what is behind |
| `depth` | 0–100 | How far in from the edge it bends |
| `dispersion` | 0–100 | How far colors split at the edge |
| `frost` | 0–100 | How much it blurs what is behind |
| `splay` | 0–100 | How softly the bend fades toward the middle |

Browsers don’t know this property, so the app loads a small script that draws it: copy `bridge/flowstage-glass.js` into the app and add `<script src="./flowstage-glass.js"></script>`. An imported Figma file that has glass gets the script by itself. Give the element a translucent `background` and a `border-radius`; the glass follows both. Without the script the element keeps its background and nothing else.

To reuse a glass, make it a token with `"$type": "glass"` and that text as its `$value`, then write `--glass: var(--your-token)`. The Tokens page previews and edits it under Effects, and the Design panel has the same settings under **Effects → Add glass**.

Chrome draws the glass over the live page. Safari and Firefox can’t bend a live background, so there the script draws a copy of what is behind and updates it as the page changes, at most about eight times a second. Video, frames and other sites’ canvases don’t show through that copy. Glass from a Figma link has only its blur, because Figma’s API doesn’t give the other settings; a `.fig` file has them all.

## mcp

Which MCP server the agent should use when the owner sends a sync between code and Figma or Storybook. Usually you leave it out: Flowstage reads server **names** (never env, headers or tokens) from the project's `.mcp.json`, `~/.claude.json`, `~/.cursor/mcp.json` and `~/.codex/config.toml`, and prefers the Figma Console MCP over Figma's own MCP when both are there.

```json
"mcp": { "figma": "figma-console", "storybook": "storybook" }
```

- `figma`: `"figma-console"`, `"figma"`, or `false` (never name a Figma MCP in tasks).
- `storybook`: `"storybook"` or `false`.

On the Tokens page, **Code ↔ Figma** lists every difference; pick *Use code* or *Use Figma* per token and theme (or for all at once), then **Send to agent**. Figma-side changes name the chosen MCP's tools; code-side changes edit the token files.

### Export Canvas images

Use **Export as PNG** or **Export as PDF** in a board page’s Actions menu or a section’s toolbar. From the terminal, use `flowstage export-image [dir] [--page id] [--section id] [--format png|pdf] [--scale 2] [--theme name] [--out file]`. PNG captures the visible board or section at its board coordinates. A page PDF has a sheet for each visible section and a sheet for any items outside those sections. Screens render in Chrome at their Canvas device size.

### Shared link previews

A shared export has one link preview. Its 1200 × 630 `preview.png` is a branded card: the logo, the project name, the `description`, and the brand colour (`present.background` when it is a hex, else the default of a `brand` colour tweak; Flowstage's dark card otherwise). It never shows a screenshot. Access-code publishes show the same card without the description. Hash links such as `#/flow/<id>` and `#/canvas?focus=…` share the copy’s preview because the browser keeps the hash out of HTTP requests.

Use `--preview-url https://example.com/path/` with `export` or `publish` to give crawlers an absolute image URL. Publish uses its saved or predictable hosting URL when available. Chrome is required to create the PNG. If Chrome is unavailable, the copy still opens and includes text metadata.

### Responsive sets

On a Canvas screen, choose **Screen actions → Responsive set…** and select the built-in devices or enter widths from 240 to 3840 px. Each copy refers to the same manifest screen. Its board item stores `"device": "ipad-11"` or `"device": { "width": 600 }`. Undo applies to the set as one edit. Deleting its section also deletes its unlocked responsive copies.

### Image hotspots

Select a Canvas image and choose **Add hotspot**. Drag an area and link it to a screen, board page or web URL. **Play** and Present activate the links. Use the browser’s Back command to retrace internal links. **Manage hotspots** removes individual links. Changes are undoable.

An image’s `hotspots` array uses fractional item coordinates. Each hotspot has an `id`, `label`, `x`, `y`, `w`, `h` and `target`. Targets are `{ "type": "screen", "id": "menu" }`, `{ "type": "page", "id": "main" }` (optionally `"item"` to focus an item on that page), or `{ "type": "url", "url": "https://example.com" }`.

### Editing together on a local host

`flowstage dev --host` prints a view code and a board edit code. Share the edit link with someone who should move or edit Canvas items. In **Open on device**, **Let guests edit the board** controls this access. The edit code is saved with the project in `.flowstage/board-access.json` (mode 0600; `.flowstage` is never committed, exported, published or shown in the Code view), so the same edit link works every time you share the project. Turning editing off deletes the code and revokes the link; **New code** replaces it, and the old link stops working at once.

When two people change different items, Flowstage keeps both edits. For changes to the same item, Flowstage reloads the item and reapplies compatible fields. It shows **Changed by …** for fields that the other person already changed.

### Import Figma frames

To start directly from Figma Desktop, run Flowstage Home on port 4400 and choose **Create a Flowstage project** in the [development plugin](../figma-plugin/README.md). Select frames, pages or the entire file. The new project keeps image-backed screens, supported links, variables, Canvas positions and `figma-specs.json`. **Editable** builds supported layers as HTML, CSS and SVG from `app/screens.json` and `app/variables.css`, retaining PNGs for unsupported artwork. On Canvas, choose **Compare with Figma** on an imported screen to compare it against the saved PNG without an API connection. Editable imports keep a source identifier in `figma-specs.json`. Send the original frames again from the plugin to review updates. Flowstage keeps the last imported tree in `figmaBase` after an update. Edit `tree` for local changes. Keep `figmaFrame` intact for screen and link comparisons. Reviewed structural updates can change `app/screens.json`, `flowstage.json` and `flowstage.board.json` together. Only an entire-file check can offer removal of verified missing frames. **Watch selected frames** checks the original frames while connected. Choose a value for each conflicting property. Automatic saves require opt-in and pause on conflicts. See the [watch and undo guide](../figma-plugin/README.md#watch-original-frames). **Agent build** adds a local build task. The plugin offers the frames you already selected, and **Editable** is the default. The browser shows the frames, name and folder before creating any files.

For local two-way exchange, use **Figma** in the top bar and the [Flowstage development plugin](../figma-plugin/README.md). Expand **Install or update the plugin** in the pairing dialog to download this workspace’s plugin ZIP. Send editable screens to the current Figma page, update linked frames in place, review returning edits as Design and Tokens drafts, or import reference frames as a new project. Keep screen IDs and unique `data-fs` targets stable across updates. Closing the panel keeps the connection: the **Figma** button in the top bar shows its state. Automatic preview refresh and applying safe changes in Figma are separate opt-ins. The local connection requires no manifest field.

### Create a project from a Figma link

In Home, choose **New project**, paste a Figma link and choose **Create project**. The project opens on the Canvas. Name and folder are filled in, and a taken name gets a number.

What the project starts with depends on access:

- **Connected to Figma:** the linked frame, the frames in a linked section, or the frame around a linked layer, as editable screens. A file link brings in all its visible top-level frames.
- **OAuth configured, not signed in:** Figma asks you to sign in once, then the import continues by itself. **Continue without signing in** saves the link instead.
- **Not connected:** paste a Figma token once, and **Create project** connects and imports in the same click.
- **No token, or the layers can't be read:** the link and any public file cover. The project says why when the import failed. The cover represents the entire file, even for a frame link.

Choose **Create and build with agent** to queue the build at the same time. An agent already listening to the project picks it up. Otherwise choose **Copy prompt** in the project and paste it into Claude or Codex. **Build with agent** stays in the top bar until an agent finishes the build. For a saved link, the agent needs its own Figma access, the source is kept in `figma-reference.json` and `figma.reference`, and the agent removes `figma.reference` once built.

From Terminal, or when you give an agent a link, `flowstage figma new <link> [--into folder] [--name name] [--agent]` does the same in one command.

### Import options and access

**More options → Choose frames** opens frame selection. A linked frame or section starts selected. **Entire file** includes visible top-level frames, instances, groups, components and component sets across pages, including those inside sections. It shows up to twelve thumbnails, starting with the linked frame. **Use desktop plugin** imports through Figma Desktop with your existing session. Flowstage requests PNGs in groups of 30, pinned to the reviewed file version. If Figma's per-minute limit is reached partway, the import waits and continues.

Connect once with a personal access token that has `file_content:read`: paste it under the link in the import dialog, or use `flowstage figma login` (pipe the token into standard input). For [OAuth](https://developers.figma.com/docs/rest-api/oauth-apps/), [create a Figma app](https://www.figma.com/developers/apps) with the redirect URL `http://localhost:4400/figma/callback` (your actual Home port) and the scope `file_content:read`, then run `flowstage figma app` once and paste its client ID and secret. They're saved in `~/.flowstage/credentials.json` (mode `0600`); `FIGMA_CLIENT_ID` and `FIGMA_CLIENT_SECRET` in the environment win. From then on a pasted link asks for a Figma sign-in once, with no token. Never bundle a client secret in a distributed application. Link imports use state, PKCE and refresh tokens. Set `FIGMA_VARIABLES_SCOPE=1` to request `file_variables:read` if available. Use `flowstage figma logout` to clear the saved credentials.

The generated HTML app uses `app/screens.json`, `app/variables.css`, and reference PNGs. Unsupported artwork can use image crops. The Components page fills with the components, variants and shared styles on the pages the import reads, grouped by Figma page. If they cannot be read, the screens still arrive with a note. Glass, blend modes and symbol-font icons are cut from Figma's picture, together with text on top of them, so that text is not editable. A `.fig` import keeps it as layers. Component names, variants and bindings come from the design. Reading full variable definitions requires Variables API access. Screen pulls use the imported token definitions. Manage later token changes separately on the Tokens page. Prototype links connect selected destinations. Queue an agent task for responsive behavior or application logic.

**Keep connected to Figma** records the file key in `figma.file` and the selection in `figma-specs.json`. Whole-file projects can receive new screens. A subset tracks the selected frame IDs. In **Figma** in the top bar, check for changes, compare previews, choose conflict resolutions and apply selected updates. Undo is available during the server session. **File options → Disconnect file** keeps your local designs.

The default is manual. Notification and automatic modes check the file version every five minutes while the workspace is visible and the dialog is closed. Automatic pulls stop for Design drafts, conflicts, structural changes or unsupported updates. Use **Send to agent** to queue a review or **File options → Copy MCP prompt** for an external agent. An agent with write access must carry out the task. The desktop plugin also supports reviewed pushes to original layers.

### Agent-only import

From **Import from Figma**, choose **More options → Build in React, Vue or Next**, or run `flowstage figma import <file-url> [--frames ids] [--into dir] [--stack react|html|vue|next]`. For an existing web project, Flowstage adds a board page with the imported screens. You choose the stack for a new project: Flowstage recommends React with Vite and says why (Home preselects it; the CLI asks, or uses it with `--yes` or when not interactive). In an existing app the app decides, and a different `--stack` is refused. Its screens show **Waiting for the agent** until their source tasks are done.

Flowstage maps prototype links to flows and, when variable reads are available, writes a DTCG token file. Each imported screen has `figmaNodeId`, `figmaFile` and `figmaImportTask`. **Compare with Figma** pairs the app screen with its reference render. The token stays with the existing server-side Figma credential store. Without a token, selected frame IDs produce Figma MCP tasks. A file link without frame IDs queues a discovery task first.

## library

Written by Flowstage when a project is made from a design system (Flowstage home → Design systems, then **New project → Design system**). The project holds a copy of the library's `tokens/`, Storybook build and `docs/`, and this link:

```jsonc
"library": { "id": "429869db22", "source": { "kind": "folder", "ref": "/path/to/design-system" }, "version": "d2184d5ad1", "syncedAt": "2026-12-13T23:05:49.842Z" }
```

Design systems are listed in `~/.flowstage/design-systems.json` (source kinds `folder`, `git`, `figma`, `storybook`, `design-md`). The Tokens page shows **Connected to <name>** with **Pull updates**: a diff of tokens added, changed and removed. Tokens the project changed are kept and marked **Override**. Pulls only read from the library; nothing is written back. `.flowstage-library/base.json` records the library as of the last sync; commit it.

The **Connect a design system** toolbar action also works on populated design system pages. Folder and Git connections support three modes. Extended is the default and preserves local overrides. Linked blocks initial file overlaps and pulls if tracked token or guide files were edited. Both modes copy supported files and use explicit pulls. Detached makes an independent copy without a library link. An existing Storybook output directory must be moved or renamed before initial import. The Storybook build is refreshed wholesale on pull.

Local pulls keep a recovery journal of changed files under the Flowstage home directory. **Manage libraries** lists registered consumers and lets you review the latest pull before restoring it. Unpin before restoring. Restore refuses changed library assets and preserves independent manifest edits.

**Manage libraries** pins the current primary copy with `library.pinned` or connects additional registered folders and Git checkouts by ID in `libraryRefs`. These read-only catalogs supply scoped component names, guide paths and token names for generation. They do not merge files or install packages. Git references read the local checkout. The primary library remains the single pull source.

## designMd

Optional. `"designMd": false` stops Flowstage refreshing `DESIGN.md`; `"designMd": { "file": "design/DESIGN.md" }` moves it. The Tokens page **Export** menu has **DESIGN.md** (token files → file; your Markdown and unknown front matter stay) and, below the divider, **Import from DESIGN.md** (a diff you accept; changes are written into the token files, new tokens into `tokens/design-md.tokens.json`). Token files stay canonical. While `DESIGN.md` is unedited it is refreshed whenever tokens change; once edited it waits for Import. Maps `colors`, `typography`, `rounded` and `spacing`; colour keys come from the path (`color.surface.default` → `surface-default`), aliases are written as their resolved value, one mode only.
