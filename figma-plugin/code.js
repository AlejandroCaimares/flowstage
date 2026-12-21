// Figma plugin sandbox. Only accepts a declarative snapshot or a read request.
figma.showUI(__html__, { width: 356, height: 470, themeColors: true });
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

async function build(data) {
  const title = data.project.name + ' · ' + new Date().toISOString().slice(0,19).replace('T',' ');
  const page = figma.currentPage, warnings = new Set(data.warnings);
  const fonts = ['Regular','Semi Bold','Bold'];
  for (const style of fonts) await figma.loadFontAsync({family:'Inter',style});
  const vars = makeVariables(data,title,warnings);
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
    return { selector:n.selector, target:n.target, radius:n.radius, fill:n.fill, component:n.component };
  }
  // Resolve targets on the actual instance tree. A master can occur in
  // multiple screens with different destinations for the same tap target.
  function collectLinks(node, n, screen) {
    if (n.target) {
      const dest = screen.links.find(l => l.target === n.target);
      if (dest) links.push([node,dest.to]);
    }
    if (n.children && node.children) {
      const children = node.children;
      n.children.forEach((child,i) => { if (children[i]) collectLinks(children[i],child,screen); });
    }
  }
  function draw(n,parent,screen,master) {
    const b = n.box;
    let node;
    if (n.component && !master) {
      // Reuse identical appearances. Distinct state, size or nested content gets its own master.
      const signature = JSON.stringify([n.component,b.w,b.h,n.radius,n.fill,n.children], (k,v) =>
        ['selector','path','route','rect','label','target'].includes(k) ? undefined : v);
      if (!masters.has(signature)) {
        const component = draw(n,page,screen,true);
        component.x = offset; component.y = masterY;
        masterY += component.height + 60;
        masters.set(signature,component);
      }
      node = masters.get(signature).createInstance();
    } else if (n.text != null) {
      node = figma.createText();
      node.fontName = { family:'Inter', style:fonts[n.bold >= 700 ? 2 : n.bold >= 550 ? 1 : 0] };
      node.fontSize = Math.max(1,n.size);
      node.lineHeight = { unit:'PIXELS', value:Math.max(1,n.line) };
      node.characters = n.text;
      node.fills = paint(n.fill,binding(n,'color','COLOR'));
      const fontSize = binding(n,'font-size','FLOAT');
      if (fontSize) node.setBoundVariable('fontSize',fontSize);
      if (b.h > n.line * 1.4) {
        node.resize(Math.max(1,b.w),b.h);
        node.textAutoResize = 'HEIGHT';
      }
      if (n.editable) tag(node,{ text:n.text, fill:n.fill });
      place(node,parent,{ x:b.x, y:b.y+(b.h-node.height)/2 });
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
      if (n.weight) { node.strokes = paint(n.stroke,binding(n,'border-color','COLOR')); node.strokeWeight = n.weight; }
      node.cornerRadius = n.radius;
      const radius = binding(n,'border-radius','FLOAT');
      if (radius) for (const prop of ['topLeftRadius','topRightRadius','bottomLeftRadius','bottomRightRadius']) node.setBoundVariable(prop,radius);
      for (const child of n.children) draw(child,node,screen,false);
      if (master && n.children.length === 1 && n.children[0].text && Math.abs(n.children[0].box.x*2+n.children[0].box.w-b.w)<3) {
        node.layoutMode = 'HORIZONTAL';
        node.primaryAxisSizingMode = node.counterAxisSizingMode = 'FIXED';
        node.primaryAxisAlignItems = node.counterAxisAlignItems = 'CENTER';
        node.resize(b.w,b.h);
      }
    }
    node.name = n.name;
    tag(node,meta(n));
    place(node,parent,b);
    return node;
  }
  const gutter = Math.max(0,...data.screens.map(s=>s.width)) + 180;
  nextX += gutter;
  for (const s of data.screens) {
    const frame = figma.createFrame();
    frame.name = data.project.name + ' / ' + s.title;
    frame.resize(s.width,s.height);
    frame.x = s.x == null ? nextX : offset + gutter + s.x - minX;
    frame.y = s.y || 0;
    nextX = Math.max(nextX,frame.x + s.width + 100);
    frame.fills = paint(s.background);
    tag(frame,{project:data.project.id,screen:s.id,version:title});
    frames.set(s.id,frame);
    collectLinks(draw(s.tree,frame,s,false),s.tree,s);
  }
  for (const [node,id] of links) if (frames.has(id)) {
    try {
      await node.setReactionsAsync([{trigger:{type:'ON_CLICK'},actions:[{type:'NODE',destinationId:frames.get(id).id,navigation:'NAVIGATE',transition:null,preserveScrollPosition:false}]}]);
    } catch (_) { warnings.add('Some prototype links were skipped.'); }
  }
  figma.viewport.scrollAndZoomIntoView([...frames.values()]);
  return frames.size+' screens · '+masters.size+' components · '+vars.size+' variables. '+[...warnings].join(' ');
}

