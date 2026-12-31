// A .fig file chosen in Home, or named in the terminal, becomes a project. The file stays on this computer.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { pipeline } from 'node:stream/promises';
import { Transform } from 'node:stream';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { readFig } from './fig-file.mjs';
import { openDesign } from './fig-design.mjs';
import { librarySummary } from './fig-library.mjs';
import { createFromPlugin } from './figma-create.mjs';

export const FIG_LIMIT=1024*1024*1024;

const titleOf=name=>path.basename(String(name || '')).replace(/\.fig$/i,'').replace(/[\x00-\x1f]/g,'').trim().slice(0,120);

// Large files take seconds to decode, so Home reads them off its own thread.
if(!isMainThread && workerData?.fig) {
  try {
    const {file,ids}=workerData.fig, fig=readFig(fs.readFileSync(file)), design=openDesign(fig);
    parentPort.postMessage({ok:ids?design.read(ids,{library:true}):{name:titleOf(fig.name),frames:design.list()}});
  } catch(e) { parentPort.postMessage({error:e.message}); }
}
function read(file,ids) {
  return new Promise((resolve,reject)=>{
    const worker=new Worker(new URL(import.meta.url),{workerData:{fig:{file,ids}}});
    worker.once('message',m=>{ m.error?reject(Error(m.error)):resolve(m.ok); worker.terminate(); });
    worker.once('error',e=>reject(Error(e.code==='ERR_WORKER_OUT_OF_MEMORY'?'This .fig file is too large to read. Save a copy with fewer pages and try again.':'Could not read this .fig file.')));
    worker.once('exit',()=>reject(Error('Could not read this .fig file.')));
  });
}

async function inspect(file,filename) {
  const {name,frames}=await read(file);
  if(!frames.length)throw Error('No visible frames found in this file.');
  return {name:titleOf(filename) || name || 'Figma project',total:frames.length,
    frames:frames.map(f=>({id:f.id,name:f.name,page:f.page,pageId:f.pageId,w:f.w,h:f.h,picked:true}))};
}

async function build(file,filename,{ids,name,parent,agent,unique=true},locations) {
  const info=await inspect(file,filename);
  const chosen=Array.isArray(ids) && ids.length?ids:info.frames.filter(f=>f.picked).map(f=>f.id);
  const {frames,variables,images,missing,fonts,components,styles,sections}=await read(file,chosen);
  const dir=await createFromPlugin({parent,name:name || info.name,frames,variables,editable:true,agent:agent===true,unique},locations,null,
    {file:(titleOf(filename) || info.name)+'.fig',images,components,styles,sections});
  return {dir,library:librarySummary({components,styles,variables}),imported:frames.length,total:info.total,missing,fonts};
}

/** The terminal route: one file, one project. */
export async function importFig(file,options) {
  if(!fs.statSync(file,{throwIfNoEntry:false})?.isFile())throw Error('No .fig file at '+file);
  return build(file,file,options,[options.parent]);
}

/** Home keeps an uploaded file only until its project exists, another file replaces it, or Home stops. */
export function figUploads() {
  let current=null, folder=null;
  const drop=()=>{ if(current)fs.rmSync(current.file,{force:true}); current=null; };
  process.once('exit',()=>{ if(folder)fs.rmSync(folder,{recursive:true,force:true}); });
  return {
    async receive(req,filename) {
      if(Number(req.headers['content-length'])>FIG_LIMIT)throw Error('This .fig file is over 1 GB. Save a copy with fewer pages and try again.');
      folder ||= fs.mkdtempSync(path.join(os.tmpdir(),'flowstage-fig-'));
      const id=crypto.randomBytes(16).toString('hex'), file=path.join(folder,id+'.fig');
      let size=0;
      const limit=new Transform({transform(chunk,_,done) { size+=chunk.length; done(size>FIG_LIMIT?Error('This .fig file is over 1 GB.'):null,chunk); }});
      try {
        await pipeline(req,limit,fs.createWriteStream(file,{mode:0o600,flags:'wx'}));
        const info=await inspect(file,filename);
        drop();
        current={id,file,filename};
        return {id,...info};
      } catch(e) { fs.rmSync(file,{force:true}); throw e; }
    },
    async create(body,locations) {
      const upload=current;
      if(!upload || upload.id!==body.upload)throw Error('Choose the .fig file again.');
      const result=await build(upload.file,upload.filename,body,locations);
      if(current===upload)drop();
      return result;
    }
  };
}
