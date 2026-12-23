// Compile the reviewed layer tree to a small, data-only rendering model.
// All tags and style properties are chosen here. Figma names stay data.
import { figmaPath, figmaColor } from './figma-core.js';
import { cssGradient, vectorModel } from './figma-paint.js';
import { cssName } from './tokens-core.js';

const finite = Number.isFinite;
const px = value => (finite(value) ? value : 0) + 'px';
const align = { MIN:'flex-start', MAX:'flex-end', CENTER:'center', SPACE_BETWEEN:'space-between', BASELINE:'baseline' };
const stack = n => n && ['HORIZONTAL','VERTICAL'].includes(n.layout);
const valid = b => b && [b.x,b.y,b.w,b.h].every(finite) && b.w>0 && b.h>0;
const color = (paint, alpha=1) => {
  const c = paint?.color;
  return c && [c.r,c.g,c.b].every(finite) ? figmaColor({...c,a:(c.a??1)*alpha}) : null;
};

export function editableTokens(variables) {
  const ids = new Map(), used = new Set(), duplicated = new Set(), values = {};
  for (const v of variables) {
    const name = cssName(figmaPath(v.name));
    if (!/^--[a-z0-9_-]+$/i.test(name) || !['COLOR','FLOAT'].includes(v.type)) continue;
    if (used.has(name)) duplicated.add(name);
    used.add(name);
    ids.set(v.id,name);
  }
  for (const [id,name] of ids) if (duplicated.has(name)) ids.delete(id);
  const modes=new Map(), themes=new Map();
  for (const v of variables) {
    const name = ids.get(v.id);
    if (!name) continue;
    const unitless=/(?:^|[-/ ])(?:weight|opacity|z-index)(?:[-/ ]|$)/i.test(v.name);
    const rendered=(v.modes||[]).some(mode=>mode.modeId===v.defaultModeId && mode.name==='Rendered');
    const format=raw=>raw?.type==='VARIABLE_ALIAS' ? (ids.has(raw.id) ? 'var('+ids.get(raw.id)+')' : null)
      : v.type==='COLOR' ? color({color:raw}) : finite(raw) ? (unitless?String(raw):px(raw)) : null;
    const value=format(v.values?.[v.defaultModeId] ?? Object.values(v.values || {})[0]);
    if (value) values[name]=value;
    for(const mode of v.modes||[]) {
      const next=format(v.values?.[mode.modeId]);
      if(!next)continue;
      const key=JSON.stringify([v.collectionId,mode.modeId]);
      if(!modes.has(key))modes.set(key,{});
      modes.get(key)[name]=next;
      // A Flowstage export stores the active overrides in Rendered. Keep those
      // until the user explicitly chooses a named Figma mode.
      const theme=String(mode.name).trim().toLowerCase().replace(/\s+/g,'-');
      if(!/^[a-z0-9_-]+$/.test(theme))continue;
      const selector=rendered?'data-figma-mode':'data-fs-theme';
      const match=':root['+selector+'="'+theme+'"]';
      if(!themes.has(match))themes.set(match,{});
      themes.get(match)[name]=next;
    }
  }
  return { ids, values, modes, themes };
}

