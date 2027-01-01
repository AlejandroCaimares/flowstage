# Flowstage for Figma Desktop

From a running local project, choose **Figma** in the top bar, then **Install or update the plugin → Download Figma plugin**. Extract the ZIP into a permanent folder. For an update, replace the four files in the existing plugin folder, then close and relaunch the plugin. Restart older Flowstage servers after updating the workspace.

Open a design file. Choose **Plugins → Development → Import plugin from manifest…** and select this folder’s `manifest.json`. Launch **Plugins → Development → Flowstage**. No build step is needed.

## Update original layers from a link import

When you create a project in Home by pasting a link, keep it connected. In **Figma** in the top bar, expand **Push with the desktop plugin** and pair with the original file. Choose **Review source edits in Figma** to send supported edits from the generated screen trees and Design drafts. **Send as plugin screens** uses the separate export workflow.

Check the file key shown in the plugin against the file URL. Select the original frames on the current page, check the edits to apply (or **All edits**) and choose **Apply**. Repeat for other pages. The plugin checks the original layer IDs, names and values. It supports plain text with one font, font size, opacity, uniform radius and simple opaque solid fills. Bound values and conflicting edits require separate review. Use Figma Undo to revert. Back in Flowstage, check for changes and apply the matching updates to refresh the comparison baseline.

## Start from a Figma file

1. Run `flowstage home` on localhost port 4400. In a source checkout use `node bin/flowstage.mjs home`. Add a Projects location if this is your first launch.
2. Open your design file and launch Flowstage. Choose **Create a Flowstage project**. If an existing project reconnects, choose **Disconnect** first.
3. Choose the current selection, one or more pages, or the entire file. Frames you already selected are offered first. Page imports use visible top-level frames, sections, components, component sets and instances. Local variables from the whole file are included for all scopes.
4. Keep **Editable** to reconstruct supported layers in HTML and CSS, or choose **Reference** for image-backed screens or **Agent build** to queue a local build task with the references. An agent must pick up the task to implement working screens.
5. Choose **Continue**. The plugin reads the frames and opens a local browser window. Check the frames, the project name and the folder there, then choose **Create project**. Nothing is saved before that. A taken name gets a number, and existing folders are protected.

Home registers and starts the project, opens Canvas with **Figma** connected in the top bar, and hands the connection to the new workspace on a supported port. With remembering enabled, the file's saved pairing switches to the new project. The import keeps original node IDs in the specs. Original Figma frames stay unchanged. They remain references until implemented and exported as linked frames. Project pairing alone does not make arbitrary Figma layers editable from Flowstage.

## Update an editable project from Figma

1. Open the editable project and choose **Figma** in the top bar. Open the original file in the plugin.
2. Select the original frames. In **Import**, choose **Selection** and **Send to Flowstage**. You can also send a page or file.
3. In Flowstage, review the layer changes and clear any screens you want to skip. Choose **Update selected screens**, then **Reload workspace**.

The comparison uses the last imported layer tree, the current tree in `app/screens.json` and the incoming frame. Independent changes merge. For a conflicting property, compare the last synced value with **Flowstage** and **Figma**. Choose one value per property or uncheck that screen. Ambiguous structural changes, including deleting a locally edited layer, stay blocked. Resolve those on one side and send again. Leave `figmaBase` untouched. Original PNGs and specs stay in place. New previews use separate files. Screen IDs and routes stay stable through renames. The importer leaves variable definitions and token files alone.

### Review screen and navigation changes

- Send a selection, page or file to add frames, rename screens, resize their devices, move Canvas placements and update click destinations. Send both endpoints for a new link. The review also lists changes to layers moving between parents. Select structural changes explicitly.
- **Entire file** checks known node IDs for removal. Hidden, nested, unselected and filtered frames still in the file are kept. Removing a confirmed missing screen requires explicit selection. Choose another start or cover screen first and update dependent links in the same batch. Screens with local changes or attached Canvas objects may require manual reconciliation.
- The importer checks local changes before replacing generated links, flows or placements. It validates the resulting project before saving. **Undo latest** restores the files changed by that batch together. The original import is retained in `figma-specs.json`. Keep `figmaFrame` and `figmaBase` intact in `app/screens.json`.

Editable import review stores a random identifier in Figma plugin data. The project records that identifier and original node IDs. Duplicated Figma files can inherit plugin data, so check the source file before applying. Older projects without an identifier need a fresh editable import. Pairing alone does not link existing source code.

### Watch original frames

Select the imported frames on one page and turn on **Watch selected frames** in **Import**. The plugin sends an initial review, then checks their visible layer descriptions every eight seconds. Changing your selection does not change the watched frames. To watch different frames, turn watching off and back on. Changing pages, losing a watched frame or disconnecting stops the watch. Keep the plugin open, and the connection dialog open or hidden. Send manually for image-only changes, variable-only edits or artwork that has the same layer description.

In Flowstage, opt into **Auto-save watched text and style changes** after the first matching review. The setting applies to that watch only. Only changes to existing text and supported style values qualify. New layers, layout edits, conflicts, image-only updates and larger projects stay in review. The two automatic transfer directions are mutually exclusive in the dialog. If another update arrives during review, choose **Review latest** to replace the pending comparison.

