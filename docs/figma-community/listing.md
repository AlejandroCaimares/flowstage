# Figma Community listing

Everything to paste into Figma's publish form. Images: `icon.png` (128 × 128) and `cover.png` (1920 × 1080).

## Name

Flowstage

## Tagline

A design canvas for your agents

## Description

Your Figma designs, in code. Work on them in Flowstage with your coding agents, and keep them in sync with your designs in Figma.

**What you can do**

- Bring frames to the canvas. Text and layouts become editable screens in code, with your variables and prototype links.
- Put your agent to work. Choose Agent build and your own coding agent, such as Claude Code or Codex, gets the frames as a task in your local project.
- Send screens to Figma as editable layers. You review the changes before they land, unless you turn on Auto-apply.
- Bring Figma edits back to the canvas. When both sides changed, you pick which value to keep.
- Reuse your own Figma components for the screens Flowstage creates.

**You need the free Flowstage app**

This plugin works together with Flowstage, a free, open-source app that runs on your computer (Node.js 22 or newer). Without it the plugin can't create or sync projects.

1. Install Flowstage: https://github.com/AlejandroCaimares/flowstage#readme
2. Run `flowstage home`.
3. Select frames in Figma, run the plugin and choose Create a Flowstage project.

Setup and full guide: https://github.com/AlejandroCaimares/flowstage/blob/main/figma-plugin/README.md

**Your files**

The plugin connects only to Flowstage on your computer (localhost, ports 4400 to 4499). It has no account, no analytics and no remote server. It reads the frames you choose and the file's local variables. Agents work on the project on your computer: the plugin gives them no access to your Figma file. An agent you use may send project content to its own provider. It changes the file only when you choose Create screens, Apply, or turn on Auto-apply.

## Category

Pick the closest one offered, such as prototyping or design-to-code.

## Support contact

Your choice. It is public. The GitHub issues page works: https://github.com/AlejandroCaimares/flowstage/issues

## Before you publish

1. Merge this branch to `main`. The install command and the guide linked above come from there.
2. Turn on two-factor authentication in Figma.
3. In Figma Desktop, create a new plugin under **Plugins → Development** to get an id. Put it in `figma-plugin/manifest.json` in place of `flowstage-local-link`. Never change it again: Figma keeps saved plugin data per id, so files linked with the old id have to be linked again.
4. Test the plugin with the new id: create a project, send screens back, apply a change.
5. Choose **Publish** and paste the fields above.
6. Once it is live, link to the Community page from the connection dialog (`host/figma-exchange.js`) and Home (`home/home.js`) in place of the ZIP.

## What a reviewer may ask about

- **Localhost access.** The manifest lists `ws://localhost:4400` to `4499` and says why. Figma's docs ask for a reason when a plugin lists local servers.
- **The companion app.** Figma has no published rule that names companion apps. The description says up front that one is needed.
- **Agent build.** It saves the chosen frames in the local project and queues a task for the user's own coding agent there. Figma may turn down plugins that give AI tools programmatic access to files outside its own MCP server. The agent works on the local project and never gets access to the Figma file through this plugin. If a reviewer objects, say that first. Agent builds can also be started from Flowstage itself, so the option can leave the plugin without changing the offer.
- **Watch selected frames.** Off by default. It checks the chosen frames every eight seconds while the plugin is open.
