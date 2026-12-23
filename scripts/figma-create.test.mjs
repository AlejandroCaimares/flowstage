import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { homeServer } from '../bin/home.mjs';
import { addLocation } from '../bin/projects.mjs';
import { editableSession, updateEditable } from '../bin/figma-update.mjs';
import { createFromPlugin } from '../bin/figma-create.mjs';
import { checkManifest } from '../bin/manifest.mjs';

const png='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
const frame={id:'1:2',name:'Account',page:'Mobile',pageId:'1:0',x:0,y:0,w:390,h:844,png,layers:[],links:[]};
const temp=async t=>{
  const root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'fs-figma-home-')));
  t.after(()=>fs.rm(root,{recursive:true,force:true}));
  return root;
};

test('Figma creation restricts destinations, preserves links and refuses collisions',async t=>{
  const root=await temp(t), parent=path.join(root,'location');
  await fs.mkdir(parent);
  const data={name:'Brew',parent,frames:[{...frame,links:[{to:'1:3',x:10,y:10,w:50,h:50}]},{...frame,id:'1:3'}]};
  await assert.rejects(createFromPlugin({...data,parent:root},[parent]),/location/);
  await fs.symlink(root,path.join(parent,'outside'));
  await assert.rejects(createFromPlugin({...data,parent:path.join(parent,'outside')},[parent]),/location/);
  const dir=await createFromPlugin(data,[parent]);
  await assert.rejects(createFromPlugin(data,[parent]),/already exists/);
  const m=JSON.parse(await fs.readFile(path.join(dir,'flowstage.json')));
  assert.equal(m.screens[0].figmaNodeId,'1:2');
  assert.equal(m.flows.length,1);
  await assert.rejects(fs.stat(path.join(dir,'comments.json')),/ENOENT/);
});

test('Home creates, starts and pairs an agent project once', {timeout:30000},async t=>{
  const parent=await temp(t);
  process.env.FLOWSTAGE_HOME=path.join(parent,'registry');
  await addLocation(parent);
  const server=await homeServer({port:0,checkManifest});
  const base='http://127.0.0.1:'+server.address().port;
  const post=(url,data)=>fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)}).then(r=>r.json());
  let id;
  try {
    for(const f of ['figma.html','figma-start.js','figma-wire.js'])assert.equal((await fetch(base+'/'+f)).status,200);
    const key='a'.repeat(48);
    assert.equal((await post(base+'/api/figma-link',{key})).ok,true);
    const project=await post(base+'/api/figma-create',{parent,name:'Brew ☕',agent:true,frames:[frame]});
    assert.ok(project.id,project.error);
    id=project.id;
    const store=JSON.parse(await fs.readFile(path.join(parent,'brew/comments.json')));
    assert.equal(store.comments[0].task.to,'agent');
    let boot;
    for(let i=0;i<100;i++){
      boot=await fetch(base+'/api/projects/'+id+'/boot').then(r=>r.json());
      if(boot.ready || boot.error)break;
      await new Promise(r=>setTimeout(r,120));
    }
    assert.ok(boot.ready,boot.error||boot.log);
    const link=()=>post(boot.url+'__fs/link',{fromHome:true});
    assert.equal((await link()).key,project.pairing);
    assert.notEqual((await link()).key,project.pairing);
  } finally {
    if(id)await post(base+'/api/projects/'+id+'/stop',{});
    server.close();
  }
});

