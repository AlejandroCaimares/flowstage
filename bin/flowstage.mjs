#!/usr/bin/env node
// Flowstage: Prototype · Canvas · Flow for any app that renders in a browser.
// Zero dependencies. See README.md and docs/manifest.md.

import fs from 'node:fs';
import path from 'node:path';
import { c } from './cli-common.mjs';

export { checkManifest } from './manifest.mjs';

// ---------- args ----------
function parseArgs(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const [k, v] = a.slice(2).split('=');
      if (v !== undefined) out[k] = a.slice(a.indexOf('=') + 1);
      else if (['dry-run', 'discover', 'json', 'yes', 'ignore-scripts', 'write'].includes(k)) out[k] = true;
      else if (argv[i + 1] && !argv[i + 1].startsWith('--')) out[k] = argv[++i];
      else out[k] = true;
    } else out._.push(a);
  }
  return out;
}

// ---------- main ----------
const HELP = `${c.bold('flowstage')}: Prototype · Canvas · Flow for any app that runs in a browser

  flowstage diff <screen> [dir] --from <ref> [--to <ref>|working] [--out dir]
      Compare captures of an app.serve screen across revisions (requires Chrome).
  flowstage dev [dir] [--port <n>] [--open] [--no-app] [--no-cover] [--host [--key code | --no-key] [--proxy-port <n>] [--app-tunnel <url>]]
      Serve the host for <dir>/flowstage.json on the project's saved port (picked once, from 4401); start app.command if it is set.
      --host lets people on your network (or a tunnel) join, with live cursors, presence and follow.
      With --host, an app.url on localhost reaches guests through Flowstage on its own port (port + 1000, or --proxy-port <n>),
      behind the same code, HMR included. Through a tunnel: tunnel that port too and pass --app-tunnel <its https URL>.
      Open on device (top right in the browser) switches the network on later and shows a QR code for a phone.
  flowstage import <folder> [--dry-run] [--json] [--app <path>] [--port N]
  flowstage import <git-url> [--into <dir>] [--branch <name>]
  flowstage screens find [dir] [--json] [--write]
  flowstage trust <project>
  flowstage install <project> [--yes] [--ignore-scripts]
  flowstage init [dir] [--stack html|react|<other>] [--name "My app"] [--design-system] [--kit wireframe|flows|devices]
      Scaffold a project (html and react have templates; other stacks get a manifest only).
      --design-system: a design-system repo with Tokens, Components and Docs pages, and no screens or flows.
  flowstage check [dir]
      Validate flowstage.json.
  flowstage home [--port 4400] [--open]
      Your projects in one place (like a file browser): open, start, stop, host, publish, folders. Each project runs on its own saved port.
  flowstage desktop [--install [--dock]]
      Open Projects in your default browser on macOS, or install Flowstage.app in ~/Applications.
  flowstage projects [--json] · flowstage add <dir> · flowstage scan [folder] [--add] · flowstage remove <dir|id>
      The list of projects on this computer (~/.flowstage/projects.json): what's there, running, on which port.
  flowstage install-skill [--agent claude,codex,opencode,cursor,gemini,copilot,windsurf|all] [--copy] [--force] [--remove] [--dock]
      Put the agent skill where your agents find it (default: every agent installed here). Links to this folder; copies from npx.
      On macOS, an interactive install offers to add Flowstage to the Dock. --dock opts in for scripted installs.
  flowstage where · flowstage --version
      The folder this Flowstage runs from (docs/manifest.md, examples/ are in it) · its version.
  flowstage export-image [dir] [--page id] [--section id] [--format png|pdf] [--scale 2] [--theme name] [--out file]
      Export a Canvas page or section as an image or PDF.
  flowstage setup-browser [--yes] [--channel stable] | --remove
      Install or remove the managed Chrome headless shell for screenshots and video.
  flowstage shot [#/canvas | #/flow/<id>?step=3 | url] [--out file.png] [--size 1600x1000] [--wait 5000] [--clicks x,y;x,y] [--hover selector] [--eval js]
      Screenshot the running host in headless Chrome (real time) and list console errors.
  flowstage tokens [dir] [--json] [--live]
      The design tokens from the project's token files (W3C DTCG, Tokens Studio, Style Dictionary; "tokens" in flowstage.json,
      or found in tokens/), with their modes. --live also reads the app's CSS custom properties in each theme (needs Chrome)
      and matches them: by name, then colours by value; what is only in code and only in files is listed.
  flowstage tokens export [dir] --format dtcg|css [--out file]
      Write the tokens as one DTCG file (modes kept) or as CSS custom properties (:root plus [data-fs-theme] per mode).
  flowstage tokens lint [dir] [--json] [--fix-task]
      Find hard-coded styles that match tokens. --fix-task sends the findings as one agent task.
  flowstage components [dir] [--discover [--write]] [--json]
      Every named component in the app and the screens that use it, read from each screen's live React, Vue or
      Svelte tree (needs Chrome). Renames in components.renames are applied; canvas-rendered apps report unavailable.
  flowstage a11y [dir] [--screen id[,id]] [--theme name|all] [--json] [--fix-task]
      Accessibility checks per screen in headless Chrome (WCAG 2.2): text contrast (4.5:1, large text 3:1), tap
      targets under 24×24 (and under 44×44 on touch devices, as a warning), controls and links without a name, images
      without alt, fields with only a placeholder. Exits 1 on any failure. --fix-task sends one agent task per screen.
  flowstage figma import <file-url> [--frames ids] [--into dir] [--stack react|html|vue|next]
      Add Figma frames to a board and queue tasks to build the screens.
  flowstage figma import <file.fig> [--frames ids] [--into folder] [--name name]
      Make a project of editable screens from a file saved with File → Save local copy. No Figma account needed.
  flowstage figma new <figma-link> [--into folder] [--name name] [--agent]
      Make a project of editable screens from a Figma link. The first time, it opens Sign in with Figma in the browser.
      --agent also queues the responsive build.
  flowstage figma app
      Turn on Sign in with Figma, once: save the client ID and secret of your Figma app on this computer (mode 0600).
  flowstage figma login|logout|status|pull|sync [dir]
      Connect a Figma file (configure "figma" in flowstage.json). login reads a personal access token from stdin and
      saves it in ~/.flowstage/credentials.json (mode 0600); FIGMA_TOKEN wins. The token stays on this computer's
      server: it is never written to the project, exports, published copies, logs or the browser. pull reads the
      Variables API (Enterprise-only) or figma.tokens.file; sync asks the agent, through the Figma MCP, to write that
      file as DTCG. On a 403 the Tokens page offers the export-file and agent routes.
  flowstage video <flow-id> [dir] [--out file] [--size 1920x1080] [--format mp4|webm|gif] [--speed 1] [--theme light|dark] [--iteration 2] [--background preset|hex] [--no-card] [--port <n>] [--all]
      Record a flow as a video for people who won't open Flowstage: headless Chrome plays it in Present, ffmpeg encodes it
      (mp4 with a chapter per step; gif ≤ 960 wide). Starts its own server on localhost (or --port: use a running one).
      --all: one file per flow into --out (default flowstage-videos/). No ffmpeg: a folder of frames with a player page.
  flowstage export [dir] [--out folder] [--app <build folder>] [--pictures | --no-pictures] [--zip [file.zip]] [--no-comments] [--force]
      Write a shared copy: plain files for any static host (Prototype, Canvas, Flow, comments).
  flowstage serve [folder] [--port 4500] [--open]
      Serve a shared copy locally, to look at it before sharing.
  flowstage publish [dir] --to cloudflare|netlify|vercel|github|gitlab [--code <code> | --open | --new-code] [--name <site>] [--pictures] [--app <build>]
      Add --handoff [--handoff-version <label>] [--include-comments] for a Dev Mode snapshot without live comment sync.
      Put the shared copy online and print its link and access code. Comments people leave there save on the host
      (cloudflare, netlify, vercel). github and gitlab can't check a code, so the copy is encrypted with it (12 characters, or your own
      --code "passphrase"); --open skips that. Uses the host's own CLI (npx) with your login.
  flowstage unpublish [dir] [--to host] --yes
      Take a published link down (github: deletes gh-pages; gitlab: replaces the copy with a "no longer published" page).
      Cloudflare/netlify/vercel hold live data: it prints how to delete them, then --forget drops them from the list.
  flowstage comments pull [dir]
      Bring the comments left on your published links into comments.json (and send your replies back). flowstage dev does it every 2 minutes.
  flowstage comments [dir] [--all] [--json]
      List the comments on a project (open ones; --all includes resolved).
  flowstage comments import <file.json …> [--dir project]
      Merge comments sent back from a shared copy into comments.json.
  flowstage status [dir] [--json]
      The review status of every screen and flow (Draft, In review, Approved, Changes requested), who set it and when,
      and "changed since approved" when its flowstage.json entry changed after the approval.

  For agents (talk to the running dev server; --as <name> (default: the agent harness's name), --dir <project>, --url/--port):
  flowstage who [--json]                                   who is here, where, what their cursor is on
  flowstage go '#/flow/<id>?step=3'                        go there (people following you come along)
  flowstage targets <screen> [--json]                      the element names on a screen (to point at or pin to)
  flowstage point <screen|app> [<target>|x,y] ["caption"]  point at an element with a caption (--clear hides it)
  flowstage comment <screen> <target|x,y> "text"           comment on a screen (--flow <id> --step <n> [--on <app>] for a step)
  flowstage reply <#n|id> "text" · flowstage resolve <#n|id> [--reopen]
  flowstage comment --flow <id> [--step <n>] "text"       a note on a whole step, or the whole flow (no pin)
  flowstage tasks [dir] [--all] [--json]                   comments people left for the agent, with the element under each pin
  flowstage task start|ask|done|reopen <#n> ["text"]       move a task along (done "what changed", ask "question")
  flowstage watch [--json] [--quiet]                       stream comments, replies and people as they happen
  flowstage wait [dir] [--json] [--timeout <min>]          wait for "Send to agent", print what was sent, exit
`;

async function main(args) {
  const cmd = args._[0];
  const root = path.resolve(import.meta.dirname, '..');
  if (cmd === 'version' || (!cmd && (args.version || args.v))) {
    return console.log(JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version);
  }
  if (cmd === 'where') return console.log(root);
  if (!cmd) return console.log(HELP);
  if (cmd === 'check') return (await import('./check.mjs')).check(args);

  // Agent commands can run without loading the dev server or browser tooling.
  const { agentCommands } = await import('./agent-commands.mjs');
  if (Object.hasOwn(agentCommands, cmd)) return agentCommands[cmd](args);
  const { workspaceCommands } = await import('./workspace.mjs');
  if (Object.hasOwn(workspaceCommands, cmd)) return workspaceCommands[cmd](args);
  console.log(HELP);
  process.exitCode = 1;
}

main(parseArgs(process.argv.slice(2))).catch((e) => {
  console.error(c.red(e.message || e));
  process.exit(e.exitCode || 1);
});
