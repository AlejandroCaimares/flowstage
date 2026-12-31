import { glassCss, isGlass } from './glass-core.js';
// Compile the reviewed layer tree to a small, data-only rendering model.
// All tags and style properties are chosen here. Figma names stay data.
import { figmaPath, figmaColor } from './figma-core.js';
import { cssGradient, cssImage, outlinePath, vectorModel } from './figma-paint.js';
import { cssName } from './tokens-core.js';

const finite = Number.isFinite;
const px = value => (finite(value) ? value : 0) + 'px';
const align = { MIN:'flex-start', MAX:'flex-end', CENTER:'center', SPACE_BETWEEN:'space-between', BASELINE:'baseline' };
const stack = n => n && ['HORIZONTAL','VERTICAL'].includes(n.layout);
const valid = b => b && [b.x,b.y,b.w,b.h].every(finite) && b.w>0 && b.h>0;
const BLENDS=['MULTIPLY','SCREEN','OVERLAY','DARKEN','LIGHTEN','COLOR_DODGE','COLOR_BURN','HARD_LIGHT','SOFT_LIGHT','DIFFERENCE','EXCLUSION','HUE','SATURATION','COLOR','LUMINOSITY'];
const BASE64=/^[a-z0-9+/]+=*$/i;
// The system fonts that a browser reaches by a generic name.
const GENERIC={'SF Pro':'system-ui','SF Pro Text':'system-ui','SF Pro Display':'system-ui','SF Pro Rounded':'ui-rounded','SF Mono':'ui-monospace','New York':'ui-serif'};
export const familyOf=name=>(GENERIC[name]?GENERIC[name]+', ':'')+JSON.stringify(name)+', system-ui, sans-serif';
// Figma's smoothed corner starts further along the edge and is flatter; its middle stays where the round one is.
function smoothCorners(amount,radii,{w,h}) {
  const most=Math.max(...radii), room=most>0?Math.min(w,h)/2/most-1:0, s=Math.min(1,amount,room);
  if(!(s>.05))return null;
  const n=Math.log(.5)/Math.log(1-(1-Math.SQRT1_2)/(1+s));
  return {radius:radii.map(r=>px(Math.round(r*(1+s)*100)/100)).join(' '),shape:'superellipse('+Math.round(Math.log2(n)*1000)/1000+')'};
}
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

