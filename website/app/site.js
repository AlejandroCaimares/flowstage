const $ = s=>document.querySelector(s)
const menu = $('#menu')
menu.onclick=()=>menu.setAttribute('aria-expanded',$('#links').classList.toggle('open'))
document.addEventListener('click',e=>{
 if(!e.target.closest('summary')) $('nav details').open=false
 if(!e.target.closest('#menu') && !e.target.closest('summary')){
   $('#links').classList.remove('open')
   menu.setAttribute('aria-expanded','false')
 }
})
document.querySelectorAll('.code button').forEach(button=>{
 button.onclick=async()=>{
  const code=button.previousElementSibling
  const icon=button.innerHTML
  try {
   await navigator.clipboard.writeText(code.textContent)
   button.textContent='Copied!'
  }catch{
   getSelection().selectAllChildren(code)
   button.textContent='Select & copy'
  }
  button.disabled=true
  setTimeout(()=>{button.disabled=false;button.innerHTML=icon},1800)
 }
})
if($('#demo')){
 const title=$('.intro h1'),subtitle=$('.intro p')
 const agents=[title.innerHTML,subtitle.innerHTML]
 const original=['Prototype with <em>real code.</em>','Flowstage turns your running app into interactive prototypes,<br> a canvas of every screen, and playable user flows.']
 function headline(value){
  const copy=value==='original'?original:agents
  title.innerHTML=copy[0]
  subtitle.innerHTML=copy[1]
 }
 headline(new URLSearchParams(location.search).get('headline')||window.Flowstage?.tweaks.headline)
 window.Flowstage?.onTweak((key,value)=>{if(key==='headline')headline(value)})
 initDemo()
}

function initImpact(){
 const section=$('#impact')
 const pills=section.querySelectorAll('[data-vendor]')
 const reduced=matchMedia('(prefers-reduced-motion: reduce)')
 function reveal(){
  if(reduced.matches||window.Flowstage?.env?.frozen)return
  for(const bar of section.querySelectorAll('.workflow-result:not([hidden]) i')){
   bar.getAnimations().forEach(animation=>animation.cancel())
   bar.animate([{transform:'scaleY(0)'},{transform:'scaleY(1)'}],
   {duration:680,easing:'cubic-bezier(.2,.75,.21,1)'})
  }
 }
 for(const button of pills)button.onclick=()=>{
  if(button.getAttribute('aria-pressed')==='true')return
  for(const pill of pills){
   pill.setAttribute('aria-pressed',pill===button)
   document.getElementById(pill.getAttribute('aria-controls')).hidden=pill!==button
  }
  reveal()
 }
 const observer=new IntersectionObserver(([entry])=>{
  if(!entry.isIntersecting)return
  observer.disconnect()
  reveal()
 },{threshold:.35})
 observer.observe(section.querySelector('.workflow-chart'))
}
function initFeatures(){
 initImpact()
 const choices=[...document.querySelectorAll('.choices button')]
 const panes=document.querySelectorAll('.terminal section')
 function param(k,v){
  const url=new URL(location.href)
  if(v)url.searchParams.set(k,v);else url.searchParams.delete(k)
  history.replaceState(null,'',url)
 }
 function setup(index){
  choices.forEach((b,i)=>{
   b.setAttribute('aria-pressed',index===i)
   panes[i].hidden=index!==i
  })
  param('setup',index)
 }
 choices.forEach((b,i)=>b.onclick=()=>setup(i))
 const q=new URLSearchParams(location.search)
 setup(choices[+q.get('setup')]?+q.get('setup'):0)
 initTour()
}
function fitWorkspace(frame,hero=false){
 const container=frame.parentElement
 function fit(){
  const width=container.clientWidth
  const scale=width/(hero?(width<650?740:Math.max(width,1080)):1120)
  if(!scale)return
  frame.style.width=Math.round(width/scale)+'px'
  frame.style.height=Math.round(container.clientHeight/scale)+'px'
  frame.style.transform='scale('+scale+')'
 }
 fit()
 new ResizeObserver(fit).observe(container)
}

