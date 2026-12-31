// Turn a decoded .fig file into the same frames and layers that a Figma link gives.
// The file has no picture of a frame, so everything here is drawn from its own geometry.
import { createHash } from 'node:crypto';
import { cssGradient } from '../host/figma-paint.js';

const NONE=4294967295;
const idOf=g=>g?g.sessionID+':'+g.localID:null;
const keyOf=n=>n.overrideKey && n.overrideKey.sessionID!==NONE?idOf(n.overrideKey):idOf(n.guid);
const DRAWN=new Set(['VECTOR','BOOLEAN_OPERATION','STAR','REGULAR_POLYGON','LINE']);
// Anything else placed straight on a page comes along as a small frame of its own.
const LOOSE=new Set(['TEXT','VECTOR','BOOLEAN_OPERATION','STAR','REGULAR_POLYGON','LINE','ELLIPSE','RECTANGLE','ROUNDED_RECTANGLE']);
const FRAMES=new Set(['FRAME','INSTANCE','SYMBOL']);
const KINDS={SYMBOL:'COMPONENT',REGULAR_POLYGON:'POLYGON',ROUNDED_RECTANGLE:'RECTANGLE'};
const typeOf=n=>n.type==='FRAME' && n.resizeToFit?'GROUP':n.isStateGroup?'COMPONENT_SET':KINDS[n.type] || n.type;
const round=n=>Math.round(n*1000)/1000;
const SYMBOLS=/[\ue000-\uf8ff\u{f0000}-\u{10ffff}]/u;
const hexOf=c=>'#'+[c.r,c.g,c.b].map(v=>Math.round(v*255).toString(16).padStart(2,'0')).join('');
const blendOf=mode=>mode && !['NORMAL','PASS_THROUGH'].includes(mode)?mode:undefined;
const plainColor=p=>p?.type==='SOLID' && !blendOf(p.blend);
const covers=p=>plainColor(p) && (p.color.a ?? 1)*p.opacity>.98;
const shown=paints=>(paints||[]).filter(p=>p.visible!==false && (p.opacity??1)>0);
const VAR='VariableID:', SET='VariableCollectionId:';
const FIELDS={STACK_SPACING:'itemSpacing',STACK_PADDING_LEFT:'paddingLeft',STACK_PADDING_TOP:'paddingTop',STACK_PADDING_RIGHT:'paddingRight',
  STACK_PADDING_BOTTOM:'paddingBottom',RECTANGLE_TOP_LEFT_CORNER_RADIUS:'topLeftRadius',RECTANGLE_TOP_RIGHT_CORNER_RADIUS:'topRightRadius',
  RECTANGLE_BOTTOM_LEFT_CORNER_RADIUS:'bottomLeftRadius',RECTANGLE_BOTTOM_RIGHT_CORNER_RADIUS:'bottomRightRadius',CORNER_RADIUS:'topLeftRadius',
  FONT_SIZE:'fontSize',FONT_WEIGHT:'fontWeight',OPACITY:'opacity'};
// What the Scale tool multiplies inside an instance, when Figma didn't store the result.
const SCALED=['strokeWeight','cornerRadius','rectangleTopLeftCornerRadius','rectangleTopRightCornerRadius','rectangleBottomLeftCornerRadius',
  'rectangleBottomRightCornerRadius','borderTopWeight','borderRightWeight','borderBottomWeight','borderLeftWeight','stackSpacing',
  'stackCounterSpacing','stackHorizontalPadding','stackVerticalPadding','stackPaddingRight','stackPaddingBottom','fontSize'];

// What an instance keeps when another variant takes its place: where it sits, not how it looks.
const PLACED=['guid','overrideKey','parentIndex','type','name','visible','opacity','transform','size','horizontalConstraint','verticalConstraint',
  'stackChildPrimaryGrow','stackChildAlignSelf','stackPositioning','mask','symbolData','overriddenSymbolID','derivedSymbolData','componentPropAssignments','prototypeInteractions'];

/** A PNG or JPEG without its color profile; the same bytes when it has none. */
export function withoutProfile(bytes,ext) {
  const keep=[];
  let at, cut=false;
  if(ext==='png') {
    keep.push(bytes.subarray(0,8));
    for(at=8;at+12<=bytes.length;) {
      const end=at+12+bytes.readUInt32BE(at);
      if(end>bytes.length)return bytes;
      if(['iCCP','cICP','gAMA','cHRM'].includes(bytes.toString('latin1',at+4,at+8)))cut=true;
      else keep.push(bytes.subarray(at,end));
      at=end;
    }
  } else if(ext==='jpg') {
    keep.push(bytes.subarray(0,2));
    // Segments run up to the picture data, which starts at FFDA.
    for(at=2;at+4<=bytes.length && bytes[at]===0xff && bytes[at+1]!==0xda;) {
      const end=at+2+bytes.readUInt16BE(at+2);
      if(end>bytes.length)return bytes;
      if(bytes[at+1]===0xe2 && bytes.toString('latin1',at+4,at+15)==='ICC_PROFILE')cut=true;
      else keep.push(bytes.subarray(at,end));
      at=end;
    }
  } else return bytes;
  return cut?Buffer.concat([...keep,bytes.subarray(at)]):bytes;
}

/** Figma's glass, as Flowstage's glass settings. Files keep three of them from 0 to 1. */
const glassOf=e=>({angle:e.specularAngle || 0,light:(e.specularIntensity ?? 0)*100,...(e.refractionRadius>=2?{refraction:(e.refractionIntensity ?? .5)*100,depth:e.refractionRadius}:{refraction:0,depth:0}), // Older glass has 0 to 1 here, and doesn't bend.
 
  dispersion:(e.chromaticAberration || 0)*100,frost:e.radius || 0,splay:(e.splay || 0)*100});

