import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { discover, galleryPlan, writeGallery } from '../bin/discovery.mjs';
import { componentUrl, galleryStories, checkComponentsConfig } from '../host/components-core.js';
import { checkBoard, serializeBoard, knownBoardItem } from '../host/board-core.js';
import { insertPattern, savePattern } from '../host/patterns-core.js';
import { healthRows } from '../host/health-core.js';
import { resizeAnnotation } from '../host/annotation-core.js';
import { paletteResults } from '../host/palette-core.js';

async function temp(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(),'fs-studio-'));
  t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  return dir;
}
const badge = `interface Props { label: string; disabled?: boolean; count: number }
export default function Badge({label}: Props) {return <Icon color="var(--accent)">{label}</Icon>}`;
test('source scan ignores dependency, hidden, test and linked files and extracts simple props',async t=>{
  const dir = await temp(t);
  for (const root of ['src','node_modules','.private']) {
    await fs.mkdir(path.join(dir,root));
    await fs.writeFile(path.join(dir,root,'Badge.tsx'),badge);
  }
  await fs.writeFile(path.join(dir,'Badge.test.tsx'),badge);
  await fs.writeFile(path.join(dir,'.gitignore'),'ignored.tsx');
  await fs.writeFile(path.join(dir,'ignored.tsx'),badge);
  await fs.symlink(path.join(dir,'src'),path.join(dir,'link'));
  const {results} = await discover(dir);
  assert.equal(results.length,1);
  assert.deepEqual(results[0].uses,['Icon']);
  assert.deepEqual(results[0].tokens,['--accent']);
  assert.equal(results[0].entry,'default');
  assert.deepEqual(results[0].props.map(p=>p.required),[true,false,true]);
  await fs.writeFile(path.join(dir,'flowstage.json'),JSON.stringify({name:'X',app:{url:'http://localhost:5000'}}));
  await fs.writeFile(path.join(dir,'package.json'),JSON.stringify({dependencies:{react:'19','react-dom':'19',vite:'7'}}));
  const result = await writeGallery(dir,{results});
  assert.deepEqual(result.previews,['Badge']);
  const m = JSON.parse(await fs.readFile(path.join(dir,'flowstage.json')));
  assert.deepEqual(checkComponentsConfig(m.components),[]);
  assert.equal(m.components.props.Badge.count,1);
  assert.match(await fs.readFile(path.join(dir,'flowstage-gallery.html'),'utf8'),/src\/Badge.tsx/);
  await assert.rejects(writeGallery(dir,{results}),/existing gallery/);
});
test('complex required props are skipped and gallery controls are scoped to declared keys',()=>{
  const {config,skipped} = galleryPlan([{name:'Complex',file:'Card.tsx',props:[{key:'a',required:true}]}]);
  assert.equal(skipped.length,1);
  assert.equal(config.names.length,0);
  const [s] = galleryStories({gallery:'#/gallery?name={name}',names:['Card'],props:{Card:{price:1}}});
  const url = new URL(componentUrl(s,null,p=>'http://localhost/app/'+p,{price:0,other:1}));
  assert.equal(url.search,'?fs.price=0');
  assert.equal(url.hash,'#/gallery?name=Card');
  assert.ok(checkComponentsConfig({props:{Card:{a:[]}}}).length);
});
const item = {type:'component',id:'one',name:'Card',story:'gallery:Card',w:220,h:140,x:10,y:20,args:{price:1},theme:'dark'};
const board = {version:1,pages:[{id:'main',name:'Main',items:[item]}]};
test('instances and reusable patterns round trip with independent coordinates and fresh ids',()=>{
  assert.ok(knownBoardItem(item));
  const saved = savePattern(board,'Pair',[item,{...item,id:'two',x:260}]);
  const copied = insertPattern(saved,saved.patterns[0].id,'main',{x:-5,y:500});
  const round = JSON.parse(serializeBoard(copied.board));
  assert.deepEqual(checkBoard(round,[]).errs,[]);
  assert.equal(round.pages[0].items[2].x,245);
  assert.equal(round.pages[0].items[2].theme,'dark');
  assert.equal(resizeAnnotation(item,'e',30,0).h,140);
  round.pages[0].items[0].args = {nested:[]};
  assert.ok(checkBoard(round,[]).errs.length);
  saved.patterns[0].instances[0].id = 'hijack';
  assert.ok(checkBoard(saved,[]).errs.length);
});
test('health distinguishes missing data from zero issues and palette finds document body text',()=>{
  assert.equal(healthRows({},null,null,board)[1].total,null);
  const rows = healthRows({stories:[]},{docs:[]},{tokens:[]},board);
  assert.equal(rows[1].items.length,1);
  assert.equal(rows[0].total,0);
  assert.equal(paletteResults([{id:'doc',label:'Guide',group:'Docs',body:'color rules'}],'Color rules').length,1);
});
test('linked pulls block edited files, detached copies carry no sync metadata',async t=>{
  const dir = await temp(t);
  process.env.FLOWSTAGE_HOME = path.join(dir,'home');
  const {addSystem,connectProject,pullLibrary} = await import('../bin/design-systems.mjs');
  const lib = path.join(dir,'source');
  await fs.mkdir(path.join(lib,'docs'),{recursive:true});
  await fs.writeFile(path.join(lib,'docs','hello.md'),'Original');
  const system = await addSystem({kind:'folder',ref:lib});
  for (const mode of ['linked','detached']) {
    const project = path.join(dir,mode);
    await fs.mkdir(project);
    await fs.writeFile(path.join(project,'flowstage.json'),'{}');
    const {library} = await connectProject(project,system,mode);
    const doc = path.join(project,'docs','hello.md');
    assert.equal(await fs.readFile(doc,'utf8'),'Original');
    if (mode==='linked') {
      await fs.writeFile(doc,'Mine');
      assert.match((await pullLibrary(project)).error,/edited/);
      assert.equal(await fs.readFile(doc,'utf8'),'Mine');
    } else {
      assert.equal(library,null);
      await assert.rejects(fs.stat(path.join(project,'.flowstage-library')));
    }
  }
});

