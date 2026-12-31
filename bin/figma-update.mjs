// Refresh a generated project while retaining the original specs and previews.
import { structurePlan } from './figma-structure.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { isDeepStrictEqual as equal } from 'node:util';
import { editableLayers, editableTokens } from '../host/figma-editable.js';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const object = value => value && typeof value==='object' && !Array.isArray(value);
const unique = ids => ids.every(id=>typeof id==='string' && id) && new Set(ids).size===ids.length;

const safeProperties=new Set(['text','color','backgroundColor','opacity','fontWeight','fontSize','letterSpacing','lineHeight','borderRadius','boxShadow']);
function merge(base,local,remote,label,stats,property) {
  if(equal(base,remote)) return local;
  if(equal(local,remote)) return local;
  if([base,local,remote].every(Array.isArray)) {
    if(!equal(base,local))throw Error(label+' · both sides changed layer order or membership');
    stats.stacks++;
    return remote;
  }
  if([base,local,remote].every(object)) {
    const fields=new Set([...Object.keys(base),...Object.keys(local),...Object.keys(remote)]);
    return Object.fromEntries([...fields].map(k=>[k,merge(base[k],local[k],remote[k],label+' · '+k,stats,k)])
      .filter(([,v])=>v!==undefined));
  }
  if(!equal(base,local)) {
    // Structural ambiguity needs a new review. Never splice whole subtrees on a scalar choice.
    if([base,local,remote].some(v=>v!==null && typeof v==='object')) throw Error(label+' · edited on both sides');
    const index=stats.conflicts.length;
    const show=v=>v===undefined?'Removed':String(v);
    stats.conflicts.push({label,base:show(base),local:show(local),remote:show(remote)});
    const choice=stats.choices?.[index];
    if(choice!=='local' && choice!=='remote') stats.unresolved=true;
    return choice==='remote'?remote:local;
  }
  if(!safeProperties.has(property) || typeof base!=='string' || typeof remote!=='string') stats.review=true;
  if(stats.details.length<5) {
    const show=v=>String(v?.name??v??'None').slice(0,60);
    const field=label.endsWith(' · text')?'Text':label;
    stats.details.push(field+' · '+show(base)+' → '+show(remote));
  }
  if(remote===undefined) stats.removed++;
  else if(base===undefined) stats.added++;
  else stats.changed++;
  return remote;
}

// Compare parent membership separately from layer properties. The same ID
// moving under a new container must carry local edits along with it.
function indexTree(root) {
  const nodes=new Map();
  function visit(node) {
    if(!node?.id || nodes.has(node.id) || !Array.isArray(node.children))throw Error('Duplicate or missing layer ID.');
    nodes.set(node.id,{...node,children:node.children.map(c=>c.id)});
    node.children.forEach(visit);
  }
  visit(root);
  return nodes;
}

function mergeTree(base,local,remote,stats) {
  const [b,l,r]=[base,local,remote].map(indexTree);
  const nodes=new Map();
  for(const id of new Set([...b.keys(),...l.keys(),...r.keys()])) {
    const name=(r.get(id)||l.get(id)||b.get(id)).name;
    const node=merge(b.get(id),l.get(id),r.get(id),name,stats);
    if(node)nodes.set(id,node);
  }
  function build(id) {
    const node=nodes.get(id);
    if(!node)throw Error('Conflicting layer moves. Review each parent.');
    nodes.delete(id);
    return {...node,children:node.children.map(build)};
  }
  const tree=build(remote.id);
  if(nodes.size)throw Error('Conflicting moves left detached layers.');
  return tree;
}

const encode=value=>JSON.stringify(value,null,2)+'\n';
function readLocal(file) {
  if(fs.realpathSync(file)!==file || !fs.statSync(file).isFile())throw Error('Expected local project files.');
  return fs.readFileSync(file,'utf8');
}

// Stage and verify every affected file before replacing the first. Keep originals
// on disk until all renames succeed so a failed later rename can be rolled back.
function commit(changes,verify) {
  const staged=[],installed=[];
  try {
    for(const change of changes) {
      const stem=change.file+'.'+randomUUID();
      const tmp=stem+'.tmp', backup=stem+'.before';
      staged.push({tmp,backup,...change});
      fs.writeFileSync(tmp,change.content,{flag:'wx'});
      fs.writeFileSync(backup,change.before,{flag:'wx'});
    }
    verify();
    for(const entry of staged) {
      if(readLocal(entry.file)!==entry.before)throw Error('Project changed. Send again to review.');
      fs.renameSync(entry.tmp,entry.file);
      installed.push(entry);
    }
  } catch(error) {
    for(const entry of installed.reverse()) {
      try { fs.renameSync(entry.backup,entry.file); }
      catch { entry.keep=true; }
    }
    throw error;
  } finally {
    for(const entry of staged) {
      fs.rmSync(entry.tmp,{force:true});
      if(!entry.keep)fs.rmSync(entry.backup,{force:true});
    }
  }
}

