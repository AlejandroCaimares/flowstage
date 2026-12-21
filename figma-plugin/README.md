# Flowstage for Figma Desktop

Open a design file. Choose **Plugins → Development → Import plugin from manifest…** and select this folder’s `manifest.json`. Launch **Plugins → Development → Flowstage**. No build step is needed.

## Connect a project

1. Start the project with `flowstage dev` on a port between 4400 and 4499. Use the local workspace in a browser.
2. Choose **Share → Connect to Figma**. Copy the pairing code into the plugin. Check the project name and port.
3. Keep the dialog open for the transfer. Closing it invalidates the code. Reopen the dialog for a fresh session.

The pairing code grants access to the transfer while the dialog stays open. Only paste it into the local Flowstage plugin. The browser and plugin exchange data through the project's loopback WebSocket. No Figma API token or MCP server is required. A file you edit in Figma follows its normal cloud sync and sharing settings.

## Send screens to Figma

Pick one screen or all screens. Review the list in Figma and choose **Create editable version**. Each export adds new frames, component masters and a local variable collection on the destination file. Earlier versions remain available. Use a fresh page to separate iterations.

The exporter measures the current theme, tweaks and design previews at each screen’s device size. It uses the first Canvas position for each screen. Use `data-fs-component` for component roots, CSS custom properties for token bindings and `data-fs` for screen link targets. Add `data-fs-private` to omit a subtree. Visible text and images can include project data. Review what you send.

The plugin approximates CSS with measured frames, text in Inter, solid colors, borders, radii, SVG and readable images. Identical component appearances share masters. Complex effects, pseudo-elements, font metrics, nested layout, scroll behavior and arbitrary app logic can differ. Only supported screen links become click interactions. Catalog-only stories, comments and scripted flows are outside the screen export.

## Review edits in Flowstage

Choose **Linked edits on page → Send for review**. The plugin compares the last matching frames in page layer order and local numeric and color variables with their saved values. Review simple text, solid colors, uniform corner radii and variable changes. If the source changed independently, Flowstage skips the conflicting property. Select **Save selected drafts** to review results in Design and Tokens. Apply code changes through the normal agent workflow.

This is a manual exchange. Re-export after changes to establish a new baseline. Moving a project folder changes its local identity.

## Import a design

Choose **Selection**, **Current page** or **Entire file**. Page and file imports include visible top-level frames, sections, instances and components. Generated Flowstage masters are omitted. The transfer includes local variables and visible layer specs. Messages are limited to 32 MiB. Split large files into smaller selections.

- **Save as new Flowstage project** is available in browsers with directory access. Pick a parent folder. Open the new `flowstage-…` folder in Flowstage. The project has PNG-backed screens with click targets, Canvas pages, layer data in `figma-specs.json` and supported variables in `tokens/figma.tokens.json`.
- **Add references to Canvas** creates an image board in the current project in Design mode. **Send to agent** queues an implementation task for that board.

Imported images provide visual references. Forms, business logic and responsive components require implementation.
