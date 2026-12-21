const $=selector=>document.querySelector(selector)
let liked=new Set()
const names=['explore','destination','trip']
function render(){
 const [page,query]=location.hash.slice(2).split('?')
 const trip=+(new URLSearchParams(query).get('trip')==='1')
 const step=Math.max(0,names.indexOf(page))
 const screens=roamScreens(trip,liked)
 const root=$('main')
 root.className='phone p'+step
 root.innerHTML=screens[step]
 const photos=trip?['village','coast']:['boat','lake','peaks']
 const nav=`<nav class="web"><button data-action="home" class="wordmark"><svg viewBox="0 0 36 28" aria-hidden="true"><path d="M2 24 14 3l6 11 5-7 10 17H2Zm7-11 6 2 2-5"/></svg>Roam</button>
   <button data-action="explore" aria-current="${step!==2}">Explore</button>
   <button data-action="itinerary" aria-current="${step===2}">My trip</button>
   <span class="avatar">JD</span></nav>`
 root.insertAdjacentHTML('afterbegin',nav)
 if(step===1){
  root.insertAdjacentHTML('beforeend',`<div class="web gallery">${photos.map((name,i)=>`<button data-action="photo-${i}" aria-label="View photo ${i+1}" aria-pressed="${!i}"><img src="${name}.webp" alt=""></button>`).join('')}</div>`)
 }
 root.querySelectorAll('[data-action]').forEach(b=>b.dataset.fs=b.dataset.action)
 window.Flowstage?.statusBar(step===1?'light':null)
 root.onclick=e=>{
  const a=e.target.closest('button')?.dataset.action
  if(!a)return
  if(a.startsWith('photo-')){
   const index=Number(a.at(-1))
   $('.photo').style.backgroundImage='url('+photos[index]+'.webp)'
   document.querySelectorAll('.gallery button').forEach((btn,i)=>btn.setAttribute('aria-pressed',i===index))
   return
  }
  if(a==='save'){liked.has(trip)?liked.delete(trip):liked.add(trip);render();return}
  if(a==='search'){
   const box=$('.phone .search')
   box.outerHTML='<input class="search" aria-label="Search destinations" placeholder="Search Italy">'
   const input=$('input.search')
   input.focus()
   input.oninput=()=>document.querySelectorAll('.place').forEach(btn=>btn.hidden=!btn.innerText.toLowerCase().includes(input.value.trim().toLowerCase()))
   input.insertAdjacentHTML('afterend','<p hidden id="empty">No destinations found. Try Italy.</p>')
   input.addEventListener('input',()=>$('#empty').hidden=!!$('.place:not([hidden])'))
   input.onkeydown=ev=>{if(ev.key==='Escape')render()}
   return
  }

  const next=['home','explore','back'].includes(a)?0:(a==='add'||a==='itinerary')?2:1
  const choice=a.startsWith('trip-')?+a.at(-1):trip
  location.hash='/'+names[next]+(choice?'?trip=1':'')
 }
}
window.Flowstage?.onReset(()=>{liked.clear();location.hash='/explore';render()})
addEventListener('hashchange',render)
render()