**Recent screen updates** keeps up to five prior screen data snapshots within a 32 MiB budget while the workspace server runs. **Undo latest** restores one snapshot and turns off watched auto-save. Undo stops if the saved data has since changed. Reopening the dialog retains history, restarting the server clears it. Figma's own Undo handles changes made in Figma.

## Connect a project

1. Start the project with `flowstage dev` on a port between 4400 and 4499. Use the local workspace in a browser.
2. Choose **Figma** in the top bar. Choose **Copy code**, then **Connect existing project** in the plugin, and paste. It connects as soon as the code is pasted. Check the project name and port.
3. Keep the plugin and the Flowstage tab open while you work. The panel hangs under the **Figma** button and doesn’t block the workspace. Close it with × or Esc and Figma stays connected. A green dot on the button means connected; a blue one means Figma changes are waiting for review. Hover for the details. **Disconnect** ends the session. **Remember this file on this device** saves a pairing for the same browser, project folder, port and plugin on this device. Reopen the dialog and launch the plugin to reconnect. Use **Forget pairing** in Flowstage to rotate the code.

**Disconnect** or closing the tab ends the live session. Closing the panel doesn’t. The pairing key stays in browser and plugin storage when remembered. The design contains a lookup ID. Moving the project or changing ports requires a new pairing.

The pairing code grants access to the transfer while the dialog is open or hidden. Only paste it into the local Flowstage plugin. The browser and plugin exchange data through the project's loopback WebSocket. No Figma API token or MCP server is required. A file you edit in Figma follows its normal cloud sync and sharing settings.

## Send screens to Figma

Pick one screen or all screens and click **Send to Figma**. Check the destination page and choose **Create screens** in Sync. Later sends compare the latest linked frame for each screen on that page with its saved values. **Apply updates** changes selected properties in place and can add new screens. Moving a frame on the canvas keeps its placement. Use **More options → Create a new version** for unsupported structural changes, new variables, or a separate set of frames, masters and variables.

Give interactive layers unique, stable `data-fs` names. The plugin falls back to matching selectors. Review the list after DOM or component changes. For newly exported frames, explicitly select changes to frame names, sizes, positions and simple click navigation. Link targets must be unique. Create destination frames before relinking. Custom interactions stay in Figma. A manual **All screens** send can offer to archive screens removed from the project. Archiving hides the original frame on its page. Bringing the screen back with the same ID offers to restore it. Automatic or partial sends never offer archival.

The exporter measures the current theme, tweaks and design previews at each screen’s device size. It uses the first Canvas position for each screen. Use `data-fs-component` for component roots, CSS custom properties for token bindings and `data-fs` for screen link targets. Add `data-fs-private` to omit a subtree. Visible text and images can include project data. Review what you send.

**Use Auto Layout on new screens and versions** is on by default. The plugin checks single-row grids and flex rows or columns against the measured screen. It keeps measured positions when a stack would shift the design. It carries over compatible padding and gap variables, fill sizing, edge constraints and floating overlays. Turn this off to use measured positions throughout a new export. Existing frames keep their layout. Sync can review unbound spacing changes on linked stacks.

The plugin looks for matching installed font styles and falls back to Inter. It approximates CSS with editable text, solid colors, horizontal and vertical linear gradients, shadows, per-edge borders, corner radii, SVG and readable images. Identical component appearances share masters. Complex effects, pseudo-elements, font metrics, nested layout, scroll behavior and arbitrary app logic can differ. Only supported screen links become click interactions. Catalog-only stories, comments and scripted flows are outside the screen export.

## Components and library reuse

Send a preview and open **Components**. Each row lists screen uses and gallery previews. Expand its token list for Flowstage paths, aliases and resolved values. These describe the source CSS. A mapped library instance retains its own internal bindings.

