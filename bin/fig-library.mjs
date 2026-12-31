// What a .fig file holds besides its screens: components, shared styles, sections and light and dark modes.
import { spill } from '../host/figma-editable.js';
import { glassCss } from '../host/glass-core.js';
import { editableLayers, editableTokens, familyOf } from '../host/figma-editable.js';
import { figmaColor } from '../host/figma-core.js';

const PLAIN=/^[\w -]*$/;
const keyOf=name=>String(name).trim().replace(/[^\w]+/g,'-').replace(/^-|-$/g,'') || 'prop';
const unique=(taken,name,next)=>{ let value=name; for(let i=2;taken.has(value);i++)value=next(i); taken.add(value); return value; };
const count=(n,word)=>n+' '+word+(n===1?'':'s');

/** Component sets become gallery entries whose props are the Figma variant properties. */
function library(components,variables,files,manifest) {
  const tokens=editableTokens(variables), index=[], names=[], props={}, sets={}, groups={}, catalog={}, taken=new Set();
  // A name that starts with . or _ is private in Figma: it is kept, but filed after the library.
  const internal=c=>/^[._]/.test(c.name.split('/').at(-1).trim());
  [...components.filter(c=>!internal(c)),...components.filter(internal)].forEach((c,at)=>{
    const variants=c.variants.map(v=>({...v,tree:editableLayers(v.frame,tokens)})).filter(v=>v.tree)
      .map(v=>({...v,pad:spill(v.tree,v.frame)})).map(v=>({...v,w:v.frame.w+(v.pad?v.pad[0]+v.pad[2]:0),h:v.frame.h+(v.pad?v.pad[1]+v.pad[3]:0)}));
    if(!variants.length)return;
    const name=unique(taken,c.name,i=>c.name+' '+i), id='gallery:'+name, file='components/component-'+(at+1)+'.json';
    const group=internal(c)?'Internal':c.page;
    const axes=[], keys=new Set();
    for(const label of new Set(variants.flatMap(v=>Object.keys(v.values)))) {
      const options=[...new Set(variants.map(v=>v.values[label]).filter(v=>v!==undefined))];
      const base=keyOf(label);
      axes.push({key:unique(keys,base,i=>base+'-'+i),label,options,value:variants[0].values[label] ?? options[0]});
    }
    const largest=['w','h'].map(k=>Math.min(2048,Math.max(48,Math.ceil(Math.max(...variants.map(v=>v[k]))))));
    names.push(name);
    if(String(group || '').trim())groups[name]=group;
    if(axes.length)props[name]=Object.fromEntries(axes.map(a=>[a.key,a.value]));
    const axis=axes.filter(a=>a.options.length>1 && a.options.length<=16 && a.options.every(o=>PLAIN.test(o) && o.trim()))
      .sort((a,b)=>Number(/state|status/i.test(b.label))-Number(/state|status/i.test(a.label)))[0];
    if(axis)sets[name]={axis:axis.key,group,options:axis.options,labels:Object.fromEntries(axes.map(a=>[a.key,a.label])),
      choices:Object.fromEntries(axes.filter(a=>a!==axis).map(a=>[a.key,a.options]))};
    catalog[id]={category:group,size:largest,...(c.description && {summary:String(c.description).slice(0,300)})};
    index.push({name,figmaNodeId:c.id,page:c.page,file,props:props[name] || {},
      variants:variants.map((v,i)=>({at:i,values:axes.map(a=>v.values[a.label]),w:v.frame.w,h:v.frame.h,...(v.pad && {pad:v.pad}),figmaNodeId:v.frame.id}))});
    files.set('app/'+file,JSON.stringify(variants.map((v,i)=>{
      // From a link, parts that can't be drawn are cut from Figma's picture of the variant.
      const src=v.frame.png && 'components/component-'+(at+1)+'-'+(i+1)+'.png';
      if(src)files.set('app/'+src,Buffer.from(v.frame.png,'base64'));
      return {tree:v.tree,glyphs:v.frame.glyphs,background:v.frame.background,under:v.frame.under,...(src && {src})};
    })));
  });
  if(!index.length)return;
  files.set('app/components.json',JSON.stringify(index));
  manifest.components={gallery:'#/component?name={name}',names,...(Object.keys(props).length && {props}),...(Object.keys(sets).length && {sets}),...(Object.keys(groups).length && {groups}),catalog};
}

