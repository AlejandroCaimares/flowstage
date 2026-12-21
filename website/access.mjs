// USD monthly equivalents, checked December 16, 2026. Each upgrade is optional.
const plans={
 figma:['Starter','20 metered MCP reads/month','Pro · Dev seat',12,'200 reads/day','Per Dev seat, billed annually. Professional allows 10 reads per minute. Some MCP tools are exempt. The Dev seat can view and comment in Figma Design. Editing requires a Professional Full seat, $16/month billed annually.','https://developers.figma.com/docs/figma-mcp-server/rate-limits-access/','https://www.figma.com/pricing/'],
 paper:['Free','100 MCP calls/week','Pro',16,'1 million calls/week','Per editor, billed annually. The free allowance resets weekly.','https://paper.design/pricing'],
 magicpath:['Free','50 external agent calls/week','Builder',7,'Unlimited external agent calls','Billed annually. External agent calls have a separate allowance from AI generation credits.','https://www.magicpath.ai/documentation/help/plans','https://www.magicpath.ai/pricing'],
 'magic-patterns':['Free','Monthly credits','Starter',20,'Shared workspace credits','Per workspace, billed monthly. Pricing lists MCP on Free, but the setup guide says a paid plan is required.','https://www.magicpatterns.com/pricing','https://www.magicpatterns.com/blog/aeo/blog/implementation-guide/how-to-connect-magic-patterns-to-any-mcp-compatible-agent'],
 subframe:['Free','1 project','Pro',20,'Unlimited projects','Per editor, billed monthly. Both Subframe plans include unlimited MCP calls. Agent credits vary.','https://www.subframe.com/#pricing']
}
const maximum=Math.max(...Object.values(plans).map(p=>p[3]))
function column(name,cost,limit,logo,local=false){
 return `<div class="plan-col${local?' local':''}">
 <div class="plan-value"><b>$${cost}</b><i aria-hidden="true" style="--level:${cost/maximum*100}%"></i></div>
 <strong><img width="17" height="17" alt="" src="${logo}">${name}</strong>
 <span>${limit}</span></div>`
}
function features(compact){
 const yes='<span class="included" aria-label="Included">✓</span>'
 return `<div class="feature-match">
 <table><caption>Review a prototype</caption>
 <thead><tr><th scope="col">Feature</th><th scope="col">Flowstage</th><th scope="col">Claude Artifacts</th></tr></thead>
 <tbody><tr><th scope="row">Canvas</th><td>${yes}</td><td>${yes}</td></tr>
 <tr><th scope="row">Interactive prototype</th><td>${yes}</td><td>${yes}</td></tr>
 <tr><th scope="row">Built-in cross-device replay</th><td>${yes}</td><td>Undocumented</td></tr></tbody></table>
 ${compact?'':`<p>Use Claude Code to build the app, then replay it in Flowstage. Follow a customer’s order from phone to barista dashboard and back in one saved flow.</p>
 <a href="https://support.claude.com/en/articles/14604416-get-started-with-claude-design">Claude design guide ↗</a>`}</div>`
}
export function access(t,{compact=false}={}){
 if(t.id==='claude-design')return features(compact)
 const [tier,limit,plan,cost,upgrade,note,url,extra]=plans[t.id]
 const logo='brands/'+t.id+'.png'
 const billing={figma:'Dev seat · billed annually',paper:'Per editor · billed annually',magicpath:'Billed annually','magic-patterns':'Per workspace · billed monthly',subframe:'Per editor · billed monthly'}[t.id]
 return `<div class="plan-match">
 <div class="plan-heading"><strong>${t.name} plans</strong><span>USD / month</span></div>
 <div class="plan-columns">
 ${column('Flowstage',0,t.id==='subframe'?'Unlimited local projects':'No design MCP required','logo.svg',true)}
 ${column(tier,0,limit,logo)}
 ${column(plan,cost,compact?`${upgrade}<small class="billing">${billing}</small>`:upgrade,logo)}
 </div>
 ${compact?'':`<p>Optional upgrade · ${note}</p>
 <div class="plan-sources"><a href="${url}">Plan terms ↗</a>${extra?`<a href="${extra}">${t.id==='magic-patterns'?'Setup guide':'Pricing'} ↗</a>`:''}</div>`}
 </div>`
}
