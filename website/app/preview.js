// The lightweight hero and the exported workspace share Roam's screen markup.
function createPreview(root,changeView){
 const labels=['Explore','Destination','My trip']
 const modes=['prototype','canvas','flow']
 const states=['prototype','detail','trip']
 const liked=new Set()
 let mode='canvas',step=0,trip=0,zoom=1,timer
 const status='<div class="status">9:41<svg viewBox="0 0 52 12"><path stroke-width="2.5" d="M2 10V9m4 1V7m4 3V5m4 5V3"/><path d="M19 4q6-5 12 0m-10 2q4-3 8 0m-6 2q2-1 4 0m-2 2h.1"/><rect x="35" y="2" width="14" height="8" rx="2"/><path stroke-width="4" d="M38 6h8"/></svg></div>'
 root.innerHTML=`<div class="tools">
  <div class="modes">${modes.map(id=>`<button data-fs="${id}">${id[0].toUpperCase()+id.slice(1)}</button>`).join('')}</div>
  <div class="project"><img src="workspace/app/lake.webp" alt="">Roam</div>
  <div class="theme"><button data-fs="light" aria-pressed="true">Light</button><button data-fs="dark" aria-pressed="false">Dark</button></div>
  <button data-fs="present"><svg viewBox="0 0 24 24"><path d="M3 9V3h6m6 0h6v6m0 6v6h-6m-6 0H3v-6"/></svg> <span>Present</span></button></div>
  <aside></aside><div class="viewport"><div class="board"></div></div>
  <div class="controls"></div>
  <div class="zoom"><button data-fs="less" aria-label="Zoom out">−</button><button data-fs="percent" aria-label="Reset zoom">100%</button><button data-fs="more" aria-label="Zoom in">+</button></div>`
 const find=s=>root.querySelector(s)
 const board=find('.board'), viewport=find('.viewport')
 function fit(){
  if(!viewport.clientWidth)return
  const w=mode==='canvas'?1000:280
  const factor=Math.min(1,(viewport.clientWidth-24)/w,(viewport.clientHeight-10)/555)
  const full=root.classList.contains('full')&&mode==='canvas'&&viewport.clientWidth<=700
  const scale=full?Math.min(.84,(viewport.clientHeight-10)/555):factor*zoom
  board.style.zoom=scale
  board.style.left=Math.max(viewport.clientWidth/scale,w)/2+'px'
  board.style.top=Math.max(viewport.clientHeight/scale,555)/2+'px'
  viewport.scrollLeft=Math.max(0,(w*scale-viewport.clientWidth)/2)
  viewport.scrollTop=Math.max(0,(555*scale-viewport.clientHeight)/2)
  find('[data-fs=percent]').textContent=Math.round(zoom*100)+'%'
 }
 new ResizeObserver(fit).observe(viewport)
 function render(){
  root.dataset.mode=mode
  root.classList.toggle('playing',!!timer)
  for(const b of root.querySelectorAll('.modes button'))b.setAttribute('aria-pressed',b.dataset.fs===mode)
  const canvas=mode==='canvas'
  const screens=roamScreens(trip,liked,'workspace/app/')
  const card=i=>`<div class="card" data-index="${i}"><div class="label"><i></i>${labels[i]}</div><div class="phone p${i}">${status}${screens[i]}</div></div>`
  board.innerHTML=canvas?labels.map((_,i)=>card(i)).join('<div class="connector"></div>')+
    '<div class="pointer"><svg viewBox="0 0 32 32"><path d="M3 2 29 20 16 21 10 30Z"/></svg><span>Alex</span></div>':card(step)
  for(const b of board.querySelectorAll('[data-action]'))b.dataset.fs=b.dataset.action
  find('aside').innerHTML=canvas?'':`<strong>${mode==='flow'?'Flows':'States'}</strong><p>PLAN A TRIP</p>
   ${labels.map((name,i)=>`<button data-fs="step-${i}" aria-pressed="${i===step}"><span>${i+1}</span>${name}</button>`).join('')}`
  find('.controls').innerHTML=canvas?'':`<button data-fs="prev" aria-label="Previous screen" ${step===0?'disabled':''}>‹</button>
   <span>${step+1} / 3 · ${labels[step]}</span>
   ${mode==='flow'?`<button data-fs="play">${timer?'Ⅱ Pause':step===2?'↻ Replay':'▶ Play'}</button>`:''}
   <button data-fs="next" aria-label="Next screen" ${step===2?'disabled':''}>›</button>`
  fit()
 }
 function stop(){clearTimeout(timer);timer=null}
 function play(){
  if(step===2)step=0
  timer=setTimeout(()=>{step++;if(step===2){stop();render()}else play()},2200)
  render()
 }
 function show(view,autoplay=false){
  stop()
  mode=modes.includes(view)?view:'prototype'
  step=Math.max(0,states.indexOf(view))
  zoom=1
  if(mode==='flow'&&autoplay)play()
  else render()
 }
 function present(on){
  root.classList.toggle('full',on)
  document.body.classList.toggle('presenting',on)
  find('[data-fs=present] span').textContent=on?'Exit':'Present'
 }
 document.addEventListener('keydown',e=>{if(e.key==='Escape')present(false)})
 root.onclick=e=>{
  const action=e.target.closest('button')?.dataset.fs
  if(!action){
   const card=e.target.closest('.card')
   if(card&&mode==='canvas')changeView(states[+card.dataset.index])
   return
  }
  if(modes.includes(action))return changeView(action,true)
  if(action==='present')return present(!root.classList.contains('full'))
  if(['more','less','percent'].includes(action)){
   zoom=action==='percent'?1:Math.max(.6,Math.min(1.6,zoom+(action==='more'?.1:-.1)))
   return fit()
  }
  if(action==='dark'||action==='light'){
   root.dataset.fsTheme=action
   for(const b of root.querySelectorAll('.theme button'))b.setAttribute('aria-pressed',b.dataset.fs===action)
   return
  }
  if(action==='play'&&!timer)return play()
  stop()
  if(action==='save'){
   liked.has(trip)?liked.delete(trip):liked.add(trip)
   return render()
  }
  if(action==='search'){
   changeView('prototype')
   find('.search').outerHTML='<input class="search" aria-label="Search destinations" placeholder="Search Italy"><p hidden class="empty">No destinations found.</p>'
   const input=find('input')
   input.focus()
   input.oninput=()=>{
    for(const b of board.querySelectorAll('.place'))b.hidden=!b.textContent.toLowerCase().includes(input.value.trim().toLowerCase())
    find('.empty').hidden=!!find('.place:not([hidden])')
   }
   input.onkeydown=ev=>{if(ev.key==='Escape')render()}
   return
  }
  if(action==='play')return render()
  if(action==='prev')step--
  if(action==='next')step++
  if(action.startsWith('step-'))step=+action.at(-1)
  if(action.startsWith('trip-')){trip=+action.at(-1);step=1}
  if(action.startsWith('event-'))step=1
  if(action==='back')step=0
  if(action==='add')step=2
  if(mode==='flow')render()
  else changeView(states[step])
 }
 return {show,hide(){stop();present(false)},reset(){liked.clear();trip=0;show('canvas')}}
}
