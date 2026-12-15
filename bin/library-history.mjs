import { isDeepStrictEqual } from 'node:util';
import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import { homeDir, idFor, MANIFEST, readList } from './projects.mjs';

const folder = project=>path.join(homeDir(),'pull-history',idFor(project));
const digest = bytes=>bytes == null ? null : crypto.createHash('sha256').update(bytes).digest('hex');
const read = file=>fs.existsSync(file) ? fs.readFileSync(file) : null;
function destination(project,rel) {
  if (path.isAbsolute(rel) || rel.split(/[\\/]/).some(p=>!p || p==='..' || p==='.')) throw new Error('Invalid library path.');
  let file = project;
  for (const part of rel.split('/')) {
    file=path.join(file,part);
    if (fs.lstatSync(file,{throwIfNoEntry:false})?.isSymbolicLink()) throw new Error('Linked path cannot be updated: '+rel);
  }
  return file;
}

function replace(file,bytes) {
  if (bytes==null) return fs.unlinkSync(file);
  fs.mkdirSync(path.dirname(file),{recursive:true});
  const tmp = file+'.'+crypto.randomUUID()+'.tmp';
  try {
    fs.writeFileSync(tmp,bytes,{flag:'wx',mode:fs.statSync(file,{throwIfNoEntry:false})?.mode ?? 0o644});
    fs.renameSync(tmp,file);
  } finally { fs.rmSync(tmp,{force:true}); }
}

// Stage changes before applying them. Keep only changed files in the local recovery journal.
export function commitPull(project,changes,link,next) {
  const dir = folder(project);
  const files = [];
  for (const [rel,bytes] of changes) {
    const file = destination(project,rel);
    const before = read(file);
    if (digest(before)!==digest(bytes)) files.push({rel,file,before,bytes});
  }
  if (!files.length) return;
  const id = Date.now()+'-'+crypto.randomUUID();
  const journal = path.join(dir,id);
  fs.mkdirSync(journal,{recursive:true,mode:0o700});
  const meta = {id,next,library:link.id,from:link.version,to:next.version,at:new Date().toISOString(),files:[]};
  for (const [i,f] of files.entries()) {
    if (f.before) fs.writeFileSync(path.join(journal,String(i)),f.before);
    meta.files.push({rel:f.rel,prior:digest(f.before),after:digest(f.bytes)});
  }
  const applied=[];
  try {
    for (const f of files) { replace(f.file,f.bytes); applied.push(f); }
    fs.writeFileSync(path.join(journal,'meta.json'),JSON.stringify(meta));
  } catch (err) {
    for (const f of applied.reverse()) replace(f.file,f.before);
    throw err;
  }
}

export function history(project) {
  const dir = folder(project);
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).sort().reverse().flatMap(id=>{
    const file=path.join(dir,id,'meta.json');
    if (!fs.existsSync(file)) return [];
    const m=JSON.parse(fs.readFileSync(file,'utf8'));
    const {next,...summary}=m;
    return [{...summary,files:m.files.map(f=>f.rel)}];
  });
}

export function undoPull(project,id) {
  if (!id || history(project)[0]?.id!==id) throw new Error('Only the most recent pull can be restored. Refresh history.');
  const dir=path.join(folder(project),id);
  const meta=JSON.parse(fs.readFileSync(path.join(dir,'meta.json'),'utf8'));
  const manifest=JSON.parse(fs.readFileSync(path.join(project,MANIFEST),'utf8'));
  if (manifest.library?.id!==meta.library || manifest.library?.pinned) throw new Error('Check the connected library and unpin before restoring.');
  const changes = meta.files.map(({rel,prior,after},i)=>{
    const file=destination(project,rel), current=read(file), before=read(path.join(dir,String(i)));
    if (rel===MANIFEST && digest(current)!==after && before && digest(before)===prior && meta.next &&
        isDeepStrictEqual({...manifest.library,pinned:false},{...meta.next,pinned:false})) {
      // Retain independent project edits made after the pull.
      const restored={...manifest,library:JSON.parse(before).library};
      return {file,current,before:Buffer.from(JSON.stringify(restored,null,2)+'\n')};
    }
    if (digest(current)!==after || digest(before)!==prior) throw new Error('Restore stopped because a file changed: '+rel);
    return {file,current,before};
  });
  const applied=[];
  try {
    for (const f of changes) { replace(f.file,f.before); applied.push(f); }
    fs.renameSync(path.join(dir,'meta.json'),path.join(dir,'restored.json'));
  } catch(err) {
    for (const f of applied.reverse()) replace(f.file,f.current);
    throw err;
  }
}

export async function consumers(id) {
  if (!id) return [];
  const out=[];
  for (const project of (await readList()).projects) {
    try {
      const m=JSON.parse(fs.readFileSync(path.join(project.path,MANIFEST),'utf8'));
      if (m.library?.id===id || m.libraryRefs?.includes(id)) out.push({name:m.name,version:m.library?.id===id ? m.library.version : 'reference',pinned:!!m.library?.pinned});
    } catch {}
  }
  return out;
}