function initDemo(){
 const hero=$('#workspace')
 fitWorkspace(hero,true)
 const routes={
  canvas:'canvas',prototype:'prototype?screen=explore',detail:'prototype?screen=lake',
  trip:'prototype?screen=trip',flow:'flow/plan'
 }
 const q=new URLSearchParams(location.search)
 const preview=createPreview($('#preview'),open)
 const showcase=createShowcase(hero)
 let variant,view=q.get('view')||window.Flowstage?.tweaks.view||'flow'
 function open(next,autoplay=false){
  view=Object.hasOwn(routes,next)?next:'canvas'
  const route=routes[view]
  if(variant==='showcase')showcase.show(view)
  else if(variant==='real'){
   hero.src='workspace/index.html#/'+route
   $('.workspace-note a').href=hero.src
  }else preview.show(view,autoplay)
 }
 function switchHero(value){
  const next=value==='real'?'real':value==='showcase'?'showcase':'preview'
  if(next===variant)return
  if(variant==='real'||variant==='showcase'){
   if(variant==='real'){
    const hash=hero.contentWindow.location.hash.slice(2)
    view=Object.keys(routes).find(key=>routes[key]===hash)||hash.split(/[/?]/)[0]||view
   }
   showcase.stop()
   hero.removeAttribute('src')
  }
  variant=next
  if(next!=='preview')preview.hide()
  $('#preview').hidden=next!=='preview'
  $('#real-hero').hidden=next==='preview'
  if(next==='showcase')showcase.start(q.get('view'))
  else open(view)
 }
 const asked=q.get('hero')||window.Flowstage?.tweaks.hero
 switchHero(asked||'showcase')
 window.Flowstage?.command('showWorkspace',({view})=>open(view))
 window.Flowstage?.onReset(()=>{
  preview.reset()
  if(variant==='showcase'){showcase.stop();showcase.start()}
  else open('flow')
 })
 window.Flowstage?.onTweak((key,value)=>{
  if(key==='hero')switchHero(value)
  if(key==='view')open(value)
 })
 initFeatures()
}

