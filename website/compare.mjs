import {access} from './access.mjs'
// Each entry compares one concrete workflow and links to the vendor's description.
export const tools = [
 {
  id:'figma', name:'Figma', topic:'Frame-based prototyping',
  source:'https://developers.figma.com/docs/figma-mcp-server/add-custom-rules/',
  summary:'Review the running checkout in Flowstage and replay failures after every fix. Compare that with implementing a Figma frame through MCP.',
  vendor:'Figma’s MCP guide shows how to fetch a frame and its screenshot before implementing a design. That example starts from a design file, while the Flowstage example starts with existing app code.',
  impact:'Flowstage skips the frame edit and both Figma MCP requests in this example. Your agent works directly in the checkout code.',
  local:'Point each screen at a URL and attach the connection to a button in your app. When the button changes, replay the flow to see whether the new implementation still gets you there.',
  question:'What happens when checkout fails?',
  example:'Once the checkout exists, give the declined state a test URL in Flowstage. Play through Retry and check that the cart survives.'
 },
 {
  id:'claude-design', name:'Claude Artifacts', topic:'Prototype review',
  source:'https://support.claude.com/en/articles/17440474-move-from-standalone-claude-design-to-claude',
  summary:'Compare Claude Artifacts with Flowstage’s three views. Try a prototype, inspect the canvas and replay a journey across devices.',
  vendor:'Anthropic retired standalone Claude Design on December 14, 2026. The Design template in Claude Artifacts supports canvas editing and interactive prototypes in Claude Desktop and Claude Code. Anthropic’s guide doesn’t describe a built-in cross-device replay player.',
  impact:'Flowstage adds a dedicated Flow view. Replay a customer order on a phone and watch the ticket arrive on the barista’s dashboard.',
  local:'Use the Flowstage skill with Claude Code or another supported agent. Pin feedback on the running screen and send the agent a task with the element and surrounding context.',
  question:'How would you shorten onboarding?',
  example:'Use Flowstage to compare the empty, invalid and complete states. Pin a note to the exact field where the error message wraps, then replay signup after the change.'
 },
 {
  id:'magicpath', name:'MagicPath', topic:'Shared agent canvas',
  source:'https://www.magicpath.ai/',
  summary:'Run an open-source prototype locally with your coding agent and review every change in Git. See how Flowstage compares with MagicPath.',
  vendor:'MagicPath connects external agents to a shared cloud canvas through a plugin and a MagicPath account.',
  impact:'Keep your prototype in Git with Flowstage. Your agent edits the same files you review, and the open-source workspace runs locally without a design platform account.',
  local:'Keep the screen definitions and flow steps in flowstage.json beside the app. Review changes to that file in Git and run the same journey on a different branch.',
  question:'Which navigation layout should ship?',
  example:'Build the navigation layout with your agent, then replay a Flowstage path from home to account settings at phone and laptop sizes. Watch for menu items that disappear at the breakpoint.'
 },
 {
  id:'magic-patterns', name:'Magic Patterns', topic:'Product exploration',
  source:'https://www.magicpatterns.com/blog/aeo/blog/implementation-guide/set-up-the-magic-patterns-mcp-server-connect-your-coding-agent-to-your-design',
  summary:'Replay a customer order and a barista’s response together in Flowstage. Compare this workflow with Magic Patterns.',
  vendor:'Magic Patterns connects product teams and agents in a shared workspace for exploring designs and product ideas.',
  impact:'Flowstage keeps the prototype in your repo. Your agent can change the layout without fetching a separate design through Magic Patterns MCP.',
  local:'Set up a separate surface for each role. A single Flowstage flow can move between them, so you can check both sides of an interaction when the apps share data.',
  question:'Can a café keep up with incoming orders?',
  example:'Run a customer phone and a barista dashboard together in Flowstage. Submit a latte, mark it ready at the counter and check the customer’s pickup screen.'
 },
 {
  id:'subframe', name:'Subframe', topic:'Visual editing in code',
  source:'https://www.subframe.com/changelog',
  summary:'Check live screens for token violations in Flowstage and send fixes to your agent. Compare visual editing in Subframe.',
  vendor:'Subframe offers visual component editing and can capture a running page as an editable design.',
  impact:'Open the live cart and checkout side by side in Flowstage. Follow the button into checkout and check both screens for design token violations after each change.',
  local:'Review that component across states, preview a style change and send it to your coding agent. Use design lint to check the rendered result against the project’s tokens.',
  question:'Where does the new button style break?',
  example:'In Flowstage, inspect the empty cart, checkout and order confirmation side by side. Check for off-token spacing and play through checkout to see the disabled and loading states.'
 },
 {
  id:'paper', name:'Paper', topic:'Web-based design canvas',
  source:'https://paper.design/docs/support',
  summary:'Use Flowstage to test a layout across devices and share a playable journey. Compare the workflow with Paper.',
  vendor:'Paper provides a canvas for composing layouts. Its desktop MCP workflow connects an agent to an open design file.',
  impact:'Run Flowstage in your browser and replay the app across phone and desktop. Your agent works in the repo, so you can review the result without opening a separate design app.',
  local:'Run your browser-rendered app locally and map screens to real URLs. Use the canvas to trace how a control opens another state and record that interaction for review.',
  question:'How does a travel card become an itinerary?',
  example:'Open the card in Flowstage and add a destination. Check the saved itinerary on a narrow phone and share the playable journey with a reviewer.'
 }
]
export const link=t=>'compare-'+t.id+'.html'
export function comparisonPages(cta){
 const hub=['compare','Compare Flowstage with design tools','Flowstage runs your app locally, maps its screens and replays interactions across devices.',
 `<div class="directory">${tools.map(t=>`<a href="${link(t)}"><small>${t.topic}</small><h2>Flowstage vs ${t.name} ↗</h2><p>${t.summary}</p></a>`).join('')}</div><p>These comparisons focus on specific workflows. They cover a selection of each product’s capabilities.</p>${cta}`]
 return [hub,...tools.map((t,i)=>['compare-'+t.id,'Flowstage vs '+t.name,t.summary,
 `<a class="crumb" href="compare.html">← All comparisons</a>
 <div class="pair"><article><h2>Why Flowstage</h2><p>${t.local}</p><a href="./#demo">Try the demo →</a></article>
 <article><h2>${t.name}</h2><p>${t.vendor}</p>${t.id==='claude-design'?'<p><a href="https://support.claude.com/en/articles/14604416-get-started-with-claude-design">Claude design guide ↗</a></p>':''}<a href="${t.source}">${t.name} reference ↗</a></article></div>
 ${access(t)}
  <h2>${t.question}</h2><p>${t.example}</p>
 <p>Flowstage is open source and runs locally with Node.js 22 or newer. <a href="docs.html">See how to connect your app.</a></p>
 ${cta}<p>Next comparison · <a href="${link(tools[(i+1)%tools.length])}">Flowstage vs ${tools[(i+1)%tools.length].name} →</a></p>`])]
}
