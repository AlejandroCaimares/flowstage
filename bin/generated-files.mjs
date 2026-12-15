import fs from 'node:fs';
import path from 'node:path';
import { checkManifest } from './manifest.mjs';

export function appRoot(project,m) {
  if (!m.app) throw new Error('Choose an app project.');
  if (!m.app.serve) {
    const pkg = JSON.parse(fs.readFileSync(path.join(project,'package.json'),'utf8'));
    if (!m.app.url || !(pkg.dependencies?.vite || pkg.devDependencies?.vite)) throw new Error('Use a static app or Vite project.');
  }
  const root = fs.realpathSync(path.resolve(project,m.app.serve || '.'));
  if (!root.startsWith(fs.realpathSync(project)+path.sep) && root!==fs.realpathSync(project)) throw new Error('Serve folder must be inside this project.');
  return root;
}

export function saveNewFiles(manifest,original,m,files) {
  const {errs} = checkManifest(m);
  if (errs.length) throw new Error(errs[0]);
  const created=[];
  const temp=manifest+'.'+crypto.randomUUID()+'.tmp';
  try {
    for (const [file,html] of files) {
      const fd=fs.openSync(file,'wx');
      created.push(file);
      try { fs.writeFileSync(fd,html); } finally { fs.closeSync(fd); }
    }
    fs.writeFileSync(temp,JSON.stringify(m,null,2)+'\n',{flag:'wx',mode:fs.statSync(manifest).mode});
    if (fs.readFileSync(manifest,'utf8')!==original) throw new Error('Manifest changed. Try again.');
    fs.renameSync(temp,manifest);
  } catch (error) {
    for (const file of created) fs.rmSync(file,{force:true});
    throw error;
  } finally { fs.rmSync(temp,{force:true}); }
}
