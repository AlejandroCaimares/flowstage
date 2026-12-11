# Stack recipes

Flowstage only needs the app to render in a browser. Per stack: how it runs (`app`), how the bridge loads, and how targets and commands work.
Use `{port}` wherever a dev server port goes: Flowstage picks a free one.

| stack | app block | bridge | targets | status |
|---|---|---|---|---|
| HTML/CSS/JS | `"serve": "./app"` | injected | `data-fs` | template, tested |
| React (Vite) | `"url": "http://localhost:{port}", "command": "npx vite --port {port} --strictPort"` | `public/flowstage-bridge.js` + `<script>` | `data-fs` | template, tested |
| Vue / Svelte / Solid (Vite) | same as React | same | `data-fs` | same mechanism as React |
| Next.js | `"command": "npx next dev -p {port}"` | `<Script src="/flowstage-bridge.js" strategy="beforeInteractive" />` in the root layout | `data-fs` | same mechanism |
| Angular | `"command": "npx ng serve --port {port}"` | `"scripts"` in angular.json, or a tag in index.html | `data-fs` | same mechanism |
| Expo / React Native Web | `"command": "npx expo start --web --port {port}"` | `web/index.html` (`npx expo customize web/index.html`) | `testID="add"` renders `data-testid`: target `[data-testid="add"]` | untested here |
| KMP Compose (wasm) | built: `"serve": "composeApp/build/dist/wasmJs/productionExecutable"`; dev: `"command": "./gradlew :composeApp:wasmJsBrowserDevelopmentRun"`, `"url": "http://localhost:8080"` | `<script src="flowstage-bridge.js">` in `wasmJsMain/resources/index.html` | `Modifier.fsTarget(name)` (below) | untested here; commands are the safe path |
| Flutter web | `"command": "flutter run -d web-server --web-port {port}"` | tag in `web/index.html` | register targets via `dart:js_interop` | untested here |
| Static export of anything (`dist/`, `out/`) | `"serve": "./dist"` | injected | `data-fs` | works |
| Native iOS/Android (SwiftUI, UIKit, Jetpack Compose on Android) | not frameable | | | build a web target (Compose MP wasm, Expo web, Flutter web) or say so |

Copy the bridge with `cp $FLOWSTAGE/bridge/flowstage-bridge.js <dest>`, or load it from the running host: `http://localhost:4400/__fs/bridge.js`.
A copy works even when the host port changes.

## DOM stacks (HTML, React, Vue, Svelte, Next, Angular)

- Put `data-fs="name"` on everything a flow taps, types in or points at, and on everything a canvas arrow starts from.
- Hash routing (`#/route?seed=…`) is the simplest way to make every state a URL. Path routing works too (`"/cart?seed=…"`).
- React helpers: `templates/react/src/flowstage.js` (`useTweak`, `useCommand`, `useReset`, `useHashRoute`, `reportState`). Effects must return a function or nothing: the bridge's `onTweak`/`onReset`/`command` return unsubscribers, `state()` returns nothing.
- Vue: `onMounted(() => (off = Flowstage?.onTweak(fn)))` and `onUnmounted(() => off?.())`. Svelte: `onMount(() => Flowstage?.onTweak(fn))`, since the returned function is the cleanup.
- Typing: the bridge sets values through the native setter and fires `input`, so React/Vue controlled inputs update.

## Canvas renderers (KMP Compose/wasm, Flutter web)

They draw into a `<canvas>`, so there are no DOM selectors. Three tools:

1. **Commands** (the robust path): expose the app's actions as commands, and have steps do `{ "cmd": "arrive", "finger": "arrive-button" }`. The finger shows the tap and the command does the work. Keep the app's actions in one place (a director or command enum): each action becomes a command.
2. **Registered targets** give the finger, the arrows and `tap` something to aim at: report each element's bounds in CSS px.
3. **Coordinate taps**: `tap` on a registered target fires pointer and mouse events at that point on the canvas. Check that the framework reacts to synthetic events before relying on it; if it doesn't, use commands.