// One live workspace per chapter. Keep it mounted for every action in that chapter.
function initTour(){
 const clips=[...document.querySelectorAll('[data-clip]')]
 const resume=$('#resume-demo'),area=$('.theatre'),cursor=$('.demo-pointer')
 const reduced=matchMedia('(prefers-reduced-motion: reduce)')
 const routes={
  prototype:'prototype?screen=menu&apps=phone',canvas:'canvas?page=main&z=0.49&x=90&y=90',
  brew:'flow/order-latte',system:'canvas?page=tokens',sharing:'prototype?screen=cart&apps=phone',agents:'prototype?screen=cart&apps=phone'
 }
 const first=$('#live-tour'),second=first.cloneNode(false)
 second.removeAttribute('id')
 first.after(second)
 for(const f of [first,second]){fitWorkspace(f);f.inert=true;f.style.opacity='0'}
 let active,visible=false,started=false,manual=false,serial=0
 let current=Math.max(0,clips.findIndex(b=>b.dataset.clip===new URLSearchParams(location.search).get('feature')))
 const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms))
 function takeover(event){
  if(!event.isTrusted||manual)return
  manual=true
  if(active?.contentWindow?.__fsFlow?.playing)active.contentDocument.querySelector('.fs-player .play')?.click()
  serial++
  cursor.hidden=true
  resume.hidden=false
  active?.contentDocument?.documentElement.classList.remove('guided')
 }
 function bind(doc){
  const seen=new WeakSet()
  function listen(d){
   if(!d||seen.has(d))return
   seen.add(d)
   d.addEventListener('click',takeover,true)
   d.addEventListener('keydown',takeover,true)
   d.addEventListener('wheel',e=>{
    if(!manual&&active?.contentDocument===doc){e.stopPropagation();smoothWheel?.(e,true)}
   },{capture:true,passive:false})
  }
  listen(doc)
  for(const el of doc.querySelectorAll('iframe'))listen(el.contentDocument)
  doc.addEventListener('load',e=>{if(e.target.tagName==='IFRAME')listen(e.target.contentDocument)},true)
 }
 function select(index,byUser=false){
  current=index%clips.length
  clips.forEach((button,i)=>button.setAttribute('aria-expanded',i===current))
  if(byUser){
   const url=new URL(location.href)
   url.searchParams.set('feature',clips[current].dataset.clip)
   history.replaceState(null,'',url)
  }
  manual=false
  resume.hidden=true
  cursor.hidden=true
  if(started)run(clips[current].dataset.clip,++serial).catch(error=>{
   if(error?.name!=='AbortError')console.error(error)
  })
 }
 async function run(name,id){
  const frame=active===first?second:first
  const route=routes[name]
  const entry=['sharing','system','agents'].includes(name)?'guide':'index'
  const url=new URL('tour/'+entry+'.html#/'+route,document.baseURI)
  if(entry==='guide')url.searchParams.set('v',area.dataset.guideVersion)
  if(name==='agents')url.searchParams.set('agent-demo','1')
  $('#try-brew').href=name==='agents'?url.href:'tour/index.html#/'+route
  function check(){if(id!==serial)throw new DOMException('Chapter changed','AbortError')}
  async function wait(ms){
   await sleep(ms);check()
   while(!visible||document.hidden){await sleep(160);check()}
  }
  frame.inert=true
  frame.style.opacity='0'
  frame.style.zIndex='0'
  const previous=frame.contentDocument
  frame.contentWindow.location.replace(url.href)
  let doc
  for(let n=0;n<130;n++){
   await sleep(60);check()
   doc=frame.contentDocument
   if(doc?.location.pathname===url.pathname&&doc.querySelector('#view > *')&&
    (name!=='brew'||frame.contentWindow.__fsFlow?.ready)&&
    (name!=='prototype'||doc.querySelector('.fs-iframe')?.contentDocument?.querySelector('[data-fs=drink-latte]')))break
  }
  if(!doc?.querySelector('#view > *')){resume.hidden=false;return}
  const find=selector=>doc.querySelector(selector)
  if(doc!==previous)bind(doc)
  const style=doc.createElement('style')
  style.textContent='.guided:not(.review) #toolbar,.guided .fs-finger,.guided .fs-player,.guided .caption,.guided .zoom-bar,.guided .cv-view,.guided .view-switch{visibility:hidden}.guided .view-prototype .stage-row{translate:0 -30px}.guided .flow-stage .stage-row{margin-bottom:38px}.guided .cv-board{transition:transform .94s cubic-bezier(.22,.76,.22,1)}'
  doc.head.append(style)
  const animate=!reduced.matches&&!window.Flowstage?.env?.frozen
  doc.documentElement.classList.toggle('guided',animate)
  doc.documentElement.classList.toggle('review',['sharing','agents'].includes(name))
  if(find('[data-fs=toggle-sidebar]')?.getAttribute('aria-expanded')==='true')find('[data-fs=toggle-sidebar]').click()
  await sleep(320);check()
  const old=active
  if(old)old.inert=true
  active=frame
  frame.style.zIndex='1'
  frame.style.opacity='1'
  frame.inert=false
  if(animate)await frame.animate([{opacity:0,scale:'1.025'},{opacity:1,scale:'1'}],{duration:470,easing:'cubic-bezier(.18,.75,.3,1)'}).finished
  check()
  if(old){old.style.opacity='0';old.src='about:blank'}
  if(!animate)return
  await wait(240)
  cursor.hidden=false
  function move(el,x=.5,y=.5,ms=680){
   const r=el.getBoundingClientRect(),base=area.getBoundingClientRect()
   let left=r.left+r.width*x,top=r.top+r.height*y
   for(let f=el.ownerDocument.defaultView.frameElement;f;f=f.ownerDocument.defaultView.frameElement){
    const rect=f.getBoundingClientRect()
    left=rect.left+left*rect.width/f.offsetWidth
    top=rect.top+top*rect.height/f.offsetHeight
    if(f===frame)break
   }
   cursor.style.transitionDuration=ms+'ms'
   cursor.style.transform='translate3d('+(left-base.left)+'px,'+(top-base.top)+'px,0)'
  }
  function press(){
   cursor.firstElementChild.animate({scale:[1,.7,1]},{duration:240})
   cursor.animate([{scale:'.4',opacity:1},{scale:'2.5',opacity:0}],{duration:480,pseudoElement:'::after',easing:'ease-out'})
  }
  async function tap(get,action=el=>el.click(),x=.5,y=.5){
   let el
   for(let n=0;n<22;n++){
    check()
    el=typeof get==='function'?get():find(get)
    if(el?.getBoundingClientRect().width)break
    await wait(65)
   }
   if(!el||!el.getBoundingClientRect().width)return
   move(el,x,y)
   await wait(740)
   press();await wait(85)
   action(el)
   await wait(850)
  }
  move(find('#view'),.67,.65,0)
  await wait(300)
  if(name==='prototype'){
   for(const target of ['drink-latte','size-L','milk-oat','add','cart-bar']){
    await tap(()=>find('.fs-iframe')?.contentDocument?.querySelector('[data-fs="'+target+'"]'))
   }
  }else if(name==='canvas'){
   for(const screen of ['menu','item','menu-cart','cart']){
    await tap('.cv-card[data-id="'+screen+'"]',el=>{
     el.click()
     doc.defaultView.location.replace(new URL('#/canvas?page=main&focus='+screen,url).href)
    })
    await wait(630)
   }
  }else if(name==='brew'){
   const observer=new MutationObserver(records=>{
    if(id!==serial)return
    for(const {target,attributeName} of records){
     if(!target.classList.contains('on'))continue
     if(attributeName==='style'){
      const p=new DOMMatrix(target.style.transform),parent=target.parentElement
      move(parent,p.e/parent.offsetWidth,p.f/parent.offsetHeight,650)
     }else if(target.classList.contains('down'))press()
    }
   })
   for(const finger of doc.querySelectorAll('.fs-finger'))observer.observe(finger,{attributes:true,attributeFilter:['style','class']})
   try{
    const flow=frame.contentWindow.__fsFlow
    if(flow?.ready){
     flow.play()
     while(frame.contentWindow.__fsFlow?.playing)await wait(120)
    }
   }finally{observer.disconnect()}
  }else if(name==='system'){
   await tap('.tk-tr')
   for(const page of ['Components','Docs']){
    await tap('.cv-page-switcher')
    await tap(()=>[...doc.querySelectorAll('.fs-menu-opt')].find(el=>el.querySelector('.fs-menu-lab')?.textContent===page),el=>{
     if(page==='Components'){
      find('.cv-page-switcher')?.click()
      doc.defaultView.location.replace(new URL('#/canvas?page=components&view=grid',url).href)
     }else el.click()
    })
    await wait(880)
   }
   await tap('.tabs a[href="#/prototype"]',()=>doc.defaultView.location.replace(new URL('#/prototype?screen=cart&apps=phone',url).href))
   await tap('[data-fs=lint]')
  }else if(name==='agents'){
   await tap('[data-fs=tool-agent]')
   const screen=find('.fs-iframe')
   const button=screen?.contentDocument?.querySelector('[data-fs=place]')
   const target=button?.getBoundingClientRect()
   const x=target?(target.left+target.width/2)/screen.clientWidth:.5
   const y=target?(target.top+target.height/2)/screen.clientHeight:.86
   await tap('.cm-layer.placing-agent',layer=>{
    const rect=layer.getBoundingClientRect()
    layer.dispatchEvent(new doc.defaultView.MouseEvent('click',{
     bubbles:true,clientX:rect.left+rect.width*x,clientY:rect.top+rect.height*y
    }))
   },x,y)
   if(find('.cm-pop .cm-name'))await tap('.cm-pop .cm-name',input=>{
    input.value='Alex'
    input.dispatchEvent(new Event('input',{bubbles:true}))
   })
   await tap('.cm-pop .cm-text',input=>input.focus())
   const comment=find('.cm-pop .cm-text')
   if(!comment)return
   for(const words of ['Show the pickup time ','above the Place order button.']){
    comment.value+=words
    comment.dispatchEvent(new Event('input',{bubbles:true}))
    await wait(300)
   }
   await tap('.cm-pop .cm-pop-foot .primary')
   await wait(1800)
  }else{
   await tap('.sh-btn')
   await tap('.sh-pop .sh-chk input')
   await tap('.sh-head button')
   await tap('[data-fs=tool-comments]')
   await tap('#comments .cm-item')
  }
  await wait(1800)
  select(current+1)
 }
 clips.forEach((button,i)=>button.onclick=()=>select(i,true))
 resume.onclick=()=>select(current)
 reduced.addEventListener('change',()=>select(current))
 select(current)
 new IntersectionObserver(([entry])=>{
  if(!entry.isIntersecting||started)return
  started=true;select(current)
 },{rootMargin:'460px 0px'}).observe(area)
 new IntersectionObserver(([entry])=>{visible=entry.isIntersecting},{threshold:0}).observe(area)
}
// Keep content visible before JavaScript loads and in static Flowstage captures.
if(!matchMedia('(prefers-reduced-motion: reduce)').matches && !window.Flowstage?.env?.frozen){
 const observer=new IntersectionObserver(entries=>{
  for(const {target,isIntersecting} of entries){
   if(!isIntersecting)continue
   observer.unobserve(target)
   if(target.getBoundingClientRect().top<0)continue
   const visual=target.matches('.stage,.cinema,.terminal,.wordmark')
   target.animate([
    {opacity:0,transform:visual?'translateY(24px) scale(.982)':'translateY(16px)'},
    {opacity:1,transform:'none'}
   ],{duration:visual?820:630,delay:Number(target.dataset.delay),easing:'cubic-bezier(.18,.76,.22,1)',fill:'backwards'})
  }
 },{rootMargin:'0px 0px -4% 0px'})
 const groups=['.intro > *','#demo .stage','#impact > *','#setup > *','.product > small,.product > h2','.chapters,.cinema','#faq > *','.close > *','.links > div','.guide > *','.directory > a,.pair > article']
 groups.forEach(group=>document.querySelectorAll(group).forEach((el,i)=>{
  el.dataset.delay=Math.min(i,3)*65
  observer.observe(el)
 }))
}

