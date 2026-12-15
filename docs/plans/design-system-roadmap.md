# Shared design systems, components and generation

Consolidated proposal · 2026-12-14 · Extends [Phase C](phase-c-design-system.md)

## Implementation status

The current implementation is documented in [the manifest reference](../manifest.md#discovering-react-components). Backlog checkboxes cover the complete scope of each item. A partially implemented item stays open.

| Area | Available now | Remaining work |
| --- | --- | --- |
| Libraries | Connect on populated pages, choose a file-copy mode, pin a copy add reference catalogs, list local consumers and undo pulls | Per-asset updates, package version management, reviewed publishing and deeper cross-project impact |
| Discovery | JSX, TSX, Vue and Svelte scan, Vite gallery generation, named package imports and provider hooks | Semantic type resolution, automatic provider inference and catalog deduplication |
| Components and Canvas | Details, source suggestions, props, usage, linked instances, drag and drop, sizing, theme, duplicate, configure and compare local visual baselines | Anatomy, lifecycle, interaction coverage and accessible state reports |
| Generation | Token-based Web Component templates and agent tasks with a brief, partial library inventory, checks and selection context | Automatic enforcement, reviewable alternatives, compliance reports and shared promotion |
| Tokens | Contrast by mode, sRGB ramps, platform color expressions, downstream aliases, JSX matches and local screen color trials | Spacing and type scales, bulk edits, version history, restoration and full platform output |
| Docs | Markdown editing, conflict checks, live embeds, relative heading links and command search, guide templates and inline flow playback | Editorial metadata, AI refresh and advanced examples |
| Patterns | Named project-local compositions with reusable layout and props, connected HTML screens and playable flows | Shared pattern catalogs, extraction and native framework screen generation |
| Health | File token checks, unresolved board previews, guide embed counts and agent review | Unified status across live scans, stale coverage and automated fix verification |

## Original baseline

Flowstage registers design systems and connects them during project creation or from an empty Tokens, Components or Docs page. The [library link](../manifest.md#library) identifies one system. Folder and Git connections copy supported tokens, documentation and built Storybook previews. Pulls preserve local token overrides and skip edited docs. A built Storybook supplies previews. Consuming its underlying component code requires a separate source or package connection. Figma, Storybook URLs and DESIGN.md have source-specific capabilities.

Existing tools include token editing, aliases, themes, brands, import/export, Figma drift and usage scans. Storybook and app galleries supply live previews. Storybook controls, state grids, comparison, runtime component inspection and screen usage depend on available metadata and bridge access. Markdown cards, Layers navigation, lint, accessibility checks and agent tasks provide the other building blocks.

## Proposed backlog

Every checkbox tracks an extension to the baseline. The order below groups related capabilities. Delivery order follows at the end.

### 1. Shared libraries and project setup

- [ ] Create a system from scratch with agent-generated foundations or register existing sources. Combine local folders, Git, installed packages, Figma, Storybook, token exports, CSS, Tailwind, Markdown, DESIGN.md, uploaded components and running screens.
- [ ] Connect or manage libraries from populated projects. Support multiple libraries per project and multiple consumers per library. Show each source's capabilities, permissions and connection health.
- [ ] Offer Linked for shared consumption, Extended for shared plus local additions and overrides, and Detached for an independent snapshot. Propose Extended as the default for new connections. Preserve existing links until explicitly migrated.
- [ ] Group shared and local tokens, components, patterns and docs by origin. Use stable source IDs, explicit override mappings and conflict resolution for duplicate names.
- [ ] Consume actual component exports from a workspace or package using the app's build system. Keep preview-only sources usable and label them clearly.
- [ ] Show connected projects, inventory, installed and available versions. Support update notifications, version pinning, diffs, conflict review, selective adoption and rollback. Preview cross-project impact before upgrading.
- [ ] Promote local assets and dependencies into the shared library through a reviewed change. Check compatibility and permissions. Keep ordinary pulls one-way.

### 2. Repository discovery and previews

- [ ] Discover exports, including unused components, and extract types, props, defaults, descriptions, dependencies, tokens and source locations. Start with React and TypeScript, then Vue, Svelte and other stacks through adapters.
- [ ] Merge repository discoveries, runtime instances, Storybook stories, app galleries, uploads and external libraries. Retain distinct variants and let users resolve ambiguous matches.
- [ ] Generate preview routes, controls, realistic fixtures and sample data. Inherit project styling, themes, providers and build tooling. Offer agent-created wrappers for routing, authentication, API and state dependencies.
- [ ] Show ready, needs data, needs context and failed previews separately. Explain how to fix and retry each failure.

### 3. Component workspace

- [ ] Bring live preview, controls, API table, states, tokens, usage, docs, accessibility and implementation links into a single detail view. Copy code reflecting configured props.
- [ ] Add anatomy labels, dependency and consumer navigation, saved examples, configurable variant matrices and missing-state checks for applicable interaction and data states.
- [ ] Test resizing, themes, brands, long text, localization, RTL, keyboard behavior, focus, semantics and contrast. Distinguish automatic checks from manual review.
- [ ] Pair Figma comparison with approved visual baselines, regression history and review. Track experimental, stable and deprecated status with recommended replacements.

### 4. Live Canvas objects

- [ ] Drag live components and patterns onto regular boards alongside screens, sections, notes and flows. Add token specimens and document references.
- [ ] Persist source, export, version, props, fixture, size and theme per instance. Support inspection, interaction, resizing, duplication, comments, connectors, comparisons, code copy and agent edits.
- [ ] Generate variations and state grids. Save configurations as reusable examples. Refresh linked instances when the selected implementation changes while preserving local props and version pins.
- [ ] Turn a selection into a reusable component or pattern, preserving layout, component references and token bindings. Provide read-only fallbacks when a preview cannot run.

### 5. Token-aware creation

- [ ] Start from a prompt, blank component, existing composition, Canvas selection, repeated screen UI, repository, upload or Figma reference.
- [ ] Choose name, framework, destination path, shared or local target, libraries, brands and themes. Supply the agent with project conventions, APIs, semantic guidance, examples, accessibility requirements and relevant references.
- [ ] Prefer existing components, patterns and semantic tokens. Support strict existing-token generation. For missing values offer an existing alternative, a proposed token or manual review.
- [ ] Generate idiomatic source, variants, fixtures, previews, documentation and tests. Show interactive alternatives on Canvas before adoption.
- [ ] Review file changes, reuse, hardcoded values, proposed tokens, dependencies, theme coverage, accessibility and test results. Separate unverified checks from passes. Require explicit shared publication.

### 6. Token workspace

- [ ] Expand visual collections for color, typography, spacing, sizing, radii, borders, elevation, opacity, motion, easing, gradients, breakpoints, z-index, icons and custom types.
- [ ] Document intent, restrictions and examples for primitive, semantic and component tokens. Visualize alias chains and downstream consumers.
- [ ] Compare collection values across brands and themes. Identify inherited, missing and explicitly overridden values. Show source freshness.
- [ ] Generate palettes and scales. Add a foreground/background contrast playground across modes.
- [ ] Support bulk rename, regroup, move and replace with reference updates. Preview affected components, screens and flows before applying. Add history and restore.
- [ ] Preview platform output for CSS, SwiftUI, Compose and Flutter. Flag unsupported conversions and lossy exports.

### 7. Living documentation

- [ ] Edit Markdown with preview, full-text search, automatic contents, heading permalinks, reliable fragment navigation, image checks and links back to source.
- [ ] Embed live components, controls, variants, token swatches, palettes, type specimens, patterns, screens and playable flows. Bind examples to stable references and show unresolved references explicitly.
- [ ] Add side-by-side do/don't examples, callouts, tables, code snippets, usage rules and accessibility notes. Provide foundation, component, pattern and accessibility templates.
- [ ] Track owner, status, version and last edit. Generate and refresh guidance from code, props, tokens, usage and findings while preserving authored text. Feed approved guidance into generation.

### 8. Patterns and composition

- [ ] Catalog reusable combinations with live examples, dependencies, responsive states, rules and playable interactions.
- [ ] Cover authentication, onboarding, navigation, permissions, forms, validation, search, filters, empty and loading states, checkout, pricing, confirmations, cancellation, errors, recovery and AI chat.
- [ ] Extract recurring patterns from screens, assemble screens from components and patterns, generate alternatives and edge states, and connect them into playable flows.

### 9. Search, relationships and impact

- [ ] Extend Cmd+K across libraries, tokens, components, patterns, document headings and text, screens and flows. Deep-link results to the relevant item.
- [ ] Traverse relationships in both directions from primitive through alias, component, pattern, screen and flow, with docs linked throughout. Distinguish declared, observed, inferred and unavailable usage.
- [ ] Show before/after previews for changes across affected states, themes and connected projects. Report unavailable projects and incomplete scans separately from zero usage.

### 10. Health and agent workflows

- [ ] Summarize theme completeness, documentation, state and accessibility coverage with counts, denominators and scan freshness.
- [ ] Surface duplicate or unused assets, hardcoded values, naming inconsistencies, missing modes, broken aliases, Figma drift, inaccessible states, deprecated usage, broken references and stale examples.
- [ ] Open each finding at its source, highlight affected previews, review fixes, group agent tasks and rerun checks. Support token cleanup, component generation and refactoring, documentation updates, UI replacement, pattern extraction and flow completion through the existing agent task system.

## Suggested delivery and verification

| Stage | Demonstration |
| --- | --- |
| 1. Libraries and discovery | Connect two apps to one library. Discover a React component without Storybook. Resolve duplicate names and preview a component that requires a provider. |
| 2. Live instances | Place two instances on a board, change one, reload and confirm independent props. Update their shared source and verify both previews. |
| 3. Tokens and generation | Generate a local pricing card from shared primitives in two themes. Review a missing token and verify strict mode adds none. |
| 4. Docs and navigation | Embed the card in a guide, find a heading with Cmd+K and follow its links to the component and tokens. |
| 5. Updates and health | Promote the card through review. Upgrade one app, preserve its overrides, keep the other pinned, then roll back. Verify findings after a fix. |
| 6. Patterns and flows | Extract a checkout pattern, compose a screen and play success and recovery paths. |

Keep the host local-first with zero new runtime dependencies. Use project tooling for framework adapters, preserve existing Board, Focus and Layers workflows, and keep Storybook and Figma optional. Test editable, guest and static views. Validate fixture manifests and inspect running-host screenshots for UI changes.
