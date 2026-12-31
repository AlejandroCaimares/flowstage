import { editableLayers, editableTokens, renderLayers, spill } from './figma-editable.js';
import { figmaToDTCG } from './figma-core.js';

// A portable, runnable reference project. Only fixed filenames are written.
// Figma strings are kept in data files, never interpolated into the program.
const viewer = editable => `<!doctype html>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Figma import</title>
${editable?'<link rel="stylesheet" href="./variables.css">':''}
<style>
body { margin:0; -webkit-font-smoothing:antialiased }
/* Layers can reach past a screen. They are cut at its edge, as in Figma, and never add scrollbars. */
main { position:relative; overflow:clip }
img { display:block;width:100% }
main > a { position:absolute }
a:focus-visible { outline:3px solid #2463eb }
</style>
<main></main>
<script type="module">
${editable?'const renderLayers = '+renderLayers.toString()+';':''}
const read = file => fetch('./' + file).then(r => r.json());
const screens = await read('screens.json');
const loaded = new Map();
// Large files keep each screen's layers in a file of their own.
async function open(screen) {
  if (!screen.file) return screen;
  if (!loaded.has(screen.file)) loaded.set(screen.file, read(screen.file));
  return { ...screen, ...await loaded.get(screen.file) };
}
// #/component?name=Button shows one library component. The fs.* values pick its variant.
async function component(name) {
  const entry = (await read('components.json')).find(c => c.name === name);
  if (!entry) return { title: name, links: [] };
  const query = new URLSearchParams(location.search), props = entry.props;
  const want = Object.keys(props).map(k => query.get('fs.' + k) ?? props[k]);
  const score = v => want.reduce((n, w, i) => n + (v.values[i] === w ? 1 + (want.length - i) / 100 : 0), 0);
  const pick = entry.variants.reduce((best, v) => score(v) > score(best) ? v : best);
  return { id: 'component', title: name, links: [], w: pick.w, h: pick.h, pad: pick.pad, fixed: true, ...(await read(entry.file))[pick.at] };
}
let turn = 0;
async function render() {
  const now = ++turn, [route, query] = location.hash.split('?');
  const screen = route === '#/component' ? await component(new URLSearchParams(query).get('name'))
    : await open(screens.find(s => s.path === route) || screens[0]);
  // Letters are measured while drawing, so the project's own fonts come first.
  await Promise.all([...document.fonts].map(f => f.load().catch(() => {})));
  if (now !== turn) return;
  // The window is larger than the frame when the screen doesn't clip its content.
  const [bl, bt, br, bb] = screen.bleed || [0, 0, 0, 0];
  const spills = screen.bleed && Math.abs(innerWidth - screen.w - bl - br) < 2 && Math.abs(innerHeight - screen.h - bt - bb) < 2;
  if (spills) Object.assign(screen, { pad: screen.bleed, fixed: true });
  const root = document.querySelector('main');
  const img = new Image();
  if (screen.src) img.src = screen.src;
  img.alt = screen.title;
  document.title = screen.title;
  root.replaceChildren();
  // What lies under this frame on Figma's canvas shows through where it is clear.
  const [ox, oy] = screen.pad || [0, 0], full = screen.tree && Math.max(screen.w, screen.h) > 4096 ? innerWidth / screen.w : 1;
  document.body.style.background = [...(screen.under || []).map(([x, y, w, h, c]) =>
    'linear-gradient(' + c + ',' + c + ') ' + (x + ox) * full + 'px ' + (y + oy) * full + 'px / ' + w * full + 'px ' + h * full + 'px no-repeat'), spills ? 'transparent' : screen.background || 'transparent'].join(', ');
  const used=screen.tree ? renderLayers(root,screen) : new Set();
  // A frame larger than the largest preview is drawn at full size, then scaled to fit.
  const big = screen.tree && Math.max(screen.w, screen.h) > 4096;
  root.style.zoom = big ? innerWidth / screen.w : '';
  if (spills) root.firstChild.style.overflow = 'visible';
  if (screen.tree && (big || screen.fixed)) Object.assign(root.firstChild.style, { width: screen.w + 'px', height: screen.h + 'px' });
  // Room for layers that reach past the component's frame: left, top, right, bottom.
  const [l, t, r, b] = screen.pad || [0, 0, 0, 0];
  Object.assign(root.style, screen.pad ? { padding: \`\${t}px \${r}px \${b}px \${l}px\`, width: screen.w + 'px', height: screen.h + 'px' } : { padding: '', width: '', height: '' });
  if(!screen.tree)root.append(img);
  for (const link of screen.links) {
    if(used.has(link))continue;
    const a = document.createElement('a');
    a.dataset.fs = link.target;
    a.ariaLabel = link.label;
    a.href = link.path;
    Object.assign(a.style, link.style);
    root.append(a);
  }
  window.FlowstageGlass?.refresh();
  // Every picture is in place: nothing more will change on this screen.
  const urls = [...root.querySelectorAll('*')].flatMap(e => [...(e.style.backgroundImage + e.style.maskImage).matchAll(/url\\("?([^")]+)/g)].map(m => m[1]));
  const pictures = [...new Set(urls)].map(src => Object.assign(new Image(), { src }));
  await Promise.all([...document.images, ...pictures].map(i => i.decode().catch(() => {})));
  if (now !== turn) return;
  window.FlowstageGlass?.refresh();
  window.Flowstage?.painted?.({ settled: true });
}
addEventListener('hashchange', render);
render();
</script>`;