// Keep the glass readable as the header leaves the blue opening.
const siteHeader=document.querySelector('header')
const intro=document.querySelector('.intro')
let previousDepth=-1
function updateGlass(){
 siteHeader.classList.toggle('scrolled',scrollY>24)
 if(!intro)return
 const depth=Math.min(1,Math.max(0,scrollY/intro.offsetHeight))
 if(depth===previousDepth)return
 previousDepth=depth
 // Let the demo catch up to the headline as the page moves.
 const drift=depth*Math.min(76,innerWidth*.115)
 intro.style.setProperty('--title-drift',drift+'px')
 intro.style.setProperty('--copy-drift',drift*.65+'px')
 intro.style.setProperty('--action-drift',drift*.32+'px')
 intro.style.setProperty('--sky-scale',1+depth*.09)
}
updateGlass()
window.addEventListener('scroll',updateGlass,{passive:true})
window.addEventListener('resize',updateGlass)

// Accumulate vertical wheel and trackpad input, including over the autoplay demo.
// Keep touch, zoom, keyboard navigation and nested scroll panels native.
let smoothWheel
if(!window.Flowstage?.env?.frozen){
 const motion=matchMedia('(prefers-reduced-motion: reduce)')
 let frame=0,destination=0,last=0,position=0
 function cancelGlide(){
  cancelAnimationFrame(frame)
  frame=0
 }
 function glide(now){
  if(motion.matches||Math.abs(scrollY-position)>2)return cancelGlide()
  const progress=1-Math.exp(-Math.max(1,now-last)/105)
  last=now
  position+=(destination-position)*progress
  const end=Math.abs(destination-position)<.65
  if(end)position=destination
  window.scrollTo({top:position,behavior:'instant'})
  frame=end?0:requestAnimationFrame(glide)
 }
 smoothWheel=(event,fromDemo=false)=>{
  const {deltaMode,deltaY}=event
  if(motion.matches||event.defaultPrevented||!event.cancelable||event.ctrlKey||event.metaKey||event.shiftKey||
    Math.abs(event.deltaX)>=Math.abs(deltaY)||!deltaY||deltaMode===2||
    event.target.closest('pre,textarea,select,input,[contenteditable],.expanded,dialog,[role="dialog"]'))return cancelGlide()
  for(let el=fromDemo?null:event.target;el&&el!==document.body;el=el.parentElement){
   if(el.scrollHeight>el.clientHeight&&/auto|scroll/.test(getComputedStyle(el).overflowY))return cancelGlide()
  }
  const max=document.scrollingElement.scrollHeight-innerHeight
  if(max<=0)return
  const step=deltaMode?deltaY*32:deltaY
  if(!frame||Math.sign(destination-scrollY)!==Math.sign(step))destination=position=scrollY
  destination=Math.max(0,Math.min(max,destination+step))
  if(destination===scrollY)return cancelGlide()
  event.preventDefault()
  if(!frame){last=performance.now();frame=requestAnimationFrame(glide)}
 }
 window.addEventListener('wheel',event=>smoothWheel(event),{passive:false})
 for(const event of ['pointerdown','keydown','touchstart','pagehide','hashchange'])window.addEventListener(event,cancelGlide,{passive:true})
}
