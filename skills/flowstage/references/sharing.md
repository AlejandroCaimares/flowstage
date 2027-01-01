# Sharing: live, a published link, or a zip

Three ways, from most to least live. Don't share, publish or upload anything unless the user asks.

## Working together live

`flowstage dev <dir> --host` prints a network link with an access code; guests get presence, live cursors, follow and live comments, but cannot write the project. Give the user the printed link; a tunnel (cloudflared) reaches people outside the network. Only add `--host` when they ask to share live.

An app with its own dev server (`app.url` on localhost) reaches guests through Flowstage on a second port (the host's port + 1000, or `--proxy-port <n>`), behind the same code, HMR included; its dev server can stay on localhost (no `vite --host` needed).

## Open on a phone or tablet

When the user wants to see it on their phone: tell them to choose **Share → Open on device** (top right) and scan the QR code. (From the terminal the same link is `http://<lan-ip>:<port>/?key=<code>#/device` once the server runs with `--host`.)

- The sheet puts the server on the Wi-Fi if it isn't yet (a local-only switch that adds an access code; anyone on the Wi-Fi with the code can open it, until the server stops). Don't switch it on for them unprompted.
- `#/device` shows the app alone, full screen at the phone's real size, safe areas reported to the app as `--fs-safe-top` / `--fs-safe-bottom` (the same variables a drawn device sets). `#/device?screen=<id>` starts on a screen.
- Mirroring: **This screen drives** (default) — the phone follows the desktop's screen in Prototype and its flow step in Flow (caption at the bottom, no finger). **Phone drives** — the desktop's frame follows the phone's route at the phone's size. Toggle in the sheet or with the tab on the phone's right edge. Only the app's URL follows (route, query, hash); state the app keeps in memory does not. Apps on another origin need the bridge for the phone to report where it is.
- Phone not on the same Wi-Fi: a tunnel. One tunnel reaches one port, so an `app.url` app needs two: one to the host port, one to the app proxy port, then restart with `--app-tunnel <the second tunnel's URL>`. The access code is a cookie per hostname: with two different tunnel hostnames the app's frame is a third party and Safari won't send it, so for an iPhone use `tailscale serve` with both ports on one hostname (e.g. `tailscale serve --bg --https=443 http://localhost:4400` and `--https=8443 http://localhost:5400`, then `--app-tunnel https://<machine>.<tailnet>.ts.net:8443`). `app.serve` apps need one tunnel: they are served by the host itself.
- Camera, location and clipboard in the app need HTTPS: a tunnel or `tailscale serve`, not the plain Wi-Fi link.

## A video of a flow

When the user wants a video (a demo, a walkthrough, something to post): tell them to open the flow, press **Record video** (top right in Present, the round button in the Flow player bar, or `Shift+R`) and pick this tab (Chrome, Edge) or this window (Firefox, Safari). It switches to Present, counts down, plays the flow from step 1 to the end and stops itself a second later; `Esc` stops early. The file (`<project>-<flow>.mp4` or `.webm`) is offered for download in the browser; nothing is uploaded.

- It's the person's browser asking to share the screen, so an agent can't start it from the terminal.
- It needs `localhost` or `https`. On a plain-http Wi-Fi link (`dev --host` guests) and on phones there's no Record button; Present suggests the computer's screen recorder (`Cmd+Shift+5` on a Mac, `Win+Alt+R` on Windows).
- Pick a **Background** in Present before recording to match the demo. **Frame** and **No frame** use the same background. Flowstage's own controls are hidden while it records. The video shows whatever was on screen: remind them to check it before sharing.

## Publishing a link

When they ask to share it online, send it to someone, or "host it": the user can press **Share** › **Publish** on a host card (with a **Log in** button when needed); from the terminal: `flowstage publish <dir> --to cloudflare|netlify|vercel|github|gitlab`.

- Ask which host if they haven't said; Cloudflare is the default suggestion (free, saves comments, checks the code, and the only one where the published link is live: presence, cursors, follow and instant comments, through a Worker + Durable Object room). Netlify, Vercel, GitHub and GitLab links have comments but no presence. GitLab Pages publishes through CI: the copy goes to a `flowstage-pages` branch with a `pages` job, and the link works once that pipeline finishes (gitlab.com needs CI runners available on the account). A first Cloudflare publish on an account without a workers.dev address fails with a message: the user opens Workers & Pages in the Cloudflare dashboard once to pick one.
- It prints the link and an access code; give the user both, plus the link with `?code=` in it. Same code on every republish (`--new-code` for a new one, `--code "a few words"` for your own passphrase, `--open` for none). GitHub and GitLab can't check a code, so their copy is encrypted with it (12 characters by default; give the user the link with `#code=` in it, not `?code=`); they need `--repo <git remote>` when the project has no `origin`. To take a link down: `flowstage unpublish [--to host] --yes` (GitHub deletes `gh-pages`; GitLab replaces the copy with a "no longer published" page and the user can remove the Pages site under Deploy › Pages; Cloudflare/Netlify/Vercel hold live data, so it prints how to delete them and `--forget` drops them from the list).
- The first run of a host logs in through its CLI in the browser: if it fails because of a login, tell the user to run `! npx wrangler login` (or `! npx netlify-cli login`, `! npx vercel login`) and retry.
- Vercel needs storage connected once (project › Storage › Upstash Redis) for comments; publish says so.
- `.flowstage/published.json` holds the code and an owner token: never commit or print the token.
- Before "go through my comments", run `flowstage comments pull <dir>` so comments from published links are in.

## A video of a flow

For people who won't open a link at all (a ticket, a chat, a slide): `flowstage video <flow-id> <dir> [--out file.mp4]`.

- Headless Chrome (any Chromium) plays the flow in Present with captions and the finger, after a 2 s title card (project, flow title, blurb; `--no-card` to skip it). ffmpeg encodes it: MP4 by default with a chapter per step, `--format webm`, or `--format gif` (15 fps, 960 wide at most; it warns above 15 MB). `--all` writes one file per flow into `flowstage-videos/` (or `--out <folder>`); each flow plays in a fresh browser profile, so what one saved in the app can't change the next.
- `--size 1920x1080` (default; above 1920 wide the screencast may drop frames), `--speed 2` (applied at encode time; holds shrink with it), `--theme dark`. Use `--background light` or `--background "#ffde59"` for the stage and title card. The CLI defaults to `present.background` from the project, then Dark.
- It starts its own server on localhost (a free port, not on the network, nothing written in the project) and stops it after; `--port <n>` records from a dev server already running instead.
- A step that fails stops the recording: it prints `Step N: message`, exits 1 and writes nothing.
- No ffmpeg: it says how to install it (`brew install ffmpeg`, `winget install ffmpeg`, `sudo apt install ffmpeg`) and writes `<name>-frames/` with an `index.html` that plays the frames at their timings, offline in any browser.
- The video shows whatever data the app showed while recording: tell the user to check it before sharing. Nothing is uploaded.

## A shared copy (folder or zip)

The user clicks **Share** in the header (export, download the zip, open the copy), or `flowstage export <dir> [--zip] [--pictures]` writes a static copy (`<dir>/flowstage-export/`) that works on any static host; check it with `flowstage serve <folder>` + `shot`.

- An `app.url` app needs its static build: `--app <dist>` or `app.build`.
- Hosting it somewhere is the user's call: hand them the folder or zip unless they name a host.
- The zip opens without hosting: it unzips to `<Name> prototype/` with `Open on Mac`, `Open on Windows`, `How to open.txt` and `files/` (the copy); the recipient double-clicks the launcher for their computer (a local server through Node, Perl or PowerShell). Double-clicking `index.html` can't work, so tell people that.
- Viewers' comments come back as files: `flowstage comments import <file> --dir <dir>`.
- Add `flowstage-export/` to `.gitignore`.
