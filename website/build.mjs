import {workspaces} from './workspaces.mjs'
import {faq,questions} from './faq.mjs'
import {comparisonPages} from './compare.mjs'
import {closing,middle} from './sections.mjs'
import {writeFileSync as write,readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'

// Change asset URLs with their content so cached styles and scripts match the page.
function versionAssets(html){
 return html.replace(/(<(?:script|link) [^>]*?(?:href|src)=")([\w./-]+\.(?:css|js))"/g,(_,prefix,path)=>{
  const hash=createHash('sha256').update(readFileSync('app/'+path)).digest('hex').slice(0,12)
  return prefix+path+'?v='+hash+'"'
 })
}
process.chdir(import.meta.dirname)
if(!process.argv.includes('--pages-only'))workspaces()
// Keep the demo transport and the host document on matching versions.
const demoTransport=readFileSync('app/tour-data.js')
const hostDocument=readFileSync('../host/index.html','utf8')
const transportVersion=createHash('sha256').update(demoTransport).digest('hex').slice(0,12)
const guideDocument=hostDocument.replace('<head>',`<head><meta name="robots" content="noindex"><script src="../tour-data.js?v=${transportVersion}"></script>`)
const guideVersion=createHash('sha256').update(guideDocument).digest('hex').slice(0,12)
write('app/tour/guide.html',guideDocument)
const repo = 'https://github.com/AlejandroCaimares/flowstage'
const install = 'npm install -g '+repo+'/archive/refs/heads/main.tar.gz'
const start = 'flowstage init my-app --stack html\nflowstage dev my-app --open'
const base = (process.env.SITE_URL || 'http://localhost:4577/app').replace(/\/$/, '')
const classicOnly=process.env.FLOWSTAGE_CLASSIC_ONLY==='1'
const gradientStyles=classicOnly?'':'<link id="gradient-css" rel="stylesheet" media="not all" href="gradient.css">'
const paths = {
 download:'M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5',
 star:'M12 2.5l3 6 6.8 1-4.9 4.8 1.2 6.8-6.1-3.2-6.1 3.2 1.2-6.8-4.9-4.8 6.8-1z',
 arrow:'M4 12h16m-7-7 7 7-7 7', down:'M6 9l6 6 6-6',
 prototype:'M5 3l15 9-15 9z',canvas:'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
 flow:'M2 4h7v6H2zM15 14h7v6h-7zM9 7h6q3 0 3 3v4m-3-3 3 3 3-3',
 expand:'M3 9V3h6m6 0h6v6m0 6v6h-6m-6 0H3v-6',
 copy:'M9 9h12v12H9zM5 15H3V3h12v2',menu:'M3 8h18M3 16h18'
}
const icon = id=>`<svg aria-hidden="true" viewBox="0 0 24 24"><path d="${paths[id]}"/></svg>`
const brand = '<a class="brand" href="./"><img width="34" height="34" alt="" src="logo.svg">Flowstage</a>'
const cta = `<a data-fs="install" class="btn primary" href="install.html">${icon('download')} Install Flowstage</a>`
const github = `<a class="btn" data-fs="star" href="${repo}" target="_blank" rel="noopener">${icon('star')} Star on GitHub</a>`
const header = `<header><div class="wrap">${brand}<nav id="links">
<details><summary>Product ${icon('down')}</summary><div><a href="./#demo">Interactive demo</a><a href="./#impact">Compare tools</a><a href="./#setup">Quick install</a><a href="./#product">How it works</a><a href="./#pricing">Pricing</a><a href="./#faq">FAQ</a></div></details>
<a data-fs="compare" href="compare.html">Compare</a><a href="docs.html">Docs</a><a href="agents.html">For agents</a></nav>
<a class="git" href="${repo}" target="_blank" rel="noopener"><img src="github.svg" width="19" height="19" alt="">GitHub</a>
<button id="site-theme" data-fs="site-theme" aria-label="Dark mode" title="Toggle website theme" aria-pressed="false"><svg viewBox="0 0 24 24" aria-hidden="true"><path class="moon" d="M21 13a9 9 0 0 1-10-10 9 9 0 1 0 10 10Z"/><g class="sun"><circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.4 1.4M17.6 17.6 19 19M5 19l1.4-1.4M17.6 6.4 19 5"/></g></svg></button>
<a class="btn small" href="install.html">Install ${icon('arrow')}</a>
<button id="menu" aria-label="Navigation" aria-controls="links" aria-expanded="false">${icon('menu')}</button></div></header>`
const footer=closing({brand,cta,github,repo})
const code = s=>`<div class="code"><pre><code>${s}</code></pre><button aria-label="Copy command">${icon('copy')}</button></div>`

const home = `<section class="intro">
<h1>Figma for <em>your agents.</em></h1>
<p>Your agents design user flows and prototypes in real code using your design system.<br> Try each change, leave feedback, and refine it together.</p>
<div class="actions">${cta}${github}</div></section>
<section class="wrap" id="demo" aria-label="Interactive travel app demo">
<div class="hint">Try it out!<svg viewBox="0 0 90 65"><path d="M80 3C87 39 39 47 44 23C50 9 69 40 14 55m7-13L12 55l16 4"/></svg></div>
<div id="preview"></div>
<div id="real-hero" hidden><div class="stage"><iframe id="workspace" width="1180" height="738" title="Flowstage workspace with the Roam travel app" allowfullscreen></iframe></div>
<div class="workspace-note"><span>Live Flowstage workspace · Roam</span><button id="loop-control" data-fs="loop" hidden>Pause tour</button><a href="workspace/index.html#/flow/plan" target="_blank" rel="noopener">Open full screen ↗</a></div></div>
</section>
${middle({install,start,code,cta,guideVersion})}
<section id="faq" class="wrap"><h2>Common <em>questions</em></h2>
${faq(icon)}
</section>`
const pages = [
 ['index','Flowstage – Interactive prototyping for real apps','Prototype your running web app in device frames, map screens on a canvas and replay user flows. Free, open source and local.',home],
 ['install','Install Flowstage','Run Flowstage locally with Node.js 22 or newer and npm. Create your first prototype in two steps.',
 `<h2>1. Install the CLI</h2><p>Open a terminal and install from the main branch on GitHub. This adds the flowstage command to your PATH.</p>${code(install)}
 <h2>2. Start a project</h2><p>Run these commands from the folder where you keep projects. Use a new folder name if my-app already exists.</p>${code(start)}
 <p>Your browser opens the local workspace. Change my-app/app/index.html to edit the prototype.</p><p><a href="docs.html">Connect an existing app →</a> · <a href="agents.html">Set up your agent →</a></p>${github}`],
 ['docs','Flowstage quickstart','Connect an existing web app, map its screens and play a flow in your local workspace.',
 `<p><a href="install.html">Install the CLI</a> first. For an existing app, start your development server and save the following as flowstage.json in your project root. Replace the URL, routes and tap target with your own.</p>
 ${code(JSON.stringify({name:'Shop',app:{url:'http://localhost:5173',start:'/'},screens:[{id:'home',title:'Home',path:'/',links:[{target:'cart',to:'cart'}]},{id:'cart',title:'Cart',path:'/cart'}],flows:[{id:'shop',title:'View cart',steps:[{title:'Open cart',do:{tap:'cart'}}]}]},null,2))}
 <h2>Enable interaction</h2><p>Copy bridge/flowstage-bridge.js from the folder printed by <code>flowstage where</code> to the app’s public folder. Load it before your own scripts and add <code>data-fs="cart"</code> to the control that opens the cart.</p>${code('&lt;script src="/flowstage-bridge.js"&gt;&lt;/script&gt;')}
 <h2>Check and run</h2>${code('flowstage check .\nflowstage dev . --open')}<p>In Prototype, open the cart. In Canvas, check the connection between screens. In Flow, play View cart to repeat the interaction.</p><a href="${repo}/blob/main/docs/manifest.md">Full manifest reference ↗</a>`],
 ['agents','Flowstage for coding agents','Give Codex, Claude Code or Cursor a local workspace to build and test user flows.',
 `<h2>Install the skill</h2><p>After <a href="install.html">installing Flowstage</a>, choose your agent in the terminal. For Claude Code use claude, for Cursor use cursor.</p>${code('flowstage install-skill --agent codex')}
 <h2>Try this prompt</h2>${code('Use Flowstage to prototype a coffee shop. Map the menu, cart and confirmation screens. Record the checkout flow, validate the manifest and show me the final screenshot.')}
 <h2>Review in context</h2><p>Press C in Flowstage, pin feedback to a screen and choose Send to agent. Ask your agent to go through your comments. It can read the queued tasks from the project directory.</p>${code('flowstage tasks\nflowstage check .')}<p><a href="llms.txt">Machine-readable guide</a> · <a href="${repo}/blob/main/skills/flowstage/SKILL.md">Full agent skill ↗</a></p>`]
]
pages.push(...comparisonPages(cta))
const url = id=> base+'/'+(id==='index'?'':id+'.html')
for(const [id,title,desc,body] of pages){
 const isHome=id==='index'
 const name=isHome?title:title+' | Flowstage'
 const data={'@context':'https://schema.org','@type':isHome?'SoftwareApplication':'TechArticle',description:desc,...(isHome?{name:'Flowstage',applicationCategory:'DeveloperApplication',operatingSystem:'Cross-platform',offers:{'@type':'Offer',price:0,priceCurrency:'USD'},sameAs:repo}:{headline:title})}
 write('app/'+id+'.html',versionAssets(`<!doctype html>
<html lang="en" data-design="classic"${classicOnly?' data-classic-only':''}><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${name}</title><meta name="description" content="${desc}">
<meta property="og:title" content="${name}"><meta property="og:description" content="${desc}"><meta property="og:type" content="website">
${base?`<link rel="canonical" href="${url(id)}"><meta property="og:url" content="${url(id)}"><meta property="og:image" content="${base}/brew.webp">`:''}
<link rel="preload" as="font" type="font/ttf" href="instrument-serif-italic.ttf" crossorigin><script src="theme.js"></script><link rel="icon" href="logo.svg"><link rel="stylesheet" href="site.css">${gradientStyles}${isHome?'<link rel="stylesheet" href="scenes.css"><link rel="stylesheet" href="workspace/app/screens.css"><link rel="stylesheet" href="preview.css"><script defer src="workspace/app/screens.js"></script><script defer src="preview.js"></script><script defer src="showcase.js"></script>':''}
<script type="application/ld+json">${JSON.stringify(isHome?[data,{"@context":"https://schema.org","@type":"FAQPage",mainEntity:questions.map(([name,text])=>({"@type":"Question",name,acceptedAnswer:{"@type":"Answer",text}}))}]:data)}</script><script defer src="site.js"></script></head>
<body id="top" class="${isHome?'home':'resource'}">${header}<main>${isHome?body:`<section class="guide"><h1>${title}</h1><p>${desc}</p>${body}</section>`}</main>${footer}</body></html>\n`))
}
write('app/llms.txt',`# Flowstage

> Local, MIT-licensed prototyping CLI for apps that run in a browser. Requires Node.js 22+ and npm.

## Quickstart
${install}
${start}

## Documentation
${pages.map(([id,title,desc])=>`- [${title}](${url(id)}): ${desc}`).join('\n')}
- [Agent instructions](${repo}/raw/refs/heads/main/skills/flowstage/SKILL.md)
- [Manifest](${repo}/raw/refs/heads/main/docs/manifest.md)

## Common questions
${questions.map(([q,a])=>q+' ' +a).join('\n\n')}

## Verification
Run flowstage check my-app. With the server running, use flowstage shot '#/canvas' --port PORT with the printed port. Inspect the screenshot and console errors.
`)
write('app/robots.txt','User-agent: *\nAllow: /\n'+(base?'Sitemap: '+base+'/sitemap.xml\n':''))
write('app/sitemap.xml',`<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${pages.map(([id])=>`  <url><loc>${url(id)}</loc></url>`).join('\n')}
</urlset>\n`)