/** Shared styles as W3C design tokens, in a file next to the variables. */
function styleTokens(styles) {
  const root={};
  const put=(path,leaf)=>{
    const parts=path.map(p=>String(p).replace(/[.{}$]/g,' ').trim()).filter(Boolean);
    if(!parts.length || parts.some(p=>['__proto__','constructor','prototype'].includes(p)))return;
    let at=root;
    for(const p of parts.slice(0,-1)) { at=at[p] ??= {}; if('$value' in at)return; }
    const last=parts.at(-1);
    if(!at[last])at[last]=leaf;
  };
  for(const s of styles) {
    const path=s.name.split('/');
    if(s.kind==='color')put(['Color styles',...path],{$type:'color',$value:figmaColor(s.color)});
    else if(s.kind==='text')put(['Text styles',...path],{$type:'typography',$value:{fontFamily:familyOf(s.family),fontSize:s.size+'px',fontWeight:s.weight,
      ...(s.italic && {fontStyle:'italic'}),...(s.lineHeight && {lineHeight:Math.round(s.lineHeight*100)/100+'px'}),
      ...(s.letterSpacing && {letterSpacing:s.letterSpacing.unit==='PERCENT'?Math.round(s.letterSpacing.value*100)/1e4+'em':Math.round(s.letterSpacing.value*1000)/1000+'px'})}});
    else if(s.kind==='glass')put(['Effect styles',...path],{$type:'glass',$value:glassCss(s.value)});
    else put(['Effect styles',...path],{$type:'shadow',$value:s.layers.map(l=>({offsetX:l.x+'px',offsetY:l.y+'px',blur:l.blur+'px',spread:l.spread+'px',color:figmaColor(l.color),...(l.inset && {inset:true})}))});
  }
  return root;
}

export function addLibrary({files,manifest,board,frames,variables},{components=[],styles=[],sections=[]}) {
  library(components,variables,files,manifest);
  const tokens=styleTokens(styles);
  if(Object.keys(tokens).length) {
    files.set('tokens/figma-styles.tokens.json',JSON.stringify(tokens,null,2)+'\n');
    manifest.tokens={files:[...(manifest.tokens?.files || []),'tokens/figma-styles.tokens.json']};
  }
  // Light and dark variable modes become the theme switch. Figma shows the first mode until one is chosen.
  const modes=variables.map(v=>(v.modes || []).map(m=>String(m.name).trim().toLowerCase())).find(m=>m.includes('light') && m.includes('dark'));
  if(modes)manifest.themes=modes.indexOf('light')<modes.indexOf('dark')?['light','dark']:['dark','light'];
  if(modes)manifest.defaults={...manifest.defaults,theme:manifest.themes[0]};

  // Sections keep their place on the page, behind the frames inside them.
  const pages=new Map(), ids=new Map(sections.map((s,i)=>[s.id,'section-'+(i+1)])), used=new Set(frames.map(f=>f.section).filter(Boolean));
  frames.forEach((f,i)=>{ for(const p of board.pages)if(p.items.some(item=>item.screen===manifest.screens[i].id))pages.set(f.pageId,p); });
  for(const s of [...sections].reverse()) {
    const page=used.has(s.id) && pages.get(s.pageId);
    if(page)page.items.unshift({id:ids.get(s.id),type:'section',x:Math.round(s.x),y:Math.round(s.y),w:Math.max(1,Math.round(s.w)),h:Math.max(1,Math.round(s.h)),title:s.name.trim()});
  }
  frames.forEach((f,i)=>{
    const item=f.section && pages.get(f.pageId)?.items.find(item=>item.screen===manifest.screens[i].id);
    if(item)item.parent=ids.get(f.section);
  });
  if(manifest.components)board.pages.push({id:'figma-components',name:'Components',kind:'components',items:[]});
  if(manifest.tokens)board.pages.push({id:'figma-tokens',name:'Tokens',kind:'tokens',items:[]});
}

/** One line about what came along, for the terminal and Home. */
export const librarySummary=({components=[],styles=[],variables=[]})=>
  [components.length && count(components.length,'component'),variables.length && count(variables.length,'variable'),styles.length && count(styles.length,'style')].filter(Boolean).join(', ');
