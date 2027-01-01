// Figma plugin sandbox. Only accepts a declarative snapshot or a read request.
figma.showUI(__html__, { width: 380, height: 600, themeColors: true, title: 'Flowstage · Sync' });
const key = 'flowstage';
const tag = (node, data) => node.setPluginData(key, JSON.stringify(data));
const read = node => JSON.parse(node.getPluginData(key) || 'null');
const round = n => Math.round(n * 100) / 100;
function color(value) {
  const rgb = typeof value === 'string' ? value.match(/[\d.]+/g) : value;
  if (!rgb || rgb.length < 3) return null;
  return { r: +rgb[0]/255, g: +rgb[1]/255, b: +rgb[2]/255, a: rgb.length > 3 ? +rgb[3] : 1 };
}
const hex = c => '#' + [c.r,c.g,c.b].concat(c.a < 1 ? [c.a] : []).map(v => Math.round(v * 255).toString(16).padStart(2,'0')).join('');
function variableValue(t, mode, data) {
  const raw = mode === 'Rendered' ? data.active[t.path] || (t.modes || {})[data.theme] || t.value : (t.modes || {})[mode] || t.value;
  if (t.type === 'color') return color(t.colors[mode]);
  if (typeof raw === 'number' || (typeof raw === 'string' && /^-?[\d.]+(px)?$/.test(raw))) return parseFloat(raw);
  if (typeof raw === 'boolean' || typeof raw === 'string') return raw;
  return null;
}
function makeVariables(data, title, warnings) {
  const vars = new Map(), api = figma.variables;
  if (!data.tokens.length) return vars;
  const col = api.createVariableCollection(title);
  const modes = [{ name:'Rendered', id:col.defaultModeId }];
  col.renameMode(col.defaultModeId, 'Rendered');
  for (const name of data.modes) {
    if (name === 'Rendered') continue;
    try { modes.push({ name, id:col.addMode(name) }); }
    catch (_) { warnings.add('Some modes unavailable in this file.'); }
  }
  for (const t of data.tokens) {
    const val = variableValue(t, 'Rendered', data);
    if (val == null) { warnings.add('Skipped unsupported token types.'); continue; }
    const type = {number:'FLOAT', object:'COLOR', boolean:'BOOLEAN', string:'STRING'}[typeof val];
    try {
      const v = api.createVariable(t.path.replace(/\./g,'/'), col, type);
      v.description = t.description || t.path;
      vars.set(t.path,v);
    } catch (_) { warnings.add('Variable skipped · ' + t.path); }
  }
  for (const t of data.tokens) {
    const v = vars.get(t.path);
    if (!v) continue;
    const base = [];
    for (const mode of modes) {
      const value = variableValue(t, mode.name, data);
      const chain = (t.modeAliasOf || {})[mode.name] || t.aliasOf;
      const alias = chain && vars.get(chain[0]);
      if (value == null) continue;
      try {
        v.setValueForMode(mode.id, alias ? api.createVariableAlias(alias) : value);
        if (!alias && ['FLOAT','COLOR'].includes(v.resolvedType)) {
          const from = mode.name === 'Rendered' ? t.value : (t.modes || {})[mode.name];
          if (from != null) base.push({ id:mode.id, mode:mode.name === 'Rendered' ? null : mode.name, from, value });
        }
      } catch (_) { warnings.add('Value skipped · ' + t.path); }
    }
    tag(v,{ project:data.project.id, token:t.path, base });
  }
  return vars;
}

// Collect families before drawing so all instances use the same definitions.
function familiesFor(data) {
  const groups=new Map();
  function visit(n,catalog) {
    if(n.component) {
      if(!groups.has(n.component))groups.set(n.component,{name:n.component,items:[],catalog:[],tokens:new Set()});
      const group=groups.get(n.component);
      (catalog?group.catalog:group.items).push(n);
      function bindings(layer) {
        for(const prop of Object.keys(layer.tokens || {})) {
          const path=data.bindings[layer.tokens[prop]];
          if(path)group.tokens.add(path);
        }
        for(const child of layer.children || [])if(!child.component)bindings(child);
      }
      bindings(n);
    }
    for(const child of n.children || [])visit(child,catalog);
  }
  for(const s of data.screens)visit(s.tree,false);
  for(const n of data.gallery || [])visit(n,true);
  return groups;
}
const mappingKey=project=>'componentLinks_'+project;
function mappings(project) {
  return new Map(JSON.parse(figma.root.getPluginData(mappingKey(project)) || '[]'));
}
function familyInfo(data) {
  const local=mappings(data.project.id);
  const tokens=new Map(data.tokens.map(t=>[t.path,t]));
  function info(path) {
    const t=tokens.get(path) || {}, value=(data.active || {})[path] || (t.modes || {})[data.theme] || t.value;
    const alias=(t.modeAliasOf || {})[data.theme] || t.aliasOf;
    return {path,value:typeof value==='object'?JSON.stringify(value):String(value),alias:alias && alias[0]};
  }
  return [...familiesFor(data).values()].map(g=>({
    name:g.name,count:g.items.length,states:g.catalog.length,tokens:[...g.tokens].map(info),
    local:local.get(g.name) || null,published:!!(data.library || {})[g.name]
  }));
}
function selectedSet(section) {
  const sets=section.findAllWithCriteria({types:['COMPONENT_SET']});
  if(sets.length!==1)throw Error('Select one component set inside this section.');
  return sets[0];
}
async function resolveLibraries(data,groups,warnings) {
  const local=mappings(data.project.id);
  const cache=new Map();
  for(const g of groups.values()) {
    const chosen=local.get(g.name);
    const cfg=(data.library || {})[g.name];
    if(!chosen && !(cfg && cfg.key))continue;
    try {
      let source;
      if(chosen)source=await figma.getNodeByIdAsync(chosen.id);
      else {
        const id=cfg.kind+':'+cfg.key;
        if(!cache.has(id))cache.set(id,cfg.kind==='set' ? await figma.importComponentSetByKeyAsync(cfg.key) : await figma.importComponentByKeyAsync(cfg.key));
        source=cache.get(id);
      }
      if(!source || !['COMPONENT_SET','COMPONENT'].includes(source.type))throw Error('Unavailable');
      g.source=source;
      g.properties=cfg && cfg.properties || {};
    } catch(_) {warnings.add('Using local components for '+g.name+' · mapping unavailable.');}
  }
}
function propertyLayers(root,visit) {
  function walk(n,path) {
    if(n.visibleProp)visit(n,path,n.visibleProp,'BOOLEAN');
    if(n.component && path.length) {
      if(n.swapProp)visit(n,path,n.swapProp,'INSTANCE_SWAP');
      return;
    }
    if(n.text!=null && (n.textProp || (path.length===1 && root.children.length===1 && n.editable)))
      visit(n,path,n.textProp || 'Label','TEXT');
    (n.children || []).forEach((child,i)=>walk(child,path.concat(i)));
  }
  walk(root,[]);
}
function exposeProperties(owner,entries,warnings) {
  if(!owner.addComponentProperty)return;
  const keys=new Map();
  for(const entry of entries) {
    const used=new Set();
    propertyLayers(entry.layer,(layer,path,name,type)=>{
      if(!path.length || used.has(name))return;
      used.add(name);
      try {
        const target=path.reduce((node,i)=>node.children[i],entry.master);
        const value=type==='TEXT'?layer.text:type==='BOOLEAN'?true:(read(target)||{}).mainId;
        if(value==null)return;
        const id=type+':'+name;
        const field={TEXT:'characters',BOOLEAN:'visible',INSTANCE_SWAP:'mainComponent'}[type];
        if(!keys.has(id))keys.set(id,owner.addComponentProperty(name,type,value));
        const key=keys.get(id);
        target.componentPropertyReferences=Object.assign({},target.componentPropertyReferences,{[field]:key});
        if(type==='TEXT')entry.textKeys.set(name,key);
        if(type==='INSTANCE_SWAP')entry.swaps[key]=value;
      } catch(_) {warnings.add('Could not expose '+entry.layer.component+' / '+name);}
    });
  }
}
function matchLibrary(group,n) {
  const source=group.source;
  const prop=k=>group.properties[k] || k;
  const axes=n.axes || {};
  let main=source;
  if(source.type==='COMPONENT_SET') {
    const choices=source.children.filter(c=>c.type==='COMPONENT');
    if(Object.keys(axes).length && !Object.keys(axes).some(k=>choices.some(c=>Object.prototype.hasOwnProperty.call(c.variantProperties || {},prop(k)))))
      throw Error('No matching variant axis');
    const matches=choices.filter(c=>Object.keys(axes).every(k=>{
      const v=(c.variantProperties || {})[prop(k)];
      return v===String(axes[k]);
    }));
    if(!matches.length)throw Error('Variant unavailable');
    main=matches.includes(source.defaultVariant)?source.defaultVariant:matches[0];
    if(matches.length>1 && !matches.includes(source.defaultVariant))throw Error('Ambiguous variant');
  }
  const owner=source.type==='COMPONENT' && source.parent && source.parent.type==='COMPONENT_SET'?source.parent:source;
  const defs=owner.componentPropertyDefinitions, values={};
  let label;
  propertyLayers(n,(child,path,name,type)=>{
    if(type==='INSTANCE_SWAP')return;
    let keys=Object.keys(defs).filter(k=>(k===prop(name)||k.split('#')[0]===prop(name)) && defs[k].type===type);
    // A single implicit label may be named differently in the selected library.
    // Keep explicit annotations and configured aliases strict.
    if(!keys.length && type==='TEXT' && !child.textProp && !group.properties[name] && path.length===1 && child.editable)
      keys=Object.keys(defs).filter(k=>defs[k].type==='TEXT');
    if(keys.length!==1)throw Error('Check '+name);
    const key=keys[0];
    if(type==='BOOLEAN'){values[key]=true;return;}
    values[key]=child.text;
    if(path.length===1 && child.editable)label={key,text:child.text};
  });
  return {main,values,info:{id:main.id,label}};
}
function libraryInstance(match,n) {
  const instance=match.main.createInstance();
  const values=match.values;
  try {
    if(Object.keys(values).length)instance.setProperties(values);
    instance.resize(n.box.w,n.box.h);
    return instance;
  } catch(e){instance.remove();throw e;}
}
function variantNames(entries) {
  const clean=v=>String(v).replace(/[,=\n\r]/g,' ').trim() || 'Default';
  const axes=[...new Set(entries.flatMap(e=>Object.keys(e.layer.axes || {})))];
  if(!axes.length)return null;
  const contexts=entries.some(e=>e.catalog) && entries.some(e=>!e.catalog);
  const names=entries.map(e=>{
    const props=axes.map(k=>clean(k)+'='+clean((e.layer.axes || {})[k] == null?'Default':e.layer.axes[k]));
    if(contexts)props.push('Context='+(e.catalog?'Gallery':'Screen'));
    return props.join(', ');
  });
  if(new Set(names).size===names.length)return names;
  const counts=new Map();
  return names.map(name=>{
    const i=(counts.get(name)||0)+1;
    counts.set(name,i);
    return name+', Appearance='+i;
  });
}

