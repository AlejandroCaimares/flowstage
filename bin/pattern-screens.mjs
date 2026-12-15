import { appRoot, saveNewFiles } from './generated-files.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { checkManifest } from './manifest.mjs';
import { checkBoard } from '../host/board-core.js';
import { galleryStories, componentUrl } from '../host/components-core.js';

const escape = text => String(text).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('"','&quot;');
const slug = name => name.toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'').slice(0,60);
function page(pattern, stories, entry, next) {
  const width = Math.max(1,...pattern.instances.map(i=>i.x+i.w));
  const height = Math.max(...pattern.instances.map(i=>i.y+i.h));
  const frames = pattern.instances.map(i=>{
    const story = stories.find(s=>s.id===i.story);
    if (!story) throw new Error('Connect a project gallery preview for '+i.story+' first.');
    const base = 'https://app.invalid/';
    const url = new URL(componentUrl(story,null,p=>new URL(p,base+entry).href,i.args || {}));
    if (url.origin!==new URL(base).origin) throw new Error('Expected a local preview.');
    const env = escape(JSON.stringify({theme:i.theme}));
    return '<iframe title="'+escape(i.name || story.title)+'" name="fs:'+env+'" src=".'+escape(url.pathname+url.search+url.hash)+
      '" style="left:'+i.x/width*100+'%;top:'+i.y+'px;width:'+i.w/width*100+'%;height:'+i.h+'px"></iframe>';
  });
  return `<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escape(pattern.name)}</title>
<style>
body{margin:0 auto;max-width:${width}px;font:16px system-ui}
main{position:relative;height:${height}px}
iframe{position:absolute;border:0}
a{display:block;padding:1rem;text-align:center}
@media(max-width:${width-1}px){main{height:auto}iframe{display:block;position:static;width:100%!important}}
</style>
<main>${frames.join('\n')}</main>
${next ? '<a data-fs="next" href=".'+next.path+'">Continue to '+escape(next.title)+'</a>' : ''}
</html>\n`;
}

export function createScreens(project,{ids,title}) {
  if (!Array.isArray(ids) || !ids.length || new Set(ids).size!==ids.length || typeof title!=='string' || !slug(title)) throw new Error('Choose patterns and a title with letters or numbers.');
  const manifest = path.join(project,'flowstage.json');
  const original = fs.readFileSync(manifest,'utf8');
  const m = JSON.parse(original);
  const board = JSON.parse(fs.readFileSync(path.join(project,'flowstage.board.json'),'utf8'));
  const errors = [...checkManifest(m).errs,...checkBoard(board,(m.screens || []).map(s=>s.id)).errs];
  if (errors.length) throw new Error(errors[0]);
  if (!m.components?.gallery || !m.app) throw new Error('Screen creation requires an app with a component gallery.');
  const root=appRoot(project,m);
  const id = 'flowstage-'+slug(title);
  if (m.flows?.some(f=>f.id===id)) throw new Error('A flow already has this name.');
  const stories = galleryStories(m.components);
  const patterns = ids.map(key=>{
    const pattern = board.patterns?.find(p=>p.id===key);
    if (!pattern) throw new Error('Save the pattern before creating screens.');
    return pattern;
  });
  const screens = patterns.map((p,index)=>{
    const key = id+'-'+(index+1);
    return {id:key,title:p.name,path:'/'+key+'.html',...(index+1<ids.length && {links:[{to:id+'-'+(index+2),target:'next'}]})};
  });
  const files = screens.map((s,i)=>[path.join(root,s.path),page(patterns[i],stories,m.app.entry || 'index.html',screens[i+1])]);
  m.screens = [...(m.screens || []),...screens];
  m.flows = [...(m.flows || []),{id,title:title.trim(),surfaces:[{id:'main',path:screens[0].path}],
    steps:screens.map(s=>({title:s.title,do:{goto:s.path}}))}];
  saveNewFiles(manifest,original,m,files);
  return {id,screens};
}
