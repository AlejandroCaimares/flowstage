import { figmaToDTCG } from './figma-core.js';

// A portable, runnable reference project. Only fixed filenames are written.
// Figma strings are kept in data files, never interpolated into the program.
const viewer = `<!doctype html>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Figma reference</title>
<style>
body { margin:0 }
main { position:relative }
img { display:block;width:100% }
a { position:absolute }
a:focus-visible { outline:3px solid #2463eb }
</style>
<main></main>
<script type="module">
const screens = await fetch('./screens.json').then(r => r.json());
function render() {
  const screen = screens.find(s => s.path === location.hash) || screens[0];
  const root = document.querySelector('main');
  const img = new Image();
  img.src = screen.src;
  img.alt = screen.title;
  document.title = screen.title;
  root.replaceChildren(img);
  for (const link of screen.links) {
    const a = document.createElement('a');
    a.dataset.fs = link.target;
    a.ariaLabel = link.label;
    a.href = link.path;
    Object.assign(a.style, link.style);
    root.append(a);
  }
}
addEventListener('hashchange', render);
render();
</script>`;

export function referenceProject(name, frames, variables = []) {
  const pages = new Map(), devices = {}, screens = [], flows = [], routes = [];
  const files = new Map([['app/index.html', viewer]]);
  const byId = new Map(frames.map((f,i) => [f.id, 'screen-' + (i+1)]));
  for (const f of frames) {
    if (![f.w,f.h,f.x,f.y].every(Number.isFinite) || f.w <= 0 || f.h <= 0) throw Error('Invalid frame size.');
    const id = byId.get(f.id), title = String(f.name || id), path = '#/' + id;
    const device = 'device-' + id;
    const scale = Math.min(1,4096/Math.max(f.w,f.h));
    const w = Math.max(1,Math.round(f.w*scale)), h = Math.max(1,Math.round(f.h*scale));
    devices[device] = { label:title, kind:w<600?'phone':w<1024?'tablet':'desktop',w,h,chrome:false };
    const links = [];
    for (const link of f.links || []) {
      const to = byId.get(link.to);
      if (!to || ![link.x,link.y,link.w,link.h].every(Number.isFinite)) continue;
      const target = 'link-' + (links.length+1), label = String(link.name || to);
      const style = { left:100*link.x/f.w+'%',top:100*link.y/f.h+'%',width:100*link.w/f.w+'%',height:100*link.h/f.h+'%' };
      links.push({ target, label, to, style, path:'#/'+to });
      flows.push({ id:id+'-'+target,title:title+' → '+label,surfaces:[{ id:'main',path,device }],steps:[{ title:label,do:{goto:'#/'+to} }] });
    }
    screens.push({id,title,path,device,links:links.map(({to,label,target})=>({to,label,target}))});
    const pageKey = f.pageId || f.page;
    if (!pages.has(pageKey)) pages.set(pageKey,{id:'page-'+(pages.size+1),name:String(f.page || 'Figma'),items:[]});
    pages.get(pageKey).items.push({id:'item-'+id,type:'screen',screen:id,x:Math.round(f.x),y:Math.round(f.localY ?? f.y)});
    const src = id+'.png';
    files.set('app/'+src, Uint8Array.from(atob(f.png),c=>c.charCodeAt(0)));
    routes.push({id,path,title,src,links});
  }
  if (!screens.length) throw Error('No frames to import.');
  const manifest = {name:String(name || 'Figma import'),app:{serve:'app',start:screens[0].path},devices,screens,flows,tweaks:[]};
  const write = (path,value) => files.set(path,JSON.stringify(value,null,2)+'\n');
  write('app/screens.json',routes);
  write('flowstage.board.json',{version:1,pages:[...pages.values()]});
  write('figma-specs.json',{variables,frames:frames.map(({png,...frame},i)=>({...frame,screen:screens[i].id}))});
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

export async function saveReferenceProject(name,frames,variables) {
  const parent = await window.showDirectoryPicker({ mode:'readwrite' });
  const folder = 'flowstage-' + crypto.randomUUID().slice(0,8);
  const files = referenceProject(name,frames,variables);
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