// CSS flow is eligible only when one Figma stack reproduces the measured boxes.
// Resolve text line boxes using their rendered line height, not glyph bounds.
const near=(a,b)=>Math.abs(a-b)<=1.25;
const asAlign=value=>({center:'CENTER',end:'MAX','flex-end':'MAX','space-between':'SPACE_BETWEEN'})[value] || 'MIN';
function stackFor(n) {
  const layout=n.geometry && n.geometry.layout;
  if(!layout || !n.children.length)return null;
  const row=layout.mode==='HORIZONTAL', p=layout.padding;
  const start=row?p[3]:p[0],crossStart=row?p[0]:p[3];
  const space=(row?n.box.w:n.box.h)-start-(row?p[1]:p[2]);
  const cross=(row?n.box.h:n.box.w)-crossStart-(row?p[2]:p[1]);
  const flow=[];
  n.children.forEach((c,i)=>{
    const g=c.geometry || {};
    if(g.floating)return;
    const b=c.box, h=c.text!=null?Math.max(c.line,b.h):b.h, y=b.y+(b.h-h)/2;
    flow.push({i,pos:row?b.x:y,size:row?b.w:h,side:row?y:b.x,breadth:row?h:b.w,
      grow:g.grow>0,stretch:c.text==null && near(row?h:b.w,cross) && near(row?y:b.x,crossStart)});
  });
  if(!flow.length || space<0 || cross<0)return null;
  const primary=asAlign(layout.justify), counter=asAlign(layout.align);
  const total=flow.reduce((sum,c)=>sum+c.size,0);
  const gap=primary==='SPACE_BETWEEN' && flow.length>1 ? (space-total)/(flow.length-1):layout.gap;
  const spare=space-total-gap*(flow.length-1);
  if(gap<0 || (spare < -1.25 && flow.some(c=>c.grow)))return null;
  const offset=(align,slack)=>align==='CENTER'?slack/2:align==='MAX'?slack:0;
  let cursor=start+offset(primary,spare);
  for(const c of flow) {
    if(!near(cursor,c.pos) || !near(c.side,crossStart+offset(counter,cross-c.breadth)))return null;
    cursor+=c.size+gap;
  }
  if(layout.grid && near(spare,0) && flow.every(c=>near(c.size,flow[0].size)))flow.forEach(c=>c.grow=true);
  const growing=flow.filter(c=>c.grow);
  if(growing.length && (!near(spare,0) || growing.some(c=>!near(c.size,growing[0].size))))return null;
  return {mode:layout.mode,primary,counter,flow,padding:p,gap:layout.gap};
}
function pinChild(node,n,parent) {
  if(!n.geometry || !parent || parent.type==='PAGE')return;
  const g=n.geometry,b=n.box;
  const axis=(pos,size,span,anchor,stretch)=>{
    if(anchor && anchor!=='MIN')return anchor;
    if(stretch || near(size,span))return 'STRETCH';
    if(near(pos*2+size,span))return 'CENTER';
    if(near(pos+size,span) && pos>0)return 'MAX';
    return 'MIN';
  };
  node.constraints={horizontal:axis(b.x,b.w,parent.width,g.anchorX,g.fluidX || (g.block && !g.floating && near(2*b.x+b.w,parent.width))),
    vertical:axis(b.y,b.h,parent.height,g.anchorY,g.fluidY)};
}
const padFields=['paddingTop','paddingRight','paddingBottom','paddingLeft'];
function setStack(node,n,stack,binding) {
  const children=node.children;
  const original=children.map(c=>({x:c.x,y:c.y,width:c.width,height:c.height,constraints:c.constraints}));
  const size=(item,w,h)=>item.resizeWithoutConstraints?item.resizeWithoutConstraints(w,h):item.resize(w,h);
  const clear=[];
  try {
    node.layoutMode=stack.mode;
    node.primaryAxisSizingMode='FIXED';
    node.counterAxisSizingMode='FIXED';
    node.primaryAxisAlignItems=stack.primary;
    node.counterAxisAlignItems=stack.counter;
    node.itemSpacing=stack.gap;
    padFields.forEach((k,i)=>{node[k]=stack.padding[i];});
    size(node,n.box.w,n.box.h);
    for(let i=0;i<children.length;i++) {
      const c=children[i],src=n.children[i];
      if(src.geometry && src.geometry.floating) {
        c.layoutPositioning='ABSOLUTE';
        c.x=src.box.x;c.y=src.box.y;
        pinChild(c,src,node);
      }
    }
    for(const spec of stack.flow) {
      const c=children[spec.i];
      c.layoutGrow=spec.grow?1:0;
      c.layoutAlign=spec.stretch?'STRETCH':'INHERIT';
    }
    for(const field of padFields.concat('itemSpacing')) {
      const css=cssField(field);
      const variable=binding(n,css,'FLOAT');
      if(!variable || (field==='itemSpacing' && stack.primary==='SPACE_BETWEEN'))continue;
      const raw=Object.values(variable.valuesByMode)[0];
      if(typeof raw!=='number' || Math.abs(raw-node[field])>.01)continue;
      try {node.setBoundVariable(field,variable);clear.push(field);}catch(_){}
    }
    // Figma may remeasure text or a mapped instance. Revert only this stack
    // when the resulting geometry drifts, preserving the children's own layouts.
    if(children.some((c,i)=> {
      const b=original[i];
      return !near(c.x,b.x) || !near(c.y,b.y) || !near(c.width,b.width) || !near(c.height,b.height);
    }))throw Error('Reflow');
    return true;
  } catch(_) {
    for(const field of clear)node.setBoundVariable(field,null);
    node.layoutMode='NONE';
    size(node,n.box.w,n.box.h);
    children.forEach((c,i)=>{
      const b=original[i];
      if(c.type!=='TEXT' && (b.width!==c.width || b.height!==c.height))size(c,b.width,b.height);
      c.x=b.x;c.y=b.y;
      if(b.constraints)c.constraints=b.constraints;
    });
    return false;
  }
}
function effectsFor(value) {
  const effects=[];
  for(const part of value.split(/,\s*(?![^()]*\))/)) {
    const match=part.match(/rgba?\([^)]+\)/);
    if(!match)continue;
    const rgba=color(match[0]),nums=part.replace(match[0],'').match(/-?[\d.]+px/g);
    if(!rgba || !nums || nums.length<2)continue;
    const [x,y,radius,spread]=nums.map(parseFloat);
    effects.push({type:part.includes('inset')?'INNER_SHADOW':'DROP_SHADOW',color:rgba,
      offset:{x,y},radius:radius || 0,spread:spread || 0,visible:true,blendMode:'NORMAL'});
  }
  return effects;
}
// Convert cardinal CSS gradients with explicit percentage or evenly spaced stops.
function gradientFor(value) {
  const parts=value.slice(16,-1).split(/,\s*(?![^()]*\))/);
  const directions={'to right':90,'to left':270,'to top':0,'to bottom':180};
  let angle=180;
  if(parts[0] in directions)angle=directions[parts.shift()];
  else if(/^-?[\d.]+deg$/.test(parts[0]))angle=(parseFloat(parts.shift())%360+360)%360;
  const transforms={90:[[1,0,0],[0,1,0]],270:[[-1,0,1],[0,-1,1]],180:[[0,1,0],[-1,0,1]],0:[[0,-1,1],[1,0,0]]};
  if(!transforms[angle] || parts.length<2)return null;
  const stops=[];
  for(const part of parts) {
    const match=part.match(/^(rgba?\([^)]+\))(?:\s+([\d.]+)%)?$/);
    if(!match)return null;
    const position=match[2]==null?stops.length/(parts.length-1):Number(match[2])/100;
    if(position>1 || (stops.length && position<stops[stops.length-1].position))return null;
    stops.push({position,color:color(match[1])});
  }
  return {type:'GRADIENT_LINEAR',gradientTransform:transforms[angle],gradientStops:stops};
}
const fontKey=n=>[n.family,n.bold,n.italic].join('|');
async function loadFaces(data,warnings) {
  const requested=new Map(),available=new Map(),faces=new Map(),loaded=new Map();
  function visit(n) {
    if(n.text!=null)requested.set(fontKey(n),n);
    for(const child of n.children || [])visit(child);
  }
  data.screens.forEach(s=>visit(s.tree));
  (data.gallery || []).forEach(visit);
  if(figma.listAvailableFontsAsync) {
    try {
      for(const font of await figma.listAvailableFontsAsync()) {
        const face=font.fontName, family=face.family.toLowerCase();
        if(!available.has(family))available.set(family,[]);
        available.get(family).push(face);
      }
    } catch(_) {warnings.add('Font list unavailable. Using Inter.');}
  }
  function load(face) {
    const key=face.family+' / '+face.style;
    if(!loaded.has(key))loaded.set(key,figma.loadFontAsync(face));
    return loaded.get(key);
  }
  for(const [key,n] of requested) {
    const weight=Math.min(9,Math.max(1,Math.round(n.bold/100)||4));
    const style=['','thin','extralight','light','regular','medium','semibold','bold','extrabold','black'][weight];
    const fallback={family:'Inter',style:weight>=7?'Bold':weight>=6?'Semi Bold':'Regular'};
    let match;
    for(const family of (n.family || 'Inter').split(',')) {
      const name=family.trim().replace(/["']/g,'').toLowerCase();
      const choices=available.get(name) || [];
      match=choices.find(face=>{
        const lower=face.style.toLowerCase().replace(/[ -]/g,'');
        return /italic|oblique/.test(lower)===!!n.italic && (lower.replace(/italic|oblique/,'') || 'regular')===style;
      });
      if(match)break;
    }
    if(match) {
      try {await load(match);faces.set(key,match);continue;}
      catch(_) {warnings.add('Font unavailable · '+match.family);}
    }
    await load(fallback);
    faces.set(key,fallback);
  }
  return faces;
}

async function build(data,plan,insert) {
  const title = data.project.name + ' · ' + new Date().toISOString().slice(0,19).replace('T',' ');
  const page = figma.currentPage, warnings = new Set(data.warnings);
  const groups=familiesFor(data);
  await resolveLibraries(data,groups,warnings);
  const faces=await loadFaces(data,warnings);
  let stacks=0, fallback=0;
  if (figma.currentPage.id !== page.id) throw Error('Page changed. Send the screens again.');
  const vars = plan && (insert || plan.vars.size) ? plan.vars : makeVariables(data,title,warnings);
  const stamp = insert ? read(insert.frame).stamp : Date.now();
  const collection = vars.size ? vars.values().next().value.variableCollectionId : null;
  const frames = new Map(), masters = new Map(), links = [];
  const offset = Math.max(0,...page.children.map(n => n.x + n.width + 200));
  const minX = Math.min(0,...data.screens.map(s => s.x || 0));
  let masterY = 0, nextX = offset;
  function binding(n,prop,type) {
    const v = vars.get(data.bindings[(n.tokens || {})[prop]]);
    return v && v.resolvedType === type ? v : null;
  }
  function paint(value,v) {
    const c = color(value);
    if (!c || !c.a) return [];
    const fill = {type:'SOLID',color:{r:c.r,g:c.g,b:c.b},opacity:c.a};
    return [v ? figma.variables.setBoundVariableForPaint(fill,'color',v) : fill];
  }
  function place(node,parent,b) {
    parent.appendChild(node);
    node.x = b.x; node.y = b.y;
  }
  function meta(n) {
    return { opacity:round(n.opacity), position:[round(n.box.x),round(n.box.y)],size:[round(n.box.w),round(n.box.h)],
      selector:n.selector, target:n.target, radius:n.radius, fill:n.fill, component:n.component };
  }
  // Resolve targets on the actual instance tree. A master can occur in
  // multiple screens with different destinations for the same tap target.
  function collectLinks(node, n, screen, overrides) {
    // A shared master inherits selectors from its first use. Keep the
    // actual screen's selectors on its frame, without editing the master.
    if (n.selector) {
      const stored = read(node);
      if (stored && (stored.selector !== n.selector || stored.target !== n.target))
        overrides[node.id] = {selector:n.selector, target:n.target || null};
    }
    if (n.target) {
      const dest = screen.links.find(l => l.target === n.target);
      overrides[node.id]=Object.assign({},overrides[node.id],{destination:dest && (data.screens.some(s=>s.id===dest.to) || (plan && plan.frames.has(dest.to)))?dest.to:null});
      if (dest) links.push([node,dest.to]);
    }
    if (external.has(n))return;
    if (n.text!=null && n.editable) {
      const stored=read(node);
      if(stored && stored.text!==n.text)overrides[node.id]={text:n.text};
    }
    if (n.children && node.children) {
      const children = node.children;
      n.children.forEach((child,i) => { if (children[i]) collectLinks(children[i],child,screen,overrides); });
    }
  }
  let sets=0, reused=0;
  const localEntries=new Map(), external=new Map();
  // Only reuse masters linked to this page's active screen versions. An
  // explicit new version always starts an independent component collection.
  const previous=new Map();
  if(plan) {
    const stamps=new Set([...plan.frames.values()].map(f=>read(f).stamp));
    for(const top of page.children) {
      const candidates=top.type==='COMPONENT_SET'?top.children:[top];
      for(const node of candidates) {
        if(node.type!=='COMPONENT')continue;
        const raw=node.getPluginData('fsMaster');
        if(!raw)continue;
        const m=JSON.parse(raw);
        if(m.project===data.project.id && m.owner===node.id && stamps.has(m.stamp) && m.collection===collection)
          previous.set(m.signature,{master:node,textKeys:new Map(m.keys),swaps:m.swaps || {}});
      }
    }
  }
  function prepare(g) {
    if(g.ready)return;
    if(g.building)return;
    g.building=true;
    const entries=new Map();
    for(const layer of g.items.concat(g.catalog)) {
      if(g.source) {
        if(g.catalog.includes(layer))continue;
        try {
          external.set(layer,matchLibrary(g,layer));
          continue;
        } catch(err) {warnings.add('Local fallback · '+g.name+' · '+err.message);}
      }
      const b=layer.box, children=layer.children || [];
      const direct=data.responsive!==false && children.length===1 && children[0].editable && children[0].text &&
        Math.abs(children[0].box.x*2+children[0].box.w-b.w)<3 && !!figma.combineAsVariants;
      const shape=direct?Object.assign({},children[0],{name:null,text:null,box:null}):children;
      const signature=JSON.stringify([layer.component,layer.axes,b.w,b.h,layer.radius,layer.fill,layer.opacity,
        layer.tokens,layer.weight,layer.stroke,layer.svg,layer.png,layer.geometry,shape],(k,v)=>
          ['selector','path','route','rect','label','target'].includes(k)?undefined:v);
      if(previous.has(signature)) {
        localEntries.set(layer,previous.get(signature));
        continue;
      }
      if(!entries.has(signature))entries.set(signature,{layer,signature,catalog:g.catalog.includes(layer),textKeys:new Map(),swaps:{}});
      localEntries.set(layer,entries.get(signature));
    }
    const list=[...entries.values()];
    const names=list.length>1 && figma.combineAsVariants && variantNames(list);
    // Nested components finish first. Reposition the complete family together.
    for(const entry of list)entry.master=draw(entry.layer,page,null,true);
    const start=masterY;
    list.forEach((e,i)=>{
      e.master.name=names?names[i]:g.name;
      e.master.x=offset+24;
      e.master.y=masterY+24;
      masterY+=e.master.height+44;
      masters.set(e.master.id,e.master);
    });
    if(names) {
      try {
        const set=figma.combineAsVariants(list.map(e=>e.master),page);
        set.name=g.name;
        tag(set,{project:data.project.id,component:g.name,stamp});
        set.resize(Math.max(...list.map(e=>e.master.width))+48,masterY-start+4);
        set.x=offset;set.y=start;
        let y=24;
        for(const entry of list){entry.master.x=24;entry.master.y=y;y+=entry.master.height+44;}
        sets++;
        exposeProperties(set,list,warnings);
      } catch(err){warnings.add('Check variants for '+g.name+' · '+err.message);}
    } else for(const entry of list)exposeProperties(entry.master,[entry],warnings);
    for(const e of list) {
      const record=JSON.stringify({project:data.project.id,owner:e.master.id,stamp,collection,signature:e.signature,keys:[...e.textKeys],swaps:e.swaps});
      if(record.length<22000)e.master.setPluginData('fsMaster',record);
    }
    if(list.length)masterY+=60;
    g.ready=true;
    g.building=false;
  }
  function draw(n,parent,screen,master) {
    const b = n.box;
    let node, library, mainId, main, flow;
    if(n.component && !master && groups.get(n.component).building) {
      warnings.add('Nested '+n.component+' rendered as a frame to avoid a component cycle.');
      const nested=draw(Object.assign({},n,{component:null}),parent,screen,false);
      tag(nested,meta(n));
      return nested;
    }
    if (n.component && !master) {
      prepare(groups.get(n.component));
      if(external.has(n)){
        const result=external.get(n);
        try {
          node=libraryInstance(result,n);
          library=result.info;
          main=result.main;
          mainId=library.id;
          reused++;
        } catch(err) {
          external.delete(n);
          warnings.add('Local fallback · '+n.component+' · '+err.message);
          const master=draw(n,page,screen,true);
          master.x=offset;master.y=masterY;
          masterY+=master.height+60;
          masters.set(master.id,master);
          localEntries.set(n,{master,textKeys:new Map(),swaps:{}});
        }
      }
      if(!node) {
        const entry=localEntries.get(n);
        if(!masters.has(entry.master.id))reused++;
        main=entry.master;
        mainId=entry.master.id;
        node=entry.master.createInstance();
        const values=Object.assign({},entry.swaps);
        propertyLayers(n,(child,path,name,type)=>{
          if(type==='TEXT' && entry.textKeys.has(name))values[entry.textKeys.get(name)]=child.text;
        });
        if(Object.keys(values).length) {
          try {node.setProperties(values);}
          catch(_){warnings.add('Check text properties on '+n.component);}
        }
      }
    } else if (n.text != null) {
      node = figma.createText();
      node.fontName = faces.get(fontKey(n));
      node.fontSize = Math.max(1,n.size);
      node.lineHeight = { unit:'PIXELS', value:Math.max(1,n.line) };
      node.characters = n.text;
      node.letterSpacing={unit:'PIXELS',value:n.spacing || 0};
      if(n.align)node.textAlignHorizontal=({center:'CENTER',right:'RIGHT',end:'RIGHT',justify:'JUSTIFIED'})[n.align] || 'LEFT';
      if(n.transform)node.textCase=({uppercase:'UPPER',lowercase:'LOWER',capitalize:'TITLE'})[n.transform] || 'ORIGINAL';
      if(n.decoration && n.decoration!=='none')node.textDecoration=n.decoration.includes('underline')?'UNDERLINE':'STRIKETHROUGH';
      node.fills = paint(n.fill,binding(n,'color','COLOR'));
      const fontSize = binding(n,'font-size','FLOAT');
      if (fontSize) node.setBoundVariable('fontSize',fontSize);
      if (b.h > n.line * 1.4) {
        node.resize(Math.max(1,b.w),b.h);
        node.textAutoResize = 'HEIGHT';
      }
      if (n.editable) tag(node,{ text:n.text, fill:n.fill, typography:fontMetrics(n) });
      place(node,parent,{ x:n.inlineEnd?b.x+b.w-node.width:b.x, y:b.y+(b.h-node.height)/2 });
      node.name = n.name;
      return node;
    } else {
      if (n.svg) {
        try { node = figma.createNodeFromSvg(n.svg); }
        catch (_) { warnings.add('An SVG could not be rendered.'); }
      }
      if (!node) node = master ? figma.createComponent() : figma.createFrame();
      node.resize(Math.max(.01,b.w), Math.max(.01,b.h));
      node.clipsContent = n.clip;
      node.opacity = n.opacity;
      node.fills = paint(n.fill,binding(n,'background-color','COLOR'));
      if (n.png) node.fills = [{ type:'IMAGE', imageHash:figma.createImage(figma.base64Decode(n.png)).hash, scaleMode:'FILL' }];
      const geo=n.geometry || {};
      if(geo.gradient) {
        const gradient=gradientFor(geo.gradient);
        if(gradient)node.fills=node.fills.concat(gradient);
        else warnings.add('Some gradients need review.');
      }
      if(geo.shadow)node.effects=effectsFor(geo.shadow);
      if(geo.scrollX || geo.scrollY) {
        try {node.overflowDirection=geo.scrollX && geo.scrollY?'BOTH':geo.scrollX?'HORIZONTAL':'VERTICAL';}
        catch(_){warnings.add('Check scrolling on '+n.name);}
      }
      if(n.weight || geo.widths) {
        node.strokes=paint(geo.stroke || n.stroke,binding(n,'border-color','COLOR'));
        node.strokeAlign='INSIDE';
        if(geo.widths && geo.widths.some(v=>v!==geo.widths[0])) {
          ['strokeTopWeight','strokeRightWeight','strokeBottomWeight','strokeLeftWeight'].forEach((k,i)=>{node[k]=geo.widths[i];});
        } else node.strokeWeight=n.weight;
      }
      const mixed=geo.corners && geo.corners.some(v=>v!==geo.corners[0]);
      if(mixed)['topLeftRadius','topRightRadius','bottomRightRadius','bottomLeftRadius'].forEach((k,i)=>{node[k]=geo.corners[i];});
      else node.cornerRadius = n.radius;
      const radius = !mixed && binding(n,'border-radius','FLOAT');
      if (radius) for (const prop of ['topLeftRadius','topRightRadius','bottomLeftRadius','bottomRightRadius']) node.setBoundVariable(prop,radius);
      for (const child of n.children) draw(child,node,screen,false);
      const stack=data.responsive!==false && stackFor(n);
      if(stack && setStack(node,n,stack,binding)) {
        stacks++;
        flow={mode:stack.mode,borders:geo.widths || [0,0,0,0],distributed:stack.primary==='SPACE_BETWEEN'};
        for(const k of padFields.concat('itemSpacing'))flow[k]=round(node[k]);
      }
      else if(geo.layout && data.responsive!==false)fallback++;
      else if (data.responsive!==false && master && n.children.length === 1 && n.children[0].text && Math.abs(n.children[0].box.x*2+n.children[0].box.w-b.w)<3) {
        node.layoutMode = 'HORIZONTAL';
        node.primaryAxisSizingMode = node.counterAxisSizingMode = 'FIXED';
        node.primaryAxisAlignItems = node.counterAxisAlignItems = 'CENTER';
        node.resize(b.w,b.h);
      }
    }
    node.name = n.name;
    const info=Object.assign(meta(n),{axes:n.axes,library,mainId,flow});
    // Only direct screen frames own their children. Instance internals belong to the master.
    if(screen && node.type==='FRAME' && !n.svg && !n.png && node.children.length<=1000)
      info.childIds=node.children.map(child=>child.id);
    if(main && n.axes && main.parent && main.parent.type==='COMPONENT_SET') {
      info.setId=main.parent.id;
      info.variant=n.variant;
      info.native=variantValues(node);
      info.axisKeys=library?groups.get(n.component).properties:{};
    }
    tag(node,info);
    place(node,parent,b);
    if(data.responsive!==false)pinChild(node,n,parent);
    return node;
  }
  for(const group of groups.values())prepare(group);
  const gutter = Math.max(0,...data.screens.map(s=>s.width),...[...masters.values()].map(m=>m.width)) + 180;
  nextX += gutter;
  for (const s of data.screens) {
    if(insert) {
      const child=draw(s.tree,insert.stage,s,false);
      collectLinks(child,s.tree,s,insert.overrides);
      continue;
    }
    const frame = figma.createFrame();
    frame.name = data.project.name + ' / ' + s.title;
    frame.resize(s.width,s.height);
    frame.x = s.x == null ? nextX : offset + gutter + s.x - minX;
    frame.y = s.y || 0;
    nextX = Math.max(nextX,frame.x + s.width + 100);
    frame.fills = paint(s.background);
    tag(frame,{project:data.project.id,screen:s.id,version:title,collection,stamp,owner:frame.id,
      frameSync:{name:frame.name,size:[round(frame.width),round(frame.height)],position:[round(frame.x),round(frame.y)],
        origin:s.x==null?null:[round(frame.x-s.x),round(frame.y-(s.y||0))]}});
    frames.set(s.id,frame);
    const overrides = {};
    collectLinks(draw(s.tree,frame,s,false),s.tree,s,overrides);
    if (Object.keys(overrides).length) writeOverrides(frame,overrides);
  }
  const destinations = new Map([...(plan ? plan.frames : []),...frames]);
  for (const [node,id] of links) if (destinations.has(id)) {
    try {
      await node.setReactionsAsync(navigate(destinations.get(id).id));
    } catch (_) { warnings.add('Some prototype links were skipped.'); }
  }
  if(insert)return [...warnings];
  figma.viewport.scrollAndZoomIntoView([...frames.values()]);
  return frames.size+(frames.size===1?' screen · ':' screens · ')+masters.size+' components · '+sets+' sets · '+reused+' reused · '+vars.size+' variables'+(data.responsive!==false?' · '+stacks+' Auto Layout · '+fallback+' measured':'')+'. '+[...warnings].join(' ');
}

// Stable identity is scoped to a project and page. Once a frame is linked,
// moving another copy above it in the Layers panel cannot retarget a sync.
function linkedFrames(project) {
  const frames = new Map();
  for (const node of figma.currentPage.children) {
    const m = read(node);
    if (!m || m.project !== project || !m.screen || (m.owner && m.owner !== node.id)) continue;
    const prior = frames.get(m.screen);
    if (!prior || (read(prior).stamp || 0) <= (m.stamp || 0)) frames.set(m.screen,node);
  }
  return frames;
}
async function linkedVariables(project,frames) {
  if (!frames.size) return new Map();
  const ids = new Set([...frames.values()].map(f => read(f).collection).filter(Boolean));
  const vars = new Map();
  for (const v of await figma.variables.getLocalVariablesAsync()) {
    const m = read(v);
    if (m && m.project === project && m.token && (!ids.size || ids.has(v.variableCollectionId))) vars.set(m.token,v);
  }
  return vars;
}
const same = (a,b) => JSON.stringify(a) === JSON.stringify(b);
function direction(base,source,current) {
  if (same(source,current)) return same(source,base) ? 'same' : 'matched';
  if (same(current,base)) return 'push';
  if (same(source,base)) return 'pull';
  return 'conflict';
}
function solid(node) {
  const fills = node.fills;
  if (Array.isArray(fills) && !fills.length) return '#00000000';
  if (!Array.isArray(fills) || fills.length !== 1 || fills[0].type !== 'SOLID') return null;
  const f = fills[0];
  return hex(Object.assign({a:f.opacity},f.color));
}
function rawPaint(value) {
  const c = color(value);
  return c && c.a ? hex(c) : '#00000000';
}
function paintHex(value) {
  const component = i => parseInt(value.slice(i,i+2),16)/255;
  const opacity = value.length === 9 ? component(7) : 1;
  return opacity ? [{type:'SOLID',color:{r:component(1),g:component(3),b:component(5)},opacity}] : [];
}
function readOverrides(frame) {
  const size = Number(frame.getPluginData('fsParts') || 0);
  let text = '';
  for (let i=0;i<size;i++) text += frame.getPluginData('fsPart'+i);
  return JSON.parse(text || '{}');
}
function writeOverrides(frame,changes) {
  const text = JSON.stringify(changes), step = 20000;
  let i = 0;
  for (let pos=0;pos<text.length;pos+=step) frame.setPluginData('fsPart'+i++,text.slice(pos,pos+step));
  frame.setPluginData('fsParts',String(i));
}
function sourceIndex(root) {
  const map = new Map();
  function index(key,n) {
    if (key) map.set(key,map.has(key) ? null : n);
  }
  function visit(n) {
    index(n.selector,n);
    if (n.target) index('@'+n.target,n);
    for (const child of n.children || []) visit(child);
  }
  visit(root);
  return ref => {
    const n = (ref.target && map.get('@'+ref.target)) || map.get(ref.selector);
    return n && (n.target || null) === (ref.target || null) && n.component === ref.component ? n : null;
  };
}
// Use the same CSS values for incremental sync and Import > Changes.
// Figma padding includes the inside border. CSS padding excludes it.
const cssField=field=>field==='itemSpacing'?'gap':field.replace(/[A-Z]/g,c=>'-'+c.toLowerCase());
function fontMetrics(layer) {
  return {fontSize:Math.max(1,layer.size),lineHeight:Math.max(1,layer.line),letterSpacing:layer.spacing || 0};
}
function styleChanges(node,n,insideInstance,layer,visit) {
  const bound=node.boundVariables || {};
  function metric(field,base,next,current,offset,write,allow=true) {
    if(bound[field] || !Number.isFinite(base) || !Number.isFinite(current))return;
    const format=v=>String(round(v-offset))+(field==='opacity'?'':'px');
    const valid=field==='letterSpacing' || (field==='opacity' || field==='fontSize' || field==='lineHeight' ? current>0 : current>=offset);
    if(!layer) {
      if(allow && valid && format(base)!==format(current))visit(cssField(field),format(base),format(current));
    } else if(Number.isFinite(next)) {
      visit(cssField(field),format(base),format(next),format(current),write,allow && valid,field,round(next));
    }
  }
  if(n.typography && node.type==='TEXT' && node.fontName!==figma.mixed) {
    const source=layer && fontMetrics(layer);
    for(const field of ['fontSize','lineHeight','letterSpacing']) {
      const value=node[field], current=field==='fontSize'?value:value && value.unit==='PIXELS'?value.value:null;
      const next=source && source[field];
      metric(field,n.typography[field],next,current,0,async()=>{
        await figma.loadFontAsync(node.fontName);
        node[field]=field==='fontSize'?next:{unit:'PIXELS',value:next};
      });
    }
  }
  if(n.selector && n.opacity!=null)metric('opacity',n.opacity,layer && layer.opacity,node.opacity,0,()=>{node.opacity=layer.opacity;});
  if(!n.flow || insideInstance || node.layoutMode!==n.flow.mode)return;
  const stack=layer && stackFor(layer);
  if(layer && (!stack || stack.mode!==n.flow.mode))return;
  for(const field of padFields.concat('itemSpacing')) {
    const gap=field==='itemSpacing',index=padFields.indexOf(field);
    if(gap && (n.flow.distributed || node.primaryAxisAlignItems==='SPACE_BETWEEN' || (stack && stack.primary==='SPACE_BETWEEN')))continue;
    const next=stack && (gap?stack.gap:stack.padding[index]);
    const edge=gap?0:(n.flow.borders || [])[index] || 0;
    const widths=layer && layer.geometry.widths;
    if(!gap && layer && edge!==((widths || [])[index] || 0))continue;
    metric(field,n.flow[field],next,node[field],edge,()=>{node[field]=next;},gap || !!n.flow.borders);
  }
}
function variantValues(node) {
  const props=node.componentProperties || {}, result={};
  for(const key of Object.keys(props).sort())if(props[key].type==='VARIANT')result[key]=props[key].value;
  return result;
}
// Only authored axes have a reversible app representation. Presentation
// axes added by the exporter (Context, Appearance) must stay unchanged.
function reverseVariant(n,current) {
  if(!n.variant || !same(Object.keys(n.native),Object.keys(current)))return null;
  const seen=new Set(), result=[];
  for(const pair of n.variant.split(',')) {
    const parts=pair.split('=').map(v=>v.trim());
    if(parts.length!==2 || !parts[0] || !parts[1])return null;
    const key=n.axisKeys[parts[0]] || parts[0], value=current[key];
    if(seen.has(key) || n.native[key]!==parts[1] || typeof value!=='string' ||
        !value.trim() || /[,=\r\n]/.test(value))return null;
    seen.add(key);
    result.push(parts[0]+'='+value);
  }
  if(Object.keys(current).some(k=>!seen.has(k) && current[k]!==n.native[k]))return null;
  return result.join(', ');
}
async function exactVariant(node,n,values,requireOriginal) {
  try {
    const main=await node.getMainComponentAsync(), set=main.parent;
    if(!set || set.id!==n.setId || (requireOriginal && main.id!==n.mainId))return null;
    const options=set.children.filter(c=>c.type==='COMPONENT' && c.variantProperties &&
      Object.keys(c.variantProperties).length===Object.keys(values).length &&
      Object.keys(values).every(k=>c.variantProperties[k]===values[k]));
    return options.length===1 ? options[0] : null;
  } catch(_){return null;}
}
async function variantPull(node,n,actual,screen,src) {
  const to=reverseVariant(n,actual);
  if(!to || !await exactVariant(node,n,actual,false))return null;
  return {screen,selector:src.selector,target:src.target,component:n.component,
    prop:'data-fs-variant',from:n.variant,to};
}
// Structural edits are one reviewed change per stack. Only siblings
// with stable, unique targets can be reconciled without rebuilding a screen.
async function changeLayers(plan,screen,frame,node,src,keys,byTarget,add,retire,save,overrides) {
  const original=node.children.slice(), ids=original.map(c=>c.id);
  const stage=figma.createFrame();
  stage.name='Flowstage · Archived from '+screen.title;
  stage.visible=false;
  let moving=false;
  const staged={};
  try {
    if(add.length) {
      const screens=add.map(tree=>Object.assign({},screen,{tree}));
      const warnings=await build(Object.assign({},plan.data,{screens,gallery:[],warnings:[]}),plan,{stage,frame,overrides:staged});
      for(const warning of warnings)plan.notes.add(warning);
      stage.children.forEach((c,i)=>byTarget.set(add[i].target,c));
    }
    if(node.removed || node.locked || figma.currentPage.id!==plan.page ||
       !same(ids,node.children.map(c=>c.id)) || original.some(c=>c.locked))throw Error('Layers changed. Refresh the preview.');
    moving=true;
    for(const c of retire)stage.appendChild(c);
    const stack=stackFor(src);
    keys.forEach((key,i)=>{
      const child=byTarget.get(key);
      if(!node.children[i] || node.children[i].id!==child.id)node.insertChild(i,child);
      if(!ids.includes(child.id)) {
        child.layoutGrow=stack.flow[i].grow?1:0;
        child.layoutAlign=stack.flow[i].stretch?'STRETCH':'INHERIT';
      }
    });
    Object.assign(overrides,staged);
    save(node.children.map(c=>c.id));
    if(!retire.length)stage.remove();
    else plan.notes.add(retire.length+' archived in a hidden frame');
  } catch(error) {
    if(moving && !node.removed && !same(ids,node.children.map(c=>c.id))) {
      for(const item of add) {
        const child=byTarget.get(item.target);
        if(child && !child.removed && child.parent===node)stage.appendChild(child);
      }
      original.forEach((child,i)=>{if(!child.removed && child.parent===stage)node.insertChild(i,child);});
      original.forEach((child,i)=>{if(!child.removed && node.children[i]!==child)node.insertChild(i,child);});
    }
    if(!stage.removed && !stage.children.some(c=>ids.includes(c.id)))stage.remove();
    throw error;
  }
}

function compareChildren(node,n,src,name,plan,save,context) {
  const children=node.children, current=children.map(c=>c.id);
  const added=current.filter(id=>!n.childIds.includes(id)).length;
  const removed=n.childIds.filter(id=>!current.includes(id)).length;
  if(added || removed) {
    plan.warn(name+' · Figma layers changed ('+added+' added, '+removed+' removed). Review a new version.');
    return;
  }
  const keys=src.children.map(c=>c.target);
  const byId=new Map(children.map(c=>[c.id,(read(c)||{}).target]));
  const byTarget=new Map(children.map(c=>[byId.get(c.id),c]));
  const add=src.children.filter(c=>!byTarget.has(c.target));
  const retire=children.filter(c=>!keys.includes(byId.get(c.id)));
  if((add.length || retire.length) && keys.length && children.length &&
     keys.every(Boolean) && [...byId.values()].every(Boolean) && keys.length===new Set(keys).size &&
     byTarget.size===children.length && same(current,n.childIds) && n.flow && !node.locked &&
     n.flow.mode===node.layoutMode && children.every(c=>!c.locked && c.layoutPositioning!=='ABSOLUTE') &&
     src.children.every(c=>!byTarget.has(c.target) || read(byTarget.get(c.target)).component===c.component)) {
    const stack=stackFor(src);
    const {screen,frame,overrides,targets,linked,moves}=context;
    if(stack && stack.mode===n.flow.mode && stack.flow.length===keys.length &&
       keys.every(k=>targets.get(k)===1 && linked.has(k)) &&
       [...byId.values()].every(k=>targets.get(k)===1)) {
      moves.push({node,src,stack,keys,byTarget,save,current});
      return;
    }
    if(stack && stack.mode===n.flow.mode && stack.flow.length===keys.length &&
       keys.every(k=>targets.get(k)===1) && add.every(c=>!linked.has(c.target)) &&
       retire.every(c=>!targets.has(byId.get(c.id)))) {
      const summary=[];
      if(add.length)summary.push('Add '+add.map(c=>c.target).join(', '));
      if(retire.length)summary.push('Archive '+retire.map(c=>byId.get(c.id)).join(', '));
      plan.add('push',name,'layers',children.length+' layers',summary.join(' · '),children.length+' layers',
        ()=>changeLayers(plan,screen,frame,node,src,keys,byTarget,add,retire,save,overrides),null,node.id);
      return {add,retire};
    }
  }
  const safe=keys.length>1 && keys.length===current.length && keys.every(k=>k && byTarget.has(k)) &&
    new Set(keys).size===keys.length && keys.every((k,i)=>(read(byTarget.get(k))||{}).component===src.children[i].component);
  const next=safe?keys.map(k=>byTarget.get(k).id):n.childIds;
  const kind=direction(n.childIds,next,current);
  if(kind==='same')return;
  const stack=safe && n.flow && stackFor(src);
  if(!stack || stack.mode!==node.layoutMode || stack.flow.length!==children.length ||
      children.some(c=>c.layoutPositioning==='ABSOLUTE' || c.locked)) {
    plan.warn(name+' · Layer order changed. Create a version to review it.');
    return;
  }
  const label=ids=>ids.map(id=>byId.get(id)).join(' → ');
  plan.add(kind,name,'layer order',label(n.childIds),label(next),label(current),async()=>{
    if(!same(node.children.map(c=>c.id),current))throw Error(name+' changed during review.');
    if(kind!=='matched') {
      // Move earlier only. This keeps insert indices stable as each sibling moves.
      for(let i=0;i<keys.length;i++) {
        const child=byTarget.get(keys[i]);
        if(node.children[i].id!==child.id)node.insertChild(i,child);
      }
    }
    save(next);
  },null,node.id);
}
// Move only complete sets of named siblings between compatible sibling stacks.
// An ambiguous target, missing child or concurrent edit leaves both stacks intact.
function compareMoves(screen,moves,plan) {
  if(!moves.length)return;
  const children=new Map(), wanted=[];
  for(const group of moves) {
    for(const [key,child] of group.byTarget) children.set(key,child);
    wanted.push(...group.keys);
  }
  const parent=moves[0].node.parent;
  if(moves.length<2 || children.size!==wanted.length || new Set(wanted).size!==wanted.length ||
    moves.some(g=>g.node.parent!==parent || g.src.children.some(c=>!children.has(c.target) ||
      (read(children.get(c.target))||{}).component!==c.component)))
    return plan.warn(screen.title+' · Review moved layers in a new version.');
  const original=moves.map(g=>g.node.children.map(child=>({child,grow:child.layoutGrow,align:child.layoutAlign})));
  const before=moves.map(g=>g.node.name+' / '+[...g.byTarget.keys()].join(', ')).join(' · ');
  const after=moves.map(g=>g.node.name+' / '+g.keys.join(', ')).join(' · ');
  function place(group,items) {
    items.forEach(({child,grow,align},i)=>{
      if(group.node.children[i]!==child)group.node.insertChild(i,child);
      child.layoutGrow=grow;
      child.layoutAlign=align;
    });
  }
  plan.add('push',screen.title,'move layers',before,after,before,()=>{
    if(moves.some(g=>g.node.removed || g.node.locked || !same(g.current,g.node.children.map(c=>c.id)) ||
      g.node.children.some(c=>c.locked)))throw Error('Layers changed during review.');
    try {
      for(const g of moves)place(g,g.keys.map((key,i)=>({
        child:children.get(key),grow:g.stack.flow[i].grow?1:0,align:g.stack.flow[i].stretch?'STRETCH':'INHERIT'
      })));
      for(const g of moves)g.save(g.node.children.map(c=>c.id));
    } catch(error) {
      moves.forEach((g,i)=>place(g,original[i]));
      throw error;
    }
  },null,moves[0].node.id);
}

function navigate(id) {
  return [{trigger:{type:'ON_CLICK'},actions:[{type:'NODE',destinationId:id,navigation:'NAVIGATE',transition:null,preserveScrollPosition:false}]}];
}

function compareScreen(frame,screen,plan) {
  const meta=read(frame), base=meta.frameSync;
  if(!base || frame.locked)return;
  function field(key,label,next,get,set) {
    const actual=get(), prior=base[key];
    if(same(prior,next))return;
    const kind=direction(prior,next,actual);
    const format=value=>Array.isArray(value)?value.join(key==='size'?' × ':', '):value;
    plan.add(kind,screen.title,label,format(prior),format(next),format(actual),()=>{
      if(frame.removed || frame.locked || !same(actual,get()))throw Error('Frame changed during review.');
      if(kind!=='matched')set(next);
      base[key]=next;
      tag(frame,meta);
    },null,frame.id);
  }
  field('name','screen name',plan.data.project.name+' / '+screen.title,()=>frame.name,value=>{frame.name=value;});
  field('size','screen size',[round(screen.width),round(screen.height)],()=>[round(frame.width),round(frame.height)],v=>frame.resize(v[0],v[1]));
  if(base.origin && screen.x!=null)field('position','screen position',
    [round(screen.x+base.origin[0]),round((screen.y||0)+base.origin[1])],
    ()=>[round(frame.x),round(frame.y)],v=>{frame.x=v[0];frame.y=v[1];});
}

function compareNavigation(node,n,src,screen,plan,save) {
  if(n.destination===undefined || node.locked || !node.setReactionsAsync)return;
  const links=screen.links.filter(l=>l.target===src.target);
  if(links.length>1)return plan.warn('Multiple destinations for '+src.target);
  const next=links.length?links[0].to:null;
  const dest=next && plan.frames.get(next);
  if(next && !dest)return plan.warn('Link '+src.target+' after creating its destination.');
  const reactions=node.reactions||[];
  let current=null;
  if(reactions.length) {
    const reaction=reactions[0], action=(reaction.actions||[])[0];
    if(reactions.length!==1 || !reaction.trigger || reaction.trigger.type!=='ON_CLICK' ||
      !action || reaction.actions.length!==1 || action.type!=='NODE' || action.navigation!=='NAVIGATE' ||
      action.transition || action.preserveScrollPosition) {
      if(n.destination!==next)plan.warn('Custom interaction kept on '+src.target);
      return;
    }
    const match=[...plan.frames].find(entry=>entry[1].id===action.destinationId);
    if(!match)return plan.warn('Unlinked prototype destination on '+src.target);
    current=match[0];
  }
  if(n.destination===next)return;
  const kind=direction(n.destination,next,current);
  const display=id=>id || 'No link';
  plan.add(kind,screen.title+' / '+src.target,'prototype link',display(n.destination),display(next),display(current),async()=>{
    if(node.removed || node.locked || !same(reactions,node.reactions||[]))throw Error('Interaction changed during review.');
    if(kind!=='matched')await node.setReactionsAsync(dest?navigate(dest.id):[]);
    save(next);
  },null,node.id);
}

async function compareFrame(frame,screen,plan) {
  compareScreen(frame,screen,plan);
  const lookup = sourceIndex(screen.tree), overrides = readOverrides(frame);
  const changed = plan.changed;
  let missing = 0, count = 0;
  const targets=new Map(), linked=new Set(), skipped=new Set(),moves=[];
  function indexTargets(n) {
    if(n.target)targets.set(n.target,(targets.get(n.target)||0)+1);
    for(const child of n.children || [])indexTargets(child);
  }
  indexTargets(screen.tree);
  function indexLinked(node) {
    const meta=Object.assign({},read(node),overrides[node.id]);
    if(meta.target)linked.add(meta.target);
    if(node.type!=='INSTANCE')for(const child of node.children || [])indexLinked(child);
  }
  indexLinked(frame);
  async function visit(node,parent,insideInstance) {
    const saved = read(node);
    const n = saved && Object.assign({},saved,overrides[node.id]);
    let ref = parent;
    if (n && n.selector) {
      count++;
      const source = lookup(n);
      ref = source && {source,meta:n};
      if (!ref) missing++;
    }
    if (n && ref) {
      const src = ref.source, text = n.text != null;
      const layer = text ? (src.children || []).find(c => c.editable) : src;
      const name = screen.title+' / '+src.name;
      if(src.target && targets.get(src.target)===1 && !insideInstance) {
        compareNavigation(node,n,src,screen,plan,destination=>{
          overrides[node.id]=Object.assign({},overrides[node.id],{destination});
          changed.set(frame,overrides);
        });
      }
      if(n.childIds && !insideInstance && node.type==='FRAME') {
        const diff=compareChildren(node,n,src,name,plan,childIds=>{
          overrides[node.id]=Object.assign({},overrides[node.id],{childIds});
          changed.set(frame,overrides);
        },{screen,frame,overrides,targets,linked,moves});
        if(diff) {
          for(const c of diff.retire)skipped.add(c.id);
          for(const c of diff.add)count+=total(c);
        }
      }
      const prop = (key,base,next,current,write,reverse,field,numeric) => {
        const kind = direction(base,next,current);
        if (kind === 'same') return;
        const update = async () => {
          if (kind !== 'matched') await write();
          const delta = overrides[node.id] || (overrides[node.id] = {});
          if (key === 'border-radius') delta.radius = layer.radius;
          else if (key === 'text' && n.library) delta.libraryText = next;
          else if (key === 'text') delta.text = next;
          else if (key === 'position' || key === 'size') delta[key] = next;
          else if (field==='opacity') delta.opacity=numeric;
          else if (field && text) delta.typography=Object.assign({},n.typography,delta.typography,{[field]:numeric});
          else if (field) delta.flow=Object.assign({},n.flow,delta.flow,{[field]:numeric});
          else delta.fill = layer.fill;
          changed.set(frame,overrides);
        };
        const pull = reverse ? {screen:screen.id,selector:src.selector,target:src.target,prop:key,from:base,to:current} : null;
        plan.add(kind,name,key,base,next,current,update,pull,node.id);
      };
      const actual=n.native && variantValues(node);
      if ((n.axes && !same(n.axes,src.axes || {})) || (actual && !same(actual,n.native))) {
        // A swap can replace every descendant. Review their changes on the next pass.
        count+=total(src)-1;
        const unavailable=()=>plan.warn(name+' · No exact variant match. Create a version to rebuild it.');
        if(!actual || !src.axes || !same(Object.keys(n.axes).sort(),Object.keys(src.axes).sort()))return unavailable();
        const next=Object.assign({},n.native), edits={};
        for(const axis of Object.keys(src.axes)) {
          const key=n.axisKeys[axis] || axis;
          if(typeof next[key]!=='string')return unavailable();
          next[key]=String(src.axes[axis]);
          if(actual[key]!==next[key])edits[key]=next[key];
        }
        const kind=direction(n.native,next,actual);
        const changedAxes=Object.keys(n.native).filter(k=>n.native[k]!==actual[k] || n.native[k]!==next[k]);
        const label=values=>changedAxes.map(k=>k+'='+values[k]).join(', ');
        const target=kind!=='pull' && await exactVariant(node,n,next,kind==='push');
        if(kind!=='pull' && !target)return unavailable();
        const pull=(kind==='pull' || kind==='conflict') && src.variant ?
          await variantPull(node,n,actual,screen.id,src) : null;
        if(pull && kind==='conflict')pull.resolveFrom=src.variant;
        plan.add(kind,name,'variant',label(n.native),label(next),label(actual),async()=>{
          if(kind!=='matched') {
            if(!same(variantValues(node),actual))throw Error(name+' changed during review.');
            node.setProperties(edits);
            if(!same(variantValues(node),next))throw Error(name+' · Check the applied variant.');
          }
          overrides[node.id]=Object.assign({},overrides[node.id],{axes:src.axes,native:next,mainId:target.id,variant:src.variant});
          changed.set(frame,overrides);
        },pull,node.id);
        return;
      }
      if (n.library) {
        // A mapped component owns its internal structure and style bindings.
        count+=total(src)-1;
        const label=n.library.label;
        if(label) {
          const child=(src.children || []).find(c=>c.editable);
          const actual=(node.componentProperties || {})[label.key];
          if(!child || !actual)plan.warn(name+' · Check the mapped text property.');
          else prop('text',n.libraryText==null?label.text:n.libraryText,child.text,actual.value,
            ()=>node.setProperties({[label.key]:child.text}),true);
        }
        return;
      }
      if(layer)styleChanges(node,n,insideInstance,layer,prop);
      if (layer && text && typeof node.characters === 'string') {
        prop('text',n.text,layer.text,node.characters,async()=>{
          if (node.fontName === figma.mixed) throw Error('Mixed fonts');
          await figma.loadFontAsync(node.fontName);
          const propKey=(node.componentPropertyReferences || {}).characters;
          if(propKey && insideInstance)insideInstance.setProperties({[propKey]:layer.text});
          else node.characters = layer.text;
        },true);
      }
      if (layer && !src.png && !src.svg && n.fill) {
        const fill = node.fills && node.fills[0], value = solid(node);
        if (value && !(fill && fill.boundVariables && fill.boundVariables.color)) {
          const next = rawPaint(layer.fill);
          prop(text?'color':'background-color',rawPaint(n.fill),next,value,()=>{ node.fills = paintHex(next); },true);
        }
      }
      if (!text && n.selector) {
        if (typeof node.cornerRadius === 'number' && !(node.boundVariables || {}).topLeftRadius) {
          const px = v=>round(v)+'px';
          prop('border-radius',px(n.radius),px(src.radius),px(node.cornerRadius),()=>{node.cornerRadius=src.radius;},true);
        }
        if(n.flow && !insideInstance && (node.layoutMode!==n.flow.mode || !stackFor(src) || src.geometry.layout.mode!==n.flow.mode))
          plan.warn(name+' · Layout changed. Create a version to rebuild it.');
        const parent=node.parent;
        const managed=parent && ['HORIZONTAL','VERTICAL'].includes(parent.layoutMode) && node.layoutPositioning!=='ABSOLUTE';
        if (n.position && !insideInstance && !src.svg && !managed) {
          const b = src.box;
          prop('position',n.position,[round(b.x),round(b.y)],[round(node.x),round(node.y)],()=>{
            node.x = b.x; node.y = b.y;
          },false);
        }
        if(n.position && !insideInstance && !src.svg && (!managed || (!node.layoutGrow && node.layoutAlign!=='STRETCH'))) {
          const b=src.box;
          prop('size',n.size,[round(b.w),round(b.h)],[round(node.width),round(node.height)],()=>{
            node.resize(Math.max(.01,b.w),Math.max(.01,b.h));
          },false);
        }
      }
    }
    for (const child of node.children || []) {
      if(n && n.childIds && !insideInstance && !n.childIds.includes(child.id))continue;
      if(!skipped.has(child.id))await visit(child,ref,node.type==='INSTANCE'?node:insideInstance);
    }
  }
  const total = node => (node.selector?1:0)+(node.children||[]).reduce((sum,c)=>sum+total(c),0);
  await visit(frame,null,false);
  compareMoves(screen,moves,plan);
  if (missing || count !== total(screen.tree)) plan.warn(screen.title+' has structural edits. Create a version to include them.');
}
function compareVariable(v,t,data,plan) {
  const meta = read(v), values = v.valuesByMode;
  for (const b of meta.base) {
    const current = values[b.id], name = b.mode || 'Rendered';
    const next = variableValue(t,name,data);
    if (current == null || next == null || current.type==='VARIABLE_ALIAS' || typeof next !== typeof current) {
      plan.warn('Check the binding for '+t.path); continue;
    }
    const format = val => typeof val === 'number' ? round(val) + (/px$/.test(b.from)?'px':'') : hex(val);
    const base = format(b.value), incoming = format(next), actual = format(current);
    const kind = direction(base,incoming,actual);
    if (kind === 'same') continue;
    plan.add(kind,t.path,name,base,incoming,actual,()=>{
      if (kind !== 'matched') v.setValueForMode(b.id,next);
      b.value = next;
      b.from = b.mode ? t.modes[b.mode] : t.value;
      tag(v,meta);
    },{token:t.path,mode:b.mode,from:b.from,to:actual});
  }
}
async function compare(data) {
  const page = figma.currentPage.id, project = data.project.id, frames = linkedFrames(project);
  const vars = await linkedVariables(project,frames);
  if (figma.currentPage.id !== page) throw Error('Page changed. Send the screens again.');
  const rows = [], actions = [], added = [], warnings = new Set(data.warnings || []);
  const plan = {data,page,notes:new Set(),families:familyInfo(data),frames,vars,rows,actions,added,changed:new Map(),warnings,
    warn: msg => warnings.add(msg),
    add(kind,name,prop,base,source,current,write,pull,nodeId) {
      if (kind === 'same') return;
      const i = actions.length;
      actions.push({kind,write,pull});
      if (kind !== 'matched') rows.push({i,kind,name,prop,base,source,current,nodeId,canPull:!!pull});
    }
  };
  for (const screen of data.screens) {
    const frame = frames.get(screen.id);
    if(frame && frame.getPluginData('fsArchived')==='1') {
      if(frame.locked)plan.warn('Unlock '+frame.name+' to restore it.');
      else plan.add('push',frame.name,'restore screen','Hidden','Visible','Hidden',()=>{
        frame.visible=true;
        frame.setPluginData('fsArchived','');
      },null,frame.id);
    } else if (frame) await compareFrame(frame,screen,plan);
    else added.push(screen);
  }
  if(data.complete && !data.automatic && data.screens.length) {
    const active=new Set(data.screens.map(s=>s.id));
    for(const [id,frame] of frames) {
      if(active.has(id) || frame.visible===false || frame.locked || !read(frame).frameSync)continue;
      if(data.screens.some(s=>s.links.some(l=>l.to===id))) {
        plan.warn('Remove links to '+frame.name+' before archiving.');
        continue;
      }
      plan.add('push',frame.name,'archive screen','Visible','Hide on page','Visible',()=>{
        if(frame.locked || frame.removed)throw Error('Frame unavailable.');
        frame.setPluginData('fsArchived','1');
        frame.visible=false;
      },null,frame.id);
    }
  }
  for (const token of data.tokens) {
    const v = vars.get(token.path);
    if (v) compareVariable(v,token,data,plan);
    else if (frames.size) plan.warn('New variables need a new version · '+token.path);
  }
  if(figma.currentPage.id!==page)throw Error('Page changed. Send the screens again.');
  return plan;
}

const summary = plan => ({
  page:figma.currentPage.id,linked:plan.frames.size,added:plan.added.map(s=>s.title),
  matched:plan.actions.filter(a=>a.kind==='matched').length,
  families:plan.families,rows:plan.rows,warnings:[...plan.warnings],
  ids:[...plan.frames.values(),...plan.vars.values()].map(n=>n.id)
});
const historyKey = project => 'history_'+project;
function historyFor(project) {
  return JSON.parse(figma.currentPage.getPluginData(historyKey(project)) || '[]');
}
function checkpoint(project,message) {
  const entries = [{at:Date.now(),message},...historyFor(project)].slice(0,10);
  figma.currentPage.setPluginData(historyKey(project),JSON.stringify(entries));
  figma.commitUndo();
  return entries;
}
async function applyPlan(data,plan,selection,includeNew) {
  let applied = 0;
  const errors = [];
  for (const [i,action] of plan.actions.entries()) {
    if (action.kind === 'matched' || (selection.includes(i) && ['push','conflict'].includes(action.kind))) {
      try { await action.write(); if (action.kind !== 'matched') applied++; }
      catch (err) { errors.push(err.message || 'Layer unavailable'); }
    }
  }
  for (const [frame,overrides] of plan.changed) writeOverrides(frame,overrides);
  let message = applied===1 ? '1 property updated' : applied+' properties updated';
  if (plan.actions.some(a=>a.kind==='matched')) message += ' · Matching values confirmed';
  if (includeNew && plan.added.length) {
    message = (applied ? message+' · ' : '')+await build(Object.assign({},data,{screens:plan.added}),plan);
  }
  if(plan.notes.size)message+=' · '+[...plan.notes].join(' · ');
  if (errors.length) message += ' · '+errors.length+' skipped · '+errors[0];
  return message;
}

async function scan(frame, screen, changes) {
  const overrides = readOverrides(frame);
  async function visit(node, ref, insideInstance) {
    const prior = read(node);
    const n = prior && Object.assign({},prior,overrides[node.id]);
    if (n && n.selector) ref = n;
    if (n && ref) {
      const add = (prop,from,to) => changes.push({screen,selector:ref.selector,target:ref.target,prop,from,to});
      if(n.native) {
        const actual=variantValues(node);
        if(!same(actual,n.native)) {
          const pull=await variantPull(node,n,actual,screen,ref);
          if(pull)changes.push(pull);
          return;
        }
      }
      if(n.library) {
        const label=n.library.label;
        const current=label && (node.componentProperties || {})[label.key];
        const before=n.libraryText==null && label ? label.text : n.libraryText;
        if(current && current.value!==before)add('text',before,current.value);
        return;
      }
      styleChanges(node,n,insideInstance,null,add);
      if (typeof node.cornerRadius === 'number' && n.radius != null && round(node.cornerRadius) !== round(n.radius) &&
          !(node.boundVariables || {}).topLeftRadius) add('border-radius',n.radius+'px',round(node.cornerRadius)+'px');
      if (n.text != null && node.characters !== n.text) add('text',n.text,node.characters);
      const fill = node.fills && node.fills[0];
      if (fill && fill.type === 'SOLID' && !(fill.boundVariables || {}).color && n.fill && color(n.fill)) {
        const current = hex(Object.assign({a:fill.opacity},fill.color));
        if (current !== hex(color(n.fill))) add(n.text != null?'color':'background-color',n.fill,current);
      }
    }
    for (const child of node.children || []) {
      if(n && n.childIds && !insideInstance && !n.childIds.includes(child.id))continue;
      await visit(child,ref,insideInstance || node.type==='INSTANCE');
    }
  }
  await visit(frame,null);
}

// Preserve inspectable design data with references. Store only visible layers
// and navigation destinations that can be resolved in the imported project.
async function describeFrame(root) {
  const links = [], layers = [], origin = root.absoluteBoundingBox;
  async function visit(node, parent) {
    if (!node.visible || !node.absoluteBoundingBox) return;
    const rawBounds=node.absoluteBoundingBox;
    const thin=!rawBounds.width || !rawBounds.height;
    const b=thin && node.absoluteRenderBounds || rawBounds;
    const bounds = {x:b.x-origin.x,y:b.y-origin.y,w:b.width,h:b.height};
    const layer = { id:node.id, parent, name:node.name, type:node.type, bounds, bindings:node.boundVariables,
      radius:node.cornerRadius, layout:node.layoutMode, gap:node.itemSpacing, font:node.fontName, size:node.fontSize,
      opacity:node.opacity,clips:node.clipsContent,positioning:node.layoutPositioning,wrap:node.layoutWrap,
      strokeWeight:node.strokeWeight,weight:node.fontWeight,strokeAlign:node.strokeAlign,
      corners:[node.topLeftRadius,node.topRightRadius,node.bottomRightRadius,node.bottomLeftRadius].every(v=>typeof v==='number')?
        [node.topLeftRadius,node.topRightRadius,node.bottomRightRadius,node.bottomLeftRadius]:undefined,
      minWidth:node.minWidth,minHeight:node.minHeight,maxWidth:node.maxWidth,maxHeight:node.maxHeight,
      counterGap:node.counterAxisSpacing,alignContent:node.counterAxisAlignContent,
      textCase:node.textCase,decoration:node.textDecoration,verticalAlign:node.textAlignVertical,
      explicitModes:node.explicitVariableModes,blend:node.blendMode,
      raster:thin || !!node.rotation || (Array.isArray(node.fills) && node.fills.some(f=>f.visible!==false && !['SOLID','GRADIENT_LINEAR','GRADIENT_RADIAL'].includes(f.type))),
      constraints:node.constraints,layoutGrow:node.layoutGrow,layoutAlign:node.layoutAlign,
      padding:node.layoutMode && node.layoutMode!=='NONE'?padFields.map(f=>node[f]):undefined,
      horizontal:node.layoutSizingHorizontal,vertical:node.layoutSizingVertical,
      primary:node.primaryAxisAlignItems,counter:node.counterAxisAlignItems,
      effects:node.effects,letterSpacing:node.letterSpacing,lineHeight:node.lineHeight,textAlign:node.textAlignHorizontal,
      text:node.characters, properties:node.type==='INSTANCE' ? node.componentProperties : undefined };
    if(node.type==='INSTANCE' && node.getMainComponentAsync) {
      try {
        const main=await node.getMainComponentAsync();
        const set=main && main.parent && main.parent.type==='COMPONENT_SET' && main.parent;
        if(main)layer.mainComponent={id:main.id,key:main.key,name:main.name,remote:main.remote,
          set:set?{id:set.id,key:set.key,name:set.name}:undefined,variants:main.variantProperties};
      } catch(_) {layer.unavailableComponent=true;}
    }
    if(node.type==='COMPONENT_SET' || (node.type==='COMPONENT' && (!node.parent || node.parent.type!=='COMPONENT_SET')))
      layer.definitions=node.componentPropertyDefinitions;
    if(node.type==='COMPONENT' && node.parent && node.parent.type==='COMPONENT_SET'){
      layer.variants=node.variantProperties;
      layer.componentName=node.parent.name;
    }
    if(Array.isArray(node.strokes))layer.strokes=node.strokes.filter(f=>f.type==='SOLID');
    if(Array.isArray(node.fills))layer.fills=node.fills.filter(f=>['SOLID','GRADIENT_LINEAR','GRADIENT_RADIAL'].includes(f.type));
    const masked=(node.children||[]).some(child=>child.visible && child.isMask);
    const vector=['VECTOR','BOOLEAN_OPERATION','STAR','POLYGON','LINE'].includes(node.type);
    if(vector && !node.rotation && !layer.raster && node.vectorPaths && node.vectorPaths.length &&
       layer.fills.every(f=>f.type==='SOLID') && layer.fills.length<=1 && (layer.strokes||[]).length<=1 && (node.strokes||[]).length<2 &&
       (!node.dashPattern || !node.dashPattern.length) && !node.isMask) {
      layer.paths=node.vectorPaths.map(p=>({data:p.data,winding:p.windingRule}));
      layer.cap=node.strokeCap;
      layer.join=node.strokeJoin;
    }
    if(masked || (vector && !layer.paths && !node.rotation && !thin)) {
      // Keep complex vectors isolated in image elements. Never inline arbitrary SVG markup.
      layer.raster=true;
      if(node.exportAsync && b.width>0 && b.height>0) {
        try {
          const svg=await node.exportAsync({format:'SVG',svgOutlineText:true,useAbsoluteBounds:true});
          if(svg.length<=512*1024)layer.svgImage=figma.base64Encode(svg);
        } catch(_) { /* The screen PNG is the fallback for unsupported exports. */ }
      }
      if(masked)layer.masked=true;
    }
    // Figma represents mixed properties with a symbol that cannot cross the UI bridge.
    for(const k of Object.keys(layer))if(typeof layer[k]==='symbol')delete layer[k];
    layers.push(layer);
    for (const reaction of node.reactions || []) {
      if (!reaction.trigger || reaction.trigger.type !== 'ON_CLICK') continue;
      for (const action of reaction.actions || []) if (action.type === 'NODE' && action.destinationId) {
        links.push(Object.assign({node:node.id,to:action.destinationId,name:node.name},bounds));
      }
    }
    for (const child of node.children || []) await visit(child,node.id);
  }
  await visit(root,null);
  return {links,layers};
}

const exportable = n => !!(n.visible && n.width && n.height && n.absoluteBoundingBox);

async function review(project,scope,pageIds,pinned,progress) {
  const changes = [], frames = [], variablesData = [], page = figma.currentPage;
  if (scope === 'changes') {
    const latest = linkedFrames(project);
    for (const [id,frame] of latest) await scan(frame,id,changes);
    for (const v of (await linkedVariables(project,latest)).values()) {
      const m = read(v);
      for (const baseline of m.base) {
        const value = v.valuesByMode[baseline.id];
        if (value == null || value.type === 'VARIABLE_ALIAS') continue;
        const format = val => typeof val === 'number' ? round(val) + (/px$/.test(baseline.from)?'px':'') : hex(val);
        if (format(value) !== format(baseline.value)) changes.push({token:m.token,mode:baseline.mode,from:baseline.from,to:format(value)});
      }
    }
  } else {
    if (scope === 'file') await figma.loadAllPagesAsync();
    const pages = scope === 'file' ? figma.root.children : scope==='pages' ?
      figma.root.children.filter(p=>pageIds.includes(p.id)) : [page];
    if (scope==='pages') for (const p of pages) await p.loadAsync();
    const collections = await figma.variables.getLocalVariableCollectionsAsync();
    for (const v of await figma.variables.getLocalVariablesAsync()) {
      const c = collections.find(c => c.id === v.variableCollectionId);
      variablesData.push({id:v.id,name:v.name,collection:c && c.name,collectionId:v.variableCollectionId,defaultModeId:c && c.defaultModeId,modes:c && c.modes,type:v.resolvedType,values:v.valuesByMode});
    }
    let total = 0, top = 0, done = 0;
    const sources = pages.map(p => pinned || (scope === 'selection' ? p.selection : p.children.filter(n => {
      if (['COMPONENT','COMPONENT_SET'].includes(n.type) && (read(n) || {}).component) return false;
      return ['FRAME','COMPONENT','COMPONENT_SET','INSTANCE','SECTION'].includes(n.type);
    })));
    const count = sources.reduce((n,nodes) => n+nodes.filter(exportable).length,0);
    for (const [index,p] of pages.entries()) {
      const nodes = sources[index];
      if (!nodes.length) continue;
      const minY = Math.min(...nodes.map(n=>n.y));
      for (const n of nodes) {
        if (!exportable(n)) continue;
        if (progress) progress(n.name,++done,count);
        const png = figma.base64Encode(await n.exportAsync({format:'PNG',useAbsoluteBounds:true,constraint:{type:'SCALE',value:Math.min(1,2400/Math.max(n.width,n.height))}}));
        total += png.length;
        if (total > 120*1024*1024) throw Error('Over 120 MiB. Send a smaller selection.');
        frames.push(Object.assign({id:n.id,name:n.name,page:p.name,pageId:p.id,localY:n.y,x:n.x,y:top+n.y-minY,
          w:n.width,h:n.height,png},await describeFrame(n)));
      }
      top += Math.max(...nodes.map(n=>n.y-minY+n.height))+160;
    }
    if (!frames.length) throw Error('Select a frame or choose a page with frames.');
  }
  return { type:'review',project,name:figma.root.name,changes,frames,variables:variablesData,message:changes.length+(changes.length === 1?' change · ':' changes · ')+frames.length+' references sent for review.' };
}

// The file contains only a random local lookup ID. The pairing credential is
// stored by this plugin on this device and never written to the design.
const localKey = () => 'flowstage:'+figma.root.getPluginData('flowstageFile');
// Pin the selection once. Later selection changes must never expand a transfer.
let watchState=null;
async function checkSelection(msg) {
  const page=figma.currentPage;
  if(msg.action==='watch') {
    if(!page.selection.length)throw Error('Select the original frames to watch.');
    watchState={page:page.id,project:msg.project,id:msg.request,nodes:page.selection.slice()};
  }
  const state=watchState;
  if(!state || state.project!==msg.project || state.page!==page.id ||
    (msg.action==='poll' && msg.watchId!==state.id) ||
    state.nodes.some(n=>n.removed || !n.visible || !n.absoluteBoundingBox))
    throw Error('Watched frames changed page or disappeared. Select frames and restart watching.');
  const snapshots=[];
  for(const node of state.nodes) {
    let parent=node.parent;
    while(parent && parent.type!=='PAGE')parent=parent.parent;
    if(!parent || parent.id!==state.page)throw Error('Frame moved to another page. Restart watching.');
    snapshots.push([node.x,node.y,node.width,node.height,await describeFrame(node)]);
  }
  const signature=JSON.stringify(snapshots);
  const status={watchId:state.id,watchCount:state.nodes.length};
  if(signature===state.signature)return Object.assign({type:'unchanged'},status);
  const result=await review(msg.project,'selection',null,state.nodes);
  if(figma.currentPage.id!==page.id || result.frames.length!==state.nodes.length)
    throw Error('Selection unavailable. Restart watching.');
  state.signature=signature;
  return Object.assign(result,status,{sourceId:figma.root.getPluginData('flowstageFile')});
}

// Tell the panel what is selected, so it can offer that first. Sent without a request: nothing waits for it.
function tellSelection() {
  const frames = figma.currentPage.selection.filter(exportable);
  figma.ui.postMessage({type:'selection',count:frames.length,names:frames.slice(0,3).map(n=>n.name)});
}
if (figma.on) for (const event of ['selectionchange','currentpagechange']) figma.on(event,tellSelection);

let pending = null, busy = false;
figma.ui.onmessage = async msg => {
  const reply = result => figma.ui.postMessage(Object.assign({request:msg.request,project:msg.project},result));
  if (busy) return reply({type:'error',message:'Wait for the current operation to finish.'});
  busy = true;
  try {
    if (msg.action === 'init') {
      const pairing = figma.root.getPluginData('flowstageFile') && await figma.clientStorage.getAsync(localKey());
      reply({type:'ready',pairing,file:figma.root.name});
      if (figma.on) tellSelection();
    } else if (msg.action === 'sourceEdits') {
      reply({type:'sourceSaved',message:await editSource(msg.file,msg.edits)});
    } else if (msg.action === 'pages') {
      reply({type:'pages',pages:figma.root.children.map(p=>({id:p.id,name:p.name})),current:figma.currentPage.id});
    } else if (msg.action === 'openHome') {
      if (!/^[0-9a-f]{48}$/.test(msg.key)) throw Error('Invalid import session.');
      figma.openExternal('http://localhost:4400/figma.html#'+msg.key);
      reply({type:'opened'});
    } else if (msg.action === 'remember') {
      if (!figma.root.getPluginData('flowstageFile')) figma.root.setPluginData('flowstageFile',msg.request);
      await figma.clientStorage.setAsync(localKey(),{code:msg.code,project:msg.project,name:msg.name});
      reply({type:'saved'});
    } else if (msg.action === 'forget') {
      if (figma.root.getPluginData('flowstageFile')) await figma.clientStorage.deleteAsync(localKey());
      pending = null;
      reply({type:'forgot'});
    } else if (msg.action === 'status') {
      reply({type:'status',sourceId:figma.root.getPluginData('flowstageFile'),page:figma.currentPage.name,file:figma.root.name,history:historyFor(msg.project),
        screens:linkedFrames(msg.project).size});
    } else if (msg.action === 'compare' && msg.data.project.id === msg.project) {
      pending = null;
      const view = summary(await compare(msg.data));
      pending = {data:msg.data,view};
      reply({type:'plan',view,history:historyFor(msg.project)});
    } else if (msg.action === 'map') {
      if(!pending || pending.data.project.id!==msg.project || pending.view.page!==figma.currentPage.id ||
          !pending.view.families.some(g=>g.name===msg.name))throw Error('Send a fresh preview before mapping.');
      const links=mappings(msg.project);
      if(msg.unlink)links.delete(msg.name);
      else {
        const selected=figma.currentPage.selection;
        let target=selected.length===1 && selected[0];
        if(target && target.type==='SECTION')target=selectedSet(target);
        if(target && target.type==='INSTANCE')target=await target.getMainComponentAsync();
        if(target && target.type==='COMPONENT' && target.parent && target.parent.type==='COMPONENT_SET')target=target.parent;
        if(!target || !['COMPONENT','COMPONENT_SET'].includes(target.type))throw Error('Select one Figma component, component set or instance.');
        links.set(msg.name,{id:target.id,name:target.name});
      }
      figma.root.setPluginData(mappingKey(msg.project),JSON.stringify([...links]));
      pending.view=summary(await compare(pending.data));
      reply({type:'plan',view:pending.view,history:historyFor(msg.project),message:msg.name+(msg.unlink?' mapping removed.':' mapped for future builds.')});
    } else if (msg.action === 'locate') {
      if (!pending || pending.data.project.id!==msg.project || pending.view.page!==figma.currentPage.id)
        throw Error('Page changed. Send the screens again.');
      const row=pending.view.rows.find(r=>r.i===msg.i);
      const node=row && row.nodeId && await figma.getNodeByIdAsync(row.nodeId);
      let root=node;
      while(root && root.parent && root.parent.type!=='PAGE')root=root.parent;
      if(!root || root.parent!==figma.currentPage || !pending.view.ids.includes(root.id))
        throw Error('Layer moved or removed. Refresh changes.');
      figma.currentPage.selection=[node];
      figma.viewport.scrollAndZoomIntoView([node]);
      reply({type:'located'});
    } else if (msg.action === 'refresh') {
      if (!pending || pending.data.project.id !== msg.project || pending.view.page !== figma.currentPage.id) throw Error('Page changed. Send the screens again.');
      pending.view = summary(await compare(pending.data));
      reply({type:'plan',view:pending.view,history:historyFor(msg.project)});
    } else if (msg.action === 'apply' || msg.action === 'version' || msg.action === 'send') {
      if (!pending || pending.data.project.id !== msg.project || pending.view.page !== figma.currentPage.id) throw Error('Page changed. Send the screens again.');
      const data = pending.data;
      const plan = await compare(data);
      if (!same(summary(plan),pending.view)) {
        pending.view = summary(plan);
        return reply({type:'plan',view:pending.view,history:historyFor(msg.project),message:'Figma changed. Review the refreshed list.'});
      }
      if (msg.action === 'send') {
        const changes = [];
        for (const row of plan.rows) {
          const op = plan.actions[row.i];
          if (!op.pull || !msg.selected.includes(row.i) || !['pull','conflict'].includes(row.kind)) continue;
          const change = Object.assign({},op.pull);
          if (row.kind === 'conflict' && change.resolveFrom==null) change.resolveFrom = row.source;
          changes.push(change);
        }
        return reply({type:'review',changes,frames:[],name:figma.root.name,message:changes.length+' sent for review.'});
      }
      const message = msg.action === 'version' ? await build(data) : await applyPlan(data,plan,msg.selected,msg.includeNew);
      const history = checkpoint(msg.project,message);
      pending.view = summary(await compare(data));
      reply({type:'applied',message,history,view:pending.view});
    } else if(msg.action==='watch' || msg.action==='poll') {
      reply(JSON.parse(JSON.stringify(await checkSelection(msg))));
    } else if (msg.action === 'review') {
      const result=await review(msg.project,msg.scope,msg.pageIds,null,(name,done,count)=>reply({type:'progress',name,done,count}));
      // A node ID is unique only within its file. Reuse the non-secret pairing identifier.
      if(msg.editable && !figma.root.getPluginData('flowstageFile'))figma.root.setPluginData('flowstageFile',msg.request);
      result.sourceId=figma.root.getPluginData('flowstageFile');
      result.scope=msg.scope;
      // A frame missing from an export may just be hidden or nested.
      // Only a full-file review can independently confirm removed nodes.
      if(msg.scope==='file' && msg.project && Array.isArray(msg.known)) {
        const exported=new Set(result.frames.map(frame=>frame.id));
        result.missing=[];
        for(const id of msg.known) {
          if(!/^\d+:\d+$/.test(id) || exported.has(id))continue;
          if(await figma.getNodeByIdAsync(id)===null)result.missing.push(id);
        }
      }
      reply(JSON.parse(JSON.stringify(result)));
    } else throw Error('Unsupported operation.');
  } catch (err) {
    reply({type:'error',message:err.message || String(err)});
  } finally { busy = false; }
};

// Link imports refer to the designer's original layers. Never infer a target
// from a name or replace an instance, style or variable to force a match.
async function editSource(file,edits) {
  if(!Array.isArray(edits) || !edits.length || (figma.fileKey && figma.fileKey!==file))throw Error('Select the original file and frames.');
  const changes=[];
  for(const e of edits) {
    const node=await figma.getNodeByIdAsync(e.id);
    if(!node || node.removed || node.name!==e.name)throw Error('Original layer missing or renamed. Pull changes first.');
    const text=e.prop==='text', fill=['color','backgroundColor'].includes(e.prop);
    const prop=text?'characters':fill?'fills':e.prop==='borderRadius'?'cornerRadius':e.prop;
    if(!text && !fill && !['opacity','fontSize','cornerRadius'].includes(prop))throw Error('Unsupported property.');
    if((text || prop==='fontSize') && node.type==='TEXT' && node.fontName!==figma.mixed)await figma.loadFontAsync(node.fontName);
    changes.push({node,prop,e,fill,text});
  }
  const selected=figma.currentPage.selection;
  for(const change of changes) {
    const {node,prop,e,fill,text}=change;
    let inside=false;
    for(let n=node;n;n=n.parent) {
      if(n.locked)throw Error('Unlock the original layers before applying.');
      if(n.id===e.frame && selected.some(s=>s.id===e.frame))inside=true;
    }
    if(!inside)throw Error('Select the original frames on the current page.');
    const bound=node.boundVariables||{};
    if(bound[prop] || (prop==='cornerRadius' && Object.keys(bound).some(k=>/Radius$/.test(k))))throw Error('Keep bound values linked. Edit the variable instead.');
    const old=node[prop];
    change.old=old;
    if(fill) {
      if(node.fillStyleId || !Array.isArray(old) || old.length!==1 || old[0].type!=='SOLID' ||
        old[0].boundVariables || old[0].visible===false || old[0].opacity!==1 || hex(old[0].color)!==e.before ||
        !/^#[0-9a-f]{6}$/i.test(e.after))throw Error('Fill changed or uses a style. Pull changes first.');
      change.next=[Object.assign({},old[0],{color:paintHex(e.after)[0].color})];
    } else if(text) {
      if(node.type!=='TEXT' || node.fontName===figma.mixed || old!==e.before || typeof e.after!=='string')throw Error('Text changed or uses mixed fonts.');
      change.next=e.after;
    } else {
      const unit=prop==='opacity'?'':'px';
      const number=Number(unit?e.after.slice(0,-2):e.after);
      if(typeof old!=='number' || String(old)+unit!==e.before || !Number.isFinite(number) || number<0 ||
        (prop==='opacity' && number>1) || (prop==='fontSize' && (node.textStyleId || node.fontName===figma.mixed || !number)))
        throw Error('Value changed or uses a style. Pull changes first.');
      change.next=number;
    }
  }
  const applied=[];
  try {
    for(const change of changes) {
      change.node[change.prop]=change.next;
      applied.push(change);
    }
  } catch(error) {
    for(const c of applied.reverse())c.node[c.prop]=c.old;
    throw error;
  }
  figma.commitUndo();
  return edits.length+' edits applied. Check for changes in Flowstage to refresh the baseline.';
}