### Heavy apps, pictures and boards

- For canvas renderers (Compose/wasm, Flutter web), set `"app": { "waitForPaint": true }` and call `Flowstage.painted()` after the first frame with content. Canvas limits nearby live frames to 12 and uses pictures elsewhere. Set `"canvas": { "render": "image" }` to keep devices in picture mode while browsing the board. With `app.url`, set `app.watch` to the build output so a rebuild retakes the pictures.
- If that app already has its own board of all screens in one instance, prefer `"canvas": { "render": "app", "path": "#…board view…" }`: the real board, live, no pictures. The app hides its own tab switcher and Tweaks button in that view, listens to the `canvasNotes` / `canvasArrows` tweaks and the `boardFit` command, and calls `Flowstage.emit('open', { screen })` on double-click.
- For a Compose/wasm app, follow the recipe below: commands drive the app, the app publishes tap targets for the finger, and a script may generate the manifest from the app's own screen/flow definitions.

### Kotlin/Wasm interop (Compose Multiplatform)

```kotlin
// wasmJsMain/kotlin/Flowstage.kt
import androidx.compose.ui.Modifier
import androidx.compose.ui.layout.boundsInWindow
import androidx.compose.ui.layout.onGloballyPositioned
import kotlinx.browser.window

@JsFun("(name, fn) => { if (window.Flowstage) window.Flowstage.command(name, (args) => { fn(JSON.stringify(args || {})); return true; }); }")
external fun fsCommand(name: String, fn: (String) -> Unit)

@JsFun("(name, x, y, w, h) => { if (window.Flowstage) window.Flowstage.target(name, { x: x, y: y, w: w, h: h }); }")
external fun fsTargetRect(name: String, x: Double, y: Double, w: Double, h: Double)

@JsFun("(fn) => { if (window.Flowstage) window.Flowstage.onTweak((k, v) => fn(k, String(v))); }")
external fun fsOnTweak(fn: (String, String) -> Unit)

@JsFun("(fn) => { if (window.Flowstage) window.Flowstage.onReset(() => { fn(); }); }")
external fun fsOnReset(fn: () -> Unit)

@JsFun("(k) => { const t = window.Flowstage && window.Flowstage.tweaks; return t && t[k] != null ? String(t[k]) : null; }")
external fun fsTweak(key: String): String?

@JsFun("(label) => { if (window.Flowstage) window.Flowstage.state(label); }")
external fun fsState(label: String)

/** Name this element for flows and canvas arrows. Compose px ÷ devicePixelRatio = CSS px (the viewport fills the page). */
fun Modifier.fsTarget(name: String): Modifier = onGloballyPositioned { c ->
    val r = c.boundsInWindow()
    val d = window.devicePixelRatio
    fsTargetRect(name, r.left / d, r.top / d, r.width / d, r.height / d)
}
```

Wire it once at startup: `fsCommand("arrive") { director.send(Cmd.Arrive) }`, `fsOnReset { director.send(Cmd.Reset) }`.
Read the start state from `window.location.hash` so every canvas screen is a URL (`#/stop?state=inProgress`).
Theme: read `document.documentElement.getAttribute("data-fs-theme")` at start; size: the iframe is the device viewport.
Wasm boots slowly, so set `"readyTimeout": 6000` in `app`. Flow steps wait up to 6 s for a command to be registered.

### Flutter web

Use `dart:js_interop` with the same calls (`globalContext['Flowstage']`). Register targets from `GlobalKey` → `RenderBox.localToGlobal` (logical px = CSS px).
Use commands for actions.

## Real backends

Flows must replay deterministically. Point the app at a mock or seeded backend in Flowstage (`if (window.Flowstage?.active) useMocks()`), and give `onReset` a way to reseed it.