function scan(frame, screen, changes) {
  function visit(node, ref) {
    const n = read(node);
    if (n && n.selector) ref = n;
    if (n && ref) {
      const add = (prop,from,to) => changes.push({screen,selector:ref.selector,target:ref.target,prop,from,to});
      if (typeof node.cornerRadius === 'number' && n.radius != null && round(node.cornerRadius) !== round(n.radius) &&
          !(node.boundVariables || {}).topLeftRadius) add('border-radius',n.radius+'px',round(node.cornerRadius)+'px');
      if (n.text != null && node.characters !== n.text) add('text',n.text,node.characters);
      const fill = node.fills && node.fills[0];
      if (fill && fill.type === 'SOLID' && !(fill.boundVariables || {}).color && n.fill && color(n.fill)) {
        const current = hex(Object.assign({a:fill.opacity},fill.color));
        if (current !== hex(color(n.fill))) add(n.text != null?'color':'background-color',n.fill,current);
      }
    }
    for (const child of node.children || []) visit(child,ref);
  }
  visit(frame,null);
}

// Preserve inspectable design data with references. Store only visible layers
// and navigation destinations that can be resolved in the imported project.
function describeFrame(root) {
  const links = [], layers = [], origin = root.absoluteBoundingBox;
  function visit(node, parent) {
    if (!node.visible || !node.absoluteBoundingBox) return;
    const b = node.absoluteBoundingBox;
    const bounds = {x:b.x-origin.x,y:b.y-origin.y,w:b.width,h:b.height};
    const layer = { id:node.id, parent, name:node.name, type:node.type, bounds, bindings:node.boundVariables,
      radius:node.cornerRadius, layout:node.layoutMode, gap:node.itemSpacing, font:node.fontName, size:node.fontSize,
      text:node.characters, properties:node.type==='INSTANCE' ? node.componentProperties : undefined };
    if (Array.isArray(node.fills)) layer.fills = node.fills.filter(f=>f.type==='SOLID');
    layers.push(layer);
    for (const reaction of node.reactions || []) {
      if (!reaction.trigger || reaction.trigger.type !== 'ON_CLICK') continue;
      for (const action of reaction.actions || []) if (action.type === 'NODE' && action.destinationId) {
        links.push(Object.assign({to:action.destinationId,name:node.name},bounds));
      }
    }
    for (const child of node.children || []) visit(child,node.id);
  }
  visit(root,null);
  return {links,layers};
}

async function review(project,scope) {
  const changes = [], frames = [], variablesData = [], page = figma.currentPage;
  if (scope === 'changes') {
    const latest = new Map();
    for (const frame of page.children) {
      const meta = read(frame);
      if (meta && meta.project === project && meta.screen) latest.set(meta.screen,frame);
    }
    for (const [id,frame] of latest) scan(frame,id,changes);
    const seen = new Set();
    const variables = await figma.variables.getLocalVariablesAsync();
    for (const v of variables.reverse()) {
      const m = read(v);
      if (!m || m.project !== project || !m.token || seen.has(m.token)) continue;
      seen.add(m.token);
      for (const baseline of m.base) {
        const value = v.valuesByMode[baseline.id];
        if (value == null || value.type === 'VARIABLE_ALIAS') continue;
        const format = val => typeof val === 'number' ? round(val) + (/px$/.test(baseline.from)?'px':'') : hex(val);
        if (format(value) !== format(baseline.value)) changes.push({token:m.token,mode:baseline.mode,from:baseline.from,to:format(value)});
      }
    }
  } else {
    if (scope === 'file') await figma.loadAllPagesAsync();
    const pages = scope === 'file' ? figma.root.children : [page];
    const collections = await figma.variables.getLocalVariableCollectionsAsync();
    for (const v of await figma.variables.getLocalVariablesAsync()) {
      const c = collections.find(c => c.id === v.variableCollectionId);
      variablesData.push({id:v.id,name:v.name,collection:c && c.name,collectionId:v.variableCollectionId,defaultModeId:c && c.defaultModeId,modes:c && c.modes,type:v.resolvedType,values:v.valuesByMode});
    }
    let total = 0, top = 0;
    for (const p of pages) {
      const nodes = scope === 'selection' ? p.selection : p.children.filter(n => {
        if (n.type === 'COMPONENT' && (read(n) || {}).component) return false;
        return ['FRAME','COMPONENT','COMPONENT_SET','INSTANCE','SECTION'].includes(n.type);
      });
      if (!nodes.length) continue;
      const minY = Math.min(...nodes.map(n=>n.y));
      for (const n of nodes) {
        if (!n.visible || !n.width || !n.height) continue;
        const png = figma.base64Encode(await n.exportAsync({format:'PNG',constraint:{type:'SCALE',value:Math.min(1,2400/Math.max(n.width,n.height))}}));
        total += png.length;
        if (total > 31*1024*1024) throw Error('Over 31 MB. Send a smaller selection.');
        frames.push(Object.assign({id:n.id,name:n.name,page:p.name,pageId:p.id,localY:n.y,x:n.x,y:top+n.y-minY,
          w:n.width,h:n.height,png},describeFrame(n)));
      }
      top += Math.max(...nodes.map(n=>n.y-minY+n.height))+160;
    }
    if (!frames.length) throw Error('Select a frame or choose a page with frames.');
  }
  return { type:'review',project,name:figma.root.name,changes,frames,variables:variablesData,message:changes.length+(changes.length === 1?' change · ':' changes · ')+frames.length+' references sent for review.' };
}

figma.ui.onmessage = async msg => {
  const reply = result => figma.ui.postMessage(Object.assign({ request:msg.request }, result));
  try {
    if (msg.action === 'build' && msg.data.project.id === msg.project) {
      const message = await build(msg.data);
      reply({type:'result',project:msg.project,message});
    } else if (msg.action === 'review') reply(JSON.parse(JSON.stringify(await review(msg.project,msg.scope))));
  } catch (err) {
    reply({type:'result',project:msg.project,message:err.message || String(err)});
  }
};