export function editableLayers(frame,tokens,modern=true) {
  const nodes = new Map(), root = frame.layers?.[0];
  if (!valid(root?.bounds)) return null;
  for (const layer of frame.layers) {
    if (!layer.id || nodes.has(layer.id) || !valid(layer.bounds)) continue;
    const parent = nodes.get(layer.parent);
    if (layer!==root && (!parent || parent.crop || parent.svgImage || parent.vector)) continue;
    const {bounds:b,bindings={},type} = layer;
    const text = type==='TEXT', flow = stack(layer);
    const bind = (key,fallback) => {
      const ref = bindings?.[key], id = Array.isArray(ref)?ref[0]?.id:ref?.id;
      const name = tokens.ids.get(id);
      return name && tokens.values[name] ? 'var('+name+', '+fallback+')' : fallback;
    };
    const s = {position:'relative',boxSizing:'border-box',width:px(b.w),height:px(b.h),flexShrink:'0'};
    const item = {id:layer.id,name:String(layer.name||type),bounds:b,style:s,children:[]};
    if (parent) {
      const p=parent.bounds, x=b.x-p.x, y=b.y-p.y;
      if (parent.flow && layer.positioning!=='ABSOLUTE') {
        const horizontal=parent.flow==='HORIZONTAL';
        if(layer.layoutGrow===1 || (horizontal?layer.horizontal:layer.vertical)==='FILL')s.flex='1 1 0px';
        if((horizontal?layer.vertical:layer.horizontal)==='FILL')s.alignSelf='stretch';
        if(layer.horizontal==='HUG')s.width='fit-content';
        if(layer.vertical==='HUG')s.height='fit-content';
        if (layer.horizontal==='FILL' || (parent.flow==='VERTICAL' && layer.layoutAlign==='STRETCH')) s.width='auto';
        if (layer.vertical==='FILL' || (parent.flow==='HORIZONTAL' && layer.layoutAlign==='STRETCH')) s.height='auto';
        if (layer.layoutAlign==='STRETCH') s.alignSelf='stretch';
        s.minWidth='0'; s.minHeight='0';
      } else {
        s.position='absolute';
        function pin(axis,offset,size,span,start,end,length) {
          if (axis==='SCALE') {
            s[start]=offset/span*100+'%'; s[length]=size/span*100+'%';
          } else if (axis==='CENTER') s[start]='calc(50% + '+px(offset-span/2)+')';
          else {
            if (axis!=='MAX') s[start]=px(offset);
            if (axis==='MAX' || axis==='STRETCH') s[end]=px(span-offset-size);
            if (axis==='STRETCH') s[length]='auto';
          }
        }
        pin(layer.constraints?.horizontal,x,b.w,p.w,'left','right','width');
        pin(layer.constraints?.vertical,y,b.h,p.h,'top','bottom','height');
      }
      parent.children.push(item);
    } else {
      s.width='100%';
      s.height='100vh';
    }
    for(const field of ['minWidth','minHeight','maxWidth','maxHeight'])
      if(finite(layer[field]) && layer[field]>=0)s[field]=bind(field,px(layer[field]));
    for(const [collection,mode] of Object.entries(layer.explicitModes||{})) {
      const overrides=tokens.modes?.get(JSON.stringify([collection,mode]));
      if(modern && overrides)item.variables=Object.assign(item.variables||{},overrides);
    }
    nodes.set(layer.id,item);
    const main=layer.mainComponent;
    if (main || ['COMPONENT','INSTANCE'].includes(type)) {
      item.component=String(main?.set?.name || main?.name || layer.componentName || layer.name);
      const axes=Object.entries(main?.variants || layer.variants || {}).filter(([k,v])=>typeof v==='string' && !/[,=]/.test(k+v));
      if (axes.length) item.variant=axes.map(([k,v])=>k+'='+v).join(', ');
    }
    const paints=(layer.fills||[]).filter(p=>p.visible!==false);
    const fill=paints.find(p=>p.type==='SOLID');
    const ink=color(fill,fill?.opacity);
    const edge=layer.strokes?.find(p=>p.visible!==false && p.type==='SOLID');
    const stroke=color(edge,edge?.opacity);
    const gradients=paints.filter(p=>p.type!=='SOLID').map(p=>cssGradient(p,b));
    const vector=modern && vectorModel(layer,ink && bind('fills',ink),stroke && bind('strokes',stroke));
    if(modern && layer.svgImage && typeof layer.svgImage==='string' && /^[a-z0-9+/]+=*$/i.test(layer.svgImage)) {
      item.svgImage=layer.svgImage;
      if(layer.masked)item.masked=true;
      continue;
    }
    if (layer.raster || gradients.some(g=>!g) || (!vector && ['VECTOR','BOOLEAN_OPERATION','STAR','POLYGON','LINE'].includes(type))) {
      item.crop=true;
      s.overflow='hidden';
      continue;
    }
    if(vector)item.vector=vector;
    if(['MULTIPLY','SCREEN','OVERLAY','DARKEN','LIGHTEN','COLOR_DODGE','COLOR_BURN','HARD_LIGHT','SOFT_LIGHT','DIFFERENCE','EXCLUSION','HUE','SATURATION','COLOR','LUMINOSITY'].includes(layer.blend))
      s.mixBlendMode=layer.blend.toLowerCase().replaceAll('_','-');
    if (layer.clips) s.overflow='hidden';
    if (finite(layer.opacity)) s.opacity=bind('opacity',String(layer.opacity));
    if (flow) {
      item.flow=layer.layout;
      s.display='flex';
      s.flexDirection=layer.layout==='VERTICAL'?'column':'row';
      s.justifyContent=align[layer.primary] || 'flex-start';
      s.alignItems=align[layer.counter] || 'flex-start';
      if(layer.wrap==='WRAP') {
        s.flexWrap='wrap';
        if(finite(layer.counterGap))s[layer.layout==='HORIZONTAL'?'rowGap':'columnGap']=px(layer.counterGap);
        s.alignContent=align[layer.alignContent] || 'flex-start';
      }
      if (layer.gap>=0 && layer.primary!=='SPACE_BETWEEN') s[layer.wrap==='WRAP'?(layer.layout==='HORIZONTAL'?'columnGap':'rowGap'):'gap']=bind('itemSpacing',px(layer.gap));
      ['paddingTop','paddingRight','paddingBottom','paddingLeft'].forEach((key,i)=>s[key]=bind(key,px(layer.padding?.[i])));
    }
    if(ink && !vector)s[text?'color':'backgroundColor']=bind('fills',ink);
    if(gradients.length) {
      s.backgroundImage=gradients.join(', ');
      if(text) {s.backgroundClip='text';s.color='transparent';}
    }
    if(!vector && stroke && layer.strokeWeight>0)s.outline=px(layer.strokeWeight)+' solid '+bind('strokes',stroke);
    if(s.outline)s.outlineOffset=px(layer.strokeAlign==='OUTSIDE'?0:layer.strokeAlign==='CENTER'?-layer.strokeWeight/2:-layer.strokeWeight);
    if(type==='ELLIPSE')s.borderRadius='50%';
    else if(layer.corners?.length===4 && layer.corners.every(finite))s.borderRadius=['topLeftRadius','topRightRadius','bottomRightRadius','bottomLeftRadius'].map((k,i)=>bind(k,px(layer.corners[i]))).join(' ');
    else if(finite(layer.radius))s.borderRadius=bind('topLeftRadius',px(layer.radius));
    for(const effect of layer.effects||[]) {
      if(effect.visible===false || !(effect.radius>0))continue;
      if(effect.type==='LAYER_BLUR')s.filter='blur('+px(effect.radius/2)+')';
      if(effect.type==='BACKGROUND_BLUR')s.backdropFilter='blur('+px(effect.radius/2)+')';
    }
    const shadows=(layer.effects || []).filter(e=>e.visible!==false && ['DROP_SHADOW','INNER_SHADOW'].includes(e.type) && color(e))
      .map(e=>(e.type==='INNER_SHADOW'?'inset ':'')+[e.offset?.x,e.offset?.y,e.radius,e.spread].map(px).join(' ')+' '+color(e));
    if (shadows.length) s.boxShadow=shadows.join(', ');
    if (text) {
      item.text=String(layer.text??'');
      if(layer.textCase==='UPPER' || layer.textCase==='LOWER')s.textTransform=layer.textCase==='UPPER'?'uppercase':'lowercase';
      if(layer.textCase==='TITLE')s.textTransform='capitalize';
      if(['UNDERLINE','STRIKETHROUGH'].includes(layer.decoration))s.textDecoration=layer.decoration==='UNDERLINE'?'underline':'line-through';
      if(layer.lineHeight?.unit==='PERCENT')s.lineHeight=layer.lineHeight.value+'%';
      if(layer.letterSpacing?.unit==='PERCENT')s.letterSpacing=layer.letterSpacing.value/100+'em';
      if(layer.verticalAlign==='CENTER' || layer.verticalAlign==='BOTTOM') {
        s.display='grid';
        s.alignContent=layer.verticalAlign==='CENTER'?'center':'end';
      }
      const line=layer.lineHeight?.unit==='PIXELS'?layer.lineHeight.value:layer.size*1.2;
      s.whiteSpace=b.h<=line+1?'pre':'pre-wrap';
      const family=layer.font?.family, style=String(layer.font?.style||'');
      if (typeof family==='string') s.fontFamily=JSON.stringify(family)+', system-ui, sans-serif';
      s.fontWeight=bind('fontWeight',String(finite(layer.weight)?layer.weight:/semi.?bold/i.test(style)?600:/bold/i.test(style)?700:/medium/i.test(style)?500:400));
      if (/italic/i.test(style)) s.fontStyle='italic';
      if (layer.size>0) s.fontSize=bind('fontSize',px(layer.size));
      if (layer.lineHeight?.unit==='PIXELS') s.lineHeight=bind('lineHeight',px(layer.lineHeight.value));
      if (layer.letterSpacing?.unit==='PIXELS') s.letterSpacing=bind('letterSpacing',px(layer.letterSpacing.value));
      s.textAlign=({RIGHT:'right',CENTER:'center',JUSTIFIED:'justify'})[layer.textAlign] || 'left';
    }
  }
  return nodes.get(root.id) || null;
}