test('editable import keeps design data out of the HTML, maps aliases and links and falls back per frame',async t=>{
  const parent=await temp(t);
  const bounds={x:0,y:0,w:390,h:844};
  const layers=[
    {id:'1:2',type:'FRAME',bounds,layout:'VERTICAL',gap:8},
    {id:'2:3',parent:'1:2',type:'INSTANCE',bounds:{...bounds,h:40},mainComponent:{set:{name:'Button'},variants:{Tone:'Primary'}}},
    {id:'2:4',parent:'2:3',type:'TEXT',bounds:{x:260,y:10,w:110,h:20},constraints:{horizontal:'MAX'},
      text:'</script><script>alert(1)</script>',bindings:{fills:[{id:'b'}]},fills:[{type:'SOLID',color:{r:1,g:0,b:0}}]}
  ];
  const variables=[{id:'a',name:'color/red',type:'COLOR',values:{m:{r:1,g:0,b:0}}},
    {id:'b',name:'color/brand',type:'COLOR',values:{m:{type:'VARIABLE_ALIAS',id:'a'}}}];
  const frames=[{...frame,layers,links:[{node:'2:3',to:'1:3',x:0,y:0,w:390,h:40}]},{...frame,id:'1:3'}];
  const dir=await createFromPlugin({parent,name:'Editable',frames,variables,editable:true},[parent]);
  const read=file=>fs.readFile(path.join(dir,'app',file),'utf8');
  const [first,second]=JSON.parse(await read('screens.json'));
  assert.equal(first.tree.style.flexDirection,'column');
  const button=first.tree.children[0], label=button.children[0];
  assert.equal(button.component,'Button');
  assert.equal(button.variant,'Tone=Primary');
  assert.equal(first.links[0].node,button.id);
  assert.equal(label.style.right,'20px');
  assert.equal(label.text,layers[2].text);
  assert.match(label.style.color,/var\(--color-brand, #ff0000\)/);
  assert.match(await read('variables.css'),/--color-brand: var\(--color-red\)/);
  assert.doesNotMatch(await read('index.html'),/alert\(1\)/);
  assert.equal(second.tree,undefined);
});


async function editableFixture(t) {
  const parent=await temp(t);
  const bounds={x:0,y:0,w:390,h:844};
  const layers=[
    {id:frame.id,type:'FRAME',bounds,layout:'VERTICAL',gap:8},
    ...['A','B'].map(name=>({id:name,parent:frame.id,type:'TEXT',bounds:{...bounds,h:40},name,text:name}))
  ];
  const packet={sourceId:'file-a',frames:[{...frame,layers}]};
  const dir=await createFromPlugin({parent,name:'Review',...packet,editable:true},[parent]);
  const file=path.join(dir,'app','screens.json');
  const read=async()=>JSON.parse(await fs.readFile(file,'utf8'));
  async function edit(fn) {
    const screens=await read();
    fn(screens[0].tree);
    await fs.writeFile(file,JSON.stringify(screens));
  }
  const preview=()=>updateEditable(dir,packet);
  const apply=({revision})=>updateEditable(dir,{...packet,revision,selected:['screen-1']});
  return {dir,packet,layers,edit,read,preview,apply};
}

test('refresh matches file and frame, preserves local edits and advances the comparison point',async t=>{
  const {dir,packet,layers,edit,read,preview,apply}=await editableFixture(t);
  await edit(tree=>tree.children[0].text='Local');
  assert.deepEqual(preview().rows,[]);
  layers.push({...layers[1],id:'C',text:'New'});
  layers.splice(2,1);
  layers[0].gap=18;
  assert.equal(updateEditable(dir,{...packet,sourceId:'other'}).rows.length,0);
  const plan=preview();
  assert.match(plan.rows[0].summary,/1 added.*1 removed/);
  assert.equal(apply(plan).updated,1);
  const [screen]=await read();
  assert.deepEqual(screen.tree.children.map(n=>n.text),['Local','New']);
  assert.equal(screen.tree.style.gap,'18px');
  assert.deepEqual(preview().rows,[]);
  layers[2].text='Again';
  apply(preview());
  assert.deepEqual((await read())[0].tree.children.map(n=>n.text),['Local','Again']);
  layers[1].text='Remote';
  assert.equal(preview().rows[0].conflicts[0].local,'Local');
  assert.throws(()=>apply(preview()),/available/);
});

test('refresh rejects stale reviews, deletions of edited layers and changed prototype destinations',async t=>{
  const {packet,layers,edit,preview,apply}=await editableFixture(t);
  layers.splice(1,1);
  const old=preview();
  await edit(tree=>tree.children[0].text='Keep me');
  assert.throws(()=>apply(old),/changed/);
  assert.match(preview().rows[0].conflict,/both sides/);
  packet.frames[0].links=[{node:'B',to:'3:4'}];
  assert.match(preview().rows[0].conflict,/links/);
});

test('updated previews keep original assets, with no repeated update on an unchanged send',async t=>{
  const {packet,dir,read,preview,apply}=await editableFixture(t);
  const old=(await read())[0].src;
  packet.frames[0].png=Buffer.concat([Buffer.from(png,'base64'),Buffer.from('test')]).toString('base64');
  apply(preview());
  const src=(await read())[0].src;
  assert.match(src,/^figma-[a-f0-9]+\.png$/);
  assert.equal(await fs.readFile(path.join(dir,'app',old),'base64'),png);
  assert.deepEqual(preview().rows,[]);
});

test('choose individual values on both sides and undo only an unchanged saved revision',async t=>{
  const {dir,packet,layers,edit,read}=await editableFixture(t);
  const session=editableSession(dir);
  await edit(tree=>{tree.children[0].text='Local A';tree.children[1].text='Local B';});
  layers[1].text='Remote A';
  layers[2].text='Remote B';
  const before=await read();
  const {revision,rows}=session(packet);
  assert.equal(rows[0].conflicts.length,2);
  const apply=values=>session({...packet,revision,selected:['screen-1'],resolutions:{'screen-1':values}});
  assert.throws(()=>apply(['remote']),/available/);
  assert.deepEqual(await read(),before);
  const result=apply(['local','remote']);
  assert.deepEqual((await read())[0].tree.children.map(n=>n.text),['Local A','Remote B']);
  assert.equal(session(packet).rows.length,0);
  assert.equal(result.history.length,1);
  session({undo:result.history[0].id});
  assert.deepEqual(await read(),before);
  const again=apply(['remote','remote']);
  await edit(tree=>tree.children[0].text='After sync');
  assert.throws(()=>session({undo:again.history[0].id}),/preserve/);
  assert.equal((await read())[0].tree.children[0].text,'After sync');
});

test('automatic updates allow simple edits and reject structural or conflicting batches',async t=>{
  const {dir,packet,layers,preview,edit}=await editableFixture(t);
  const auto=()=>updateEditable(dir,{...packet,revision:preview().revision,selected:['screen-1'],safeOnly:true});
  layers[1].text='Changed';
  assert.equal(preview().rows[0].safe,true);
  assert.equal(auto().updated,1);
  layers.push({...layers[1],id:'new'});
  assert.equal(preview().rows[0].safe,false);
  assert.throws(auto,/Manual review/);
  layers.pop();
  await edit(tree=>tree.children[0].text='Mine');
  layers[1].text='Theirs';
  assert.equal(preview().rows[0].safe,false);
  assert.throws(auto,/Manual review/);
});

test('review adds and links a new frame, updates layout in place and undoes all affected files',async t=>{
  const {dir,packet,read}=await editableFixture(t);
  const session=editableSession(dir);
  const state=async()=>Promise.all(['app/screens.json','flowstage.json','flowstage.board.json','figma-specs.json']
    .map(name=>fs.readFile(path.join(dir,name),'utf8')));
  const original=await state();
  const [a]=packet.frames;
  const b={...a,id:'4:2',name:'Checkout',x:510,pageId:'4:0',page:'Checkout page',
    layers:[{...a.layers[0],id:'4:2'}]};
  a.name='Profile'; a.w=410; a.x=45; a.localY=80;
  a.links=[{node:'B',name:'Continue',to:b.id,x:5,y:10,w:30,h:30}];
  packet.frames.push(b);
  const review=session(packet);
  assert.equal(review.rows.length,2);
  assert.ok(review.rows.every(r=>r.structural && !r.safe));
  const save=selected=>session({...packet,revision:review.revision,selected});
  assert.throws(()=>save(['screen-1']),/linked screens/);
  assert.deepEqual(await state(),original);
  const result=save(['screen-1','screen-2']);
  const [routes,manifest,board]= (await state()).map(JSON.parse);
  assert.equal(manifest.devices['device-screen-1'].w,410);
  assert.equal(manifest.screens[0].title,'Profile');
  assert.equal(manifest.screens[1].figmaNodeId,'4:2');
  assert.equal(routes[0].links[0].path,'#/screen-2');
  assert.equal(manifest.flows[0].steps[0].do.goto,'#/screen-2');
  assert.equal(board.pages[0].items[0].x,45);
  assert.equal(board.pages[0].items[0].y,80);
  assert.equal(board.pages[1].items[0].screen,'screen-2');
  assert.deepEqual(session(packet).rows,[]);
  assert.deepEqual(session({...packet,inventory:true}).ids,[a.id,b.id]);
  session({undo:result.history[0].id});
  assert.deepEqual(await state(),original);
  assert.equal((await read()).length,1);
});

test('only confirmed removals are offered, preserving the start screen, links and local edits',async t=>{
  const {dir,packet,read}=await editableFixture(t);
  const session=editableSession(dir);
  const [a]=packet.frames;
  const b={...a,id:'4:3',name:'Other',x:500,layers:[{...a.layers[0],id:'4:3'}]};
  const add={...packet,frames:[b]};
  session({...add,revision:session(add).revision,selected:['screen-2']});
  assert.equal(session({...packet,scope:'file'}).rows.length,0);
  assert.equal(session({...packet,scope:'selection',missing:[b.id]}).rows.length,0);
  const remove={...packet,scope:'file',missing:[b.id]};
  const review=session(remove);
  assert.equal(review.rows[0].remove,true);
  assert.match(session({...add,scope:'file',missing:[a.id]}).rows[0].conflict,/start/);
  const result=session({...remove,revision:review.revision,selected:['screen-2']});
  assert.equal((await read()).length,1);
  session({undo:result.history[0].id});
  const routes=await read();
  routes[1].tree.name='Local edit';
  await fs.writeFile(path.join(dir,'app/screens.json'),JSON.stringify(routes));
  assert.match(session(remove).rows[0].conflict,/local layer edits/);
});

test('structural plans reject stale board contents and local renames',async t=>{
  const {dir,packet,apply,preview}=await editableFixture(t);
  packet.frames[0].name='New name';
  const plan=preview();
  await fs.appendFile(path.join(dir,'flowstage.board.json'),'\n');
  assert.throws(()=>apply(plan),/changed/);
  const file=path.join(dir,'flowstage.json');
  const manifest=JSON.parse(await fs.readFile(file,'utf8'));
  manifest.screens[0].title='Local title';
  await fs.writeFile(file,JSON.stringify(manifest));
  assert.match(preview().rows[0].conflict,/renamed locally/);
});

test('a Figma layer moved to a new container retains locally edited text',async t=>{
  const {layers,edit,preview,apply,read}=await editableFixture(t);
  await edit(tree=>tree.children[0].text='Local text');
  layers[1].parent='container';
  layers.splice(1,0,{...layers[0],parent:frame.id,id:'container',name:'Footer'});
  const plan=preview();
  assert.equal(plan.rows[0].structural,true);
  apply(plan);
  const footer=(await read())[0].tree.children[0];
  assert.equal(footer.id,'container');
  assert.equal(footer.children[0].text,'Local text');
  assert.deepEqual(preview().rows,[]);
});

test('a destination added separately can be linked later without losing original screen IDs',async t=>{
  const parent=await temp(t);
  const a={...frame,layers:[{id:frame.id,type:'FRAME',bounds:{x:0,y:0,w:390,h:844}}],
    links:[{node:frame.id,name:'Next',to:'5:7',x:0,y:0,w:100,h:60}]};
  const b={...a,id:'5:7',name:'Next',links:[],layers:[{...a.layers[0],id:'5:7'}]};
  const dir=await createFromPlugin({name:'Separate',parent,frames:[a],editable:true,sourceId:'file'},[parent]);
  const session=editableSession(dir);
  const save=(frame,id)=>{
    const packet={frames:[frame],sourceId:'file'};
    const {rows,revision}=session(packet);
    assert.equal(rows[0].conflict,undefined);
    session({...packet,revision,selected:[id]});
    assert.deepEqual(session(packet).rows,[]);
  };
  save(b,'screen-2');
  save(a,'screen-1');
  const remove={scope:'file',frames:[a],missing:[b.id],sourceId:'file'};
  assert.throws(()=>session({...remove,revision:session(remove).revision,selected:['screen-2']}),/linked screens/);
});

test('interrupted preview writes preserve the current route and allow retry',async t=>{
  const {default:disk}=await import('node:fs');
  const {packet,dir,read,preview,apply}=await editableFixture(t);
  const before=await read();
  packet.frames[0].png=Buffer.concat([Buffer.from(png,'base64'),Buffer.from('updated')]).toString('base64');
  const plan=preview();
  const write=disk.writeFileSync;
  const fail=t.mock.method(disk,'writeFileSync',(file,bytes,...args)=>{
    if(typeof file!=='number')return write(file,bytes,...args);
    write(file,bytes.subarray(0,5));
    throw Error('Interrupted preview');
  });
  assert.throws(()=>apply(plan),/Interrupted preview/);
  fail.mock.restore();
  assert.deepEqual(await read(),before);
  assert.equal((await fs.readdir(path.join(dir,'app'))).some(f=>/^figma-.*\.png$/.test(f)),false);
  apply(plan);
  assert.deepEqual(preview().rows,[]);
});
