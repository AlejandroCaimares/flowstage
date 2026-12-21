import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { checkComponentsConfig, galleryStories } from '../host/components-core.js';
import { discover, writeGallery } from '../bin/discovery.mjs';
import { createScreens } from '../bin/pattern-screens.mjs';
import { generateElement } from '../bin/generate-element.mjs';
import { commitPull, history, undoPull } from '../bin/library-history.mjs';
import { pixelChanges } from '../host/visual-history.js';

function fixture(t,m) {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'fs-workflows-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const file=name=>path.join(dir,name);
  const write=(name,data)=>fs.writeFileSync(file(name),typeof data==='string' ? data : JSON.stringify(data));
  const read=name=>fs.readFileSync(file(name),'utf8');
  write('flowstage.json',m);
  return {dir,file,read,write};
}

for (const framework of ['vue','svelte']) test(framework+' previews import local code, provider setup and a declared shared package',async t=>{
  const {dir,file,write,read}=fixture(t,{app:{url:'http://localhost:5100'},components:{packages:{'@team/ui':['Avatar']},props:{Avatar:{label:'Ana'}}}});
  write('package.json',{dependencies:{[framework]:'*',vite:'*','@team/ui':'*'}});
  fs.mkdirSync(file('src'));
  write('src/flowstage.preview.js','export function fixture() { return {}; }');
  write('src/Badge.'+framework,framework==='vue' ? '<script setup lang="ts">defineProps<{ title: string }>()</script>' : '<script>export let title="hello";</script>');
  const report=await discover(dir);
  assert.equal(report.framework,framework);
  assert.equal(report.results[0].props[0].key,'title');
  await writeGallery(dir,report);
  const html=read('flowstage-gallery.html');
  for (const match of ['@team/ui','src/Badge.'+framework,'src/flowstage.preview.js','Ana',framework==='vue'?'app.mount':'Svelte']) assert.ok(html.includes(match));
  write('package.json',{});
  await assert.rejects(discover(dir),/declared dependency/);
});

test('invalid package, framework and setup are rejected',()=>{
  assert.equal(checkComponentsConfig({framework:'other',packages:{'../ui':['card']},setup:'../secret.ts'}).length,3);
});

test('template generation uses real project tokens, preserves the original gallery and escapes labels',t=>{
  const {dir,write,read,file}=fixture(t,{app:{serve:'.'},components:{gallery:'#/{name}',names:['Logo']}});
  fs.mkdirSync(file('tokens'));
  write('tokens/theme.tokens.json',{ink:{$type:'color',$value:'#111111'},paper:{$type:'color',$value:'#ffffff'}});
  const spec={name:'OrderButton',kind:'button',label:'</script>',bindings:{color:'ink',background:'paper'}};
  assert.throws(()=>generateElement(dir,{...spec,bindings:{color:'missing'}}),/project token/);
  generateElement(dir,spec);
  assert.match(read('flowstage-OrderButton.js'),/var\(--ink\)/);
  assert.ok(!read('flowstage-OrderButton.html').includes('"</script>"'));
  const stories=galleryStories(JSON.parse(read('flowstage.json')).components);
  assert.deepEqual(stories.map(s=>s.path),['#/Logo','/flowstage-OrderButton.html']);
  assert.throws(()=>generateElement(dir,spec),/new component name/);
});

