# Sharing: live, a published link, or a zip

Three ways, from most to least live. Don't share, publish or upload anything unless the user asks.

## Working together live

`flowstage dev <dir> --host` prints a network link with an access code; guests get presence, live cursors, follow and live comments, but cannot write the project. Give the user the printed link; a tunnel (cloudflared) reaches people outside the network. Only add `--host` when they ask to share live.

## Publishing a link

When they ask to share it online, send it to someone, or "host it": the user can press **Share** › **Publish** on a host card (with a **Log in** button when needed); from the terminal: `flowstage publish <dir> --to cloudflare|netlify|vercel|github|gitlab`.

- Ask which host if they haven't said; Cloudflare is the default suggestion (free, saves comments, checks the code, and the only one where the published link is live: presence, cursors, follow and instant comments, through a Worker + Durable Object room). Netlify, Vercel, GitHub and GitLab links have comments but no presence. GitLab Pages publishes through CI: the copy goes to a `flowstage-pages` branch with a `pages` job, and the link works once that pipeline finishes (gitlab.com needs CI runners available on the account). A first Cloudflare publish on an account without a workers.dev address fails with a message: the user opens Workers & Pages in the Cloudflare dashboard once to pick one.
- It prints the link and an access code; give the user both, plus the link with `?code=` in it. Same code on every republish (`--new-code` for a new one, `--code "a few words"` for your own passphrase, `--open` for none). GitHub and GitLab can't check a code, so their copy is encrypted with it (12 characters by default; give the user the link with `#code=` in it, not `?code=`); they need `--repo <git remote>` when the project has no `origin`. To take a link down: `flowstage unpublish [--to host] --yes` (GitHub deletes `gh-pages`; GitLab replaces the copy with a "no longer published" page and the user can remove the Pages site under Deploy › Pages; Cloudflare/Netlify/Vercel hold live data, so it prints how to delete them and `--forget` drops them from the list).
- The first run of a host logs in through its CLI in the browser: if it fails because of a login, tell the user to run `! npx wrangler login` (or `! npx netlify-cli login`, `! npx vercel login`) and retry.
- Vercel needs storage connected once (project › Storage › Upstash Redis) for comments; publish says so.
- `.flowstage/published.json` holds the code and an owner token: never commit or print the token.
- Before "go through my comments", run `flowstage comments pull <dir>` so comments from published links are in.

## A shared copy (folder or zip)

The user clicks **Share** in the header (export, download the zip, open the copy), or `flowstage export <dir> [--zip] [--pictures]` writes a static copy (`<dir>/flowstage-export/`) that works on any static host; check it with `flowstage serve <folder>` + `shot`.

- An `app.url` app needs its static build: `--app <dist>` or `app.build`.
- Hosting it somewhere is the user's call: hand them the folder or zip unless they name a host.
- The zip opens without hosting: it unzips to `<Name> prototype/` with `Open on Mac`, `Open on Windows`, `How to open.txt` and `files/` (the copy); the recipient double-clicks the launcher for their computer (a local server through Node, Perl or PowerShell). Double-clicking `index.html` can't work, so tell people that.
- Viewers' comments come back as files: `flowstage comments import <file> --dir <dir>`.
- Add `flowstage-export/` to `.gitignore`.
