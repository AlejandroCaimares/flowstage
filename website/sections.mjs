import {access} from './access.mjs'
import {readFileSync} from 'node:fs'
import {tools,link} from './compare.mjs'
export function closing({brand,cta,github,repo}){
 return `<footer><div class="wrap"><div class="close"><h2>What will you <em>prototype?</em></h2>
 <div class="actions">${cta}${github}</div></div>
 <div class="links"><div>${brand}<p>Open source. Runs locally.<br>Built for you and your coding agent.</p></div>
 <div><strong>Product</strong><a href="./#demo">Interactive demo</a><a href="./#setup">Quick install</a><a href="./#product">Features</a><a href="./#faq">FAQ</a></div>
 <div><strong>Resources</strong><a href="docs.html">Documentation</a><a href="agents.html">For agents</a><a href="llms.txt">llms.txt</a><a href="${repo}">GitHub ↗</a></div>
 <div><strong><a href="compare.html">Compare all →</a></strong>${tools.map(t=>`<a href="${link(t)}">vs ${t.name}</a>`).join('')}</div></div>
 <svg class="wordmark" viewBox="0 0 1000 229" aria-hidden="true"><text x="-9" y="173" textLength="992" lengthAdjust="spacingAndGlyphs">Flowstage</text></svg>
 <div class="legal"><a href="${repo}/blob/main/LICENSE">© 2026 Flowstage · MIT license</a><a href="#top">Back to top ↑</a></div></div></footer>`
}

const demos=[
 ['prototype','Live prototypes','Try every state','Open a running app in phone, tablet and laptop frames. Change the data or theme and tap through it yourself.','A customer customizes a latte on a phone and opens the cart.'],
 ['canvas','Canvas','See how screens connect','Arrange states on a board. Follow the arrows from each tap target to the screen it opens, including errors and alternate paths.','The canvas zooms in on the connections between a café menu, cart and order.'],
 ['brew','Cross-device flows','Play both sides of a journey','Record a sequence across devices and replay it step by step. Follow a latte from a customer’s phone to the barista’s queue and back.','A customer orders a latte. The barista marks it ready and the phone updates.'],
 ['system','Design systems','Follow a token into the app','Explore Tokens and Components, check the usage guidelines in Docs, then run Lint to spot hardcoded values.','A primary color token appears in a button and its documentation. Lint flags a hardcoded color on checkout.'],
 ['sharing','Sharing & review','Bring reviewers into the app','Export a playable copy or publish a review link. Pin comments to elements and track sign-off by screen.','A reviewer shares a checkout and opens a pinned comment.'],
 ['agents','Agent handoff','Send feedback to a connected agent','Pin a comment on the running app and send it to your agent with the screen and element context.','A reviewer sends a checkout comment to a demo agent and watches it start work.']
]
function impact(){
 const flow=JSON.parse(readFileSync('app/tour/__fs/manifest.json')).flows.find(f=>f.id==='order-latte')
 return `<section class="wrap" id="impact" aria-labelledby="impact-title">
 <div class="impact-copy"><small>Compare tools</small>
 <h2 id="impact-title">One workspace.<br><em>Every project.</em></h2>
 <p>Run as many local projects as you like. Flowstage is free and open source. Your agent works directly in your repo without a design MCP server. Agent fees may apply separately.</p>
 <a href="tour/index.html#/flow/order-latte?play=1" target="_blank" rel="noopener">Replay Brew · ${flow.steps.length} steps on ${flow.surfaces.length} devices ↗</a>
 </div>
 <div class="workflow-chart">
 <div class="vendor-pills" role="group" aria-label="Compare Flowstage with">${tools.map((t,i)=>`<button type="button" data-fs="compare-${t.id}" data-vendor="${t.id}" aria-pressed="${i===0}" aria-controls="workflow-${t.id}"><img width="20" height="20" alt="" src="brands/${t.id}.png">${t.name}</button>`).join('')}</div>
 <div aria-live="polite">${tools.map((t,i)=>`<div class="workflow-result" id="workflow-${t.id}" ${i?'hidden':''}>
 ${access(t,{compact:true})}
 ${t.id==='figma'?'<p class="code-first-note">Figma Design starts with frames. Flowstage is AI-native and starts with your running code. On Figma Professional, the Dev seat can view and comment on Design files. Editing the canvas requires a $16/month Full seat, billed annually.</p>':''}
 <a class="full-comparison" href="${link(t)}">Flowstage vs ${t.name} →</a></div>`).join('')}</div>
 </div></section>`
}
export function middle({install,start,code,cta,guideVersion}){
 return `${impact()}
 <section id="setup" class="wrap"><div><small>Quick install</small><h2>Run <em>locally.</em></h2>
 <p>Use Node.js 22 or newer and npm. Flowstage has zero runtime dependencies.</p><a href="install.html">Full installation guide →</a></div>
 <div class="terminal"><div class="choices">${['Terminal','Codex','Claude Code','Cursor'].map((label,i)=>`<button data-fs="setup-${i}" aria-pressed="${i===0}">${label}</button>`).join('')}</div>
 ${['','codex','claude','cursor'].map((id,i)=>`<section ${i?'hidden':''}>${code(install+'\n'+(id?'flowstage install-skill --agent '+id:start))}<p>${id?'Restart your agent and ask it to prototype your app with Flowstage.':'Creates a new my-app folder and opens the workspace in your browser.'}</p></section>`).join('')}</div></section>
 <section class="wrap product" id="product"><small>How it works</small><h2>From first tap to <em>final review.</em></h2>
 <div class="showcase"><div class="chapters">${demos.map(([id,label,title,copy],i)=>`<article><h3><button data-clip="${id}" data-fs="clip-${id}" aria-expanded="${i===0}" aria-controls="about-${id}"><span>0${i+1}</span>${label}</button></h3>
 <div id="about-${id}" class="description"><div><strong>${title}</strong><p>${copy}</p></div></div></article>`).join('')}<a id="try-brew" target="_blank" rel="noopener" href="tour/index.html#/prototype?apps=phone">Open Brew ↗</a></div>
 <div class="cinema"><div class="theatre" data-guide-version="${guideVersion}"><iframe title="Interactive Brew workspace" id="live-tour" width="1120" height="700"></iframe>
 <span class="demo-pointer" aria-hidden="true"><svg viewBox="0 0 24 26"><path d="M2 2L21 15L12 16L7 24Z"/></svg></span></div>
 <button id="resume-demo" data-fs="resume-demo" hidden>Resume demo</button></div>
 </div></section>
 <section id="pricing" class="wrap" aria-labelledby="pricing-title">
 <div class="pricing-card"><div><small>Pricing</small><h2 id="pricing-title">Free forever.</h2>
 <p>Flowstage is open source under the MIT license. Run unlimited projects locally with your own coding agent.</p>
 ${cta}</div><div class="pricing-price"><strong>$0</strong><span>Flowstage license</span></div></div>
 </section>`
}