- To reuse an existing design, select one component, set, instance or section containing a single set on the current Figma page and choose **Use selection** beside its Flowstage name. **Unlink** removes the file-specific override. The choice applies to new screens and new versions. Existing frames keep their current components.
- For published assets, add `figma.library` to the [project manifest](../docs/manifest.md#figma). Explicit mappings in the file take priority. If a key, variant or required property is unavailable, check the build summary for local fallbacks.
- To include states outside the current screens, enable **Include gallery states for new components** before sending. This renders the configured gallery options for components in scope. Automatic refresh skips gallery rendering. Choose **Create a new version** to regenerate an existing set.

Use `data-fs-variant="Size=Compact, State=Default"` on a component root. Name editable text with `data-fs-text-prop="Label"`, an optional visible layer with `data-fs-visible-prop="Leading icon"` and a nested swappable component with `data-fs-swap-prop="Icon"`. Use a unique name for each property within a component. These controls are created on generated masters. A single editable text child defaults to Label. If that name is missing, the plugin uses the only text property on the mapped component. Explicit property names always require a match. Different layouts for the same axes receive a separate appearance value. New versions keep their own masters.

For instances created with this version, Sync can switch variants in place after review. The destination must match exactly one component in the original set, including any extra axes such as Context or Appearance. Auto-apply skips these changes. Review child edits after switching. Figma changes to explicitly declared axes can return through **Send for review**. The plugin translates mapped library names back to the original attribute. Changes to generated axes such as Context and Appearance stay in Figma.

Saving a variant draft previews the updated `data-fs-variant` on the matching component at its original URL. CSS that uses the attribute updates immediately, as in Brew's primary button. App logic and state transitions still need implementation. Use **Design → Send to agent** for those changes. Discarding a draft restores the original attribute unless the app has already changed it.

### Layer order

On new screens and versions, give each direct child of an Auto Layout frame a unique, stable `data-fs` name. When the app reorders the same siblings, review **layer order** and choose **Apply updates**. Existing layers keep their IDs. When the app adds or removes siblings, explicitly select **layers** and apply the reviewed change. Removed children move to a hidden archive frame on the page. Auto-apply skips reorders and pauses on pending additions or removals. Use **move layers** to move a complete set of uniquely named children between sibling Auto Layout frames. Use a new version for locked or absolutely positioned children, incompatible parents and structural changes inside instances. Figma-only structural edits stay in the file.

## Editing an imported project

Edit the layer tree in `app/screens.json` and its default variable values in `app/variables.css`. The viewer uses flexbox for supported Auto Layout stacks and CSS constraints for positioned layers. Component and variant names are available to the inspector. Supported click links navigate between imported screens. Supported vector paths render as SVG. Masks and complex groups can render as one SVG image, so their children are not independently editable. Unsupported artwork falls back to PNG crops. Screens without usable layers use the full PNG. New viewers support wrapping stacks, individual corner radii, linear and radial gradients and explicit variable modes. Imports using Inter include a local font and its license. Existing projects keep their viewer on sync. Create a fresh editable import to get the latest renderer.

On Canvas, open the screen menu and choose **Compare with Figma**. Side by side, Onion, Swipe and Highlight use the saved PNG for a local editable import without calling the Figma API. The reference shows the last imported appearance, so match the original theme and viewport before checking differences. Keep the PNGs and `figma-specs.json` for comparison. Check fonts, effects and responsive behavior before handoff. Application state and business logic still need implementation.

Import retains accessible main component IDs, library keys, variant values and property definitions in `figma-specs.json`. A reference import still requires implementation for live app behavior.

## Review edits in Flowstage

1. Send a preview from Flowstage. After editing in Figma, click the refresh icon beside **Changes** to compare against that preview. Send again from Flowstage after app changes.
2. Inspect the values in **Sync**. Use **Show in Figma** beside a layer change to select it and zoom in without changing the review. Simple text, solid colors, uniform radii, visible opacity, and local numeric and color variables can travel both ways. Layer size and position updates travel from Flowstage to Figma.

   Newly exported screens and versions also track font size, pixel line height and pixel letter spacing on editable text, plus unbound padding and nonnegative gaps on compatible Auto Layout frames. Padding excludes the inside border when it returns to CSS. Mixed fonts, percentage or automatic line heights and distributed gaps are skipped. Edit bound values through their variables. Mapped library components keep their internal styles.
3. When both sides changed, pick the **Flowstage** value to include a change in **Apply updates**, or the **Figma** value to include it in the return review. Select **Send … for review**. In Flowstage, explicitly check any replacements and choose **Save selected drafts**. A changed source or pending token draft can block a replacement. Resolve that draft and send again. Review in Design and Tokens before applying to source through the normal agent workflow.
4. When the values agree, **Confirm matches** saves the shared value for future comparisons. **History** lists the last ten updates on this page. Use Figma’s Undo immediately after a batch to reverse it.

### Optional automatic updates

Enable **Refresh the preview every 20 seconds** in the Flowstage dialog, under **Options**. After linking screens, enable **Auto-apply safe updates on this page** in the plugin. Only unambiguous Flowstage changes apply automatically. Warnings pause automatic updates. New screens, conflicts and edits returning to Flowstage stay in review. Closing either side stops the session.

## Import a design

Choose **Selection**, **Current page** or **Entire file**. Page and file imports include visible top-level frames, sections, instances and components. Generated Flowstage masters are omitted. The transfer includes local variables and visible layer specs. The local bridge sends large transfers in ordered chunks. The plugin allows up to 120 MiB of encoded previews and 128 MiB for the complete message. Split larger files into smaller selections. If the outgoing buffer stays full for 30 seconds, the sender stops and suggests a smaller selection. Reconnect after a disconnect, confirm the project and file, then send again. Pending previews and partial transfers are discarded when the plugin disconnects. Re-enable watching and automatic sync explicitly. If a save had already started, check Recent screen updates before retrying.

- **Save as new Flowstage project** is available in browsers with directory access. Pick a parent folder. Open the new `flowstage-…` folder in Flowstage. The project has PNG-backed screens with click targets, Canvas pages, layer data in `figma-specs.json` and supported variables in `tokens/figma.tokens.json`.
- **Add references to Canvas** creates an image board in the current project in Design mode. **Send to agent** queues an implementation task for that board.

Imported images provide visual references. Forms, business logic and responsive components require implementation.