test('screen writes are exclusive and preserve props, routes, links and step order',t=>{
  const {dir,write,read,file}=fixture(t,{app:{serve:'.'},components:{gallery:'#/{name}',names:['Logo'],props:{Logo:{text:'Example'}}}});
  const instances=[{type:'component',story:'gallery:Logo',name:'Logo',x:0,y:0,w:220,h:120,args:{text:'Hello world'},theme:'dark'}];
  write('flowstage.board.json',{version:1,pages:[{id:'main',name:'Main',items:[]}],patterns:['A','B'].map(id=>({id,name:id,instances}))});
  const input={title:'Review',ids:['B','A']};
  const original=read('flowstage.json');
  write('flowstage-review-2.html','existing');
  assert.throws(()=>createScreens(dir,input),/EEXIST/);
  assert.equal(read('flowstage.json'),original);
  assert.equal(read('flowstage-review-2.html'),'existing');
  assert.ok(!fs.existsSync(file('flowstage-review-1.html')));
  fs.unlinkSync(file('flowstage-review-2.html'));
  createScreens(dir,input);
  const m=JSON.parse(read('flowstage.json'));
  assert.deepEqual(m.flows[0].steps.map(s=>s.title),['B','A']);
  assert.equal(m.screens[0].links[0].to,m.screens[1].id);
  assert.match(read('flowstage-review-1.html'),/fs.text=Hello\+world#\/Logo/);
  assert.match(read('flowstage-review-1.html'),/data-fs="next"/);
});

test('recovery protects edited files and restores original bytes and newly added files together',t=>{
  const library={id:'core',version:'v1'};
  const {dir,file,write,read}=fixture(t,{library});
  const prior=process.env.FLOWSTAGE_HOME;
  process.env.FLOWSTAGE_HOME=file('.local');
  t.after(()=>{ if(prior) process.env.FLOWSTAGE_HOME=prior; else delete process.env.FLOWSTAGE_HOME; });
  write('guide.md','before');
  commitPull(dir,new Map([['guide.md','after'],['added.md','new']]),library,{...library,version:'v2'});
  const [{id}]=history(dir);
  write('added.md','mine');
  assert.throws(()=>undoPull(dir,id),/changed/);
  assert.equal(read('guide.md'),'after');
  write('added.md','new');
  undoPull(dir,id);
  assert.equal(read('guide.md'),'before');
  assert.ok(!fs.existsSync(file('added.md')));
  assert.deepEqual(history(dir),[]);
  fs.symlinkSync(file('guide.md'),file('link'));
  assert.throws(()=>commitPull(dir,new Map([['link','unsafe']]),library,library),/Linked path/);
});

test('visual diff counts changed pixels once and respects channel tolerance',()=>{
  const a=[0,2,3,255,10,20,30,255], b=[1,3,4,255,10,20,30,255];
  assert.equal(pixelChanges(a,b).count,1);
  assert.equal(pixelChanges(a,b,1).count,0);
  assert.throws(()=>pixelChanges(a,[]),/dimensions/);
});

test('new guide saves create the docs folder and refuse collisions and traversal',async t=>{
  const {saveGuide}=await import('../bin/docs.mjs');
  const {dir,read}=fixture(t,{});
  const data={path:'guide.md',original:null,markdown:'# Guide'};
  await saveGuide(dir,data);
  await assert.rejects(saveGuide(dir,{...data,markdown:'changed'}),/already/);
  await assert.rejects(saveGuide(dir,{...data,path:'../other.md'}),/filename/);
  assert.equal(read('docs/guide.md'),data.markdown);
});

test('rollback keeps later project edits and respects pinning',t=>{
  const library={id:'core',version:'v1'}, next={...library,version:'v2'};
  const {dir,file,write,read}=fixture(t,{library});
  const prior=process.env.FLOWSTAGE_HOME;
  process.env.FLOWSTAGE_HOME=file('.local');
  t.after(()=>{ if(prior) process.env.FLOWSTAGE_HOME=prior; else delete process.env.FLOWSTAGE_HOME; });
  commitPull(dir,new Map([['flowstage.json',JSON.stringify({library:next})]]),library,next);
  const [{id}]=history(dir);
  write('flowstage.json',{name:'New',library:{...next,pinned:true}});
  assert.throws(()=>undoPull(dir,id),/unpin/);
  write('flowstage.json',{name:'New',library:{...next,pinned:false}});
  undoPull(dir,id);
  assert.deepEqual(JSON.parse(read('flowstage.json')),{name:'New',library});
});

test('button set exposes its state selector and toggles and keeps instance props in the live URL',async()=>{
  const {componentUrl}=await import('../host/components-core.js');
  const config=JSON.parse(fs.readFileSync(new URL('../examples/barista/flowstage.json',import.meta.url))).components;
  assert.deepEqual(checkComponentsConfig(config),[]);
  const button=galleryStories(config).find(s=>s.id==='gallery:PrimaryButton');
  const states=button.controls.find(c=>c.key===button.axis);
  assert.deepEqual(states.options,['Default','Hover','Pressed','Focus','Disabled','Loading']);
  assert.equal(button.controls.filter(c=>c.type==='toggle').length,4);
  const url=new URL(componentUrl(button,null,p=>'http://localhost/app/'+p,{state:'Focus',icon:false,label:'Save & close'}));
  assert.equal(url.hash,'#/__components?name=PrimaryButton');
  assert.deepEqual(Object.fromEntries(url.searchParams),{'fs.label':'Save & close','fs.state':'Focus','fs.icon':'false'});
  assert.ok(checkComponentsConfig({...config,sets:{PrimaryButton:{axis:'state',options:['Hover','Hover']}}}).length);
});

test('Brew groups reusable controls, product components and composite blocks without changing source names',async()=>{
  const {catalogEntries,groupStories}=await import('../host/components-core.js');
  const config=JSON.parse(fs.readFileSync(new URL('../examples/barista/flowstage.json',import.meta.url))).components;
  const stories=catalogEntries(galleryStories(config),config.catalog);
  const groups=groupStories(stories);
  assert.deepEqual([...groups].map(([k,v])=>[k,v.length]),[['Primitives',13],['Product components',10],['Blocks',3]]);
  for (const s of groups.get('Primitives')) {
    const axis=s.controls.find(c=>c.key===s.axis);
    assert.ok(axis.options.includes(axis.default),s.title);
    assert.ok(s.controls.length>1);
  }
  for (const s of stories) for (const part of s.entry.parts || []) assert.ok(stories.some(p=>p.id===part));
  assert.equal(stories[0].group,'Actions');
  assert.ok(checkComponentsConfig({catalog:{'gallery:Button':{kind:'other'}}}).length);
  assert.ok(checkComponentsConfig({catalog:{'gallery:Button':{kind:'block',parts:['gallery:Button']}}}).length);
});

test('a component viewport prioritizes visible controls and counts repeated selections once',async()=>{
  const {chooseLiveFrames}=await import('../host/live-frames-core.js');
  const cards=Array.from({length:16},(_,id)=>({id,box:{x:10*id,y:0,w:8,h:30}}));
  const result=chooseLiveFrames({cards,viewport:{x:0,y:0,w:160,h:100},zoom:1,limit:16,forced:[0,0,1]});
  assert.equal(result.keep.size,16);
});

test('Brew detail pages resolve their declared source symbols, stylesheets and screen references',async()=>{
  const {sourceExcerpt,screenReferences}=await import('../host/component-reference.js');
  const root=new URL('../examples/barista/',import.meta.url);
  const manifest=JSON.parse(fs.readFileSync(new URL('flowstage.json',root)));
  for(const [id,entry] of Object.entries(manifest.components.catalog)){
    const source=fs.readFileSync(new URL(entry.file,root),'utf8');
    const excerpt=sourceExcerpt(source,entry.symbol);
    assert.ok(excerpt.found,id);
    assert.ok(excerpt.code.includes(entry.symbol));
    assert.ok(fs.existsSync(new URL(entry.styles,root)));
    assert.equal(screenReferences(manifest,{entry}).length,entry.screens?.length || 0);
  }
  const entry=manifest.components.catalog['gallery:PrimaryButton'];
  const uses=screenReferences(manifest,{entry},[{id:'cart'}]);
  assert.deepEqual(uses.map(s=>s.id).sort(),['cart','item','kiosk-item','queue-new','queue-preparing','queue-ready','status-ready']);
  assert.equal(uses.find(s=>s.id==='cart').origin,'Detected');
  assert.equal(uses.find(s=>s.id==='item').origin,'Declared');
});

test('source excerpts are bounded and catalog paths must stay project-relative',async()=>{
  const {sourceExcerpt}=await import('../host/component-reference.js');
  const code='// Header\nexport function Card() {\n  return 2;\n}\nfunction Next() {}';
  assert.deepEqual(sourceExcerpt(code,'Card'),{line:2,code:'export function Card() {\n  return 2;\n}',found:true});
  assert.equal(sourceExcerpt('x\n'.repeat(300),'missing').code.split('\n').length,160);
  for (const file of ['/file.js','../file.js','foo/../file.js','https://example.org/a.js']) {
    assert.ok(checkComponentsConfig({catalog:{'gallery:Card':{kind:'primitive',file}}}).length);
  }
});