// This self-contained function is written into the generated app. It only
// consumes JSON from that app and the original PNG saved beside it.
export function renderLayers(root,screen) {
  const links=new Map(screen.links.filter(l=>l.node).map(l=>[l.node,l]));
  const bound=new Set();

  function draw(layer,container) {
    const link=links.get(layer.id);
    const el=document.createElement(link?'a':'div');
    el.dataset.fs=link?.target || screen.id+'-layer-'+encodeURIComponent(layer.id);
    el.dataset.figmaId=layer.id;
    el.dataset.fsName=layer.name;
    if (layer.component) el.dataset.fsComponent=layer.component;
    if (layer.variant) el.dataset.fsVariant=layer.variant;
    if (link) {
      el.href=link.path; el.ariaLabel=link.label; bound.add(link);
      el.style.textDecoration='none';el.style.color='inherit';
    }
    Object.assign(el.style,layer.style);
    for(const [name,value] of Object.entries(layer.variables||{}))el.style.setProperty(name,value);
    if(layer.svgImage) {
      const img=new Image();
      img.alt=layer.name;
      img.src='data:image/svg+xml;base64,'+layer.svgImage;
      img.style.height='100%';
      el.append(img);
    } else if(layer.vector) {
      const ns='http://www.w3.org/2000/svg', svg=document.createElementNS(ns,'svg');
      const v=layer.vector;
      svg.setAttribute('viewBox','0 0 '+layer.bounds.w+' '+layer.bounds.h);
      svg.setAttribute('preserveAspectRatio','none');
      Object.assign(svg.style,{display:'block',width:'100%',height:'100%',overflow:'visible',fill:v.fill,stroke:v.stroke,
        strokeWidth:v.weight,strokeLinecap:v.cap,strokeLinejoin:v.join});
      for(const p of v.paths) {
        const path=document.createElementNS(ns,'path');
        path.setAttribute('d',p.d);
        path.setAttribute('fill-rule',p.rule);
        svg.append(path);
      }
      el.append(svg);
    } else if (layer.crop) {
      const b=layer.bounds;
      const img=new Image();
      img.alt=layer.name;
      img.src=screen.src;
      Object.assign(img.style,{position:'absolute',width:screen.w/b.w*100+'%',height:screen.h/b.h*100+'%',left:-b.x/b.w*100+'%',top:-b.y/b.h*100+'%'});
      el.append(img);
    } else if (layer.text!=null) el.textContent=layer.text;
    for(const child of layer.children) draw(child,el);
    container.append(el);
  }
  draw(screen.tree,root);
  return bound;
}
