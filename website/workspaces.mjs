import {execFileSync} from 'node:child_process'
import {cpSync,writeFileSync,readFileSync,mkdtempSync,rmSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {galleryStories} from '../host/components-core.js'

export function workspaces(){
 function run(src,out){
  execFileSync(process.execPath,['../bin/flowstage.mjs','export',src,'--out',out,'--no-comments','--pictures'])
  // Retain the generated thumbnails for low zoom and live devices at normal zoom.
  const file=join(out,'__fs/manifest.json')
  const model=JSON.parse(readFileSync(file))
  delete model.canvas.render
  writeFileSync(file,JSON.stringify(model))
 }
 run('roam','app/workspace')
 writeFileSync('app/workspace/__fs/comments.json',JSON.stringify({comments:[]}))
 const dir=mkdtempSync(join(tmpdir(),'flowstage-site-'))
 try{
  for(const file of ['flowstage.json','app','tokens','logo.svg'])cpSync('../examples/barista/'+file,join(dir,file),{recursive:true})
  cpSync('tour/docs',join(dir,'docs'),{recursive:true})
  const manifest=JSON.parse(readFileSync(join(dir,'flowstage.json')))
  const sheet=manifest.screens.slice(0,7).map((s,i)=>({id:'screen-'+s.id,type:'screen',screen:s.id,x:i*490,y:0}))
  const pages=[{id:'main',name:'Order a drink',kind:'board',items:sheet},...['tokens','components','docs'].map(kind=>({id:kind,kind,name:kind[0].toUpperCase()+kind.slice(1),items:[]}))]
  writeFileSync(join(dir,'flowstage.board.json'),JSON.stringify({version:1,pages}))
  run(dir,'app/tour')
  writeFileSync('app/tour/__fs/comments.json',JSON.stringify({comments:[]}))
  writeFileSync('app/tour/__fs/components.json',JSON.stringify({source:'gallery',stories:galleryStories(manifest.components)}))
 }finally{rmSync(dir,{recursive:true,force:true})}
}