// Shared by initial import and reviewed updates. The caller assigns stable screen IDs.
export function projectFrame(f,id,byId) {
  if (![f.w,f.h,f.x,f.y].every(Number.isFinite) || f.w <= 0 || f.h <= 0) throw Error('Invalid frame size.');
  const title = String(f.name || id), path = '#/' + id;
  const device = 'device-' + id;
  const scale = Math.min(1,4096/Math.max(f.w,f.h));
  const w = Math.max(1,Math.round(f.w*scale)), h = Math.max(1,Math.round(f.h*scale));
  const size = { label:title, kind:w<600?'phone':w<1024?'tablet':'desktop',w,h,chrome:false };
  const links = [], flows = [];
  for (const link of f.links || []) {
    const to = byId.get(link.to);
    if (!to || ![link.x,link.y,link.w,link.h].every(Number.isFinite)) continue;
    const target = 'link-' + (links.length+1), label = String(link.name || to);
    const style = { left:100*link.x/f.w+'%',top:100*link.y/f.h+'%',width:100*link.w/f.w+'%',height:100*link.h/f.h+'%' };
    links.push({ target, label, to, style, node:link.node, path:'#/'+to });
    flows.push({ id:id+'-'+target,title:title+' → '+label,surfaces:[{ id:'main',path,device }],steps:[{ title:label,do:{goto:'#/'+to} }] });
  }
  const screen = {id,title,path,device,links:links.map(({to,label,target})=>({to,label,target}))};
  return {screen,links,flows,size};
}

const isBlock = b => Array.isArray(b) && b.length===5 && b.slice(0,4).every(Number.isFinite) && /^#[a-f0-9]{6}$/.test(b[4]);

