{
 const key='flowstage-site-theme'
 const system=matchMedia('(prefers-color-scheme: dark)')
 const root=document.documentElement
 const classicOnly=root.hasAttribute('data-classic-only')
 const designParam=classicOnly?null:new URLSearchParams(location.search).get('design')
 function design(value){
  root.dataset.design=!classicOnly&&['soft','blue'].includes(value)?value:'classic'
  const sheet=document.querySelector('#gradient-css')
  if(sheet)sheet.media=root.dataset.design==='classic'?'not all':'all'
 }
 design(designParam||window.Flowstage?.tweaks?.design)
 const requested=new URLSearchParams(location.search).get('theme')
 let preference
 try{preference=localStorage.getItem(key)}catch{}
 function apply(theme){
  const changed=root.dataset.siteTheme!==theme
  root.dataset.siteTheme=theme
  const button=document.querySelector('#site-theme')
  button?.setAttribute('aria-pressed',theme==='dark')
  if(changed)window.dispatchEvent(new Event('site-theme'))
 }
 apply(['dark','light'].includes(requested)?requested:preference||(system.matches?'dark':'light'))
 document.addEventListener('DOMContentLoaded',()=>{
  const button=document.querySelector('#site-theme')
  design(designParam||window.Flowstage?.tweaks?.design)
  window.Flowstage?.onTweak((key,value)=>{if(key==='design')design(value)})
  // Keep standalone comparisons on the selected design across site pages.
  if(designParam&&!window.Flowstage?.env?.device){
   for(const link of document.querySelectorAll('a[href]')){
    const url=new URL(link.href)
    if(url.origin!==location.origin||!url.pathname.match(/(\/|\.html)$/)||url.pathname.includes('/workspace/')||url.pathname.includes('/tour/'))continue
    url.searchParams.set('design',root.dataset.design)
    link.href=url.href
   }
  }
  apply(root.dataset.siteTheme)
  button.onclick=()=>{
   preference=root.dataset.siteTheme==='dark'?'light':'dark'
   try{localStorage.setItem(key,preference)}catch{}
   if(requested){
    const url=new URL(location.href)
    url.searchParams.delete('theme')
    history.replaceState(null,'',url)
   }
   apply(preference)
  }
  system.onchange=()=>{if(!preference&&!requested){apply(system.matches?'dark':'light')}}
  window.Flowstage?.onEnv(env=>{
   if(env.device&&env.theme&&!requested&&env.theme!==root.dataset.siteTheme)apply(env.theme)
  })
 })
}