// Disconnect the source while retaining the imported screens and their references.
export function disconnectImport(dir,sourceId) {
  const root=fs.realpathSync(dir);
  const files=['figma-specs.json','flowstage.json'].map(name=>{
    const file=path.join(root,name),before=readLocal(file);
    return {file,before,data:JSON.parse(before)};
  });
  const [specs,manifest]=files.map(f=>f.data);
  if(!specs.connection || specs.sourceId!==sourceId || sourceId!=='rest:'+manifest.figma?.file)
    throw Error('The connected file changed.');
  delete specs.sourceId;
  delete specs.connection;
  delete manifest.figma.file;
  if(!Object.keys(manifest.figma).length)delete manifest.figma;
  commit(files.map(({file,before,data})=>({file,before,content:encode(data)})),()=>{});
  return {structure:true};
}

// Keep bounded, in-memory undo history per running workspace. Restoring an
// older revision is allowed only while the saved content is still current.
export function editableSession(dir) {
  const stack=[];
  const list=()=>stack.map(({id,at,count})=>({id,at,count}));
  return body=>{
    if(body.history===true) return {history:list()};
    if(body.undo) {
      const entry=stack[0];
      if(!entry || entry.id!==body.undo) throw Error('Only the latest update can be undone.');
      const restore=entry.files.map(({file,before,after})=>{
        const current=readLocal(file);
        if(hash(current)!==after)throw Error('Project changed since the update. Undo paused to preserve your edits.');
        return {file,before:current,content:before};
      });
      commit(restore,()=>{});
      stack.shift();
      return {restored:entry.count,history:list()};
    }
    const result=updateEditable(dir,body,entry=>{
      stack.unshift({...entry,at:Date.now(),id:randomUUID()});
      let size=0;
      for(const item of stack) {
        size+=item.files.reduce((n,f)=>n+Buffer.byteLength(f.before),0);
        if(size>32*1024*1024 || stack.indexOf(item)>=5) {stack.length=stack.indexOf(item);break;}
      }
    });
    if(result.updated)result.history=list();
    return result;
  };
}