test('Markdown saves keep concurrent edits and reject paths outside docs',async t=>{
  const {saveGuide} = await import('../bin/docs.mjs');
  const dir = await temp(t);
  await fs.mkdir(path.join(dir,'docs'));
  const file = path.join(dir,'docs','usage.md');
  await fs.writeFile(file,'first');
  const data = {path:'usage.md',original:'first',markdown:'second'};
  await saveGuide(dir,data);
  await assert.rejects(saveGuide(dir,data),/changed on disk/);
  await assert.rejects(saveGuide(dir,{...data,path:'../usage.md'}),/unavailable/);
  assert.equal(await fs.readFile(file,'utf8'),'second');
});

test('multiple generated imports form a valid JavaScript module',async ()=>{
  const { spawnSync } = await import('node:child_process');
  const { html } = galleryPlan(['Card','Badge'].map(name=>({name,file:name+'.tsx',entry:'default',props:[]})));
  const code = html.split('<script type="module">')[1].split('</script>')[0];
  const result = spawnSync(process.execPath,['--input-type=module','--check'],{input:code,encoding:'utf8'});
  assert.equal(result.status,0,result.stderr);
});

test('reference catalogs remain separate from pinned primary files',async t=>{
  const dir = await temp(t);
  process.env.FLOWSTAGE_HOME = path.join(dir,'home');
  const {addSystem,connectProject,setLibraryOptions,libraryReferences,pullLibrary} = await import('../bin/design-systems.mjs');
  const project = path.join(dir,'project');
  await fs.mkdir(project);
  await fs.writeFile(path.join(project,'flowstage.json'),'{}');
  const ids = [];
  for (const name of ['Base','Extras']) {
    const root = path.join(dir,name);
    await fs.mkdir(path.join(root,'docs'),{recursive:true});
    await fs.writeFile(path.join(root,'docs',name+'.md'),name);
    const system = await addSystem({kind:'folder',ref:root});
    ids.push(system.id);
    if (name==='Base') await connectProject(project,system);
  }
  await setLibraryOptions(project,{refs:[ids[1]],pinned:true});
  assert.deepEqual((await libraryReferences(project))[0].guides,['Extras.md']);
  assert.deepEqual(await fs.readdir(path.join(project,'docs')),['Base.md']);
  assert.match((await pullLibrary(project)).error,/pinned/i);
  await assert.rejects(setLibraryOptions(project,{refs:[ids[0]],pinned:false}),/another/);
});

test('platform values preserve channel order and the ramp keeps the source',async ()=>{
  const {colorExpressions,colorRamp} = await import('../host/color-tools.js');
  const result = colorExpressions('#1144ee80');
  assert.equal(result.CSS,'#1144EE80');
  assert.equal(result.Compose,'Color(0x801144EE)');
  assert.equal(result.Flutter,result.Compose);
  assert.equal(colorRamp(result.CSS).find(r=>r.step===500).value,result.CSS);
  assert.equal(colorExpressions('var(--color)'),null);
});