/** How far layers reach past their frame (left, top, right, bottom). `all`: also when the frame clips them. */
export function spill(tree,{w,h},all=false) {
  let [x0,y0,x1,y1]=[0,0,w,h];
  (function walk(layer) {
    if(layer.style?.overflow==='hidden' && !(all && layer===tree))return;
    for(const c of layer.children || []) {
      if(c.style?.display==='none')continue;
      x0=Math.min(x0,c.bounds.x);y0=Math.min(y0,c.bounds.y);x1=Math.max(x1,c.bounds.x+c.bounds.w);y1=Math.max(y1,c.bounds.y+c.bounds.h);
      walk(c);
    }
  })(tree);
  const out=[-x0,-y0,x1-w,y1-h].map(v=>v>1?Math.min(400,Math.ceil(v)):0);
  return out.some(Boolean)?out:undefined;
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
    // Layers read from a .fig file keep their own turn or flip and are cut to an outline.
    if(layer.matrix?.length===4 && layer.matrix.every(finite)) {
      s.transform='matrix('+layer.matrix.join(', ')+', 0, 0)';
      s.transformOrigin='0 0';
    }
    const clip=outlinePath(layer.clip);
    if(clip)s.clipPath=clip;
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
    const gradients=paints.filter(p=>p.type!=='SOLID').map(p=>p.file?cssImage(p,b):cssGradient(p,b));
    const vector=modern && vectorModel(layer,ink && bind('fills',ink),stroke && bind('strokes',stroke));
    if(modern && layer.svgImage && typeof layer.svgImage==='string' && /^[a-z0-9+/]+=*$/i.test(layer.svgImage)) {
      item.svgImage=layer.svgImage;
      if(layer.blend==='LINEAR_DODGE')s.mixBlendMode='plus-lighter';
      else if(BLENDS.includes(layer.blend))s.mixBlendMode=layer.blend.toLowerCase().replaceAll('_','-');
      if(layer.masked)item.masked=true;
      continue;
    }
    if (layer.raster || gradients.some(g=>!g) || (!vector && ['VECTOR','BOOLEAN_OPERATION','STAR','POLYGON','LINE'].includes(type))) {
      item.crop=true;
      // A picture has no contents to take its size from.
      if(s.width==='fit-content')s.width=px(b.w);
      if(s.height==='fit-content')s.height=px(b.h);
      if(layer.rounded)s.borderRadius=layer.corners?.length===4 && layer.corners.every(finite)?layer.corners.map(px).join(' '):px(layer.radius || 0);
      s.overflow='hidden';
      continue;
    }
    if(vector)item.vector=vector;
    if(BLENDS.includes(layer.blend))s.mixBlendMode=layer.blend.toLowerCase().replaceAll('_','-');
    else if(layer.blend==='LINEAR_DODGE')s.mixBlendMode='plus-lighter';
    else if(layer.blend==='LINEAR_BURN') {s.filter='invert(1)';s.mixBlendMode='difference';}
    else if(layer.blend==='NORMAL' && !text)s.isolation='isolate';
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
      s.backgroundImage=gradients.map(g=>g.image || g).join(', ');
      if(gradients.some(g=>g.image)) {
        s.backgroundPosition=gradients.map(g=>g.position || '0 0').join(', ');
        s.backgroundSize=gradients.map(g=>g.size || 'auto').join(', ');
        s.backgroundRepeat=gradients.map(g=>g.repeat || 'repeat').join(', ');
      }
      if(text) {s.backgroundClip='text';s.color='transparent';}
    }
    if(!vector && stroke && layer.strokeWeight>0)s.outline=px(layer.strokeWeight)+' solid '+bind('strokes',stroke);
    if(s.outline)s.outlineOffset=px(layer.strokeAlign==='OUTSIDE'?0:layer.strokeAlign==='CENTER'?-layer.strokeWeight/2:-layer.strokeWeight);
    if(type==='ELLIPSE')s.borderRadius='50%';
    else if(layer.corners?.length===4 && layer.corners.every(finite))s.borderRadius=['topLeftRadius','topRightRadius','bottomRightRadius','bottomLeftRadius'].map((k,i)=>bind(k,px(layer.corners[i]))).join(' ');
    else if(finite(layer.radius))s.borderRadius=bind('topLeftRadius',px(layer.radius));
    const radii=layer.corners?.length===4 && layer.corners.every(finite)?layer.corners:finite(layer.radius)?Array(4).fill(layer.radius):null;
    const smooth=radii && layer.smooth>0 && type!=='ELLIPSE' && smoothCorners(layer.smooth,radii,b);
    if(smooth)item.smooth=smooth;
    const shades=(layer.masks || []).filter(m=>BASE64.test(m.svg) && m.at?.length===4 && m.at.every(finite)).map(m=>({
      image:'url("data:image/svg+xml;base64,'+m.svg+'")',position:px(m.at[0])+' '+px(m.at[1]),size:px(m.at[2])+' '+px(m.at[3]),mode:m.luminance?'luminance':'alpha'}));
    if(layer.backdrop>0) {
      s.backdropFilter='blur('+px(layer.backdrop/2)+')';
      // A plain blur is not glass. Safari needs help with both, so each names itself.
      if(modern)item.variables={...item.variables,...(isGlass(layer.glass)?{'--glass':glassCss(layer.glass)}:{'--fs-blur':px(layer.backdrop/2)})};
      const f=layer.fade;
      if(f && [...f.from,...f.to,f.start,f.end].every(finite)) {
        const dx=(f.to[0]-f.from[0])*b.w, dy=(f.to[1]-f.from[1])*b.h, length=Math.hypot(dx,dy) || 1;
        const angle=Math.atan2(dx,-dy), span=Math.abs(b.w*Math.sin(angle))+Math.abs(b.h*Math.cos(angle));
        const first=((f.from[0]-.5)*b.w*dx+(f.from[1]-.5)*b.h*dy)/length+span/2;
        const at=t=>Math.round((first+t*length)/span*1e4)/100+'%';
        shades.push({image:'linear-gradient('+Math.round(angle*18000/Math.PI)/100+'deg, transparent '+at(f.start)+', #000 '+at(f.end)+')'});
      }
    }
    if(layer.rim && [layer.rim.angle,layer.rim.light,layer.rim.width].every(finite)) {
      const {angle,light,width}=layer.rim, glow=a=>'rgb(255 255 255 / '+Math.round(a*light*100)/100+')';
      Object.assign(s,{padding:px(width),pointerEvents:'none',backgroundImage:'linear-gradient('+angle+'deg, '+glow(.55)+', '+glow(.12)+' 35%, '+glow(.08)+' 65%, '+glow(.8)+')'});
      shades.push({image:'linear-gradient(#000 0 0)',clip:'content-box',join:'exclude'},{image:'linear-gradient(#000 0 0)'});
    }
    if(shades.length) {
      // Each mask narrows the ones after it.
      const all=(key,none)=>shades.map(m=>m[key] || none).join(', ');
      Object.assign(s,{maskImage:all('image'),maskPosition:all('position','0 0'),maskSize:all('size','auto'),maskRepeat:'no-repeat',maskMode:all('mode','alpha'),maskClip:all('clip','border-box'),maskComposite:all('join','intersect')});
    }
    for(const effect of layer.effects||[]) {
      if(effect.visible===false || !(effect.radius>0))continue;
      if(effect.type==='LAYER_BLUR')s.filter=[s.filter,'blur('+px(effect.radius/2)+')'].filter(Boolean).join(' ');
      if(effect.type==='BACKGROUND_BLUR')s.backdropFilter='blur('+px(effect.radius/2)+')';
    }
    const shadows=(layer.effects || []).filter(e=>e.visible!==false && ['DROP_SHADOW','INNER_SHADOW'].includes(e.type) && color(e))
      .map(e=>(e.type==='INNER_SHADOW'?'inset ':'')+[e.offset?.x,e.offset?.y,e.radius,e.spread].map(px).join(' ')+' '+color(e));
    // A shadow follows what is drawn: letters, an outline or the contents, not an empty box.
    const cast=!text && !vector && (layer.boxed || ink || gradients.length || s.outline)?[]:(layer.effects || []).filter(e=>e.visible!==false && e.type==='DROP_SHADOW' && color(e));
    if (cast.length) s.filter=[s.filter,...cast.map(e=>'drop-shadow('+[e.offset?.x,e.offset?.y,(e.radius||0)/2].map(px).join(' ')+' '+color(e)+')')].filter(Boolean).join(' ');
    else if (shadows.length) s.boxShadow=shadows.join(', ');
    if (text) {
      item.text=String(layer.text??'');
      if(layer.trim===true)s.textBox='trim-both cap alphabetic';
      if(layer.textCase==='UPPER' || layer.textCase==='LOWER')s.textTransform=layer.textCase==='UPPER'?'uppercase':'lowercase';
      if(layer.textCase==='TITLE')s.textTransform='capitalize';
      if(['UNDERLINE','STRIKETHROUGH'].includes(layer.decoration))s.textDecoration=layer.decoration==='UNDERLINE'?'underline':'line-through';
      if(layer.lineHeight?.unit==='PERCENT')s.lineHeight=layer.lineHeight.value+'%';
      if(layer.letterSpacing?.unit==='PERCENT')s.letterSpacing=layer.letterSpacing.value/100+'em';
      if(layer.verticalAlign==='CENTER' || layer.verticalAlign==='BOTTOM') {
        s.display='grid';
        s.alignContent=layer.verticalAlign==='CENTER'?'center':'end';
      }
      if(layer.ghost)s.color='transparent';
      const line=layer.lineHeight?.unit==='PIXELS'?layer.lineHeight.value:layer.size*1.2;
      s.whiteSpace=b.h<=line+1?'pre':'pre-wrap';
      const family=layer.font?.family, style=String(layer.font?.style||'');
      if (typeof family==='string') s.fontFamily=familyOf(family);
      s.fontWeight=bind('fontWeight',String(finite(layer.weight)?layer.weight:/semi.?bold/i.test(style)?600:/bold/i.test(style)?700:/medium/i.test(style)?500:400));
      if (/italic/i.test(style)) s.fontStyle='italic';
      if (layer.size>0) s.fontSize=bind('fontSize',px(layer.size));
      if (layer.lineHeight?.unit==='PIXELS') s.lineHeight=bind('lineHeight',px(layer.lineHeight.value));
      if (layer.letterSpacing?.unit==='PIXELS') s.letterSpacing=bind('letterSpacing',px(layer.letterSpacing.value));
      if(layer.lines>0) {
        s.overflow='hidden';
        if(layer.lines===1) {s.whiteSpace='nowrap';s.textOverflow='ellipsis';s.display='block';}
        else Object.assign(s,{display:'-webkit-box',webkitLineClamp:String(layer.lines),webkitBoxOrient:'vertical'});
      }
      if(Array.isArray(layer.runs))item.runs=layer.runs.map(run=>{
        const look={}, tint=color(run.fill,run.fill?.opacity), name=tokens.ids.get(run.fill?.ref?.id);
        if(tint)look.color=name && tokens.values[name]?'var('+name+', '+tint+')':tint;
        if(typeof run.font?.family==='string')look.fontFamily=familyOf(run.font.family);
        if(run.font)look.fontStyle=/italic/i.test(run.font.style)?'italic':'normal';
        if(finite(run.weight))look.fontWeight=String(run.weight);
        if(run.size>0)look.fontSize=px(run.size);
        if(run.lineHeight?.value>0)look.lineHeight=px(run.lineHeight.value);
        if(run.font)look.letterSpacing=!run.letterSpacing?'normal':run.letterSpacing.unit==='PERCENT'?run.letterSpacing.value/100+'em':px(run.letterSpacing.value);
        if(['UPPER','LOWER','TITLE'].includes(run.textCase))look.textTransform=({UPPER:'uppercase',LOWER:'lowercase',TITLE:'capitalize'})[run.textCase];
        if(['UNDERLINE','STRIKETHROUGH'].includes(run.decoration))look.textDecoration=run.decoration==='UNDERLINE'?'underline':'line-through';
        return {text:String(run.text ?? ''),style:look,...(run.hang>0 && {hang:run.hang})};
      });
      if(Array.isArray(layer.glyphs) && layer.glyphs.every(g=>Array.isArray(g) && g.length===5 && g.every(finite))) {
        item.glyphs=layer.glyphs;
        item.font=GENERIC[family] || (typeof family==='string'?JSON.stringify(family):'');
        if(Array.isArray(layer.line) && typeof layer.line[0]==='string' && layer.line[1]>0)item.line=layer.line;
        if(layer.drawn)item.drawn=true;
        if(layer.inks)item.inks=layer.inks.map(p=>color(p,p?.opacity));
      }
      s.textAlign=({RIGHT:'right',CENTER:'center',JUSTIFIED:'justify'})[layer.textAlign] || 'left';
    }
  }
  return nodes.get(root.id) || null;
}