export function updateEditable(dir,{sourceId,frames,selected,revision,resolutions,safeOnly,missing=[],scope,inventory},record) {
  const root=fs.realpathSync(dir);
  const file=path.join(root,'app','screens.json'), specs=path.join(root,'figma-specs.json');
  if(!fs.existsSync(specs) || !fs.existsSync(file)) return {rows:[]};
  const original=readLocal(specs), data=JSON.parse(original);
  const current=readLocal(file), screens=JSON.parse(current);
  if(!Array.isArray(screens) || !screens.some(s=>s.tree)) return {rows:[]};
  if(!sourceId || sourceId!==data.sourceId) return {rows:[],notice:data.sourceId?
    'Different Figma file. Open the original file to update screens.':'This import has no source file ID. Create a new editable project to enable updates.'};
  if(!Array.isArray(frames) || !unique(frames.map(f=>f.id))) throw Error('Expected unique frames.');
  const manifestFile=path.join(root,'flowstage.json'), boardFile=path.join(root,'flowstage.board.json');
  const beforeManifest=readLocal(manifestFile), beforeBoard=readLocal(boardFile);
  const manifest=JSON.parse(beforeManifest), board=JSON.parse(beforeBoard);
  const plan=structurePlan(manifest,board,screens,data,frames);
  if(inventory)return {ids:[...plan.known.keys()]};
  if(!Array.isArray(missing) || !unique([...missing,...frames.map(f=>f.id)]))throw Error('Invalid frame inventory.');
  const digest=hash(JSON.stringify([original,current,beforeManifest,beforeBoard,frames,scope,missing]));
  if(selected && digest!==revision) throw Error('Project changed. Send frames again to review.');
  const tokens=editableTokens(data.variables||[]);
  // Older viewers understand PNG crops but have no SVG renderer. Never
  // overwrite an edited index.html or send it artwork it cannot display.
  const viewer=path.join(root,'app','index.html');
  const modern=fs.existsSync(viewer) && readLocal(viewer).includes('layer.svgImage');
  const rows=[], assets=new Map(), updates=new Map();
  const operations=new Map();
  if(scope==='file')for(const id of missing) {
    const known=plan.known.get(id);
    if(!known)continue;
    const {screen,from}=known;
    const row={id:screen.id,title:screen.title,remove:true,safe:false};
    try {
      const op=plan.inspect(from,true);
      if(Buffer.byteLength(current)+Buffer.byteLength(beforeBoard)+Buffer.byteLength(beforeManifest)>32*1024*1024)
        throw Error('Project exceeds undo capacity. Remove this screen manually.');
      if(!equal(screen.tree,screen.figmaBase || editableLayers(from,tokens,modern)))throw Error('Screen has local layer edits.');
      row.summary=op.changes.join(' · ');
      operations.set(screen.id,op);
      updates.set(screen.id,null);
    } catch(error) {row.conflict=error.message;}
    rows.push(row);
  }
  for(const frame of frames) {
    const known=plan.known.get(frame.id);
    const id=plan.ids.get(frame.id);
    const screen=known?.screen || {id,title:String(frame.name||id),path:'#/'+id};
    const row={id,title:screen.title};
    try {
      const op=plan.inspect(frame);
      if(op.add && !/^\d+:\d+$/.test(frame.id))throw Error('Select a top-level Figma frame.');
      if(typeof frame.png!=='string' || !frame.png.startsWith('iVBORw0KGgo')) throw Error('Missing preview.');
      const png=Buffer.from(frame.png,'base64'), filename='figma-'+hash(png)+'.png';
      const next=editableLayers(frame,tokens,modern);
      const base=op.add?next:screen.figmaBase || editableLayers(known.from,tokens,modern);
      if(!base || !next || next.id!==frame.id || (!op.add && screen.tree?.id!==frame.id) || base.id!==frame.id)
        throw Error('The root layer no longer matches.');
      const stats={added:0,removed:0,changed:0,stacks:0,details:[],conflicts:[],choices:resolutions?.[id]};
      const tree=op.add?next:mergeTree(base,screen.tree,next,stats);
      const initial=id+'.png';
      if(!/^screen-\d+$/.test(id) || (!op.add && screen.src!==initial && !/^figma-[a-f0-9]{64}\.png$/.test(screen.src)))
        throw Error('Local preview changed.');
      const source=path.join(root,'app',screen.src || initial);
      if(!op.add && fs.realpathSync(source)!==source) throw Error('Expected a local preview.');
      const imageChanged=op.add || hash(fs.readFileSync(source))!==hash(png);
      if(equal(base,next) && !imageChanged && !op.changes.length) continue;
      row.safe=!op.changes.length && !!stats.changed && !stats.review && !stats.conflicts.length && !stats.stacks && !stats.added && !stats.removed;
      row.structural=op.changes.length>0 || stats.stacks>0;
      operations.set(id,op);
      row.details=stats.details;
      if(stats.conflicts.length)row.conflicts=stats.conflicts;
      if(selected?.includes(screen.id) && stats.unresolved) throw Error('Choose a value for every conflict.');
      row.summary=[...op.changes,stats.conflicts.length && stats.conflicts.length+(stats.conflicts.length===1?' conflict':' conflicts'),stats.added && stats.added+' added',stats.removed && stats.removed+' removed',
        stats.stacks && stats.stacks+(stats.stacks===1?' group changed':' groups changed'),stats.changed && stats.changed+(stats.changed===1?' property change':' property changes'),
        imageChanged && 'New preview'].filter(Boolean).join(' · ') || 'Confirm matching changes';
      updates.set(screen.id,{...screen,tree,figmaBase:next,src:imageChanged?filename:screen.src});
      if(imageChanged) assets.set(screen.id,{filename,png});
    } catch(error) { row.conflict=error.message; }
    rows.push(row);
  }
  if(!selected) return {revision:digest,rows,watchable:current.length<=8*1024*1024 && frames.some(f=>plan.known.has(f.id)),notice:rows.length?'':frames.some(f=>plan.known.has(f.id))?
    'Matching editable screens are up to date.':'Select the original imported frames to update screens.'};
  if(safeOnly && (rows.some(row=>!row.safe) || current.length>8*1024*1024)) throw Error('Manual review required.');
  if(!Array.isArray(selected) || !selected.length || !unique(selected) || selected.some(id=>!updates.has(id)))
    throw Error('Choose available screens only.');
  for(const id of selected)operations.get(id).apply(updates.get(id));
  const routes=screens.map(s=>selected.includes(s.id)?updates.get(s.id):s).filter(Boolean);
  for(const id of selected)if(operations.get(id).add)routes.push(updates.get(id));
  plan.validate();
  const removed=new Set(selected.filter(id=>operations.get(id).remove));
  if(routes.some(r=>r.links?.some(link=>removed.has(link.to))))throw Error('Disconnect incoming links before removing this screen.');
  const changes=[{file,before:current,content:encode(routes)}];
  if(!equal(manifest,JSON.parse(beforeManifest)))changes.push({file:manifestFile,before:beforeManifest,content:encode(manifest)});
  if(!equal(board,JSON.parse(beforeBoard)))changes.push({file:boardFile,before:beforeBoard,content:encode(board)});
  for(const id of selected) {
    const asset=assets.get(id);
    if(!asset) continue;
    const dest=path.join(root,'app',asset.filename);
    if(!fs.existsSync(dest)) {
      // A partial file under its final hash would block every later retry.
      // Only remove a file that this attempt created exclusively.
      const fd=fs.openSync(dest,'wx');
      try {
        try { fs.writeFileSync(fd,asset.png); }
        finally { fs.closeSync(fd); }
      } catch(error) {
        fs.rmSync(dest,{force:true});
        throw error;
      }
    } else if(fs.realpathSync(dest)!==dest || !fs.readFileSync(dest).equals(asset.png)) throw Error('Preview collision.');
  }
  commit(changes,()=>{
    if(readLocal(specs)!==original || readLocal(manifestFile)!==beforeManifest || readLocal(boardFile)!==beforeBoard)
      throw Error('Project changed. Send frames again to review.');
  });
  record?.({files:changes.map(({file,before,content})=>({file,before,after:hash(content)})),count:selected.length});
  return {updated:selected.length,structure:changes.length>1};
}
