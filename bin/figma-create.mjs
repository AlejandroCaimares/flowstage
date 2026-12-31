// Home only writes the fixed project files generated from a reviewed snapshot.
import fs from 'node:fs/promises';
import path from 'node:path';
import { referenceProject, addProjectFonts, addProjectGlass } from '../host/figma-project.js';
import { applyOps, newId, readStore } from '../host/comments-core.js';
import { figmaBuildPrompt } from '../host/figma-import-core.js';
import { addLibrary } from './fig-library.mjs';
import { checkManifest } from './manifest.mjs';
import { checkBoard } from '../host/board-core.js';

export async function createFromPlugin({parent,name,frames,variables=[],agent=false,editable=false,sourceId,unique=false},locations,connection,local,extras=local) {
  const root=await destination(parent,name,locations);
  if(unique===true)name=await freeName(root,name);
  if (!Array.isArray(frames) || !frames.length || frames.some(f=>!f?.id || (!local && (typeof f.png!=='string' || !f.png.startsWith('iVBORw0KGgo')))) ||
      new Set(frames.map(f=>f.id)).size!==frames.length) throw Error('Expected unique Figma frames with PNG previews.');
  const files = referenceProject(name.trim(),frames,variables,editable===true,sourceId,!!local);
  await addProjectFonts(files,frames,url=>fs.readFile(url));
  const manifest = JSON.parse(files.get('flowstage.json'));
  if (connection) {
    manifest.figma={file:connection.file};
    const specs=JSON.parse(files.get('figma-specs.json'));
    files.set('figma-specs.json',JSON.stringify({...specs,connection},null,2)+'\n');
  }
  // Read from a .fig file on this computer: its pictures come along, and there is no link to follow.
  if (local) {
    manifest.importedFrom=local.file;
    for(const [file,bytes] of local.images)files.set('app/'+file,bytes);
  }
  const board = JSON.parse(files.get('flowstage.board.json'));
  // Imported screens are light, and a whole file has many: take more pictures at once.
  if (manifest.screens.length>50) manifest.canvas={...manifest.canvas,concurrency:5};
  if (extras) addLibrary({files,manifest,board,frames,variables},extras);
  await addProjectGlass(files,()=>fs.readFile(new URL('../bridge/flowstage-glass.js',import.meta.url),'utf8'));
  for (const [i,s] of manifest.screens.entries()) if (/^\d+:\d+$/.test(frames[i].id)) s.figmaNodeId=frames[i].id;
  const errors=[...checkManifest(manifest).errs,...checkBoard(board,manifest.screens.map(s=>s.id)).errs];
  if (errors.length) throw Error(errors.join(' '));
  if (extras) files.set('flowstage.board.json',JSON.stringify(board,null,2)+'\n');
  files.set('flowstage.json',JSON.stringify(manifest,null,2)+'\n');
  if (agent) queueBuild(files,{view:'canvas',page:board.pages[0].id},{kind:'figma-references',page:board.pages[0].id},figmaBuildPrompt({name}));
  return writeProject(root,name,files);
}

function queueBuild(files,anchor,context,text) {
  const store=readStore(null), at=new Date().toISOString(), id=newId();
  applyOps(store,[{op:'add',comment:{id,author:'Flowstage',created:at,anchor,context,task:{to:'agent'},text}},
    {op:'send',id,to:'agent',by:'Flowstage',at}]);
  files.set('comments.json',JSON.stringify(store,null,2)+'\n');
}

const slugOf=name=>name.trim().toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'') || 'figma-project';

// Importing the same file twice makes "Shop 2" instead of stopping to ask for a name.
async function freeName(root,name) {
  for(let i=1;i<100;i++) {
    const next=i===1?name.trim():name.trim().slice(0,116)+' '+i;
    if(!await fs.lstat(path.join(root,slugOf(next))).catch(()=>null))return next;
  }
  return name;
}

async function destination(parent,name,locations) {
  if (typeof name!=='string' || !name.trim() || name.length>120 || /[\x00-\x1f]/.test(name)) throw Error('Choose a project name.');
  const root = await fs.realpath(parent);
  const allowed = await Promise.all(locations.map(l=>fs.realpath(l).catch(()=>null)));
  if (!allowed.some(l=>l && (root===l || root.startsWith(l+path.sep)))) throw Error('Choose a folder inside a Flowstage location.');
  return root;
}

async function writeProject(root,name,files) {
  const dir=path.join(root,slugOf(name));
  try { await fs.mkdir(dir); }
  catch(e) { if(e.code==='EEXIST') throw Error('That folder already exists. Choose another project name.'); throw e; }
  try {
    for(const [file,content] of files) {
      const dest=path.join(dir,file);
      await fs.mkdir(path.dirname(dest),{recursive:true});
      await fs.writeFile(dest,content,{flag:'wx'});
    }
  } catch(e) { await fs.rm(dir,{recursive:true,force:true}); throw e; }
  return dir;
}

// This project starts with a reference. A build is queued only when the user asks.
export async function createReference({parent,name,file,node,source,cover,agent=false,unique=false},locations) {
  const root=await destination(parent,name,locations);
  if(unique===true)name=await freeName(root,name);
  const screen={id:'reference',title:'Figma reference',path:'#/reference',device:'laptop',figmaFile:file,...(node && {figmaNodeId:node})};
  const manifest={name:name.trim(),app:{serve:'app',start:screen.path},screens:[screen],flows:[],tweaks:[],
    figma:{file,reference:source}};
  const {errs}=checkManifest(manifest);
  if(errs.length)throw Error(errs.join(' '));
  const files=new Map();
  const image=cover?'figma-cover.'+cover.ext:null;
  if(image)files.set('app/'+image,cover.bytes);
  files.set('flowstage.json',JSON.stringify(manifest,null,2)+'\n');
  files.set('figma-reference.json',JSON.stringify({source,file,node,cover:image?'app/'+image:null},null,2)+'\n');
  files.set('app/index.html',`<!doctype html>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Figma reference</title>
<style>
body{margin:0;font:14px system-ui;color:#25252b;height:100dvh;display:grid;grid-template-rows:1fr auto;background:#f8f8fa}
main{min-height:0;display:grid;place-items:center}img{width:100%;height:100%;min-height:0;object-fit:contain}
footer{background:white;border-top:1px solid #ddd;padding:14px 20px;display:flex;flex-wrap:wrap;gap:12px}
a{margin-left:auto;color:#245ad9}
</style>
<main>${image?'<img alt="Figma file cover" src="'+image+'">':'<p>Figma link saved. Open the file to view its designs.</p>'}</main>
<footer>Figma reference · Choose Build with agent in Flowstage to start.
<a data-fs="source" href="${source}" target="_blank" rel="noopener noreferrer">Open in Figma ↗</a></footer>`);
  if(agent===true)queueBuild(files,{view:'prototype',screen:screen.id},{kind:'figma-reference-build',file},figmaBuildPrompt({name:manifest.name,reference:source}));
  return writeProject(root,name,files);
}