// This self-contained function is written into the generated app. It only
// consumes JSON from that app and the original PNG saved beside it.
export function renderLayers(root,screen) {
  const links=new Map(screen.links.filter(l=>l.node).map(l=>[l.node,l]));
  const bound=new Set(), fonts=new Map();
  const pen=document.createElement('canvas').getContext('2d');
  // A font is here when it changes the width that both fallbacks give.
  function installed(font) {
    if(!fonts.has(font)) {
      const width=family=>{pen.font='72px '+family;return pen.measureText('mmMwLliI0Ogq@').width;};
      fonts.set(font,font==='system-ui'?/Mac|iPhone|iPad/.test(navigator.platform):
        ['monospace','serif'].some(base=>width(font+', '+base)!==width(base)));
    }
    return fonts.get(font);
  }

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
    if((layer.variables?.['--glass'] || layer.variables?.['--fs-blur']) && window.FlowstageGlass)el.style.backdropFilter='';
    if(layer.smooth && CSS.supports('corner-shape','squircle')) {
      el.style.borderRadius=layer.smooth.radius;
      el.style.setProperty('corner-shape',layer.smooth.shape);
    }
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
      // Browsers skip a drawing with no width or height, which would lose straight lines.
      const {w,h}=layer.bounds, box=[Math.max(w,1),Math.max(h,1)];
      svg.setAttribute('viewBox','0 0 '+box.join(' '));
      svg.setAttribute('preserveAspectRatio','none');
      Object.assign(svg.style,{display:'block',width:w<1?'1px':'100%',height:h<1?'1px':'100%',overflow:'visible',fill:v.fill,stroke:v.stroke,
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
    } else if (layer.text!=null) {
      if(layer.runs) {
        // One child, so a text box that centers its lines still sees a single block.
        const words=document.createElement('div');
        let line=words;
        for(const run of layer.runs) {
          const span=document.createElement('span');
          Object.assign(span.style,run.style);
          if(run.hang) {
            // A list item: its marker sits in the indent that the rest of the item keeps.
            line=document.createElement('div');
            Object.assign(line.style,{paddingLeft:run.hang+'px',textIndent:-run.hang+'px'});
            Object.assign(span.style,{display:'inline-block',width:run.hang+'px',textIndent:'0',textAlign:'center'});
            words.append(line);
          }
          // The block that ends a list item already breaks the line.
          const ends=line!==words && !run.hang && run.text.endsWith('\n');
          span.textContent=ends?run.text.slice(0,-1):run.text;
          line.append(span);
          if(ends)line=words;
        }
        el.append(words);
      } else el.textContent=layer.text;
      // Systems space the same font differently. Match the width the line has in Figma.
      if(layer.line && !layer.drawn && installed(layer.font)) {
        const [words,wide,parts]=layer.line, px=v=>parseFloat(String(v).replace(/^var\([^,]+,/,''));
        const size=px(layer.style.fontSize);
        const measure=(text,own)=>{
          const s={...layer.style,...own};
          pen.font=(s.fontStyle || 'normal')+' '+(s.fontWeight.match(/\d+/)?.[0] || 400)+' '+px(s.fontSize)+'px '+s.fontFamily;
          return pen.measureText(text).width;
        };
        const now=parts?parts.reduce((sum,[i,text])=>sum+measure(text,layer.runs[i].style),0):measure(words);
        const gap=(wide-now)/[...words].length;
        if(Math.abs(gap)<size*.12)for(const box of parts?el.querySelectorAll('span'):[el])box.style.letterSpacing=Math.round(gap*1000)/1000+'px';
      }
      // Draw the original letters when their font isn't on this device.
      if(layer.glyphs && screen.glyphs && (layer.drawn || !installed(layer.font))) {
        const words=document.createElement('span'), ns='http://www.w3.org/2000/svg', svg=document.createElementNS(ns,'svg');
        words.append(...el.childNodes);
        words.style.opacity='0';
        el.append(words);
        Object.assign(svg.style,{position:'absolute',left:'0',top:'0',width:'100%',height:'100%',overflow:'visible',pointerEvents:'none'});
        svg.setAttribute('aria-hidden','true');
        for(const [key,x,y,size,ink] of layer.glyphs) {
          const path=document.createElementNS(ns,'path');
          path.setAttribute('d',screen.glyphs[key] || '');
          path.setAttribute('transform','translate('+x+' '+y+') scale('+size/1000+')');
          path.setAttribute('fill',layer.inks?.[ink] || 'currentColor');
          svg.append(path);
        }
        el.style.overflow='visible';
        // The hidden words are in another font, so the box keeps the size they had in Figma.
        for(const [side,size] of [['width',layer.bounds.w],['height',layer.bounds.h]])if(layer.style[side]==='fit-content')el.style[side]=size+'px';
        el.append(svg);
      }
    }
    for(const child of layer.children) draw(child,el);
    container.append(el);
  }
  draw(screen.tree,root);
  return bound;
}
