import { isDeepStrictEqual as equal } from 'node:util';
import { projectFrame } from '../host/figma-project.js';
import { checkManifest } from './manifest.mjs';
import { checkBoard } from '../host/board-core.js';

// What reaches past a frame comes from its layers, not from its size.
const plainSize=({bleed,...size}={})=>size;

// Keep only frame metadata needed for the next comparison. Never store plugin
// payloads as application code or use a layer name as a filename.
function metadata(frame) {
  const {id,name,w,h,page,pageId,x,localY,y,links=[]}=frame;
  return {id,name,w,h,page,pageId,x,y:localY??y,links};
}
const point=f=>({x:Math.round(f.x),y:Math.round(f.localY??f.y)});
const same=(a,b)=>equal(JSON.parse(JSON.stringify(a??null)),JSON.parse(JSON.stringify(b??null)));
const generatedId=id=>'item-'+id;

export function structurePlan(manifest,board,screens,specs,frames) {
  const originals=new Map(specs.frames.map(f=>[f.screen,f]));
  const imported=new Map(specs.frames.map(f=>[f.id,f.screen]));
  const known=new Map();
  const pages=new Map();
  for(const screen of screens) {
    const f=screen.figmaFrame || originals.get(screen.id);
    if(!f)continue;
    known.set(f.id,{screen,from:f});
    const page=board.pages.find(p=>p.items.some(i=>i.id===generatedId(screen.id) && i.screen===screen.id));
    if(page)pages.set(f.pageId,page);
  }
  const prior=new Map([...known].map(([id,v])=>[id,v.screen.id]));
  const ids=new Map(prior);
  const reserved=new Set([...originals.keys(),...manifest.screens.map(s=>s.id),...screens.map(s=>s.id)]);
  let number=1;
  for(const frame of frames)if(!ids.has(frame.id)) {
    while(reserved.has('screen-'+number) || manifest.devices['device-screen-'+number])number++;
    ids.set(frame.id,'screen-'+number++);
  }
  function inspect(frame,remove=false) {
    const id=ids.get(frame.id), existing=known.get(frame.id);
    const {screen,from}=existing||{};
    const next=metadata(frame);
    const current=manifest.screens.find(s=>s.id===id);
    // Resolve the old graph against destinations present at the last import.
    // Adding a destination in a separate transfer must not invent a prior link.
    const baseline=screen?.figmaFrame ? new Map(from.destinations || []) : imported;
    const old=from && projectFrame(from,id,baseline);
    next.destinations=next.links.filter(l=>ids.has(l.to)).map(l=>[l.to,ids.get(l.to)]);
    const fresh=projectFrame(next,id,ids);
    const itemId=generatedId(id);
    const parent=board.pages.find(p=>p.items.some(i=>i.id===itemId));
    const item=parent?.items.find(i=>i.id===itemId);
    const changes=[];
    if(existing && (!current || current.path!==old.screen.path || current.device!==old.screen.device ||
        screen.path!==old.screen.path || (current.figmaNodeId && current.figmaNodeId!==frame.id)))
      throw Error('Local screen mapping changed.');
    if(!existing && (item || manifest.screens.some(s=>s.path===fresh.screen.path || s.figmaNodeId===frame.id)))
      throw Error('Screen already mapped in this project.');
    const add=!existing;
    const title=add || from.name!==next.name;
    const resize=add || from.w!==next.w || from.h!==next.h;
    const move=add || from.pageId!==next.pageId || !equal(point(from),point(next));
    const rewire=add || !same(old.links,fresh.links);
    const flows=rewire || title || remove;
    if(!remove && (next.links||[]).some(l=>!ids.has(l.to) && !from?.links?.some(a=>a.node===l.node && a.to===l.to)))
      throw Error('Include the destination frames to update prototype links.');
    if(existing && (remove || title) && (screen.title!==old.screen.title || current.title!==old.screen.title))
      throw Error('Screen renamed locally. Reconcile its title first.');
    if(existing && (remove || resize || title) && (!equal(plainSize(manifest.devices[current.device]),old.size) ||
       screen.w!==from.w || screen.h!==from.h || manifest.screens.some(s=>s.id!==id && s.device===current.device)))
      throw Error('Device size or configuration changed locally.');
    if(existing && (remove || move) && (!item || item.screen!==id || item.locked || item.parent ||
      item.x!==point(from).x || item.y!==point(from).y))
      throw Error('Canvas placement changed locally or is locked.');
    if(existing && (remove || rewire) && (!same(screen.links,old.links) || !same(current.links,old.screen.links)))
      throw Error('Prototype links changed locally.');
    const previous=new Set(old?.flows.map(f=>f.id));
    if(flows && (old?.flows.some(f=>!equal(manifest.flows.find(g=>g.id===f.id),f)) ||
       fresh.flows.some(f=>!previous.has(f.id) && manifest.flows.some(g=>g.id===f.id))))
      throw Error('A generated flow was changed locally.');
    if(remove) {
      if(Object.keys(current).some(k=>!['id','title','device','links','path','figmaNodeId','clip'].includes(k)) ||
        Object.keys(item).some(k=>!['id','type','screen','x','y'].includes(k)) ||
        Object.keys(screen).some(k=>!['id','path','title','links','src','tree','w','h','bleed','figmaBase','figmaFrame'].includes(k)))
        throw Error('Screen has local metadata. Keep it or remove it manually.');
      if(manifest.app.start===current.path || manifest.cover===id || manifest.screens.length===1)
        throw Error('Choose a different start or cover screen first.');
      if(board.pages.flatMap(p=>p.items).some(i=>i!==item && (i.screen===id || JSON.stringify(i).includes('"'+itemId+'"'))))
        throw Error('Canvas items depend on this screen.');
      if(manifest.flows.some(f=>!previous.has(f.id) && JSON.stringify(f).includes('"'+current.path+'"') &&
        !manifest.screens.some(s=>s.links?.some(l=>s.id+'-'+l.target===f.id && l.to===id))))
        throw Error('A custom flow depends on this screen.');
      changes.push('Remove screen and Canvas placement');
    } else if(add) changes.push('Add screen · '+next.w+' × '+next.h);
    else {
      if(title)changes.push('Rename to '+next.name);
      if(resize)changes.push('Resize to '+next.w+' × '+next.h);
      if(move)changes.push('Move to '+next.page+' · '+point(next).x+', '+point(next).y);
      if(rewire) {
        const targets=fresh.links.map(l=>l.label+' → '+(frames.find(f=>ids.get(f.id)===l.to)?.name || manifest.screens.find(s=>s.id===l.to)?.title || l.to));
        changes.push(targets.length?'Links · '+targets.slice(0,3).join(', ')+(targets.length>3?' +'+(targets.length-3):''):'Remove prototype links');
      }
    }

    function apply(route) {
      if(flows)manifest.flows=manifest.flows.filter(f=>!previous.has(f.id)).concat(remove?[]:fresh.flows);
      if(remove) {
        manifest.screens=manifest.screens.filter(s=>s.id!==id);
        delete manifest.devices[current.device];
        parent.items=parent.items.filter(i=>i!==item);
        return;
      }
      if(add) {
        const entry={...fresh.screen};
        if(/^\d+:\d+$/.test(frame.id))entry.figmaNodeId=frame.id;
        manifest.screens.push(entry);
      } else {
        if(title)current.title=fresh.screen.title;
        if(rewire)current.links=fresh.screen.links;
      }
      if(title || resize){
        const {bleed}=manifest.devices[fresh.screen.device] || {};
        manifest.devices[fresh.screen.device]={...fresh.size,...(bleed && {bleed})};
      }
      if(title)route.title=fresh.screen.title;
      if(resize)Object.assign(route,{w:frame.w,h:frame.h});
      if(rewire)route.links=fresh.links;
      if(move) {
        let page=pages.get(next.pageId);
        if(!page) {
          let n=board.pages.length+1;
          while(board.pages.some(p=>p.id==='page-'+n))n++;
          page={id:'page-'+n,name:String(next.page || 'Figma'),items:[]};
          board.pages.push(page);
          pages.set(next.pageId,page);
        }
        const placement=item || {id:itemId,type:'screen',screen:id};
        if(parent!==page) {
          if(parent)parent.items=parent.items.filter(i=>i!==item);
          page.items.push(placement);
        }
        Object.assign(placement,point(next));
      }
      route.figmaFrame=next;
    }
    return {id,changes,apply,add,remove};
  }
  function validate() {
    const errors=[...checkManifest(manifest).errs,...checkBoard(board,manifest.screens.map(s=>s.id)).errs];
    if(errors.length)throw Error('Review linked screens together. '+errors[0]);
  }
  return {known,ids,inspect,validate};
}