/** `split`: each screen's layers go in their own compact file, for designs with hundreds of frames. */
export function referenceProject(name, frames, variables = [], editable = false, sourceId, split = false) {
  const pages = new Map(), devices = {}, screens = [], flows = [], routes = [];
  const files = new Map([['app/index.html', viewer(editable)]]);
  const bindings = editable && editableTokens(variables);
  if(bindings) {
    const rule=(selector,values)=>selector+' {\n'+Object.entries(values).map(([key,val])=>'  '+key+': '+val+';').join('\n')+'\n}\n';
    const css=[rule(':root',bindings.values)];
    for(const [selector,values] of bindings.themes)css.push(rule(selector,values));
    files.set('app/variables.css',css.join('\n'));
  }
  const byId = new Map(frames.map((f,i) => [f.id, 'screen-' + (i+1)]));
  for (const f of frames) {
    const id = byId.get(f.id);
    const generated = projectFrame(f,id,byId);
    const {title,path} = generated.screen;
    const links = generated.links;
    if(editable && /^\d+:\d+$/.test(f.id))generated.screen.figmaNodeId=f.id;
    screens.push(generated.screen);
    devices[generated.screen.device] = generated.size;
    flows.push(...generated.flows);
    const pageKey = f.pageId || f.page;
    if (!pages.has(pageKey)) pages.set(pageKey,{id:'page-'+(pages.size+1),name:String(f.page || 'Figma'),items:[]});
    pages.get(pageKey).items.push({id:'item-'+id,type:'screen',screen:id,x:Math.round(f.x),y:Math.round(f.localY ?? f.y)});
    // A .fig file has no picture of its frames: those screens are drawn from their layers alone.
    const src = f.png && id+'.png';
    if(src)files.set('app/'+src, Uint8Array.from(atob(f.png),c=>c.charCodeAt(0)));
    const tree = bindings && editableLayers(f,bindings);
    // Layers that reach past the frame can show, as they do in Figma when it doesn't clip.
    const bleed = tree && Math.max(f.w,f.h)<=4096 && spill(tree,f,true);
    if(bleed) {
      generated.size.bleed=bleed;
      if(tree.style?.overflow!=='hidden')generated.screen.clip=false;
    }
    const look = {...(tree && {tree}),...(f.background && /^#[a-f0-9]{6}$/.test(f.background) && {background:f.background}),...(f.under?.length && {under:f.under.filter(isBlock)}),...(f.glyphs && {glyphs:f.glyphs})};
    const file = split && 'screens/' + id + '.json';
    if(file)files.set('app/'+file,JSON.stringify(look));
    routes.push({id,path,title,...(src && {src}),links,...(tree && {w:f.w,h:f.h}),...(bleed && {bleed}),...(file ? {file} : look)});
  }
  if (!screens.length) throw Error('No frames to import.');
  const manifest = {name:String(name || 'Figma import'),app:{serve:'app',start:screens[0].path},devices,screens,flows,tweaks:[]};
  const write = (path,value) => files.set(path,JSON.stringify(value,null,2)+'\n');
  write('app/screens.json',routes);
  write('flowstage.board.json',{version:1,pages:[...pages.values()]});
  const source = editable && typeof sourceId==='string' && sourceId.length<=128 ? sourceId : undefined;
  write('figma-specs.json',{sourceId:source,variables,frames:frames.map(({png,glyphs,layers,...frame},i)=>
    ({...frame,...(split ? {layers:'app/screens/'+screens[i].id+'.json'} : {layers}),screen:screens[i].id}))});
  if (variables.length) {
    const variableCollections = new Map();
    const entries = variables.map(v => {
      variableCollections.set(v.collectionId, { id:v.collectionId, name:v.collection, modes:v.modes, defaultModeId:v.defaultModeId });
      return {id:v.id, name:v.name, variableCollectionId:v.collectionId, valuesByMode:v.values, resolvedType:v.type};
    });
    const tokens = figmaToDTCG({meta:{variableCollections:[...variableCollections.values()],variables:entries}});
    if (Object.keys(tokens).length) {
      write('tokens/figma.tokens.json', tokens);
      manifest.tokens = { files:['tokens/figma.tokens.json'] };
    }
  }
  write('flowstage.json',manifest);
  return files;
}

// Glass needs a script of its own. Projects without glass do not get it.
export async function addProjectGlass(files,read) {
  if(![...files].some(([file,body])=>/^app\/.*\.json$/.test(file) && typeof body==='string' && body.includes('"--glass"')))return;
  files.set('app/flowstage-glass.js',await read());
  files.set('app/index.html',files.get('app/index.html').replace('<main></main>','<script src="./flowstage-glass.js"></script>\n<main></main>'));
}

// Use the same bundled Inter file and license for Home and directory-picker imports.
export async function addProjectFonts(files,frames,read) {
  if(!files.has('app/variables.css') || !frames.some(f=>f.layers?.some(l=>l.font?.family==='Inter')))return;
  const font=await read(new URL('./fonts/inter.woff2',import.meta.url));
  const license=await read(new URL('./fonts/inter-license.txt',import.meta.url));
  files.set('app/inter.woff2',font);
  files.set('app/inter-license.txt',license);
  files.set('app/variables.css','@font-face { font-family: Inter; src: url("./inter.woff2") format("woff2"); font-weight: 100 900; font-display: swap; }\n'+files.get('app/variables.css'));
}

export async function saveReferenceProject(name,frames,variables,editable=false,sourceId) {
  const parent = await window.showDirectoryPicker({ mode:'readwrite' });
  const folder = 'flowstage-' + crypto.randomUUID().slice(0,8);
  const files = referenceProject(name,frames,variables,editable,sourceId);
  await addProjectFonts(files,frames,async url=>{
    const response=await fetch(url);
    if(!response.ok)throw Error('Could not load bundled font assets.');
    return new Uint8Array(await response.arrayBuffer());
  });
  const dir = await parent.getDirectoryHandle(folder,{create:true});
  const dirs = new Map();
  for (const path of files.keys()) {
    const [prefix, name] = path.split('/');
    if (name && !dirs.has(prefix)) dirs.set(prefix, await dir.getDirectoryHandle(prefix,{create:true}));
  }
  for (const [path,bytes] of files) {
    const parts = path.split('/');
    const handle = await (dirs.get(parts[0]) || dir).getFileHandle(parts.at(-1),{create:true});
    const out = await handle.createWritable();
    await out.write(bytes);
    await out.close();
  }
  return folder;
}
