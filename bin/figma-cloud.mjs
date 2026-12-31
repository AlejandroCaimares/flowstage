import { figmaPreview } from '../home/figma-preview.js';
import { disconnectImport } from './figma-update.mjs';
import { editableLayers,editableTokens } from '../host/figma-editable.js';
// Translate Figma REST documents into the same snapshot contract as Desktop.
import { figmaImportInput } from '../host/figma-import-core.js';
import { designRequest } from './figma.mjs';
import { librarySummary } from './fig-library.mjs';
import { createFromPlugin, createReference } from './figma-create.mjs';
import { readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';

const types = new Set(['FRAME','INSTANCE','COMPONENT','COMPONENT_SET','GROUP']);
// Figma's API outlines frames, buttons and pictures too. Only these are drawn from an outline:
// anything else would lose its contents.
const shapes = new Set(['VECTOR','BOOLEAN_OPERATION','STAR','REGULAR_POLYGON','LINE']);
const plainShape = n => {
  const shown=(n.fills||[]).filter(p=>p.visible!==false);
  return shapes.has(n.type) && shown.length<=1 && shown.every(p=>p.type==='SOLID') && (n.strokes||[]).length<2 && !n.strokeDashes?.length;
};
const valid = n => n.absoluteBoundingBox?.width>0 && n.absoluteBoundingBox.height>0;
// A screen, not the logos, arrows, notes and component sets that sit beside screens on a page.
const isScreen = ({node:{type,absoluteBoundingBox:b}}) => type!=='GROUP' && type!=='COMPONENT_SET' && b.width>=240 && b.height>=240;
export function catalog(data, focus) {
  const result=[];
  for(const page of data.document.children) {
    function walk(n, inside=false, picked=false, section=null) {
      if(n.visible===false)return;
      if(!section && n.type==='SECTION' && valid(n))section=n;
      picked ||= n.id===focus;
      const frame=types.has(n.type) && valid(n) && /^\d+:\d+$/.test(n.id);
      if(frame && (!inside || n.id===focus)) {
        result.push({node:n,page,picked,nested:inside,section});
      }
      for(const child of n.children||[])walk(child,inside||frame,picked,section);
    }
    walk(page);
  }
  return result;
}

// Figma's API gives gradient handles; the renderer reads the plugin's matrix,
// which maps layer coordinates to gradient coordinates.
function gradientPaint(paint) {
  const handles=paint.gradientHandlePositions;
  if(paint.gradientTransform || !Array.isArray(handles) || handles.length<3)return paint;
  const [p,end,side]=handles, radial=paint.type!=='GRADIENT_LINEAR', k=radial?2:1;
  const ux=k*(end.x-p.x), uy=k*(end.y-p.y), vx=2*(side.x-p.x), vy=2*(side.y-p.y);
  const ox=p.x-(radial?ux/2:0)-vx/2, oy=p.y-(radial?uy/2:0)-vy/2, det=ux*vy-uy*vx;
  if(!(Math.abs(det)>1e-8))return paint;
  const a=vy/det,b=-vx/det,c=-uy/det,d=ux/det;
  return {...paint,gradientTransform:[[a,b,-(a*ox+b*oy)],[c,d,-(c*ox+d*oy)]]};
}

// Crop these from the frame picture, as the plugin does: CSS boxes would show
// a mask as a solid shape and draw rotated or flipped layers upright.
// Glass, and paint that mixes with what lies behind it, come without the values needed to draw them.
const seen=list=>(list || []).filter(p=>p.visible!==false);
const mixes=n=>n.visible!==false && (seen(n.effects).some(e=>e.type==='GLASS') ||
  [n.blendMode,...seen(n.fills).map(p=>p.blendMode)].some(b=>b && !['NORMAL','PASS_THROUGH'].includes(b)));
// A card is pictured whole, with its contents: a picture of its backing alone would show them twice.
const backing=n=>mixes(n)?n:n.children?.find(c=>mixes(c) && !c.children?.length);
const inside=(n,test)=>!!n.children?.some(c=>c.visible!==false && (test(c) || inside(c,test)));
/** Does something opaque fill this frame? */
function filled(frame) {
  const f=frame.absoluteBoundingBox;
  const covers=(n,deep=0)=>{
    const b=n.absoluteBoundingBox;
    if(n.visible===false || !b || (n.opacity ?? 1)<1 || n.isMask || b.x>f.x+1 || b.y>f.y+1 || b.x+b.width<f.x+f.width-1 || b.y+b.height<f.y+f.height-1)return false;
    return seen(n.fills).some(p=>(p.opacity ?? 1)===1 && (p.type==='IMAGE' || (p.color?.a ?? 1)===1 && !(p.gradientStops || []).some(s=>s.color.a<1))) || deep<4 && !!n.children?.some(c=>covers(c,deep+1));
  };
  return covers(frame);
}
// Symbol fonts keep their icons in private characters, which mean nothing in another font.
const iconText=n=>n.type==='TEXT' && /[\uE000-\uF8FF\u{F0000}-\u{10FFFF}]/u.test(n.characters || '');
function needsPicture(n,root) {
  // Parts of a see-through frame can't be cut from its picture without showing what is behind them twice.
  if(root?inside(n,mixes) && !filled(n):backing(n) || iconText(n))return true;
  return turned(n) || !!n.children?.some(c=>c.visible!==false && c.isMask);
}
function turned(n) {
  const m=n.relativeTransform;
  return Math.abs(n.rotation||0)>1e-4 || (!!m && (Math.abs(m[0][1])>1e-4 || m[0][0]<0 || m[1][1]<0));
}

/** The color Figma's canvas shows behind a frame: its component set, section or page. */
function paper(holders,page) {
  const hex=c=>'#'+[c.r,c.g,c.b].map(v=>Math.round(v*255).toString(16).padStart(2,'0')).join('');
  for(const n of holders) {
    const p=n?.fills?.findLast(p=>p.visible!==false && p.type==='SOLID' && (p.color.a ?? 1)*(p.opacity ?? 1)>.99);
    if(p)return hex(p.color);
  }
  return page.backgroundColor?hex(page.backgroundColor):undefined;
}

/**
 * Pictures are cut from the whole frame, so they already show what lies on top of them. Text, shapes and see-through
 * paint over one are cut out as well: drawn, they would show twice. So is a faded group around one, which would fade it twice.
 */
function settle(layers) {
  const byId=new Map(layers.map(l=>[l.id,l])), cut=[];
  const up=function*(l) { for(let p=byId.get(l.parent);p;p=byId.get(p.parent))yield p; };
  for(const l of layers)if(l.raster)for(const p of up(l))if(p.parent && p.opacity<1)p.raster=true;
  const over=({bounds:a})=>cut.some(b=>Math.min(a.x+a.w,b.x+b.w)-Math.max(a.x,b.x)>1 && Math.min(a.y+a.h,b.y+b.h)-Math.max(a.y,b.y)>1);
  const clear=p=>(p.opacity ?? 1)<1 || (p.color?.a ?? 1)<1 || (p.gradientStops || []).some(s=>s.color.a<1);
  for(const l of layers) {
    if([...up(l)].some(p=>p.raster))continue;
    const paints=[...seen(l.fills),...seen(l.strokes)];
    if(!l.raster && l.parent && (paints.length>0 && (l.opacity<1 || paints.some(clear) || ['TEXT','VECTOR','BOOLEAN_OPERATION','STAR','POLYGON'].includes(l.type)) ||
      seen(l.effects).some(e=>e.type==='BACKGROUND_BLUR')) && over(l))l.raster=true;
    if(l.raster)cut.push(l.bounds);
  }
}

function frameData({node,page,section,set},data,links) {
  const {x,y,width:w,height:h}=node.absoluteBoundingBox;
  const frame={id:node.id,name:node.name,x,y,w,h,background:paper([set,section],page),page:page.name,pageId:page.id,...(section && {section:section.id}),layers:[],links:[]};
  function visit(n,parent) {
    if(n.visible===false)return;
    // Lines and dividers have no width or height. Their rendered bounds do.
    const thin=!!n.absoluteBoundingBox && !valid(n) && n.absoluteRenderBounds?.width>0 && n.absoluteRenderBounds.height>0;
    if(!valid(n) && !thin) {
      for(const child of n.children||[])visit(child,parent);
      return;
    }
    const b=thin?n.absoluteRenderBounds:n.absoluteBoundingBox, t=n.style||{};
    const bounds={x:b.x-x,y:b.y-y,w:b.width,h:b.height};
    const component=data.components?.[n.componentId || n.id];
    const bindings={...n.boundVariables};
    for(const key of ['fills','strokes']) {
      const ref=n[key]?.find(p=>p.visible!==false && p.type==='SOLID')?.boundVariables?.color;
      if(ref && !bindings[key])bindings[key]=[ref];
    }
    const variants=Object.fromEntries(Object.entries(n.componentProperties||{}).filter(([,v])=>v.type==='VARIANT').map(([k,v])=>[k,v.value]));
    const raster=thin || needsPicture(n,!parent) || undefined;
    const shaped=raster && !thin && parent && !turned(n) && backing(n), edge=shaped && shaped.absoluteBoundingBox && Math.abs(shaped.absoluteBoundingBox.width-b.width)<1 && Math.abs(shaped.absoluteBoundingBox.height-b.height)<1?shaped:n;
    const layer={
      id:n.id,parent,name:n.name,type:n.type,rounded:!!shaped || undefined,bounds,raster,fills:n.fills?.map(gradientPaint),strokes:n.strokes,bindings,
      explicitModes:n.explicitVariableModes,componentId:n.componentId,variants,
      componentName:data.componentSets?.[component?.componentSetId]?.name || component?.name,
      strokeWeight:n.strokeWeight,strokeAlign:n.strokeAlign,cap:n.strokeCap,join:n.strokeJoin,
      paths:(plainShape(n)?n.fillGeometry:undefined)?.map(p=>({data:p.path,winding:p.windingRule})),opacity:n.opacity??1,blend:n.blendMode,
      radius:edge.cornerRadius,corners:edge.rectangleCornerRadii,clips:n.clipsContent,effects:n.effects,
      constraints:n.constraints,layout:n.layoutMode,primary:n.primaryAxisAlignItems,counter:n.counterAxisAlignItems,
      wrap:n.layoutWrap,gap:n.itemSpacing,counterGap:n.counterAxisSpacing,alignContent:n.counterAxisAlignContent,
      padding:[n.paddingTop,n.paddingRight,n.paddingBottom,n.paddingLeft],
      horizontal:n.layoutSizingHorizontal,vertical:n.layoutSizingVertical,positioning:n.layoutPositioning,
      layoutGrow:n.layoutGrow,layoutAlign:n.layoutAlign,minWidth:n.minWidth,minHeight:n.minHeight,maxWidth:n.maxWidth,maxHeight:n.maxHeight,
      text:n.characters,size:t.fontSize,weight:t.fontWeight,font:{family:t.fontFamily,style:t.italic?'Italic':'Regular'},
      textAlign:t.textAlignHorizontal,verticalAlign:t.textAlignVertical,textCase:t.textCase,decoration:t.textDecoration,
      lineHeight:{unit:'PIXELS',value:t.lineHeightPx},letterSpacing:{unit:'PIXELS',value:t.letterSpacing}
    };
    frame.layers.push(layer);
    const to=n.transitionNodeID || n.interactions?.flatMap(i=>i.actions||[]).find(a=>a?.destinationId)?.destinationId;
    if(links && to)frame.links.push({...bounds,node:n.id,name:n.name,to});
    for(const child of n.children||[])visit(child,n.id);
  }
  visit(node);
  settle(frame.layers);
  return frame;
}

// ---------- what a file holds besides its screens ----------

/** Component sets and single components, wherever they are on a page. */
function componentNodes(data) {
  const list=[];
  for(const page of data.document.children)(function walk(n,section) {
    if(n.visible===false)return;
    if(n.type==='COMPONENT_SET' || n.type==='COMPONENT') { list.push({node:n,page,section}); return; }
    n.children?.forEach(c=>walk(c,n.type==='SECTION'?n:section));
  })(page);
  return list;
}

function componentsOf(data,tokens) {
  const needs=l=>!!l && (l.crop || l.children.some(needs));
  return componentNodes(data).map(({node,page,section})=>{
    const set=node.type==='COMPONENT_SET', about=(set?data.componentSets:data.components)?.[node.id];
    const variants=(set?node.children || []:[node]).filter(n=>n.type==='COMPONENT' && valid(n)).map(n=>{
      const frame=frameData({node:{...n,visible:true},page,section,set:set?node:undefined},data,false);
      const values=set?Object.fromEntries(n.name.split(',').map(p=>p.split('=').map(v=>v.trim())).filter(p=>p.length===2)):{};
      return {values,frame,picture:needs(editableLayers(frame,tokens))};
    });
    return {id:node.id,name:node.name.trim() || 'Component',page:page.name,description:about?.description || '',variants};
  }).filter(c=>c.variants.length);
}

/** Shared styles have only a name in Figma's API. Their values come from a layer that uses them. */
function stylesOf(documents) {
  const found=new Map();
  for(const data of documents)(function walk(n) {
    for(const [use,id] of Object.entries(n.styles || {})) {
      const name=data.styles?.[id]?.name, t=n.style;
      if(!name || found.has(id))continue;
      if(use==='text' && t?.fontSize)found.set(id,{kind:'text',name,family:t.fontFamily,size:t.fontSize,weight:t.fontWeight,italic:!!t.italic,
        lineHeight:t.lineHeightUnit==='INTRINSIC_%'?undefined:t.lineHeightPx,letterSpacing:t.letterSpacing?{unit:'PIXELS',value:t.letterSpacing}:undefined});
      else if(/^(fill|stroke)s?$/.test(use)) {
        const paints=(n[use.replace(/s?$/,'s')] || []).filter(p=>p.visible!==false);
        if(paints.length===1 && paints[0].type==='SOLID')found.set(id,{kind:'color',name,color:{...paints[0].color,a:(paints[0].color.a ?? 1)*(paints[0].opacity ?? 1)}});
      } else if(use==='effect') {
        const layers=(n.effects || []).filter(e=>e.visible!==false && /SHADOW/.test(e.type) && e.color)
          .map(e=>({x:e.offset?.x || 0,y:e.offset?.y || 0,blur:e.radius || 0,spread:e.spread || 0,color:e.color,inset:e.type==='INNER_SHADOW'}));
        if(layers.length)found.set(id,{kind:'shadow',name,layers});
      }
    }
    n.children?.forEach(walk);
  })(data.document);
  return [...found.values()];
}

function sectionsOf(entries) {
  const found=new Map();
  for(const {section:s,page} of entries)if(s && !found.has(s.id))
    found.set(s.id,{id:s.id,name:s.name,pageId:page.id,x:s.absoluteBoundingBox.x,y:s.absoluteBoundingBox.y,w:s.absoluteBoundingBox.width,h:s.absoluteBoundingBox.height});
  return [...found.values()];
}

async function png(url) {
  if(!url)throw Error('Figma could not render a selected frame. Try a smaller selection.');
  const u=new URL(url);
  if(u.protocol!=='https:' || !(u.hostname.endsWith('.figma.com') ||
    /^figma-alpha-api\.s3(?:[.-][a-z0-9-]+)?\.amazonaws\.com$/.test(u.hostname)))throw Error('Unexpected Figma image host.');
  const res=await fetch(u,{redirect:'error',signal:AbortSignal.timeout(60000)});
  if(!res.ok)throw Error('Could not download a preview. Try again.');
  const bytes=Buffer.from(await res.arrayBuffer());
  if(bytes.length>32*1024*1024 || !bytes.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex')))throw Error('Invalid or oversized Figma PNG.');
  return bytes.toString('base64');
}

/**
 * A big file can pass Figma's per-minute limit partway: wait it out, don't start over. The limit is shared by every
 * request, so from then on they go one at a time. Trying again side by side would only use up each other's turn.
 */
function patient(request) {
  let line=null;
  const wait=async route=>{
    for(let tries=0;;tries++) {
      try {return await request(route);}
      catch(e) {
        if(!(e.retryAfter<=90) || tries>=6)throw e;
        await new Promise(resolve=>setTimeout(resolve,e.retryAfter*1000));
      }
    }
  };
  const queue=route=>{ const next=(line || Promise.resolve()).then(()=>wait(route)); line=next.catch(()=>{}); return next; };
  return async route=>{
    if(line)return queue(route);
    try {return await request(route);}
    catch(e) {
      if(!(e.retryAfter<=90))throw e;
      line ??= new Promise(resolve=>setTimeout(resolve,e.retryAfter*1000));
      return queue(route);
    }
  };
}

/** `size`: pictures asked for at once. `missed`: called for a group that failed, instead of giving up. */
async function images(key,version,frames,request,download,scale,{lanes=2,size=30,missed}={}) {
  const groups=[];
  for(let i=0;i<frames.length;i+=size)groups.push(frames.slice(i,i+size));
  async function work() {
    for(let group;(group=groups.shift());) {
      const params=new URLSearchParams({ids:group.map(f=>f.id).join(','),format:'png',scale,use_absolute_bounds:'true',...(version && {version})});
      let result;
      try {result=await request('images/'+key+'?'+params);}
      catch(e) { if(!missed)throw e; missed(e); continue; }
      for(let j=0;j<group.length;j+=4)await Promise.all(group.slice(j,j+4).map(async f=>{
        f.png=await download(result.images[f.id]);
      }));
    }
  }
  await Promise.all(Array.from({length:lanes},work));
}

export function cloudImporter(request=designRequest,download=png) {
  async function read(url,query='') {
    const {file,ids}=figmaImportInput(url);
    const data=await request('files/'+file+query);
    return {file,data,entries:catalog(data,ids[0])};
  }
  /** The chosen frames, and the document they came from. */
  async function pull(url,{ids,all,links=true,version},partial,calm=patient(request)) {
    // A new import can ask for the chosen frames only, which keeps large files fast.
    const some=partial && !all && ids.length<=100 && ids.every(id=>/^\d+:\d+$/.test(id));
    const {file,data,entries}=await read(url,'?geometry=paths'+(some?'&ids='+encodeURIComponent(ids.join(',')):''));
    if(version && data.version!==version)throw Error('Figma changed. Preview the link again.');
    const wanted=new Set(ids), chosen=entries.filter(e=>all?!e.nested:wanted.has(e.node.id));
    const frames=chosen.map(e=>frameData(e,data,links));
    const pictures=images(file,data.version,frames,calm,download,'1');
    pictures.catch(()=>{});
    return {file,data,pictures,whole:!some,sections:sectionsOf(chosen),snapshot:{frames,name:data.name,sourceId:'rest:'+file,version:data.version}};
  }
  // Pictures are only taken for variants with parts that can't be drawn from their layers.
  const PICTURES=600;
  async function library({file,data,whole,sections},variables,calm) {
    let documents=[data], wanted;
    if(!whole) {
      const outline=await calm('files/'+file+'?depth=4');
      const ids=componentNodes(outline).map(c=>c.node.id).filter(id=>/^\d+:\d+$/.test(id)), groups=[];
      for(let i=0;i<ids.length;i+=80)groups.push(ids.slice(i,i+80));
      const parts=await Promise.all(groups.slice(0,4).map(async (_,lane)=>{
        const mine=[];
        for(let i=lane;i<groups.length;i+=4)mine.push([i,await calm('files/'+file+'?geometry=paths&ids='+encodeURIComponent(groups[i].join(',')))]);
        return mine;
      })).then(lists=>lists.flat().sort((a,b)=>a[0]-b[0]).map(([,part])=>part));
      documents=[...parts,data];
      wanted=new Set(ids);
    }
    const tokens=editableTokens(variables), seen=new Set();
    const components=(whole?documents:documents.slice(0,-1)).flatMap(d=>componentsOf(d,tokens))
      .filter(c=>(!wanted || wanted.has(c.id)) && !seen.has(c.id) && seen.add(c.id));
    // Each component's first look comes before the other variants.
    const pictured=components.flatMap(c=>c.variants.map((v,i)=>({v,i}))).filter(({v})=>v.picture).sort((a,b)=>Number(a.i>0)-Number(b.i>0)).slice(0,PICTURES).map(({v})=>v.frame);
    if(pictured.length)await images(file,data.version,pictured,calm,url=>url?download(url).catch(()=>null):null,'1',{lanes:3,size:100,missed:()=>{}});
    for(const c of components)c.variants=c.variants.filter(v=>!v.picture || v.frame.png);
    const kept=components.filter(c=>c.variants.length);
    return {components:kept,lost:components.length-kept.length,styles:stylesOf(documents),sections};
  }
  return {
    async preview(url) {
      const {file,data,entries}=await read(url);
      const frames=entries.map(({node,page,picked,nested})=>({id:node.id,name:node.name,page:page.name,pageId:page.id,
        w:Math.round(node.absoluteBoundingBox.width),h:Math.round(node.absoluteBoundingBox.height),picked,nested}));
      if(!frames.length)throw Error('No visible frames found in this file.');
      let warning;
      if(figmaImportInput(url).ids.length && !frames.some(f=>f.picked))warning='Linked layer is not an importable frame. Showing the entire file.';
      const samples=[...frames.filter(f=>f.picked),...frames.filter(f=>!f.picked)].slice(0,12);
      try {await images(file,data.version,samples,request,download,'0.2');}
      catch {warning='Thumbnails unavailable. Full previews are required at import.';}
      return {name:data.name,version:data.version,frames,warning};
    },
    async snapshot(url,options,partial=false) { 
      const {snapshot,pictures}=await pull(url,options,partial);
      await pictures;
      return snapshot;
    },
    // What a pasted link means without asking: the linked frame, the frames in a linked section,
    // the frame around a linked layer, the screens on a linked page, or every screen of the file.
    // Figma puts the open page in every copied link, so a cover or a page with no screens means the file.
    async choose(url) {
      const {ids:[focus]}=figmaImportInput(url);
      const whole=()=>read(url,'?depth=4');
      let {data,entries}=focus?await read(url,'?ids='+encodeURIComponent(focus)):await whole();
      const linked=focus && data.document.children.find(p=>p.id===focus);
      let top=entries.filter(e=>!e.nested), found, file=false;
      if(focus && !linked) {
        const holds=n=>n.id===focus || !!n.children?.some(holds);
        const picked=entries.filter(e=>e.picked), around=top.filter(e=>holds(e.node));
        found=picked.length?picked:around;
      } else if(linked) {
        const onPage=top.filter(e=>e.page.id===focus);
        found=/\b(cover|thumbnail)\b/i.test(linked.name)?[]:onPage.filter(isScreen);
      }
      if(!found?.length) {
        file=true;
        if(focus) {
          ({data,entries}=await whole());
          top=entries.filter(e=>!e.nested);
        }
        const screens=top.filter(isScreen);
        found=screens.length?screens:top;
      }
      const ids=found.map(e=>e.node.id);
      if(!ids.length)throw Error('No visible frames found in this file.');
      return {ids,all:file && ids.length===top.length,
        version:data.version,total:ids.length};
    },
    async create(body,locations) {
      let total;
      if(!body.ids) {
        const choice=await this.choose(body.url);
        total=choice.total;
        body={...body,...choice};
      }
      const {file,ids:focus}=figmaImportInput(body.url);
      if(!Array.isArray(body.ids) || !body.ids.length)throw Error('Select at least one frame.');
      const calm=patient(request), pulled=await pull(body.url,body,true,calm), {snapshot}=pulled;
      if(body.ids.length!==snapshot.frames.length || snapshot.frames.some(f=>!body.ids.includes(f.id)))throw Error('Selection changed. Preview again.');
      let variables=[],warning,extras;
      if(body.tokens!==false) {
        try {
          const {meta}=await request('files/'+file+'/variables/local');
          variables=Object.values(meta.variables).map(v=>{
            const c=meta.variableCollections[v.variableCollectionId];
            return {id:v.id,name:v.name,type:v.resolvedType,values:v.valuesByMode,collection:c.name,collectionId:c.id,modes:c.modes,defaultModeId:c.defaultModeId};
          });
        } catch {warning='Variable definitions unavailable. Imported rendered values and binding IDs.';}
      }
      // Components, styles and sections come along, while Figma draws the screens. Without them the screens are still worth having.
      try {
        extras=await library(pulled,variables,calm);
        if(extras.lost)warning=[warning,extras.lost+' components were left out: Figma did not send their pictures. Import again in a minute to get them.'].filter(Boolean).join(' ');
        if(body.tokens===false)extras.styles=[];
      } catch(e) { warning=[warning,'Components were not imported: '+e.message].filter(Boolean).join(' '); }
      await pulled.pictures;
      const connection=body.connected!==false ? {file,focus:focus[0],all:!!body.all,ids:body.ids,links:body.links!==false,version:snapshot.version} : null;
      const dir=await createFromPlugin({parent:body.parent,name:(body.name==='Figma project' && snapshot.name?.replace(/[\\/:]+/g,' ').replace(/^[.\s]+/,'').trim().slice(0,120)) || body.name,frames:snapshot.frames,variables,
        editable:true,agent:body.agent===true,unique:body.unique,sourceId:connection?snapshot.sourceId:undefined},locations,connection,undefined,extras);
      return {dir,warning,library:librarySummary({...extras,variables}),imported:body.ids.length,total:total ?? body.ids.length};
    }
  };
}

// A review lives only in this project server. Apply the exact bytes reviewed,
// subject to the same local revision checks and undo history as Desktop.
export function cloudSession(dir,editable,cloud=cloudImporter(),request=designRequest) {
  let review;
  const root=realpathSync(dir);
  function local(name) {
    const filename=path.join(root,name);
    if(realpathSync(filename)!==filename)throw Error('Expected a local project file.');
    return JSON.parse(readFileSync(filename,'utf8'));
  }
  return async body=>{
    const specs=local('figma-specs.json');
    const {connection:c,sourceId}=specs;
    if(!c || !/^[a-zA-Z0-9]{6,}$/.test(c.file) || sourceId!=='rest:'+c.file || local('flowstage.json').figma?.file!==c.file)
      throw Error('This project is not connected to the imported file.');
    const url='https://www.figma.com/design/'+c.file+(c.focus?'?node-id='+encodeURIComponent(c.focus):'');
    const version=async()=> (await request('files/'+c.file+'?depth=1')).version;
    if(body.action==='status')return {url,version:c.version,all:c.all};
    if(body.action==='outgoing')return {file:c.file,edits:sourceEdits(specs,local('app/screens.json'),body.drafts)};
    if(body.action==='disconnect') {
      review=null;
      return disconnectImport(dir,sourceId);
    }
    if(body.action==='check')return {version:await version()};
    if(body.action==='review') {
      const snapshot=await cloud.snapshot(url,cOptions(c));
      const inventory=editable({sourceId,inventory:true,frames:[]});
      if(!inventory.ids)throw Error('No editable screens found.');
      const ids=new Set(snapshot.frames.map(f=>f.id));
      const missing=inventory.ids.filter(id=>!ids.has(id) && (c.all || c.ids.includes(id)));
      const input={...snapshot,scope:'file',missing};
      const plan=editable(input);
      review={input,revision:plan.revision,version:snapshot.version};
      const originals=specs.frames;
      const before=new Map(local('app/screens.json').map(s=>[s.id,s]));
      const pictures=new Map(snapshot.frames.map(f=>[f.id,f.png]));
      for(const row of plan.rows) {
        const prior=before.get(row.id);
        const id=prior?.figmaFrame?.id || originals.find(f=>f.screen===row.id)?.id;
        if(id && !row.remove)row.preview=pictures.get(id);
        if(/^(screen-\d+|figma-[a-f0-9]{64})\.png$/.test(prior?.src))row.previous=prior.src;
      }
      return {...plan,version:snapshot.version};
    }
    if(body.action==='apply') {
      const saved=review;
      if(!saved || !saved.revision || saved.revision!==body.revision || saved.input.sourceId!==sourceId)
        throw Error('Review expired. Check for changes again.');
      if(saved.version && await version()!==saved.version)throw Error('Figma changed. Review again.');
      if(review!==saved)throw Error('Review replaced. Check again.');
      const result=editable({...saved.input,selected:body.selected,revision:saved.revision,resolutions:body.resolutions,safeOnly:body.safeOnly===true});
      review=null;
      return result;
    }
    throw Error('Unknown Figma action.');
  };
}
function cOptions({ids,all,links}) { return {ids,all,links}; }

// Only export scalar changes with an unambiguous baseline. The plugin checks
// the live Figma values, selected ancestors and variable bindings again.
export function sourceEdits(specs,screens,drafts=[]) {
  const tokens=editableTokens(specs.variables), edits=[];
  for(const screen of screens) {
    const original=specs.frames.find(f=>f.screen===screen.id);
    const base=screen.figmaBase || (original && editableLayers(original,tokens));
    if(!base || base.id!==screen.tree?.id)continue;
    const nodes=new Map();
    function index(n) {nodes.set(n.id,n);n.children.forEach(index);}
    index(base);
    function visit(n) {
      const old=nodes.get(n.id);
      if(old) {
        const target=screen.links.find(l=>l.node===n.id)?.target || screen.id+'-layer-'+encodeURIComponent(n.id);
        const draft=drafts.find(d=>d.target===target && d.path?.endsWith(screen.path));
        for(const prop of ['text','opacity','fontSize','borderRadius','color','backgroundColor']) {
          const value=item=>prop==='text'?item.text:item.style[prop] ?? (prop==='opacity'?'1':undefined);
          const css=prop.replace(/[A-Z]/g,c=>'-'+c.toLowerCase());
          const before=value(old),after=draft?.props?.[css]?.to ?? value(n);
          if(typeof before!=='string' || typeof after!=='string' || before===after)continue;
          const valid=prop==='text'?()=>true:prop==='opacity'?s=>/^(?:0(?:\.\d+)?|1)$/.test(s):
            prop==='color'||prop==='backgroundColor'?s=>/^#[\da-f]{6}$/i.test(s):s=>/^\d+(?:\.\d+)?px$/.test(s);
          if(valid(before) && valid(after))edits.push({frame:base.id,id:n.id,name:old.name,prop,before,after});
        }
      }
      n.children.forEach(visit);
    }
    visit(screen.tree);
  }
  return edits;
}

// Figma's public file cover is useful even without layer access. Never forward
// credentials to the image CDN or accept a remote image URL from the browser.
export function publicReferences(download=fetch) {
  const cache=new Map();
  async function cover(file) {
    const saved=cache.get(file);
    if(saved && saved.until>Date.now())return saved;
    const signal=AbortSignal.timeout(8000);
    let url=new URL('https://www.figma.com/file/'+file+'/thumbnail');
    for(let i=0;i<4;i++) {
      if(url.protocol!=='https:' || !['www.figma.com','api-cdn.figma.com','s3-alpha.figma.com','figma.com'].includes(url.host))break;
      const response=await download(url,{redirect:'manual',signal});
      if(response.status>=300 && response.status<400 && response.headers.get('location')) {
        url=new URL(response.headers.get('location'),url);
        await response.body?.cancel();
        continue;
      }
      if(!response.ok)break;
      const chunks=[];
      let size=0;
      for await(const chunk of response.body) {
        size+=chunk.length;
        if(size>5*1024*1024)return null;
        chunks.push(chunk);
      }
      const bytes=Buffer.concat(chunks);
      const ext=bytes.toString('ascii',0,4)==='RIFF' && bytes.toString('ascii',8,12)==='WEBP'?'webp':
        bytes.subarray(0,8).toString('hex')==='89504e470d0a1a0a'?'png':bytes[0]===255 && bytes[1]===216?'jpeg':null;
      if(!ext)break;
      const item={bytes,ext,until:Date.now()+300000};
      if(cache.size>=8)cache.delete(cache.keys().next().value);
      cache.set(file,item);
      return item;
    }
    return null;
  }
  return {
    async preview(url) {
      const {file}=figmaImportInput(url);
      const item=await cover(file).catch(()=>null);
      return {image:item?'data:image/'+item.ext+';base64,'+item.bytes.toString('base64'):null};
    },
    async create({url,name,parent,agent,unique},locations) {
      const {file,ids}=figmaImportInput(url);
      const link=figmaPreview(url);
      if(!link)throw Error('Invalid Figma design link.');
      return createReference({file,node:ids[0],source:link.source,name,parent,agent:agent===true,unique,cover:await cover(file).catch(()=>null)},locations);
    }
  };
}