export function openDesign(fig) {
  const nodes=new Map(), kids=new Map(), byKey=new Map();
  for(const n of fig.nodes) {
    if(n.phase==='REMOVED' || !n.guid)continue;
    nodes.set(idOf(n.guid),n);
    if(n.key)byKey.set(n.key,n);
  }
  for(const n of nodes.values()) {
    const parent=idOf(n.parentIndex?.guid);
    if(!parent)continue;
    if(!kids.has(parent))kids.set(parent,[]);
    kids.get(parent).push(n);
  }
  const place=n=>n.parentIndex.position || '';
  for(const list of kids.values())list.sort((a,b)=>place(a)<place(b)?-1:place(a)>place(b)?1:0);
  const find=ref=>ref && (nodes.get(idOf(ref.guid)) || byKey.get(ref.assetRef?.key));

  // ---------- variables ----------
  const sets=new Map();
  for(const [id,n] of nodes)if(n.type==='VARIABLE_SET' && n.variableSetModes?.length) {
    const modes=[...n.variableSetModes].sort((a,b)=>(a.sortPosition||'')<(b.sortPosition||'')?-1:1);
    sets.set(id,{id:SET+id,name:n.name,modes:modes.map(m=>({modeId:idOf(m.id),name:m.name})),first:idOf(modes[0].id)});
  }
  const setOf=v=>{const n=find(v.variableSetID);return n && sets.get(idOf(n.guid));};
  const variable=data=>{const v=find(data?.value?.alias);return v?.type==='VARIABLE'?v:null;};
  function resolve(v,modes,depth=0) {
    const set=setOf(v), entries=v.variableDataValues?.entries || [];
    if(!set || depth>12)return;
    const data=(entries.find(e=>idOf(e.modeID)===modes.get(set.id)) || entries.find(e=>idOf(e.modeID)===set.first) || entries[0])?.variableData;
    const next=variable(data);
    return next?resolve(next,modes,depth+1):data?.value?.colorValue ?? data?.value?.floatValue ?? data?.value?.textValue;
  }
  const bound=v=>({id:VAR+idOf(v.guid)});
  // Every transparency a color variable can have, in any mode and through any alias.
  const alphas=new Map();
  function alphasOf(v,depth=0) {
    const id=idOf(v.guid);
    if(!alphas.has(id)) {
      const found=new Set();
      alphas.set(id,found);
      if(depth<=12)for(const {variableData:d} of v.variableDataValues?.entries || []) {
        const next=variable(d);
        if(next)for(const a of alphasOf(next,depth+1))found.add(a);
        else if(d?.value?.colorValue)found.add(d.value.colorValue.a ?? 1);
      }
    }
    return alphas.get(id);
  }
  function variables() {
    const list=[];
    for(const [id,v] of nodes) {
      const set=v.type==='VARIABLE' && !v.isSoftDeleted && setOf(v);
      if(!set)continue;
      const values={};
      for(const {modeID,variableData:d} of v.variableDataValues?.entries || []) {
        const alias=variable(d), x=d?.value || {};
        const value=alias?{type:'VARIABLE_ALIAS',id:VAR+idOf(alias.guid)}:x.colorValue ?? x.floatValue ?? x.textValue ?? x.boolValue;
        if(value!==undefined)values[idOf(modeID)]=value;
      }
      if(Object.keys(values).length)list.push({id:VAR+id,name:v.name,type:v.variableResolvedType,values,
        collection:set.name,collectionId:set.id,modes:set.modes,defaultModeId:set.first});
    }
    return list;
  }

  // ---------- components ----------
  const propRoot=new Map(), propName=new Map();
  for(const n of nodes.values())for(const d of n.componentPropDefs || []) {
    if(d.parentPropDefId)propRoot.set(idOf(d.id),idOf(d.parentPropDefId));
    if(d.name)propName.set(idOf(d.id),d.name);
  }
  const prop=id=>{let key=idOf(id);for(let i=0;propRoot.has(key) && i<9;i++)key=propRoot.get(key);return key;};
  const assigned=list=>new Map((list||[]).map(a=>[prop(a.defID),a]));

  function merge(base,over) {
    const out={...base};
    for(const [key,value] of Object.entries(over)) {
      if(key==='guidPath' || value===undefined)continue;
      if(key==='componentPropAssignments')out[key]=[...assigned([...(out[key]||[]),...value]).values()];
      else if(key==='variableConsumptionMap' || key==='variableModeBySetMap')out[key]={entries:[...(out[key]?.entries||[]),...(value?.entries||[])]};
      else out[key]=value;
    }
    // A color or font set on the instance replaces the shared style underneath it.
    for(const [value,style] of [['fillPaints','styleIdForFill'],['strokePaints','styleIdForStrokeFill'],['effects','styleIdForEffect']])
      if(over[value] && !over[style])delete out[style];
    if(!over.styleIdForText && (over.fontName || over.fontSize!=null || over.lineHeight))out.ownText={...base.ownText,...Object.fromEntries(
      ['fontName','fontSize','lineHeight','letterSpacing','textCase','textDecoration'].filter(k=>over[k]!=null).map(k=>[k,over[k]]))};
    else if(over.styleIdForText)delete out.ownText;
    return out;
  }
  function styled(n) {
    const style=(ref,kind)=>{const s=ref?.guid?.sessionID!==NONE && find(ref);return s && s.styleType===kind?s:null;};
    const out={...n};
    const fill=style(n.styleIdForFill,'FILL'), stroke=style(n.styleIdForStrokeFill,'FILL'), effect=style(n.styleIdForEffect,'EFFECT'), text=style(n.styleIdForText,'TEXT');
    if(fill?.fillPaints)out.fillPaints=fill.fillPaints;
    if(stroke?.fillPaints)out.strokePaints=stroke.fillPaints;
    if(effect?.effects && !n.sized?.effects)out.effects=effect.effects;
    if(text)for(const key of ['fontName','fontSize','lineHeight','letterSpacing','textCase','textDecoration'])
      if(text[key]!=null && !n.sized?.[key])out[key]=text[key];
    return Object.assign(out,n.ownText);
  }

  // An instance stores only what differs from its component. Rebuild its layers, applying
  // the innermost component's changes first and the outermost instance's last.
  const pathMap=list=>{
    const map=new Map();
    for(const o of list || []) {
      const key=(o.guidPath?.guids || []).map(idOf).join('/');
      map.set(key,map.has(key)?merge(map.get(key),o):o);
    }
    return map;
  };
  const modesIn=(n,outer)=>{
    const chosen=(n.variableModeBySetMap?.entries || []).map(e=>[find(e.variableSetID),idOf(e.variableModeID)]).filter(([s,mode])=>s && mode && sets.has(idOf(s.guid)));
    return {chosen,modes:chosen.length?new Map([...outer,...chosen.map(([s,mode])=>[SET+idOf(s.guid),mode])]):outer};
  };
  const specs=n=>(n.variantPropSpecs || []).map(v=>[prop(v.propDefId),String(v.value)]);
  /** The modes a frame gets from the sections and page around it, such as a section of dark examples. */
  function modesAbove(raw) {
    const around=[];
    for(let at=nodes.get(idOf(raw.parentIndex?.guid)),i=0;at && i<99;at=nodes.get(idOf(at.parentIndex?.guid)),i++)around.unshift(at);
    return around.reduce((modes,n)=>modesIn(n,modes).modes,new Map());
  }
  /** A variable can choose the variant: "Mode" gives the dark one inside a dark frame. */
  function variantOf(main,n,modes) {
    const choice=(n.variableConsumptionMap?.entries || []).findLast(e=>e.variableField==='VARIANT_PROPERTIES')?.variableData?.value?.expressionValue;
    if(choice?.expressionFunction!=='RESOLVE_VARIANT')return main;
    const wanted=new Map(specs(main));
    for(const {guidKey,value} of choice.expressionArguments?.[0]?.value?.mapValue?.values || []) {
      const v=variable(value), text=v?resolve(v,modes):value?.value?.textValue, key=guidKey && prop(guidKey);
      if(typeof text==='string' && wanted.has(key))wanted.set(key,text);
    }
    return (kids.get(idOf(main.parentIndex?.guid)) || []).find(c=>c.type==='SYMBOL' && specs(c).length===wanted.size && specs(c).every(([k,v])=>wanted.get(k)===v)) || main;
  }
  let budget;
  function build(raw,{prefix='',scopes=[],props=new Map(),scale=1,depth=0,modes=new Map()}={}) {
    if(--budget<0)throw Error('These screens have too many layers to import together. Choose fewer screens.');
    let n=raw, sized=null, changes={};
    const step=keyOf(raw);
    const here=scopes.map(s=>({...s,path:s.path?s.path+'/'+step:step}));
    if(scopes.length) {
      if(scale!==1) {
        n={...n};
        for(const key of SCALED)if(Number.isFinite(n[key]))n[key]*=scale;
        if(n.lineHeight?.units==='PIXELS')n.lineHeight={...n.lineHeight,value:n.lineHeight.value*scale};
      }
      for(const s of here) {
        const over=s.over.get(s.path);
        if(over) { n=merge(n,over); changes=merge(changes,over); }
      }
      for(const ref of raw.componentPropRefs || []) {
        const value=props.get(prop(ref.defID))?.value;
        if(!value)continue;
        if(ref.componentPropNodeField==='VISIBLE' && value.boolValue!=null)n={...n,visible:value.boolValue};
        if(ref.componentPropNodeField==='TEXT_DATA' && value.textValue)n={...n,textData:value.textValue};
        if(ref.componentPropNodeField==='OVERRIDDEN_SYMBOL_ID' && value.guidValue)n={...n,overriddenSymbolID:value.guidValue};
      }
      // The outermost instance knows the final sizes.
      for(const s of here) {
        const derived=s.derived.get(s.path);
        if(derived) {
          const {guidPath,...rest}=derived;
          sized={...sized,...rest};
        }
      }
      if(sized) { if(sized.textData && n.textData)delete sized.textData; n={...n,...sized,sized}; }
      // Letters drawn for the component's own words don't fit words typed over them.
      if(raw.type==='TEXT' && !sized?.derivedTextData && n.textData?.characters!==raw.textData?.characters)n={...n,derivedTextData:undefined};
    }
    const id=prefix?prefix+';'+idOf(raw.guid):idOf(raw.guid);
    const node={id,node:null,children:[]};
    if(n.visible===false) { node.node=n; return node; }
    // A path names the instances on the way to a layer, never the frames between them.
    let from=idOf(raw.guid), inner={prefix,scopes,props,scale,depth,modes:modesIn(n,modes).modes};
    if(n.type==='INSTANCE') {
      const first=nodes.get(idOf(n.overriddenSymbolID)) || nodes.get(idOf(n.symbolData?.symbolID));
      if(first && depth<24) {
        const main=variantOf(first,n,inner.modes);
        const data=n.symbolData || {}, over=pathMap(data.symbolOverrides), self=over.get(keyOf(main)) || over.get(keyOf(first));
        // Everything the instance doesn't say itself comes from its component.
        const {guid,parentIndex,type,name,transform,componentPropRefs,componentPropDefs,mask,visible,...look}=self?merge(main,self):main;
        const swapped=main!==(nodes.get(idOf(raw.overriddenSymbolID)) || nodes.get(idOf(raw.symbolData?.symbolID)));
        if(swapped)n={...Object.fromEntries(PLACED.filter(k=>n[k]!==undefined).map(k=>[k,n[k]])),...changes,
          componentPropAssignments:n.componentPropAssignments,...sized,...(sized && {sized})};
        const own=Object.fromEntries(Object.entries(n).filter(([,v])=>v!==undefined));
        n=merge(look,own);
        node.main=main;
        from=idOf(main.guid);
        inner={prefix:prefix?id:'I'+id,scopes:[{path:'',over,derived:pathMap(n.derivedSymbolData)},...here],
          props:new Map([...props,...assigned(n.componentPropAssignments)]),scale:scale*(data.uniformScaleFactor || 1),depth:depth+1,modes:modesIn(n,modes).modes};
      }
    } else if(n.type==='SYMBOL')node.main=raw;
    node.node=styled(n);
    if(n.type!=='TEXT')node.children=(kids.get(from) || []).map(c=>build(c,inner));
    return node;
  }

  // ---------- geometry ----------
  const outlines=new Map();
  function commands(blob) {
    if(outlines.has(blob))return outlines.get(blob);
    const bytes=fig.blobs[blob], list=[];
    if(bytes)for(let i=0;i<bytes.length;) {
      const op=bytes[i++], count=[0,2,2,4,6][op];
      if(count===undefined || i+count*4>bytes.length)break;
      const points=[];
      for(let k=0;k<count;k++,i+=4)points.push(bytes.readFloatLE(i));
      list.push([op,points]);
    }
    outlines.set(blob,list);
    return list;
  }
  const IDENTITY={m00:1,m01:0,m02:0,m10:0,m11:1,m12:0};
  const times=(a,b)=>({m00:a.m00*b.m00+a.m01*b.m10,m01:a.m00*b.m01+a.m01*b.m11,m02:a.m00*b.m02+a.m01*b.m12+a.m02,
    m10:a.m10*b.m00+a.m11*b.m10,m11:a.m10*b.m01+a.m11*b.m11,m12:a.m10*b.m02+a.m11*b.m12+a.m12});
  function pathsOf(geometry,m=IDENTITY) {
    return (geometry || []).map(g=>{
      let data='', box=[Infinity,Infinity,-Infinity,-Infinity];
      for(const [op,p] of commands(g.commandsBlob)) {
        if(!op && !data)continue;
        data+='ZMLQC'[op];
        for(let i=0;i<p.length;i+=2) {
          const x=m.m00*p[i]+m.m01*p[i+1]+m.m02, y=m.m10*p[i]+m.m11*p[i+1]+m.m12;
          box=[Math.min(box[0],x),Math.min(box[1],y),Math.max(box[2],x),Math.max(box[3],y)];
          data+=(i?' ':'')+round(x)+' '+round(y);
        }
      }
      return {data,winding:g.windingRule==='ODD'?'EVENODD':'NONZERO',style:g.styleID || 0,box};
    }).filter(p=>p.data && Number.isFinite(p.box[0]));
  }
  function silhouette(item,m=IDENTITY) {
    const own=item.node;
    if(own.visible===false)return [];
    const at=times(m,own.transform || IDENTITY);
    const visible=shown(own.fillPaints).length || !item.children.length;
    return [...(visible?pathsOf(own.fillGeometry?.length?own.fillGeometry:own.strokeGeometry,at):[]),
      ...(own.type==='BOOLEAN_OPERATION'?[]:item.children.flatMap(c=>silhouette(c,at)))];
  }

  // ---------- paint ----------
  const pictures=new Map();
  function picture(p) {
    const hash=p.image?.hash && Buffer.from(p.image.hash).toString('hex');
    if(!hash)return null;
    // Figma can be told to show a picture's raw colors. Browsers always apply its profile, so that one goes.
    const raw=p.imageShouldColorManage===false, key=hash+(raw?' raw':'');
    if(!pictures.has(key)) {
      let bytes=null;
      try { bytes=fig.image(hash); } catch {}
      const head=bytes?.toString('latin1',0,12) || '';
      const ext=head.startsWith('\x89PNG')?'png':head.startsWith('\xff\xd8')?'jpg':head.startsWith('GIF8')?'gif':/^RIFF.{4}WEBP/s.test(head)?'webp':null;
      const plain=raw && ext?withoutProfile(bytes,ext):bytes;
      pictures.set(key,ext?{file:'images/'+(plain===bytes?hash:createHash('sha1').update(plain).digest('hex'))+'.'+ext,bytes:plain}:null);
    }
    return pictures.get(key);
  }
  let missing;
  function paintOf(p,modes) {
    const opacity=p.opacity ?? 1;
    if(p.type==='SOLID') {
      const v=variable(p.colorVar), value=v && resolve(v,modes);
      const color=value?.r!=null?value:p.color;
      // Figma copies a variable's own transparency onto the paint. Counting both would fade it twice.
      const copied=value?.r!=null && [...alphasOf(v)].some(a=>Math.abs(a-opacity)<.004);
      return color?{type:'SOLID',color,opacity:copied?1:opacity,ref:v && bound(v),blend:blendOf(p.blendMode)}:null;
    }
    if(p.type==='IMAGE' || p.type==='VIDEO') {
      const image=picture(p);
      if(!image) { missing.add('pictures'); return {type:'SOLID',color:{r:.88,g:.88,b:.9,a:1},opacity}; }
      return {type:'IMAGE',blend:blendOf(p.blendMode),file:image.file,mode:p.imageScaleMode || 'FILL',opacity,scale:p.scale,
        width:p.originalImageWidth,height:p.originalImageHeight,transform:p.transform};
    }
    if(p.type?.startsWith('GRADIENT_') && p.stops?.length) {
      const t=p.transform || IDENTITY, live=p.stopsVar?.length===p.stops.length?p.stopsVar:[];
      return {type:p.type,opacity,blend:blendOf(p.blendMode),gradientTransform:[[t.m00,t.m01,t.m02],[t.m10,t.m11,t.m12]],
        gradientStops:p.stops.map((s,i)=>{
          const v=variable(live[i]?.colorVar), color=v && resolve(v,modes);
          return {position:s.position,color:color?.r!=null?color:s.color};
        })};
    }
    missing.add('patterns');
    return null;
  }
  // The renderer puts one solid below gradients and pictures, first one on top.
  function stack(paints) {
    const [bottom,...rest]=paints;
    if(!bottom)return [];
    const layers=rest.map(p=>p.type!=='SOLID'?p:{type:'GRADIENT_LINEAR',opacity:p.opacity,gradientTransform:[[1,0,0],[0,1,0]],
      gradientStops:[{position:0,color:p.color},{position:1,color:p.color}]});
    return bottom.type==='SOLID'?[bottom,...layers.reverse()]:[...layers.reverse(),bottom];
  }
  const css=(c,alpha=1)=>'rgb('+[c.r,c.g,c.b].map(v=>Math.round(v*255)).join(' ')+' / '+round((c.a??1)*alpha)+')';
  function mix(stops,at) {
    const next=stops.findIndex(s=>s.position>=at);
    if(next<0)return stops.at(-1).color;
    if(next===0)return stops[0].color;
    const a=stops[next-1], b=stops[next], k=(at-a.position)/((b.position-a.position) || 1), part=c=>a.color[c]*(1-k)+b.color[c]*k;
    return {r:part('r'),g:part('g'),b:part('b'),a:(a.color.a??1)*(1-k)+(b.color.a??1)*k};
  }
  // Gradients that a CSS background can't draw: on strokes and vectors, turned, conic or diamond.
  function gradientSvg(paint,paths,w,h,key='') {
    const [[a,b,x],[c,d,y]]=paint.gradientTransform, det=a*d-b*c;
    if(Math.abs(det)<1e-9)return null;
    const pad=1, box=[Math.min(...paths.map(p=>p.box[0]))-pad,Math.min(...paths.map(p=>p.box[1]))-pad,
      Math.max(...paths.map(p=>p.box[2]))+pad,Math.max(...paths.map(p=>p.box[3]))+pad];
    w ||= 1; h ||= 1;
    const m=[w*d/det,-h*c/det,-w*b/det,h*a/det,w*(b*y-d*x)/det,h*(c*x-a*y)/det].map(n=>Number(n.toPrecision(8))).join(' ');
    const shapes=paths.map(p=>'<path d="'+p.data+'" fill-rule="'+p.winding.toLowerCase()+'" clip-rule="'+p.winding.toLowerCase()+'"/>').join('');
    const stops=[...paint.gradientStops].sort((p,q)=>p.position-q.position);
    let body;
    if(paint.type==='GRADIENT_LINEAR' || paint.type==='GRADIENT_RADIAL') {
      const tag=paint.type==='GRADIENT_LINEAR'?'linearGradient':'radialGradient';
      const shape=tag==='linearGradient'?'x1="0" y1=".5" x2="1" y2=".5"':'cx=".5" cy=".5" r=".5"';
      body='<defs><'+tag+' id="g'+key+'" gradientUnits="userSpaceOnUse" '+shape+' gradientTransform="matrix('+m+')">'+
        stops.map(s=>'<stop offset="'+s.position+'" stop-color="'+css({...s.color,a:1})+'" stop-opacity="'+round(s.color.a??1)+'"/>').join('')+
        '</'+tag+'></defs><g fill="url(#g'+key+')">'+shapes+'</g>';
    } else {
      const n=paint.type==='GRADIENT_ANGULAR'?120:64;
      const parts=Array.from({length:n},(_,i)=>{
        if(paint.type==='GRADIENT_ANGULAR') {
          const from=i/n*Math.PI*2, to=(i+1.3)/n*Math.PI*2;
          return '<path fill="'+css(mix(stops,(i+.5)/n))+'" d="M.5 .5L'+[from,to].map(t=>(.5+20*Math.cos(t)).toFixed(4)+' '+(.5+20*Math.sin(t)).toFixed(4)).join('L')+'Z"/>';
        }
        const r=.5*(1-i/n);
        return '<path fill="'+css(mix(stops,1-(i+.5)/n))+'" d="M.5 '+(.5-r)+'L'+(.5+r)+' .5L.5 '+(.5+r)+'L'+(.5-r)+' .5Z"/>';
      }).join('');
      const back=paint.type==='GRADIENT_DIAMOND'?'<path fill="'+css(stops.at(-1).color)+'" d="M-20 -20H20V20H-20Z"/>':'';
      body='<defs><clipPath id="c'+key+'">'+shapes+'</clipPath></defs><g clip-path="url(#c'+key+')"><g transform="matrix('+m+')">'+back+parts+'</g></g>';
    }
    const [l,t,r,bottom]=box, size=[r-l,bottom-t].map(round);
    if(paint.opacity<1)body='<g opacity="'+round(paint.opacity)+'">'+body+'</g>';
    const svg='<svg xmlns="http://www.w3.org/2000/svg" width="'+size[0]+'" height="'+size[1]+'" viewBox="'+[l,t].map(round).join(' ')+' '+size.join(' ')+'">'+body+'</svg>';
    return {body,svgImage:Buffer.from(svg).toString('base64'),box:{x:l,y:t,w:r-l,h:bottom-t}};
  }

  // ---------- blending and masks ----------
  // CSS has no linear burn. On a solid backdrop, raising it to a floor and then taking the difference is the same sum.
  function blended(p,solid) {
    if(p.blend!=='LINEAR_BURN')return [p];
    if(p.type!=='SOLID' || !solid)return [{...p,blend:'MULTIPLY'}];
    const k=(p.color.a ?? 1)*p.opacity, color={a:1,...Object.fromEntries(['r','g','b'].map(c=>[c,(1-p.color[c])*k]))};
    if(Math.max(color.r,color.g,color.b)<.002)return [];
    return ['LIGHTEN','DIFFERENCE'].map(blend=>({type:'SOLID',color,opacity:1,blend}));
  }
  const seen=item=>item.children.filter(c=>c.node.visible!==false && c.node.size);
  const isolates=item=>{
    const n=item.node;
    return n.blendMode==='NORMAL' && FRAMES.has(n.type) || seen(item).length>0 && (!!blendOf(n.blendMode) || (n.opacity ?? 1)<1 || (n.effects || []).some(e=>e.visible!==false && e.type==='FOREGROUND_BLUR'));
  };
  const remember=test=>{ const known=new WeakMap(); return item=>{ if(!known.has(item))known.set(item,test(item)); return known.get(item); }; };
  /** Whether something in here blends with what lies behind it, so no box on the way may close it off. */
  const mixes=remember(item=>item.node.visible!==false && ([...shown(item.node.fillPaints),...shown(item.node.strokePaints)].some(p=>blendOf(p.blendMode)) ||
    seen(item).some(c=>!!blendOf(c.node.blendMode) || !isolates(c) && mixes(c))));
  /** Whether it needs to see what lies behind it at all: to blend with it, or to blur it. */
  const looksBehind=remember(item=>item.node.visible!==false && (!!blendOf(item.node.blendMode) || mixes(item) ||
    (item.node.effects || []).some(e=>e.visible!==false && ['BACKGROUND_BLUR','GLASS'].includes(e.type) && e.radius>0) || seen(item).some(looksBehind)));
  // A whole layer that burns: turned inside out and subtracted, or multiplied where that lands closer.
  function burn(item,modes,solid) {
    if(!solid)return 'MULTIPLY';
    const ink=(function find(i) {
      if(i.node.visible===false)return null;
      const p=paintsOf(i.node.type==='TEXT'?textOf(i.node).paints:i.node.fillPaints,modes).find(p=>p.type==='SOLID');
      if(p)return p.color;
      for(const c of i.children) { const found=find(c); if(found)return found; }
      return null;
    })(item);
    if(!ink)return 'MULTIPLY';
    let multiply=0, subtract=0;
    for(const c of [ink.r,ink.g,ink.b])for(const b of [.55,.7,.85,1]) {
      const want=Math.max(0,b+c-1);
      multiply+=Math.abs(b*c-want); subtract+=Math.abs(Math.abs(b-(1-c))-want);
    }
    return multiply<subtract?'MULTIPLY':'LINEAR_BURN';
  }
  const paintsOf=(list,modes)=>shown(list).map(p=>paintOf(p,modes)).filter(Boolean);
  /** The letters Figma drew, as outlines, grouped by the style they use. */
  function lettersOf(n) {
    const ids=n.textData?.characterStyleIDs || [], groups=new Map();
    for(const g of n.derivedTextData?.glyphs || []) {
      if(!fig.blobs[g.commandsBlob]?.length)continue;
      const style=ids[g.firstCharacter] || 0, k=g.fontSize, a=g.rotation || 0, cos=Math.cos(a)*k, sin=Math.sin(a)*k;
      const paths=pathsOf([{commandsBlob:g.commandsBlob}],{m00:cos,m01:sin,m02:g.position.x,m10:sin,m11:-cos,m12:g.position.y});
      if(!groups.has(style))groups.set(style,[]);
      groups.get(style).push(...paths);
    }
    return groups;
  }
  // A mask that fades, holds a picture or works by brightness is drawn as a picture of itself.
  function maskSvg(item,w,h,modes,room=0) {
    let ids=0;
    const pathTags=paths=>paths.map(p=>'<path d="'+p.data+'" fill-rule="'+p.winding.toLowerCase()+'" clip-rule="'+p.winding.toLowerCase()+'"/>').join('');
    const draw=i=>{
      const n=i.node;
      if(n.visible===false || !n.size)return '';
      const m=n.transform || IDENTITY, box=[{data:'M0 0L'+round(n.size.x)+' 0L'+round(n.size.x)+' '+round(n.size.y)+'L0 '+round(n.size.y)+'Z',winding:'NONZERO',box:[0,0,n.size.x,n.size.y]}];
      const paint=(p,paths)=>{
        if(!paths.length)return '';
        if(p.type==='SOLID')return '<g fill="'+css(p.color,p.opacity)+'">'+pathTags(paths)+'</g>';
        if(p.type==='IMAGE') {
          const bytes=[...pictures.values()].find(x=>x?.file===p.file)?.bytes, key='m'+ids++;
          if(!bytes)return '';
          const type=p.file.endsWith('png')?'png':p.file.endsWith('jpg')?'jpeg':p.file.endsWith('gif')?'gif':'webp';
          return '<clipPath id="'+key+'">'+pathTags(paths)+'</clipPath><image clip-path="url(#'+key+')" opacity="'+p.opacity+'" width="'+round(n.size.x)+'" height="'+round(n.size.y)+
            '" preserveAspectRatio="xMidYMid '+(p.mode==='FIT'?'meet':'slice')+'" href="data:image/'+type+';base64,'+bytes.toString('base64')+'"/>';
        }
        return gradientSvg(p,paths,n.size.x,n.size.y,'m'+ids++)?.body || '';
      };
      let body='';
      if(n.type==='TEXT')for(const [style,paths] of lettersOf(n))for(const p of paintsOf(textOf(n,style).paints,modes))body+=paint(p,paths);
      else {
        const shape=pathsOf(n.fillGeometry), edge=pathsOf(n.strokeGeometry);
        for(const p of paintsOf(n.fillPaints,modes))body+=paint(p,shape.length?shape:DRAWN.has(n.type)?[]:box);
        const inside=n.type==='BOOLEAN_OPERATION'?'':i.children.map(draw).join('');
        if(inside && FRAMES.has(n.type) && !n.frameMaskDisabled && typeOf(n)!=='GROUP') {
          const key='m'+ids++;
          body+='<clipPath id="'+key+'">'+pathTags(shape.length?shape:box)+'</clipPath><g clip-path="url(#'+key+')">'+inside+'</g>';
        } else body+=inside;
        for(const p of paintsOf(n.strokePaints,modes))body+=paint(p,edge);
      }
      const blur=(n.effects || []).find(e=>e.visible!==false && e.type==='FOREGROUND_BLUR' && e.radius>0), key='m'+ids++;
      return (blur?'<filter id="'+key+'" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="'+round(blur.radius/2)+'"/></filter>':'')+
        '<g transform="matrix('+[m.m00,m.m10,m.m01,m.m11,m.m02,m.m12].map(round).join(' ')+')"'+((n.opacity ?? 1)<1?' opacity="'+round(n.opacity)+'"':'')+(blur?' filter="url(#'+key+')"':'')+'>'+body+'</g>';
    };
    return Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="'+round(w+2*room)+'" height="'+round(h+2*room)+'" viewBox="'+[-room,-room,round(w+2*room),round(h+2*room)].join(' ')+'">'+draw(item)+'</svg>').toString('base64');
  }
  /** An outline is enough while everything inside it is opaque. */
  function crisp(item,modes) {
    const n=item.node;
    if(n.visible===false)return true;
    if((n.opacity ?? 1)<.98 || (n.effects || []).some(e=>e.visible!==false && e.type==='FOREGROUND_BLUR' && e.radius>0) || n.type==='TEXT')return false;
    const paints=paintsOf(n.fillPaints,modes);
    if(paints.length && !paints.some(p=>covers(p) || p.type==='IMAGE' && p.opacity>.98 && p.file.endsWith('.jpg')))return false;
    return !item.children.length || paints.some(covers) || item.children.every(c=>crisp(c,modes));
  }

  // ---------- text ----------
  function textOf(n,only) {
    const data=n.textData || {}, table=new Map((data.styleOverrideTable||[]).map(s=>[s.styleID,s]));
    const counts=new Map();
    for(const id of data.characterStyleIDs || [])counts.set(id,(counts.get(id)||0)+1);
    const used=(data.characterStyleIDs || []).length, total=(data.characters || '').length;
    if(total>used)counts.set(0,(counts.get(0)||0)+total-used);
    const main=only ?? ([...counts].sort((a,b)=>b[1]-a[1])[0]?.[0] || 0);
    const t=main && table.has(main)?styled(merge(n,table.get(main))):n;
    const size=t.fontSize || 12, lh=t.lineHeight, ls=t.letterSpacing, style=t.fontName?.style || 'Regular';
    const drawn=(t.derivedTextData || data).baselines?.[0]?.lineHeight;
    const line=lh?.units==='PIXELS'?lh.value:lh?.units==='RAW'?lh.value*size:drawn;
    const weights=[[/thin|hairline/i,100],[/extra ?light|ultra ?light/i,200],[/semi ?bold|demi/i,600],[/extra ?bold|ultra ?bold/i,800],[/black|heavy/i,900],[/light/i,300],[/medium/i,500],[/bold/i,700]];
    const numbers=[];
    const ids=data.characterStyleIDs || [], parts=[];
    let at=0;
    // List items hang from their marker, at the indent Figma used.
    const lists=only===undefined && !['CENTER','RIGHT'].includes(t.textAlignHorizontal) && (data.lines || []).some(l=>/LIST/.test(l.lineType));
    const indentOf=start=>n.derivedTextData?.baselines?.find(b=>b.firstCharacter===start)?.position.x;
    const put=(text,id)=>{ if(text)parts.at(-1)?.id===id?parts.at(-1).text+=text:parts.push({id,text}); };
    const lineText=(data.characters || '').split('\n').map((s,i)=>{
      const l=data.lines?.[i], level=l?.indentationLevel || 0, indent='   '.repeat(Math.max(0,level-1));
      const ordered=l?.lineType==='ORDERED_LIST';
      numbers.length=Math.min(numbers.length,ordered?level+1:level);
      if(ordered) {
        const at=numbers[level]=(numbers[level] || 0)+1;
        return indent+(level%3===2 && at<27?String.fromCharCode(96+at):at)+'. '+s;
      }
      return l?.lineType==='UNORDERED_LIST'?indent+'•  '+s:s;
    });
    const text=lineText.join('\n');
    if(only===undefined && (counts.size>1 || lists)) {
      // Several styles in one text: each stretch keeps its own.
      (data.characters || '').split('\n').forEach((s,i)=>{
        if(i)put('\n',ids[at-1] || 0);
        const mark=lineText[i].slice(0,lineText[i].length-s.length), hang=mark && lists && indentOf(at);
        if(hang>0)parts.push({id:ids[at] || 0,text:mark.trim(),hang},{id:ids[at] || 0,text:''});
        else put(mark,ids[at] || 0);
        for(let k=0;k<s.length;k++)put(s[k],ids[at+k] || 0);
        at+=s.length+1;
      });
    }
    return {runs:parts.length>1?parts.map(p=>({text:p.text,style:p.id,...(p.hang && {hang:round(p.hang)}),...(p.id!==main && {look:textOf(n,p.id)})})):undefined,style:main,
      paints:t.fillPaints,text,size,weight:weights.find(([r])=>r.test(style))?.[1] || 400,
      font:{family:t.fontName?.family,style:/italic|oblique/i.test(style)?'Italic':'Regular'},
      textAlign:t.textAlignHorizontal,verticalAlign:t.textAlignVertical,textCase:t.textCase,decoration:t.textDecoration,
      lineHeight:line>0?{unit:'PIXELS',value:round(line)}:undefined,
      letterSpacing:ls?.value?{unit:ls.units==='PIXELS'?'PIXELS':'PERCENT',value:ls.value}:undefined};
  }

  // ---------- layers ----------
  /** What Figma's canvas shows behind a frame: the page or section color, and solid blocks that lie under it. */
  function behindOf(raw) {
    const solid=n=>{
      const p=paintsOf(n.fillPaints,modesIn(n,modesAbove(n)).modes).findLast(p=>p.type==='SOLID' && !p.blend);
      return p && {color:p.color,k:(p.color.a ?? 1)*p.opacity*(n.opacity ?? 1)};
    };
    const {x:w,y:h}=raw.size, found=[];
    let base=null, x=0, y=0;
    climb: for(let at=raw,i=0;at && i<50;i++) {
      const up=nodes.get(idOf(at.parentIndex?.guid)), list=kids.get(idOf(up?.guid)) || [];
      x+=at.transform?.m02 || 0; y+=at.transform?.m12 || 0;
      if(!up)break;
      const own=list.findIndex(n=>idOf(n.guid)===idOf(at.guid));
      for(const n of [...list.slice(0,Math.max(0,own)).reverse(),up]) {
        if(n.type==='CANVAS') { if(n.backgroundEnabled!==false && n.backgroundColor)base=n.backgroundColor; break climb; }
        const t=n===up?IDENTITY:n.transform || IDENTITY;
        if(n.visible===false || n.mask || !n.size || Math.abs(t.m01)+Math.abs(t.m10)>1e-4 || t.m00<=0 || t.m11<=0 ||
          !(FRAMES.has(n.type) || ['SECTION','RECTANGLE','ROUNDED_RECTANGLE'].includes(n.type)))continue;
        const box=[t.m02-x,t.m12-y,n.size.x,n.size.y], [l,o,r,b]=[Math.max(0,box[0]),Math.max(0,box[1]),Math.min(w,box[0]+box[2]),Math.min(h,box[1]+box[3])];
        const c=r-l>.5 && b-o>.5 && solid(n);
        if(!c)continue;
        const whole=l<=.5 && o<=.5 && r>=w-.5 && b>=h-.5;
        if(whole && c.k>.99) { base=c.color; break climb; }
        found.push({whole,...c,box:[l,o,r-l,b-o].map(round)});
      }
      at=up;
    }
    const over=(c,k,under)=>Object.fromEntries(['r','g','b'].map(i=>[i,c[i]*k+(under || {r:1,g:1,b:1})[i]*(1-k)]));
    let blocks=[];
    for(const f of found.reverse()) {
      if(f.whole) { base=over(f.color,f.k,base); blocks=blocks.map(b=>({...b,color:over(f.color,f.k,b.color)})); }
      else blocks.unshift({box:f.box,color:over(f.color,f.k,base)});
    }
    return {background:base?hexOf(base):undefined,...(blocks.length && {under:blocks.slice(0,20).map(b=>[...b.box,hexOf(b.color)])})};
  }
  function frameOf({raw,page,x,y,section}) {
    budget=60000;
    const above=modesAbove(raw), tree=build(raw,{modes:above}), id=tree.id, w=Math.max(1,tree.node.size.x), h=Math.max(1,tree.node.size.y);
    const frame={id,name:raw.name || 'Frame',x,y,w,h,page:page.name || 'Page',pageId:idOf(page.guid),layers:[],links:[],glyphs:{},
      ...behindOf(raw),...(section && {section})};
    const add=layer=>{
      layer.bounds.w=Math.max(layer.bounds.w,.01);
      layer.bounds.h=Math.max(layer.bounds.h,.01);
      frame.layers.push(layer);
      return layer;
    };
    const turned=m=>!!m && (Math.abs(m.m01)>1e-4 || Math.abs(m.m10)>1e-4 || m.m00<0 || m.m11<0);
    // `veils`: masks that each painted part carries itself, because a masked group couldn't see its background.
    // `solid`: something opaque is already painted behind this layer, in the same group.
    function visit(item,parent,parentFlow,origin,outer,room,solid=true,veils=[]) {
      const n=item.node;
      if(n.visible===false || !n.size)return;
      const type=typeOf(n), m=n.transform || IDENTITY, top=!parent;
      const bounds={x:top?0:origin.x+m.m02,y:top?0:origin.y+m.m12,w:n.size.x,h:n.size.y};
      const {chosen,modes}=modesIn(n,outer);
      const bindings={};
      for(const e of n.variableConsumptionMap?.entries || []) {
        const v=FIELDS[e.variableField] && variable(e.variableData);
        if(v)bindings[FIELDS[e.variableField]]=bound(v);
      }
      const visible=item.children.filter(c=>c.node.visible!==false && c.node.size);
      const inFlow=visible.filter(c=>c.node.stackPositioning!=='ABSOLUTE');
      const outside=n.bordersTakeSpace && inFlow.some(c=>shown(c.node.strokePaints).length && c.node.strokeAlign!=='INSIDE');
      // CSS can't repeat these with the same result, so their layers keep the positions Figma gave them.
      const edges=['Top','Right','Bottom','Left'].map(s=>n['border'+s+'Weight']);
      const border=n.bordersTakeSpace && shown(n.strokePaints).length?edges.map(e=>e ?? n.strokeWeight ?? 0):[0,0,0,0];
      const padding=[n.stackVerticalPadding,n.stackPaddingRight,n.stackPaddingBottom,n.stackHorizontalPadding].map((p,i)=>(p || 0)+border[i]);
      const inset={x:padding[1]+padding[3],y:padding[0]+padding[2]};
      const flow=['HORIZONTAL','VERTICAL'].includes(n.stackMode) && !(n.stackSpacing<0) && !(n.stackWrap==='WRAP' && n.stackCounterSpacing<0) &&
        !n.stackReverseZIndex && !outside && inset.x<=n.size.x+.5 && inset.y<=n.size.y+.5 && !visible.some(c=>c.node.mask) && !inFlow.some(c=>turned(c.node.transform)) &&
        // Where CSS would put a row's layers somewhere else than this file does, trust the file's positions.
        (n.stackWrap==='WRAP'?(()=>{
          const across=n.stackMode==='HORIZONTAL', [m,cm,cs]=across?['m02','m12','y']:['m12','m02','x'], rows=[], align=n.stackCounterAlignItems;
          const at=(c,k)=>(c.node.transform || IDENTITY)[k];
          inFlow.forEach((c,i)=>i && at(c,m)>at(inFlow[i-1],m)?rows.at(-1).push(c):rows.push([c]));
          let next=null;
          return rows.every(row=>{
            const tall=Math.max(...row.map(c=>c.node.size[cs]));
            const tops=row.map(c=>at(c,cm)-(c.node.stackChildAlignSelf==='STRETCH'?0:align==='CENTER'?(tall-c.node.size[cs])/2:align==='MAX'?tall-c.node.size[cs]:0));
            const fine=align==='BASELINE' || Math.max(...tops)-Math.min(...tops)<=1.5 && (next===null || Math.abs(tops[0]-next)<=1.5);
            next=tops[0]+tall+(n.stackCounterSpacing ?? n.stackSpacing ?? 0);
            return fine;
          });
        })():(()=>{
          const across=n.stackMode==='HORIZONTAL', [m,s,cm,cs]=across?['m02','x','m12','y']:['m12','y','m02','x'];
          const [start,side]=across?[padding[3],padding[0]]:[padding[0],padding[3]], sizes=inFlow.map(c=>c.node.size[s]);
          const free=n.size[s]-inset[s]-sizes.reduce((a,b)=>a+b,0), many=inFlow.length-1, between=/^SPACE/.test(n.stackPrimaryAlignItems || '');
          const gap=between?Math.max(0,many?free/many:0):n.stackSpacing || 0, spare=between?0:free-gap*many;
          let at=start+(n.stackPrimaryAlignItems==='CENTER'?spare/2:n.stackPrimaryAlignItems==='MAX'?spare:0);
          return inFlow.every((c,i)=>{
            const t=c.node.transform || IDENTITY, room=n.size[cs]-inset[cs]-c.node.size[cs], align=n.stackCounterAlignItems;
            const beside=side+(c.node.stackChildAlignSelf==='STRETCH' && Math.abs(room)<=1?0:align==='CENTER'?room/2:align==='MAX'?room:0);
            const fine=Math.abs(t[m]-at)<=1.5 && (align==='BASELINE' || Math.abs(t[cm]-beside)<=1.5);
            at+=sizes[i]+gap;
            return fine;
          });
        })());
      const main=n.stackMode==='HORIZONTAL'?'x':'y', wraps=n.stackWrap==='WRAP';
      const stretches=(c,axis)=>axis===main?c.node.stackChildPrimaryGrow===1:c.node.stackChildAlignSelf==='STRETCH';
      // Hugging and stretching are kept where they give the size Figma stored. Anything else keeps that size as is.
      const hug=axis=>{
        if(!flow || wraps || !inFlow.length || !String(n[axis===main?'stackPrimarySizing':'stackCounterSizing']).startsWith('RESIZE_TO_FIT'))return false;
        const sizes=inFlow.map(c=>c.node.size[axis]), rigid=inFlow.filter(c=>!stretches(c,axis)).map(c=>c.node.size[axis]);
        const need=axis===main?(rigid.length===sizes.length?sizes.reduce((a,b)=>a+b,0)+(n.stackSpacing || 0)*(sizes.length-1):-1):Math.max(-1,...rigid);
        return need>=0 && Math.abs(need+inset[axis]-n.size[axis])<=1;
      };
      // Where wrapped rows sit when there is room to spare.
      let packed='MIN';
      if(flow && wraps && inFlow.length) {
        const [m,z,start,end]=main==='x'?['m12','y',padding[0],padding[2]]:['m02','x',padding[3],padding[1]], at=c=>c.node.transform?.[m] ?? 0;
        const before=Math.min(...inFlow.map(at))-start, after=n.size[z]-end-Math.max(...inFlow.map(c=>at(c)+c.node.size[z]));
        if(before>1)packed=Math.abs(before-after)<=2?'CENTER':after<=1?'MAX':'MIN';
      }
      const fits=(axis,key)=>key?n[key]===1 && room.grow:n.stackChildAlignSelf==='STRETCH' && Math.abs(room[axis]-n.size[axis])<=1;
      const fill={h:!!parentFlow && !room.wraps && fits('x',parentFlow==='HORIZONTAL' && 'stackChildPrimaryGrow'),
        v:!!parentFlow && !room.wraps && fits('y',parentFlow==='VERTICAL' && 'stackChildPrimaryGrow')};
      // Stretching stops at a maximum size. CSS would then lose the alignment, so keep the size itself.
      if(n.maxSize?.value?.x && n.size.x>=n.maxSize.value.x-.5)fill.h=false;
      if(n.maxSize?.value?.y && n.size.y>=n.maxSize.value.y-.5)fill.v=false;
      const trimmed=n.leadingTrim==='CAP_HEIGHT';
      const autoText=n.type==='TEXT' && n.textAutoResize==='WIDTH_AND_HEIGHT';
      // Four equal corners can be left over from before the one radius was set. They count only when set one by one.
      const each=['TopLeft','TopRight','BottomRight','BottomLeft'].map(c=>n['rectangle'+c+'CornerRadius']);
      const corners=!n.rectangleCornerRadiiIndependent && Number.isFinite(n.cornerRadius) && each.every(c=>c===each[0])?[]:each;
      // Separate corners leave out the square ones.
      if(n.rectangleCornerRadiiIndependent && corners.some(Number.isFinite))corners.forEach((c,i)=>{ corners[i]=c ?? 0; });
      const side=item.main && nodes.get(idOf(item.main.parentIndex?.guid)), set=side?.isStateGroup?side:null;
      const layer={
        id:item.id,parent,name:n.name || type,type,bounds,bindings,fills:[],strokes:[],opacity:n.opacity ?? 1,blend:n.blendMode==='LINEAR_BURN'?burn(item,modes,solid):n.blendMode,smooth:n.cornerSmoothing || undefined,
        radius:n.cornerRadius,corners:corners.some(Number.isFinite)?corners.map(c=>c ?? n.cornerRadius ?? 0):undefined,
        clips:FRAMES.has(n.type) && type!=='GROUP' && !n.frameMaskDisabled,
        effects:(n.effects||[]).map(e=>{
          const v=variable(e.colorVar), color=v && resolve(v,modes);
          return {behind:e.showShadowBehindNode,type:e.type==='FOREGROUND_BLUR'?'LAYER_BLUR':e.type,visible:e.visible,radius:e.radius,spread:e.spread,offset:e.offset,color:color?.r!=null?color:e.color};
        }),
        constraints:{horizontal:n.horizontalConstraint,vertical:n.verticalConstraint},
        layout:flow?n.stackMode:undefined,primary:n.stackPrimaryAlignItems==='SPACE_EVENLY'?'SPACE_BETWEEN':n.stackPrimaryAlignItems,counter:n.stackCounterAlignItems,
        wrap:n.stackWrap,gap:n.stackSpacing || 0,counterGap:n.stackCounterSpacing ?? n.stackSpacing,alignContent:n.stackCounterAlignContent==='SPACE_BETWEEN'?'SPACE_BETWEEN':packed,
        padding,
        horizontal:fill.h?'FILL':autoText || hug('x')?'HUG':'FIXED',vertical:fill.v?'FILL':autoText && !trimmed || hug('y')?'HUG':'FIXED',
        positioning:n.stackPositioning,layoutGrow:fill.h || fill.v?n.stackChildPrimaryGrow:0,
        minWidth:n.minSize?.value?.x || undefined,minHeight:n.minSize?.value?.y || undefined,
        maxWidth:n.maxSize?.value?.x || undefined,maxHeight:n.maxSize?.value?.y || undefined
      };
      if(turned(m) && !top)layer.matrix=[m.m00,m.m10,m.m01,m.m11].map(v=>Number(v.toFixed(6)));
      if(item.main) {
        layer.componentName=(set || item.main).name;
        layer.variants=Object.fromEntries((item.main.variantPropSpecs || []).map(s=>[propName.get(prop(s.propDefId)),s.value]).filter(([k])=>k));
      }
      if(chosen.length || top && outer.size)layer.explicitModes=Object.fromEntries([...(top?outer:[]),...chosen.map(([s,mode])=>[SET+idOf(s.guid),mode])]);
      for(const i of n.prototypeInteractions || [])for(const a of i.isDeleted?[]:i.actions || [])
        if(a.transitionNodeID && a.connectionType==='INTERNAL_NODE' && (a.navigationType || 'NAVIGATE')==='NAVIGATE' && !frame.links.some(l=>l.node===item.id))
          frame.links.push({...bounds,node:item.id,name:n.name,to:idOf(a.transitionNodeID)});

      const text=n.type==='TEXT' && textOf(n);
      const paint=list=>paintsOf(list,modes);
      let fills=paint(text?text.paints:n.fillPaints);
      const strokes=paint(n.strokePaints);
      const arc=n.type==='ELLIPSE' && n.arcData && (n.arcData.innerRadius>0 || Math.abs(Math.abs(n.arcData.endingAngle-n.arcData.startingAngle)-Math.PI*2)>1e-3);
      const drawn=DRAWN.has(n.type) || arc;
      let lift=null;
      const maskAt=({svg,luminance,at},box)=>({svg,luminance,at:[at.x-box.x,at.y-box.y,at.w,at.h].map(round)});
      const part=(key,extra,box={x:0,y:0,w:bounds.w,h:bounds.h})=>{
        // A blurred part spreads past its box, and CSS masks end there. A larger box around it carries the mask.
        const soft=lift?.veils.length && !extra.group && !extra.backdrop && Math.max(0,...[...(extra.effects || []),...lift.effects].filter(e=>e.type==='LAYER_BLUR').map(e=>e.radius));
        if(soft) {
          const m=Math.ceil(1.5*soft), wide={x:box.x-m,y:box.y-m,w:box.w+2*m,h:box.h+2*m}, {blend,opacity=1,...rest}=extra, id=item.id+':'+key;
          const spot=b=>({x:bounds.x+b.x,y:bounds.y+b.y,w:b.w,h:b.h}), scale={horizontal:'SCALE',vertical:'SCALE'}, name=(n.name || type)+' '+key.replace(/-\d+$/,'');
          add({id:id+'-soft',parent:item.id,name,type:'GROUP',positioning:'ABSOLUTE',fills:[],strokes:[],constraints:scale,bounds:spot(wide),blend,opacity:opacity*lift.opacity,
            masks:lift.veils.map(v=>maskAt(v.wide(m),spot(wide)))});
          return add({id,parent:id+'-soft',name,type:'RECTANGLE',positioning:'ABSOLUTE',opacity:1,fills:[],strokes:[],constraints:scale,...rest,bounds:spot(box),effects:[...(extra.effects || []),...lift.effects]});
        }
        return add({id:item.id+':'+key,parent:item.id,name:(n.name || type)+' '+key.replace(/-\d+$/,''),type:'RECTANGLE',
        positioning:'ABSOLUTE',opacity:1,fills:[],strokes:[],constraints:{horizontal:'SCALE',vertical:'SCALE'},
        bounds:{x:bounds.x+box.x,y:bounds.y+box.y,w:box.w,h:box.h},...extra,...(lift && !extra.group && {opacity:(extra.opacity ?? 1)*lift.opacity,
          effects:[...(extra.effects || []),...lift.effects],masks:lift.veils.map(v=>maskAt(v,{x:bounds.x+box.x,y:bounds.y+box.y}))})});
      };
      const refs=list=>list.filter(p=>p.type==='SOLID').slice(0,1).flatMap(p=>p.ref?[p.ref]:[]);
      // One paint on one outline: a colored path when solid, otherwise a small picture or a clipped box.
      const piece=(key,paint,paths)=>{
        if(!paths.length)return;
        const plain=paths.map(({data,winding})=>({data,winding}));
        blended(paint,inner).forEach((p,i)=>{
          const name=i?key+'-'+(i+1):key, blend=p.blend;
          if(p.type==='SOLID')return part(name,{type:'VECTOR',blend,paths:plain,fills:[p],bindings:{fills:p.ref?[p.ref]:[]}});
          if(p.type==='IMAGE')return part(name,{blend,fills:[p],opacity:p.opacity,clip:plain});
          const g=gradientSvg(p,paths,bounds.w,bounds.h);
          if(g)part(name,{blend,svgImage:g.svgImage},g.box);
        });
      };
      // What this layer paints over. A group that is closed off starts from nothing.
      const inner=!isolates(item) && !layer.matrix && solid || !drawn && !text && fills.some(covers);
      let open=mixes(item) || fills.some(p=>p.blend) || strokes.some(p=>p.blend);
      const live=layer.effects.filter(e=>e.visible!==false);
      const glass=live.find(e=>e.type==='GLASS'), 
        // Figma blurs what lies behind a layer only where the layer has a fill.
        frost=live.find(e=>e.radius>0 && (e.type==='GLASS' || e.type==='BACKGROUND_BLUR' && fills.length));
      if(!frost)layer.effects=layer.effects.filter(e=>e.type!=='BACKGROUND_BLUR');
      const same={radius:layer.radius,corners:layer.corners,smooth:layer.smooth,type:type==='ELLIPSE'?'ELLIPSE':'RECTANGLE'};
      let own=veils;
      if(own.length && (!looksBehind(item) || isolates(item) || layer.matrix)) { layer.masks=own.map(v=>maskAt(v,bounds)); own=[]; }
      if(own.length || !visible.length && (open || frost)) {
        // Opacity, blur and blending on the layer itself would close it off, so each part takes them.
        const alone=!visible.length, blur=alone?layer.effects.filter(e=>e.visible!==false && e.type==='LAYER_BLUR'):[], blend=alone?blendOf(n.blendMode):undefined;
        lift={opacity:alone?layer.opacity:1,effects:blur,veils:own};
        if(blend) { fills=fills.map(p=>p.blend?p:{...p,blend}); for(const p of strokes)p.blend ||= blend; layer.blend=undefined; }
        if(alone)layer.opacity=1;
        layer.effects=layer.effects.filter(e=>!blur.includes(e) && !(own.length && /SHADOW/.test(e.type)));
        open=true;
      }
      // Blurring what lies behind is a layer of its own, so fills and contents can still blend with the result.
      const behind=paths=>{
        const cut=paths && {clip:paths.map(({data,winding})=>({data,winding}))}, raw=(n.effects || []).find(e=>e.visible!==false && e.type===frost?.type);
        if(!frost)return;
        layer.effects=layer.effects.filter(e=>e!==frost);
        if(raw.blurOpType==='PROGRESSIVE' && raw.startOffset && raw.endOffset) {
          const from=raw.startOffset, to=raw.endOffset, low=(raw.startRadius || 0)/frost.radius;
          // Four equal blurs, each starting further along, add up to one that grows.
          for(let i=0;i<4;i++) {
            const start=(i/4-low)/(1-low || 1), end=((i+1)/4-low)/(1-low || 1);
            part('backdrop-'+(i+1),{...same,...cut,backdrop:frost.radius/2,...(end>0 && {fade:{from:[from.x,from.y],to:[to.x,to.y],start:Math.max(0,start),end}})});
          }
        } else {
          // Glass also bends what lies behind, most at its edge.
          // The light on its edge goes above the fills, so it is a part of its own.
          part('backdrop',{...same,...cut,backdrop:frost.radius,...(raw.type==='GLASS' && !paths && {glass:{...glassOf(raw),light:0}})});
        }
      };

      // A shadow made by a filter would close the layer off, so an outline casts it instead.
      const castBy=paths=>{
        const list=open && paths.length?layer.effects.filter(e=>e.visible!==false && e.type==='DROP_SHADOW' && e.color):[];
        layer.effects=layer.effects.filter(e=>!list.includes(e));
        list.forEach((e,i)=>part('shadow-'+(i+1),{type:'VECTOR',paths:paths.map(({data,winding})=>({data,winding})),fills:[{type:'SOLID',color:e.color,opacity:1}],
          effects:e.radius>0?[{type:'LAYER_BLUR',radius:e.radius}]:[]},{x:e.offset?.x || 0,y:e.offset?.y || 0,w:bounds.w,h:bounds.h}));
      };

      // Inner shadows of letters and vectors: what the shifted, blurred outside covers of the shape.
      const glint=paths=>{
        const list=paths.length?layer.effects.filter(e=>e.visible!==false && e.type==='INNER_SHADOW' && e.color):[];
        layer.effects=layer.effects.filter(e=>!list.includes(e));
        const raw=(n.effects || []).filter(e=>e.visible!==false && e.type==='INNER_SHADOW');
        const shape=paths.map(p=>'<path d="'+p.data+'" fill-rule="'+p.winding.toLowerCase()+'"/>').join('');
        list.forEach((e,i)=>{
          const svg='<svg xmlns="http://www.w3.org/2000/svg" width="'+round(bounds.w)+'" height="'+round(bounds.h)+'" viewBox="0 0 '+round(bounds.w)+' '+round(bounds.h)+
            '"><filter id="i" x="-20%" y="-20%" width="140%" height="140%" color-interpolation-filters="sRGB"><feFlood flood-color="'+css({...e.color,a:1})+'" flood-opacity="'+round(e.color.a ?? 1)+
            '" result="c"/><feComponentTransfer in="SourceAlpha" result="o"><feFuncA type="linear" slope="-1" intercept="1"/></feComponentTransfer><feOffset in="o" dx="'+round(e.offset?.x || 0)+'" dy="'+round(e.offset?.y || 0)+
            '"/><feGaussianBlur stdDeviation="'+round((e.radius || 0)/2)+'"/><feComposite in2="SourceAlpha" operator="in" result="s"/><feComposite in="c" in2="s" operator="in"/></filter><g filter="url(#i)">'+shape+'</g></svg>';
          part('inner-shadow-'+(i+1),{blend:blendOf(raw[i]?.blendMode)==='LINEAR_BURN'?'MULTIPLY':blendOf(raw[i]?.blendMode),svgImage:Buffer.from(svg).toString('base64')});
        });
      };

      if(text) {
        const {paints,runs,style,...rest}=text, letters=lettersOf(n);
        Object.assign(layer,rest,trimmed && {trim:true});
        const looks=new Map((runs || []).map(r=>[r.style,r.look?paint(r.look.paints).map(p=>lift && blendOf(n.blendMode) && !p.blend?{...p,blend:n.blendMode}:p):fills]));
        const lookOf=id=>looks.get(id) || fills;
        const all=runs?[...looks.values()]:[fills];
        if(letters.size && (frost || lift || all.some(f=>f.length>1 || f.some(p=>p.blend || p.type!=='SOLID')))) {
          // More paint than CSS can put on letters: keep the words, and draw their outlines on top.
          layer.fills=[]; layer.ghost=true; layer.horizontal=layer.vertical='FIXED';
          add(layer);
          castBy([...letters.values()].flat());
          behind([...letters.values()].flat());
          for(const [id,paths] of letters)lookOf(id).forEach((p,i)=>piece('ink-'+id+'-'+(i+1),p,paths));
          return;
        }
        const ink=f=>f.filter(p=>p.type==='SOLID').at(-1) || null;
        if(runs)layer.runs=runs.map(r=>({text:r.text,...(r.hang && {hang:r.hang}),...(r.look && {size:r.look.size,weight:r.look.weight,font:r.look.font,textCase:r.look.textCase,decoration:r.look.decoration,
          lineHeight:r.look.lineHeight,letterSpacing:r.look.letterSpacing}),fill:ink(lookOf(r.style))}));
        fills=ink(fills)?[ink(fills)]:[];
        layer.fills=fills;
        if(fills[0]?.ref)bindings.fills=[fills[0].ref];
        // Outlines stand in where the font isn't installed, and always for symbols that only one font has.
        const order=runs?[...looks.keys()]:[], glyphs=[];
        for(const g of n.derivedTextData?.glyphs || []) {
          const bytes=fig.blobs[g.commandsBlob];
          if(!bytes?.length || g.rotation)continue;
          frame.glyphs[g.commandsBlob] ??= pathsOf([{commandsBlob:g.commandsBlob}],{...IDENTITY,m00:1000,m11:-1000}).map(p=>p.data).join('').replace(/-?\d+\.\d+/g,v=>String(Math.round(v)));
          if(!frame.glyphs[g.commandsBlob]) { delete frame.glyphs[g.commandsBlob]; continue; }
          glyphs.push([g.commandsBlob,round(g.position.x),round(g.position.y),round(g.fontSize),Math.max(0,order.indexOf(n.textData?.characterStyleIDs?.[g.firstCharacter] || 0))]);
        }
        if(glyphs.length) {
          layer.glyphs=glyphs;
          if(runs)layer.inks=order.map(id=>ink(lookOf(id)));
          // Figma rounds the height of a text box. The same line height here keeps what follows in place.
          const high=n.derivedTextData.baselines?.length && bounds.h/n.derivedTextData.baselines.length;
          if(high && !runs && !trimmed && n.textAutoResize && n.textAutoResize!=='NONE' && Math.abs(high-(layer.lineHeight?.value || 0))<=1)layer.lineHeight={unit:'PIXELS',value:round(high)};
          if(SYMBOLS.test(layer.text)) { layer.drawn=true; layer.horizontal=layer.vertical='FIXED'; }
          // The longest line and its width in Figma, so the same font can be spaced the same way here.
          const line=[...n.derivedTextData.baselines || []].sort((a,b)=>b.width-a.width)[0];
          const words=line && n.textData?.characters?.slice(line.firstCharacter,line.endCharacter).replace(/\n$/,'');
          if(words && !runs && !text.textCase?.match(/UPPER|LOWER|TITLE/) && words.length<300 && layer.text===n.textData.characters)layer.line=[words,round(line.width)];
          // The same for mixed styles: which run each part of that line is in.
          if(words && runs && runs.every(r=>!r.hang && !/UPPER|LOWER|TITLE/.test(r.look?.textCase || text.textCase || '')) && runs.map(r=>r.text).join('')===n.textData.characters) {
            const parts=[];
            let at=0;
            runs.forEach((r,i)=>{
              const part=r.text.slice(Math.max(0,line.firstCharacter-at),Math.max(0,line.firstCharacter+words.length-at));
              if(part)parts.push([i,part]);
              at+=r.text.length;
            });
            layer.line=[words,round(line.width),parts];
          }
        }
        const cutAt=n.derivedTextData?.truncationStartIndex;
        if(cutAt>=0) {
          // The saved lines are those of the whole text. The cut height says how many stay.
          const {baselines=[],truncatedHeight:kept}=n.derivedTextData;
          layer.lines=kept>0 && baselines[0]?.lineHeight>0?Math.max(1,Math.round(kept/baselines[0].lineHeight)):baselines.length || 1;
        }
        add(layer);
        return;
      }

      if(drawn) {
        const looks=new Map((n.vectorData?.styleOverrideTable || []).map(s=>[s.styleID,styled(s)]));
        const pieces=[], outline=pathsOf(n.fillGeometry), edge=strokes.length?pathsOf(n.strokeGeometry):[];
        const plain=outline.filter(p=>!looks.get(p.style)?.fillPaints);
        for(const p of fills)if(plain.length)pieces.push([p,plain]);
        for(const p of outline)if(looks.get(p.style)?.fillPaints)for(const f of paint(looks.get(p.style).fillPaints))pieces.push([f,[p]]);
        for(const p of strokes)if(edge.length)pieces.push([p,edge]);
        layer.clips=false;
        if(pieces.length===1 && plainColor(pieces[0][0]) && !frost && !lift && !live.some(e=>e.type==='INNER_SHADOW')) {
          const [p,paths]=pieces[0];
          layer.type='VECTOR';
          layer.paths=paths.map(({data,winding})=>({data,winding}));
          layer.fills=[p];
          if(p.ref)bindings.fills=[p.ref];
          add(layer);
        } else if(pieces.length) {
          layer.type='GROUP';layer.layout=undefined;layer.radius=layer.corners=undefined;
          add(layer);
          same.radius=same.corners=same.smooth=undefined;
          castBy(pieces.flatMap(([,paths])=>paths));
          if(outline.length)behind(outline);
          pieces.forEach(([p,paths],i)=>piece('shape-'+(i+1),p,paths));
          glint(outline);
        } else if(n.type==='BOOLEAN_OPERATION') {
          layer.type='GROUP';
          add(layer);
          for(const c of visible)visit(c,item.id,null,bounds,modes,undefined,inner,own);
        } else if(top)add(layer);
        return;
      }

      // Pictures with their own opacity and gradients CSS can't draw become a layer behind the contents.
      const under=layer.clips?[]:live.filter(e=>e.type==='DROP_SHADOW' && e.behind), sheer=fills.length>0 && !fills.some(covers);
      const special=fills.length && (lift || fills.some(p=>p.blend) || glass || frost && open || sheer && live.some(e=>e.type==='DROP_SHADOW' && e.behind))?fills:fills.filter(p=>p.type==='IMAGE'?p.opacity<1 || !p.width && p.mode==='TILE':p.type!=='SOLID' && !cssGradient(p,bounds));
      const uneven=n.borderStrokeWeightsIndependent && new Set(edges.map(e=>e ?? 0)).size>1;
      const lines=strokes.length && (own.length || strokes.length>1 || strokes[0].type!=='SOLID' || strokes[0].blend || n.dashPattern?.length || uneven)?pathsOf(n.strokeGeometry):null;
      layer.fills=special.length?[]:stack(fills);
      const flat=layer.fills.find(p=>p.type==='SOLID');
      if(flat)bindings.fills=refs([flat]);
      if(strokes.length && !lines) {
        layer.strokes=[strokes[0]];
        layer.strokeWeight=n.borderStrokeWeightsIndependent && Number.isFinite(edges[0])?edges[0]:n.strokeWeight ?? 1;
        layer.strokeAlign=n.strokeAlign || 'INSIDE';
        bindings.strokes=refs(strokes);
      }
      if(special.length)layer.boxed=true;
      // A shadow that shows through a see-through layer needs its own shape below the fills.
      const cast=sheer && special.length?live.filter(e=>e.type==='DROP_SHADOW' && e.behind && e.color):[];
      if(cast.length && under.length)layer.effects=layer.effects.filter(e=>!cast.includes(e));
      add(layer);
      cast.forEach((e,i)=>{
        const grow=e.spread || 0;
        part('shadow-'+(i+1),{...same,radius:same.radius && same.radius+grow,corners:same.corners?.map(c=>c && c+grow),fills:[{type:'SOLID',color:e.color,opacity:1}],
          effects:e.radius>0?[{type:'LAYER_BLUR',radius:e.radius}]:[]},{x:(e.offset?.x || 0)-grow,y:(e.offset?.y || 0)-grow,w:bounds.w+grow*2,h:bounds.h+grow*2});
      });
      if(glass || frost && (open || special.length || n.effects.some(e=>e.blurOpType==='PROGRESSIVE')))behind();
      if(special.length)fills.forEach((paint,i)=>blended(paint,inner).forEach((p,k)=>{
        const key='fill-'+(i+1)+(k?'-'+(k+1):''), blend=p.blend;
        if(p.type==='SOLID' || p.type==='IMAGE' || cssGradient(p,bounds))part(key,{...same,blend,fills:[p],opacity:p.type==='IMAGE'?p.opacity:1,bindings:{fills:refs([p])}});
        else {
          const geometry=pathsOf(n.fillGeometry);
          piece(key,p,geometry.length?geometry:[{data:'M0 0L'+bounds.w+' 0L'+bounds.w+' '+bounds.h+'L0 '+bounds.h+'Z',winding:'NONZERO',box:[0,0,bounds.w,bounds.h]}]);
        }
      }));
      if(glass) {
        const raw=(n.effects || []).find(e=>e.visible!==false && e.type==='GLASS');
        layer.effects=layer.effects.filter(e=>e.type!=='GLASS');
        if(raw.specularIntensity>0)part('rim',{...same,rim:{angle:raw.specularAngle || 0,light:Math.min(1,raw.specularIntensity),width:1}});
      }
      let into=item.id, lit=inner, held=own;
      // Growing layers share the free space evenly. Where the stored sizes say otherwise, they aren't growing.
      const growing=inFlow.filter(c=>c.node.stackChildPrimaryGrow===1).map(c=>c.node.size[main]);
      const grow=growing.length>0 && Math.max(...growing)-Math.min(...growing)<=1 &&
        Math.abs(inFlow.reduce((sum,c)=>sum+c.node.size[main],0)+(n.stackSpacing || 0)*(inFlow.length-1)-(n.size[main]-inset[main]))<=1;
      for(const c of visible) {
        if(c.node.mask) {
          // A mask shows the layers above it, up to the next mask, through its own outline.
          into=item.id; lit=inner; held=own;
          const rest=visible.slice(visible.indexOf(c)+1), end=rest.findIndex(x=>x.node.mask), luminance=c.node.maskType==='LUMINANCE';
          const picture=()=>({svg:maskSvg(c,bounds.w,bounds.h,modes),luminance});
          if((end<0?rest:rest.slice(0,end)).some(looksBehind)) {
            held=[...own,{...picture(),at:bounds,wide:m=>({svg:maskSvg(c,bounds.w,bounds.h,modes,m),luminance,at:{x:bounds.x-m,y:bounds.y-m,w:bounds.w+2*m,h:bounds.h+2*m}})}];
            continue;
          }
          if(luminance || !crisp(c,modes)) {
            lit=false;
            into=part('mask-'+c.id,{type:'GROUP',group:true,name:c.node.name || 'Mask',masks:[{...picture(),at:[0,0,bounds.w,bounds.h]}]}).id;
            continue;
          }
          const clip=silhouette(c);
          if(clip.length)lit=false;
          if(clip.length)into=part('mask-'+c.id,{type:'GROUP',group:true,name:c.node.name || 'Mask',clip:clip.map(({data,winding})=>({data,winding}))}).id;
          continue;
        }
        visit(c,into,layer.layout,bounds,modes,{x:n.size.x-inset.x,y:n.size.y-inset.y,wraps,grow},lit,held);
      }
      if(lines)strokes.forEach((p,i)=>piece('border-'+(i+1),p,lines));
    }
    visit(tree,undefined,null,{x:0,y:0},above);
    return frame;
  }

  // ---------- pages and screens ----------
  const root=fig.nodes.find(n=>n.type==='DOCUMENT');
  const pages=(kids.get(idOf(root?.guid)) || []).filter(p=>p.type==='CANVAS' && !p.internalOnly && p.visible!==false);
  const entries=[], sections=[];
  missing=new Set();
  for(const page of pages) {
    (function walk(list,x,y,deep,section) {
      for(const raw of list) {
        if(raw.visible===false || deep>50)continue;
        const left=x+(raw.transform?.m02 || 0), up=y+(raw.transform?.m12 || 0);
        if(raw.type==='SECTION') {
          const id=idOf(raw.guid);
          sections.push({id,name:raw.name || '',page:page.name || 'Page',pageId:idOf(page.guid),x:left,y:up,w:raw.size?.x || 1,h:raw.size?.y || 1});
          walk(kids.get(id) || [],left,up,deep+1,id);
        } else if(FRAMES.has(raw.type)?raw.size?.x>0 && raw.size.y>0:LOOSE.has(raw.type) && raw.size)
          entries.push({raw,page,x:left,y:up,section});
        else walk(kids.get(idOf(raw.guid)) || [],left,up,deep+1,section);
      }
    })(kids.get(idOf(page.guid)) || [],0,0,0);
  }
  const screen=({raw})=>FRAMES.has(raw.type) && !['GROUP','COMPONENT_SET','COMPONENT'].includes(typeOf(raw)) && raw.size.x>=240 && raw.size.y>=240;
  const found=entries.filter(screen);
  // ---------- library ----------
  const pageOf=n=>{for(let at=n,i=0;at && i<99;at=nodes.get(idOf(at.parentIndex?.guid)),i++)if(at.type==='CANVAS')return at;return null;};
  /** Every component on a visible page, with its variants drawn one by one. */
  function components() {
    const groups=new Map();
    for(const n of nodes.values()) {
      if(n.type!=='SYMBOL' || n.isSoftDeleted || !(n.size?.x>0 && n.size.y>0))continue;
      const page=pageOf(n), parent=nodes.get(idOf(n.parentIndex?.guid));
      if(!page || !pages.includes(page))continue;
      const set=parent?.isStateGroup?parent:null, id=idOf((set || n).guid);
      if(!groups.has(id))groups.set(id,{id,name:String((set || n).name || 'Component').trim(),page:page.name || 'Page',description:(set || n).description || '',list:[]});
      groups.get(id).list.push(n);
    }
    return [...groups.values()].map(({list,...group})=>{
      const place=n=>[n.transform?.m12 || 0,n.transform?.m02 || 0];
      list.sort((a,b)=>place(a)[0]-place(b)[0] || place(a)[1]-place(b)[1]);
      return {...group,variants:list.map(raw=>{
        const named=(raw.variantPropSpecs || []).map(v=>[propName.get(prop(v.propDefId)),String(v.value)]).filter(([k])=>k);
        const values=Object.fromEntries(named.length || list.length<2?named:String(raw.name).split(',').map(p=>p.split('=').map(v=>v.trim())).filter(p=>p.length===2));
        return {values,frame:frameOf({raw:{...raw,visible:true},page:pageOf(raw),x:0,y:0})};
      })};
    });
  }
  /** Shared text, color and effect styles. */
  function styles() {
    const list=[];
    for(const n of nodes.values()) {
      if(!['TEXT','FILL','EFFECT'].includes(n.styleType) || n.isSoftDeleted || !n.name || /delete me/i.test(n.name))continue;
      if(n.styleType==='TEXT') {
        const t=textOf({...n,textData:{}});
        list.push({kind:'text',name:n.name,family:t.font.family,size:t.size,weight:t.weight,italic:t.font.style==='Italic',lineHeight:n.lineHeight?.units==='PIXELS' || n.lineHeight?.units==='RAW'?t.lineHeight?.value:undefined,letterSpacing:t.letterSpacing});
      } else if(n.styleType==='FILL') {
        const paints=shown(n.fillPaints).map(p=>paintOf(p,new Map())).filter(Boolean);
        if(paints.length===1 && plainColor(paints[0]))list.push({kind:'color',name:n.name,color:{...paints[0].color,a:(paints[0].color.a ?? 1)*paints[0].opacity}});
      } else {
        const glass=(n.effects || []).find(e=>e.visible!==false && e.type==='GLASS');
        if(glass)list.push({kind:'glass',name:n.name,value:glassOf(glass)});
        const shadows=(n.effects || []).filter(e=>e.visible!==false && /SHADOW/.test(e.type) && e.color);
        if(shadows.length)list.push({kind:'shadow',name:n.name,layers:shadows.map(e=>({x:e.offset?.x || 0,y:e.offset?.y || 0,blur:e.radius || 0,spread:e.spread || 0,color:e.color,inset:e.type==='INNER_SHADOW'}))});
      }
    }
    // Files often keep glass inside components and share no style for it. Each different one becomes a style, named after its component.
    const known=new Set(list.filter(s=>s.kind==='glass').map(s=>JSON.stringify(s.value))), names=new Map();
    for(const n of nodes.values()) {
      const glass=n.type==='SYMBOL' && !n.isSoftDeleted && (n.effects || []).find(e=>e.visible!==false && e.type==='GLASS');
      if(!glass)continue;
      const value=glassOf(glass), key=JSON.stringify(value);
      if(known.has(key))continue;
      known.add(key);
      const parent=nodes.get(idOf(n.parentIndex?.guid || {})), own=/^[^=,]+=/.test(n.name || '');
      const name=((own?parent?.name:n.name) || 'Glass').split('/')[0].replace(/^[_.]+/,'').trim() || 'Glass', at=(names.get(name) || 0)+1;
      names.set(name,at);
      list.push({kind:'glass',name:'Glass in components/'+name+(at>1?' '+at:''),value});
    }
    return list;
  }
  const picturesNow=()=>new Map([...pictures.values()].filter(Boolean).map(p=>[p.file,p.bytes]));
  return {
    sections:()=>sections,
    /** Every top-level frame, with the ones that look like screens marked. */
    list:()=>entries.map(e=>({id:idOf(e.raw.guid),name:e.raw.name || 'Frame',page:e.page.name || 'Page',pageId:idOf(e.page.guid),
      w:Math.round(e.raw.size.x),h:Math.round(e.raw.size.y),screen:found.length?found.includes(e):true})),
    read(ids,{library=false}={}) {
      missing=new Set();
      const wanted=new Set(ids), frames=entries.filter(e=>wanted.has(idOf(e.raw.guid))).map(frameOf);
      if(!frames.length || frames.length!==wanted.size)throw Error('Those frames are not in this file. Choose the file again.');
      const more=library?{components:components(),styles:styles(),sections}:{};
      const fonts=new Set();
      const note=f=>f.layers.forEach(l=>[l,...(l.runs || [])].forEach(t=>t.font?.family && fonts.add(t.font.family)));
      frames.forEach(note);more.components?.forEach(c=>c.variants.forEach(v=>note(v.frame)));
      return {frames,variables:variables(),fonts:[...fonts].sort(),...more,images:picturesNow(),missing:[...missing]};
    }
  };
}
