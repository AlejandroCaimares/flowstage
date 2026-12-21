// Keep the last workspace painted until its successor has loaded and settled.
function createShowcase(first){
 const routes={
  prototype:'prototype?apps=phone',flow:'flow/plan',canvas:'canvas?page=main',
  tokens:'canvas?page=tokens',detail:'prototype?screen=lake&solo=auto',trip:'prototype?screen=trip&solo=auto'
 }
 const sequence=['flow','canvas','tokens','prototype']
 const reduced=matchMedia('(prefers-reduced-motion: reduce)')
 const stage=first.parentElement, control=$('#loop-control'), link=$('.workspace-note a')
 const second=first.cloneNode(false)
 second.removeAttribute('id')
 second.hidden=true
 stage.append(second)
 fitWorkspace(second,true)
 let current=null,loading=null,timer,serial=0,active=false,paused=false,index=0
 const theme=()=>document.documentElement.dataset.siteTheme||'light'
 const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms))
 let inView=true
 const running=()=>active&&inView&&!paused&&!document.hidden&&!window.Flowstage?.env?.frozen

 // Keep the two collaborators in stage coordinates across workspace cuts.
 function pointer(name){
  const el=document.createElement('div')
  el.className='tour-cursor '+name.toLowerCase()
  el.setAttribute('aria-hidden','true')
  el.innerHTML='<svg viewBox="0 0 24 26"><path d="M2 2L21 15L12 16L7 24Z"/></svg><span>'+name+'</span>'
  stage.append(el)
  function move(target,x=.5,y=.5,ms=700){
   if(!target||!running()||reduced.matches)return
   const box=target.getBoundingClientRect()
   if(!box.width||!box.height)return
   let left=box.left+box.width*x,top=box.top+box.height*y
   // Account for the scaled workspace and the device iframe inside it.
   for(let f=target.ownerDocument.defaultView.frameElement;f;f=f.ownerDocument.defaultView.frameElement){
    const rect=f.getBoundingClientRect()
    left=rect.left+left*rect.width/f.offsetWidth
    top=rect.top+top*rect.height/f.offsetHeight
    if(f===current)break
   }
   const origin=stage.getBoundingClientRect()
   left-=origin.left+stage.clientLeft
   top-=origin.top+stage.clientTop
   if(left<0||top<0||left>origin.width||top>origin.height)return
   el.style.setProperty('--travel',ms+'ms')
   el.classList.toggle('above',top>origin.height-50)
   el.classList.toggle('left',left>origin.width-85)
   el.style.transform='translate3d('+left+'px,'+top+'px,0)'
   el.classList.add('visible')
  }
  function click(){
   if(!running()||reduced.matches)return
   el.querySelector('svg').animate({scale:[1,.72,1]},{duration:240})
   el.querySelector('span').animate({translate:['0 0','-3px -3px','0 0']},{duration:240})
  }
  return {move,click,hide:()=>el.classList.remove('visible')}
 }
 const user=pointer('You'),agent=pointer('Agent')
 let cues=new AbortController()
 function resetCues(){
  cues.abort()
  cues=new AbortController()
  user.hide()
  agent.hide()
 }
 function cue(ms,action){
  const signal=cues.signal
  delay(ms).then(()=>{if(!signal.aborted&&running())action()})
 }
 function direct(view,doc){
  if(!running()||reduced.matches)return
  const device=doc.querySelector('.fs-screen')
  if(view==='prototype'){
   const lake=doc.querySelector('.fs-iframe')?.contentDocument?.querySelector('[data-fs="trip-0"]')
   user.move(device,.82,.74)
   agent.move(device,1.35,.32)
   cue(650,()=>user.move(lake,.56,.55))
   cue(1400,()=>{if(lake?.isConnected){user.click();lake.click()}})
   cue(2150,()=>agent.move(device,1.12,.58))
   cue(3000,()=>user.move(device,.86,.82))
  }else if(view==='flow'){
   user.move(doc.querySelector('.fs-player .play'),.5,.5,850)
   cue(930,()=>{user.click();play()})
   cue(1280,()=>user.move(device,.76,.68))
   cue(1650,()=>agent.move(doc.querySelector('.fs-screen.kind-desktop'),.69,.43,1050))
   return
  }else if(view==='canvas'){
   const cards=doc.querySelectorAll('.cv-card')
   agent.move(cards[0],.72,.42)
   user.move(cards[3],.68,.26)
   cue(1100,()=>agent.move(cards[1],.36,.42))
   cue(2300,()=>user.move(cards[1],.68,.88))
   cue(3100,()=>agent.move(cards[3],.24,.86))
  }else if(view==='tokens'){
   const swatch=doc.querySelector('.tk-swatch')
   agent.move(swatch||doc.querySelector('.cv-tokens-page'),.5,.42)
   user.move(doc.querySelector('.cv-tokens-page'),.72,.35)
   cue(1700,()=>agent.move(doc.querySelector('.cv-tokens-page'),.32,.73))
  }
  play()
 }
 // Mirror the real player's tap coordinates and press timing, including speed changes.
 function followFlow(doc){
  for(const finger of doc.querySelectorAll('.fs-finger')){
   const cursor=finger.classList.contains('cursor')?agent:user
   const observer=new MutationObserver(records=>{
    if(!running()||current?.contentDocument!==doc||!finger.classList.contains('on'))return
    if(records.some(r=>r.attributeName==='style')){
     const overlay=finger.parentElement
     const point=new DOMMatrix(finger.style.transform)
     const seconds=parseFloat(getComputedStyle(finger).transitionDuration)
     cursor.move(overlay,point.e/overlay.offsetWidth,point.f/overlay.offsetHeight,seconds*1000)
    }
    if(finger.classList.contains('down'))cursor.click()
   })
   observer.observe(finger,{attributes:true,attributeFilter:['style','class']})
  }
 }

 function schedule(ms){
  clearTimeout(timer)
  if(!running())return
  timer=setTimeout(()=>{if(running())advance()},ms)
 }
 function advance(){
  display(sequence[(index+1)%sequence.length])
 }
 function play(){
  if(!running()||loading)return
  const flow=current?.contentWindow?.__fsFlow
  if(flow?.ready&&!flow.ended&&!flow.error){
   if(!flow.playing)flow.play()
   // The fs-flow event advances when the last action has actually finished.
   return
  }
  schedule(flow?1800:5000)
 }
 function pause(){
  resetCues()
  paused=true
  clearTimeout(timer)
  current?.contentDocument?.documentElement.classList.remove('tour-playing')
  if(loading&&current){
   serial++
   loading.removeAttribute('src')
   loading.hidden=true
   loading=null
  }
  control.textContent='Resume tour'
 }
 function resume(){
  paused=false
  current?.contentDocument?.documentElement.classList.add('tour-playing')
  control.textContent='Pause tour'
  play()
 }
 control.onclick=()=>{
  if(paused)return resume()
  pause()
  if(current?.contentWindow?.__fsFlow?.playing)current.contentDocument.querySelector('.fs-player .play')?.click()
 }
 // Fit the actual screen edges. The host also reserves room for editor panels
 // and card titles, which would offset the screens in this toolbar-free embed.
 function centerCanvas(doc){
  const board=doc.querySelector('.cv-board')
  if(!board)return
  function fit(){
   if(!board.isConnected||!doc.defaultView)return
   const screens=Array.from(board.querySelectorAll('.cv-frame'))
   if(!screens.length)return
   board.style.translate=''
   doc.querySelector('.zoom-bar [data-fs=fit]')?.click()
   const rects=screens.map(el=>el.getBoundingClientRect())
   const middle=(a,b)=>(Math.min(...rects.map(r=>r[a]))+Math.max(...rects.map(r=>r[b])))/2
   const x=doc.defaultView.innerWidth/2-middle('left','right')
   const y=doc.defaultView.innerHeight/2-middle('top','bottom')
   board.style.translate=x+'px '+y+'px'
  }
  fit()
  doc.defaultView.addEventListener('resize',fit)
 }
 function bind(frame,doc){
  function interact(event){
   if(current!==frame||!event.isTrusted)return
   pause()
   if(frame.contentWindow.__fsFlow?.playing&&!event.target.closest?.('.fs-player')){
    doc.querySelector('.fs-player .play')?.click()
   }
  }
  // Only a visitor click takes over. Scripted tour taps are untrusted.
  const bound=new WeakSet()
  function watch(d){
   if(!d||bound.has(d))return
   bound.add(d)
   d.addEventListener('click',interact,true)
   // Keep page scrolling available without panning the canvas during playback.
   d.addEventListener('wheel',event=>{
    if(current!==frame||!running())return
    event.stopPropagation()
    smoothWheel?.(event,true)
   },{capture:true,passive:false})
  }
  watch(doc)
  // Manual tab changes should use the same fitted layout as the tour.
  doc.addEventListener('click',event=>{
   if(frame!==current||event.button||event.metaKey||event.ctrlKey||event.shiftKey||event.altKey)return
   if(!event.target.closest('.tabs a[href="#/canvas"]'))return
   event.preventDefault()
   show('canvas')
  },true)
  for(const el of doc.querySelectorAll('iframe'))watch(el.contentDocument)
  doc.addEventListener('load',event=>{
   if(event.target.tagName==='IFRAME')watch(event.target.contentDocument)
  },true)
  doc.defaultView.addEventListener('fs-flow',({detail})=>{
   if(frame!==current||!running())return
   if(detail.ended||detail.error){
    agent.move(doc.querySelector('.fs-screen.kind-desktop'),.78,.54)
    schedule(1800)
   }
  })
  doc.defaultView.addEventListener('hashchange',()=>{
   if(frame!==current)return
   link.href=doc.location.href
   const page=doc.location.hash.split(/[/?]/)[1]
   const i=sequence.indexOf(page)
   if(i!==-1)index=i
  })
 }
 async function display(view){
  clearTimeout(timer)
  const id=++serial
  const frame=current===first?second:first
  loading=frame
  frame.hidden=false
  frame.inert=true
  frame.style.opacity='0'
  frame.style.zIndex='1'
  const route=view==='canvas'&&stage.clientWidth<650?'canvas?page=compact':routes[view]||routes.prototype
  const initialTheme=theme()
  const url=new URL('workspace/index.html#/'+route+(route.includes('?')?'&':'?')+'theme='+initialTheme,document.baseURI)
  // Prepare each route independently so a previous app selection cannot leak in.
  frame.contentWindow.location.replace(url.href)
  let doc
  for(let n=0;n<150;n++){
   await delay(50)
   if(id!==serial)return
   doc=frame.contentDocument
   if(!doc?.querySelector('#view > *')||doc.readyState!=='complete')continue
   if(view==='flow'&&!frame.contentWindow.__fsFlow?.ready)continue
   if(view==='tokens'&&!doc.querySelector('.cv-tokens-page'))continue
   break
  }
  if(!doc?.querySelector('#view > *')){
   loading=null
   if(current)frame.hidden=true
   pause()
   return
  }
  // Presentation rules apply only inside the website embed. The full workspace
  // and the standalone export keep their normal controls.
  const style=doc.createElement('style')
  style.textContent=`
    #toolbar,.view-canvas .cv-nav,.view-canvas .cv-view{display:none!important}
    .tour-playing .view-flow .fs-finger{visibility:hidden}
    .flow-stage{--bar-y:18px!important}
    .view-flow .zoom-bar{display:none}
    html:not(.present) .view-prototype .stage-row{translate:0 -47px}
    html:not(.present) .view-prototype .view-switch{top:auto;bottom:18px}
    html:not(.present) .view-prototype .zoom-bar{bottom:18px}
    @media(max-width:900px){.view-prototype .zoom-bar{display:none}}
  `
  doc.head.append(style)
  const sidebar=doc.querySelector('[data-fs=toggle-sidebar]')
  if(sidebar?.getAttribute('aria-expanded')==='true')sidebar.click()
  await delay(420)
  if(id!==serial)return
  if(theme()!==initialTheme)syncTheme(frame)
  if(view==='canvas')centerCanvas(doc)
  bind(frame,doc)
  const old=current
  if(old&&running()&&!reduced.matches&&view!=='tokens'){
   const tab=old.contentDocument.querySelector('.tabs a[href="#/'+view+'"]')
   if(tab){
    const cursor=view==='prototype'?user:agent
    cursor.move(tab,.55,.58,650)
    await delay(685)
    if(id!==serial)return
    cursor.click()
    await delay(95)
    if(id!==serial)return
   }
  }
  index=Math.max(0,sequence.indexOf(view))
  current=frame
  loading=null
  frame.inert=false
  link.href=doc.location.href
  // Reveal the prepared workspace on the press, without blending two UIs.
  frame.style.opacity='1'
  frame.style.zIndex='0'
  if(old){
   old.inert=true
   old.hidden=true
   old.removeAttribute('src')
  }
  if(!paused)doc.documentElement.classList.add('tour-playing')
  if(view==='flow')followFlow(doc)
  if(reduced.matches)play()
  else direct(view,doc)
 }
 function start(initial){
  active=true
  index=0
  control.hidden=false
  paused=reduced.matches||!!initial||!!window.Flowstage?.env?.frozen
  control.textContent=paused?'Resume tour':'Pause tour'
  display(initial||sequence[0])
 }
 function stop(){
  resetCues()
  active=false
  serial++
  clearTimeout(timer)
  control.hidden=true
  second.hidden=true
  second.removeAttribute('src')
  first.hidden=false
  first.inert=false
  first.style.opacity=''
  first.style.zIndex=''
  current=loading=null
 }
 function show(view){
  if(!active)return
  pause()
  index=Math.max(0,sequence.indexOf(view))
  display(view)
 }
 // Avoid rebuilding offscreen workspaces while the product tour is playing.
 new IntersectionObserver(([entry])=>{
  if(inView===entry.isIntersecting)return
  inView=entry.isIntersecting
  if(!inView){
   clearTimeout(timer)
   resetCues()
  }else if(current&&!loading&&running()){
   play()
  }
 },{rootMargin:'100px 0px'}).observe(stage)
 document.addEventListener('visibilitychange',()=>{
  if(!active)return
  if(document.hidden)clearTimeout(timer)
  else play()
 })
 reduced.addEventListener('change',()=>{if(active&&reduced.matches)pause()})
 function syncTheme(frame){
  const buttons=frame?.contentDocument?.querySelectorAll('.theme-pill button')
  if(buttons)Array.from(buttons).find(b=>b.textContent.toLowerCase()===theme()&&!b.classList.contains('on'))?.click()
 }
 window.addEventListener('site-theme',()=>{if(active)syncTheme(current)})
 return {start,stop,show}
}
