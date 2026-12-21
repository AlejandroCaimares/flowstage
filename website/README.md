# Flowstage website

Run `node website/build.mjs` from a fresh checkout to export both workspaces with Chrome. Then run `node bin/flowstage.mjs dev website` from the repo root. Open the printed URL with `/app/` appended for the website alone. The host includes a responsive prototype, a canvas and a guided tour.

## Standalone preview

Double-click `Open Flowstage Website.command` on macOS to serve the exported site at http://127.0.0.1:4173/ without the editor. Keep the terminal open while previewing. Use `?design=soft`, `?design=blue`, or `?design=classic` (default) to compare versions. These are also available under Design in Flowstage Tweaks.

## Launch sitemap

| Page | Visitor goal |
| --- | --- |
| / | Try the travel demo, explore the five Brew chapters, star the repository |
| /install.html | Install from GitHub with npm and launch a new app |
| /docs.html | Connect an existing project and verify a flow |
| /agents.html | Set up the agent skill, try a prompt and review feedback |
| /compare.html | Choose a comparison by workflow |
| /compare-*.html | Compare Flowstage with Figma, Claude Design, MagicPath, Magic Patterns, Subframe and Paper |

Keep the demo modes on the homepage with a shared canonical URL. The full manifest and skill stay in GitHub so technical reference material follows the code. The public site includes robots.txt, sitemap.xml and llms.txt.

## Build

Edit the shared HTML and copy in build.mjs, homepage sections and footer in sections.mjs, and vendor descriptions and sources in compare.mjs. CSS, browser JS and media live directly under app/. Run `node website/build.mjs` to regenerate the static pages with local preview URLs. Before publishing, set SITE_URL to the final absolute site root without a trailing slash and run the build again. Publish only website/app/. The install command tracks main until a release is chosen.

Run `node website/check.mjs` to verify generated SEO metadata, links and sitemap coverage. Validate with `node bin/flowstage.mjs check website`. Test the tour at `#/flow/tour?play=1` and check all five chapters under How it works.

## Assets

The logo comes from host/flowstage.svg. The Hero tweak has three versions: Showcase (the default) drives a real Flowstage export of website/roam through the Flow tab with the Flows panel collapsed, then the Web surface, Canvas, Tokens and Prototype, advancing every five seconds and looping. Preview is the lightweight interactive version, Real product leaves the workspace on the page. All three share the Roam screens, and phones fall back to Preview. Use ?hero=preview, ?hero=real or ?hero=showcase for standalone links and #/grid?screen=home&x=hero in Flowstage to compare them. The Tokens page reads website/roam/tokens and the board pages in website/roam/flowstage.board.json. The feature tour uses the real Barista example with sample docs and board pages. The Lint and Share chapters load the actual host with a read-only data adapter in app/tour-data.js. No publishing or project changes are sent to a server. The full-screen workspace and Try Brew link open standard interactive exports. The generated app/workspace and app/tour directories are ignored by Git and must be included when deploying. FAQ entries in faq.mjs also populate the agent index and structured data. Inter, Instrument Serif Italic and Caveat are self-hosted with their OFL licenses. GitHub mark from Simple Icons. Travel photos are local WebP versions of these Unsplash images.

- https://images.unsplash.com/photo-1501785888041-af3ef285b470
- https://images.unsplash.com/photo-1476514525535-07fb3b4ae5f1
- https://images.unsplash.com/photo-1464822759023-fed622ff2c3b
- https://images.unsplash.com/photo-1516483638261-f4dbaf036963
- https://images.unsplash.com/photo-1534445867742-43195f401b6c
