import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import vm from 'node:vm';
import { cloudImporter,cloudSession } from '../bin/figma-cloud.mjs';
import { editableSession } from '../bin/figma-update.mjs';
import { figmaAuthorization,designRequest } from '../bin/figma.mjs';
import { homeServer } from '../bin/home.mjs';
import { addLocation } from '../bin/projects.mjs';

const url='https://www.figma.com/design/abcdef/Test?node-id=1-2';
const png='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
const box={x:100,y:20,width:390,height:844};
const frame={id:'1:2',name:'Welcome',type:'FRAME',absoluteBoundingBox:box,children:[
  {id:'1:3',name:'Heading',type:'TEXT',characters:'Start',style:{fontSize:22,lineHeightPx:26},transitionNodeID:'1:4',
    absoluteBoundingBox:{...box,x:120,y:48,width:200,height:32}}
]};
function fixture() {
  const data={name:'Store',version:'1',document:{children:[{id:'1:0',name:'Mobile',type:'CANVAS',children:[
    structuredClone(frame),{...frame,id:'1:4',name:'Shop',children:[],absoluteBoundingBox:{...box,x:550}}]}]}};
  const request=async route=>{
    if(/^files\/abcdef(\?|$)/.test(route))return data;
    if(route.startsWith('images/abcdef?'))return {images:{'1:2':png,'1:4':png}};
    throw Error('Denied');
  };
  return {data,request,cloud:cloudImporter(request,async value=>value)};
}
async function temp(t) {
  const root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'fs-cloud-')));
  const env={...process.env};
  process.env.FLOWSTAGE_HOME=path.join(root,'home');
  delete process.env.FIGMA_TOKEN;
  t.after(async()=>{process.env=env;await fs.rm(root,{recursive:true,force:true});});
  return root;
}
test('Home previews the linked selection and creates a full editable project',async t=>{
  const parent=await temp(t);
  await addLocation(parent);
  const {cloud}=fixture();
  const server=await homeServer({port:0,cloud});
  t.after(()=>server.close());
  const post=async (action,body,origin)=>fetch('http://127.0.0.1:'+server.address().port+'/api/design/'+action,
    {method:'POST',headers:{'Content-Type':'application/json',...(origin && {origin})},body:JSON.stringify(body)});
  assert.equal((await post('preview',{url},'https://example.org')).status,403);
  assert.equal((await post('preview',{url:'https://example.org/design/abcdef'})).status,400);
  const preview=await (await post('preview',{url})).json();
  assert.deepEqual(preview.frames.map(f=>f.picked),[true,false]);
  const input={url,parent,name:'Store',ids:preview.frames.map(f=>f.id),all:true,agent:true};
  assert.equal((await post('create',{...input,version:'old'})).status,400);
  const result=await (await post('create',input)).json();
  assert.ok(result.id,result.error);
  assert.match(result.warning,/Variable/);
  const app=JSON.parse(await fs.readFile(path.join(parent,'store/app/screens.json')));
  assert.equal(app[0].links[0].to,'screen-2');
  assert.equal(app[0].tree.children[0].style.left,'20px');
  assert.equal(app[0].tree.children[0].text,'Start');
  await fs.access(path.join(parent,'store/comments.json'));
});
test('Cloud session checks revisions, resolves conflicting values and supports undo',async t=>{
  const parent=await temp(t);
  const {cloud,data,request}=fixture();
  const {dir}=await cloud.create({url,parent,name:'Demo',ids:['1:2']},[parent]);
  const editable=editableSession(dir), session=cloudSession(dir,editable,cloud,request);
  assert.deepEqual((await session({action:'review'})).rows,[]);
  const file=path.join(dir,'app/screens.json');
  const screens=JSON.parse(await fs.readFile(file));
  screens[0].tree.children[0].text='Go';
  await fs.writeFile(file,JSON.stringify(screens));
  const outgoing=await session({action:'outgoing'});
  assert.equal(outgoing.edits[0].before,'Start');
  const draft=await session({action:'outgoing',drafts:[{target:'screen-1-layer-1%3A3',path:'/app/#/screen-1',props:{text:{to:'Draft'}}}]});
  assert.equal(draft.edits[0].after,'Draft');
  data.document.children[0].children[0].children[0].characters='Open';
  const plan=await session({action:'review'});
  assert.equal(plan.rows[0].conflicts[0].local,'Go');
  const apply={action:'apply',selected:['screen-1'],revision:plan.revision,resolutions:{'screen-1':['remote']}};
  await assert.rejects(session({...apply,safeOnly:true}),/Manual review/);
  data.version='2';
  await assert.rejects(session(apply),/Figma changed/);
  const next=await session({action:'review'});
  const result=await session({...apply,revision:next.revision});
  assert.equal(JSON.parse(await fs.readFile(file))[0].tree.children[0].text,'Open');
  editable({undo:result.history[0].id});
  assert.equal(JSON.parse(await fs.readFile(file))[0].tree.children[0].text,'Go');
  await session({action:'disconnect'});
  await assert.rejects(session({action:'status'}),/not connected/);
  assert.equal(JSON.parse(await fs.readFile(file))[0].tree.children[0].text,'Go');
});
test('OAuth validates single-use state, refreshes and only sends bearer to Figma',async t=>{
  await temp(t);
  process.env.FIGMA_CLIENT_ID='local';
  process.env.FIGMA_CLIENT_SECRET='fixture';
  const auth=figmaAuthorization(4400);
  const params=new URL(auth.start().url).searchParams;
  assert.equal(params.get('code_challenge_method'),'S256');
  params.set('code','sample');
  const original=global.fetch;
  t.after(()=>{global.fetch=original;});
  global.fetch=async (url,init)=>{
    assert.ok(url.startsWith('https://api.figma.com/v1/'));
    if(url.endsWith('/token'))return Response.json({access_token:'first',refresh_token:'refresh',expires_in:5});
    if(url.endsWith('/refresh'))return Response.json({access_token:'second',expires_in:3600});
    assert.equal(init.headers.Authorization,'Bearer second');
    return Response.json({ok:true});
  };
  await auth.finish(params);
  await assert.rejects(auth.finish(params),/expired/);
  assert.deepEqual(await designRequest('files/abcdef'),{ok:true});
});
test('a saved Figma app turns on sign-in, privately and across restarts',async t=>{
  const dir=await temp(t);
  const saved={id:process.env.FIGMA_CLIENT_ID,secret:process.env.FIGMA_CLIENT_SECRET};
  delete process.env.FIGMA_CLIENT_ID;delete process.env.FIGMA_CLIENT_SECRET;
  t.after(()=>{for(const [k,v] of [['FIGMA_CLIENT_ID',saved.id],['FIGMA_CLIENT_SECRET',saved.secret]])if(v)process.env[k]=v;});
  const {figmaCmd,credentialsFile,forgetToken,oauthReady}=await import('../bin/figma.mjs');
  const c={green:s=>s,dim:s=>s,yellow:s=>s}, out=[], log=console.log;
  assert.equal(oauthReady(),false);
  await assert.rejects(figmaCmd({_:['figma','new',url],into:dir},{c}),/figma app/);
  await assert.rejects(figmaCmd({_:['figma','app']},{c,stdin:async()=>'only-one'}),/Client secret/);
  console.log=s=>out.push(s);
  try {await figmaCmd({_:['figma','app']},{c,stdin:async()=>'app-id\nhidden-value\n'});}
  finally {console.log=log;}
  assert.doesNotMatch(out.join(),/hidden-value/);
  assert.equal((await fs.stat(credentialsFile())).mode & 0o777,0o600);
  assert.equal(new URL(figmaAuthorization(4400).start().url).searchParams.get('client_id'),'app-id');
  await forgetToken();
  assert.equal(oauthReady(),true);
});
test('plugin requires selected original frames and rejects diverged edits',async()=>{
  const parent={id:'1:2'},text={id:'1:3',parent,name:'Heading',type:'TEXT',characters:'Start',fontName:{}};
  const replies=[];
  const figma={showUI(){},currentPage:{selection:[]},getNodeByIdAsync:async()=>text,loadFontAsync:async()=>{},commitUndo(){},ui:{postMessage:m=>replies.push(m)}};
  vm.runInNewContext(await fs.readFile('figma-plugin/code.js','utf8'),{figma,__html__:''});
  const run=async()=>{await figma.ui.onmessage({action:'sourceEdits',file:'abcdef',edits:[
    {frame:'1:2',id:'1:3',name:'Heading',prop:'text',before:'Start',after:'Go'}]});return replies.pop();};
  assert.equal((await run()).type,'error');
  figma.currentPage.selection=[parent];
  assert.equal((await run()).type,'sourceSaved');
  assert.equal(text.characters,'Go');
  assert.equal((await run()).type,'error');
});
test('whole files use bounded render batches and preserve bindings and variants',async t=>{
  const parent=await temp(t),{data}=fixture();
  data.components={'2:2':{name:'State=Active',componentSetId:'2:1'}};
  data.componentSets={'2:1':{name:'Button'}};
  data.document.children[0].children=Array.from({length:62},(_,i)=>({
    id:'2:'+(10+i),name:'Example '+i,type:'INSTANCE',componentId:'2:2',
    componentProperties:{State:{type:'VARIANT',value:'Active'}},
    absoluteBoundingBox:{...box,x:i*450},
    fills:[{type:'SOLID',color:{r:1,g:0,b:0},boundVariables:{color:{id:'v'}}}]
  }));
  const batches=[];
  const request=async route=>{
    if(route.includes('variables/local'))return {meta:{
      variables:{v:{id:'v',name:'accent',resolvedType:'COLOR',variableCollectionId:'c',valuesByMode:{m:{r:1,g:0,b:0}}}},
      variableCollections:{c:{id:'c',name:'Palette',defaultModeId:'m',modes:[{modeId:'m',name:'Light'}]}}
    }};
    if(route.startsWith('files/'))return data;
    const params=new URLSearchParams(route.split('?')[1]);
    const ids=params.get('ids').split(',');
    batches.push(ids.length);
    assert.equal(params.get('version'),'1');
    return {images:Object.fromEntries(ids.map(id=>[id,png]))};
  };
  const cloud=cloudImporter(request,async value=>value);
  const ids=data.document.children[0].children.map(n=>n.id);
  const {dir}=await cloud.create({url,parent,name:'Large',ids,all:true},[parent]);
  assert.deepEqual(batches,[30,30,2]);
  const first=JSON.parse(await fs.readFile(path.join(dir,'app/screens.json')))[0];
  assert.equal(first.tree.component,'Button');
  assert.equal(first.tree.variant,'State=Active');
  assert.match(first.tree.style.backgroundColor,/var\(--accent/);
});

test('Figma embeds accept file, prototype and frame links without credentials or share parameters',async()=>{
  const {figmaPreview}=await import('../home/figma-preview.js');
  assert.deepEqual(figmaPreview('https://www.figma.com/file/abc123/My-File?node-id=1%3A23&t=private'),{
    name:'My File',
    source:'https://www.figma.com/design/abc123?node-id=1-23',
    desktop:'figma://www.figma.com/design/abc123?node-id=1-23',
    embed:'https://embed.figma.com/design/abc123?embed-host=flowstage&node-id=1-23'
  });
  assert.equal(figmaPreview('https://figma.com/proto/abc123').embed,'https://embed.figma.com/proto/abc123?embed-host=flowstage');
  for(const text of ['','http://figma.com/design/abc123','https://figma.com.example.org/design/abc123',
    'https://foo@www.figma.com/design/abc123','https://figma.com/design/abc123?node-id=bad','javascript:void(0)'])assert.equal(figmaPreview(text),null);
});

test('Home offers Desktop plugin download without a Figma credential',async t=>{
  await temp(t);
  delete process.env.FIGMA_CLIENT_ID;
  const server=await homeServer({port:0});
  t.after(()=>server.close());
  const host='http://127.0.0.1:'+server.address().port;
  const status=await fetch(host+'/api/design/status',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'});
  assert.deepEqual(await status.json(),{connected:false,oauth:false});
  const plugin=await fetch(host+'/figma/plugin.zip');
  assert.equal(plugin.headers.get('content-type'),'application/zip');
  assert.equal(Buffer.from(await plugin.arrayBuffer()).subarray(0,2).toString(),'PK');
});

test('save a public reference before queuing any task, cache only the file cover',async t=>{
  const parent=await temp(t);
  const {publicReferences}=await import('../bin/figma-cloud.mjs');
  const requests=[];
  const references=publicReferences(async (target,options)=>{
    requests.push(target.hostname);
    assert.equal(options.headers,undefined);
    if(target.hostname==='www.figma.com')return Response.redirect('https://s3-alpha.figma.com/cover');
    return new Response(Buffer.from(png,'base64'));
  });
  const cover=await references.preview(url);
  assert.equal(cover.image,'data:image/png;base64,'+png);
  const dir=await references.create({url:url+'&t=private',parent,name:'Reference'},[parent]);
  assert.deepEqual(requests,['www.figma.com','s3-alpha.figma.com']);
  const manifest=JSON.parse(await fs.readFile(path.join(dir,'flowstage.json')));
  assert.equal(manifest.figma.reference,'https://www.figma.com/design/abcdef?node-id=1-2');
  assert.equal(manifest.screens[0].figmaNodeId,'1:2');
  assert.deepEqual((await fs.readFile(path.join(dir,'app/figma-cover.png'))).toString('base64'),png);
  await assert.rejects(fs.access(path.join(dir,'comments.json')),/ENOENT/);
  await assert.rejects(references.create({url,parent,name:'Reference'},[parent]),/exists/);
});

test('private links still save a reference, third-party thumbnail redirects are ignored',async t=>{
  const parent=await temp(t);
  const {publicReferences}=await import('../bin/figma-cloud.mjs');
  const requests=[];
  const references=publicReferences(async target=>{
    requests.push(target.hostname);
    return Response.redirect('https://example.com/external');
  });
  const dir=await references.create({url,parent,name:'Private'},[parent]);
  assert.deepEqual(requests,['www.figma.com']);
  assert.equal(JSON.parse(await fs.readFile(path.join(dir,'figma-reference.json'))).cover,null);
});

test('links work without a scheme and on branches, other Figma links say what to paste',async()=>{
  const {figmaPreview,figmaLinkProblem}=await import('../home/figma-preview.js');
  assert.equal(figmaPreview('figma.com/design/abc123').source,'https://www.figma.com/design/abc123');
  const branch=figmaPreview('https://www.figma.com/design/abc123/branch/def456/My-App?node-id=1-2');
  assert.equal(branch.source,'https://www.figma.com/design/def456?node-id=1-2');
  assert.equal(branch.name,'My App');
  assert.equal(figmaPreview('https://www.figma.com/board/abc123/Notes'),null);
  assert.match(figmaLinkProblem('https://www.figma.com/board/abc123/Notes'),/design file/);
  assert.match(figmaLinkProblem('https://www.figma.com/community/file/123'),/duplicate/);
  assert.match(figmaLinkProblem('App.fig'),/choose it with the button/);
});

test('link imports keep dividers and gradients, and crop masks, rotated and flipped layers',async()=>{
  const {data,request}=fixture(), routes=[];
  const cloud=cloudImporter(async route=>{routes.push(route);return request(route);},async value=>value);
  const at={x:120,y:100,width:100,height:50};
  const color={r:1,g:0,b:0,a:1}, stops=[{position:0,color},{position:1,color}];
  const paint=(type,...points)=>({type,gradientStops:stops,gradientHandlePositions:points.map(([x,y])=>({x,y}))});
  data.document.children[0].children[0].children=[
    {id:'3:1',name:'Divider',type:'LINE',absoluteBoundingBox:{...at,height:0},absoluteRenderBounds:{...at,height:1}},
    {id:'3:2',name:'Badge',type:'RECTANGLE',rotation:.5,absoluteBoundingBox:at},
    {id:'3:3',name:'Avatar',type:'GROUP',absoluteBoundingBox:at,children:[{id:'3:4',name:'Mask',type:'ELLIPSE',isMask:true,absoluteBoundingBox:at}]},
    {id:'3:5',name:'Across',type:'RECTANGLE',absoluteBoundingBox:at,relativeTransform:[[1,0,20],[0,1,80]],fills:[paint('GRADIENT_LINEAR',[0,.5],[1,.5],[0,1])]},
    {id:'3:6',name:'Down',type:'RECTANGLE',absoluteBoundingBox:at,fills:[paint('GRADIENT_LINEAR',[.5,0],[.5,1],[0,0])]},
    {id:'3:7',name:'Glow',type:'RECTANGLE',absoluteBoundingBox:at,fills:[paint('GRADIENT_RADIAL',[.5,.5],[1,.5],[.5,1])]},
    {id:'3:11',name:'Logo',type:'VECTOR',absoluteBoundingBox:at,fillGeometry:[{path:'M0 0L100 0L100 50Z',windingRule:'NONZERO'}],fills:[paint('GRADIENT_LINEAR',[.5,0],[.5,1],[0,0])]},
    {id:'3:9',name:'Button',type:'INSTANCE',cornerRadius:8,absoluteBoundingBox:at,fillGeometry:[{path:'M0 0L100 0L100 50Z',windingRule:'NONZERO'}],
      children:[{id:'3:10',name:'Label',type:'TEXT',characters:'Buy',absoluteBoundingBox:at}]},
    {id:'3:8',name:'Flipped',type:'VECTOR',relativeTransform:[[-1,0,20],[0,1,80]],absoluteBoundingBox:at}
  ];
  const {frames}=await cloud.snapshot(url,{ids:['1:2']},true);
  assert.equal(new URLSearchParams(routes[0].split('?')[1]).get('ids'),'1:2');
  const {editableLayers,editableTokens}=await import('../host/figma-editable.js');
  const layers=Object.fromEntries(editableLayers(frames[0],editableTokens([])).children.map(l=>[l.name,l]));
  assert.equal(layers.Divider.style.height,'1px');
  for(const name of ['Divider','Badge','Avatar','Flipped','Logo'])assert.equal(layers[name].crop,true,name);
  assert.deepEqual(layers.Avatar.children,[]);
  // Frames come with an outline as well. They keep their contents.
  assert.equal(layers.Button.vector,undefined);
  assert.equal(layers.Button.children[0].text,'Buy');
  assert.match(layers.Across.style.backgroundImage,/^linear-gradient\(90deg, .* 0%, .* 100%\)$/);
  assert.match(layers.Down.style.backgroundImage,/^linear-gradient\(180deg, .* 0%, .* 100%\)$/);
  assert.match(layers.Glow.style.backgroundImage,/^radial-gradient\(ellipse 50% 50% at 50% 50%/);
});

test('the preview shows neighbours of the linked frame, not only that frame',async()=>{
  const preview=await fixture().cloud.preview(url);
  assert.deepEqual(preview.frames.map(f=>!!f.png),[true,true]);
});

test('one click imports what the link points at, queues the build and never stops on a taken name',async t=>{
  const parent=await temp(t), {cloud,data}=fixture();
  const readJson=async file=>JSON.parse(await fs.readFile(file));
  const input={url,parent,name:'Store',unique:true};
  const first=await cloud.create({...input,agent:true},[parent]);
  assert.equal(first.imported,1);
  assert.equal((await readJson(path.join(first.dir,'flowstage.json'))).screens[0].figmaNodeId,'1:2');
  assert.equal((await readJson(path.join(first.dir,'comments.json'))).comments[0].task.to,'agent');
  const again=await cloud.create(input,[parent]);
  assert.equal(path.basename(again.dir),'store-2');
  assert.equal((await readJson(path.join(again.dir,'flowstage.json'))).name,'Store 2');
  // A layer inside a frame brings in its frame; a file link brings in every frame.
  assert.deepEqual((await cloud.choose('https://www.figma.com/design/abcdef/T?node-id=1-3')).ids,['1:2']);
  const whole=await cloud.choose('https://www.figma.com/design/abcdef/T');
  assert.deepEqual([whole.ids,whole.all],[['1:2','1:4'],true]);
  data.document.children[0].children=Array.from({length:62},(_,i)=>({...frame,id:'5:'+i,children:[]}));
  const large=await cloud.choose('https://www.figma.com/design/abcdef/T');
  assert.deepEqual([large.ids.length,large.all,large.total],[62,true,62]);
});
test('a rate limit partway waits and continues, and an unnamed link takes the file name',async t=>{
  const parent=await temp(t),{request}=fixture();
  let limited=0;
  const cloud=cloudImporter(async route=>{
    if(route.startsWith('images/') && !limited++)throw Object.assign(Error('Figma rate limit reached.'),{retryAfter:0.01});
    return request(route);
  },async value=>value);
  const {dir,imported}=await cloud.create({url,parent,name:'Figma project'},[parent]);
  assert.deepEqual([imported,limited,JSON.parse(await fs.readFile(path.join(dir,'flowstage.json'))).name],[1,2,'Store']);
});

test('a link brings components, styles and sections, and only pictures what layers cannot show',async t=>{
  const parent=await temp(t), {data}=fixture(), routes=[];
  const at=(x,y,width,height)=>({absoluteBoundingBox:{x,y,width,height}}), solid=(r,g,b)=>[{type:'SOLID',color:{r,g,b,a:1}}];
  const home=data.document.children[0].children[0];
  home.children[0].fills=solid(1,0,0);
  Object.assign(home.children[0],{styles:{fill:'S:1',text:'S:2'}});
  data.styles={'S:1':{name:'Brand/Red'},'S:2':{name:'Title'}};
  data.document.children[0].children[0]={id:'2:1',name:'Flow A',type:'SECTION',...at(0,0,600,900),fills:solid(0,0,0),children:[home]};
  const kit={...data,componentSets:{'6:1':{description:'Main action'}},components:{},document:{children:[{id:'6:0',name:'Kit',type:'CANVAS',backgroundColor:{r:1,g:1,b:1,a:1},children:[
    {id:'6:1',name:'Button',type:'COMPONENT_SET',...at(0,0,300,100),fills:solid(0,0,.2),children:[
      {id:'6:2',name:'State=Default, Size=Large',type:'COMPONENT',...at(10,10,100,40),fills:solid(0,0,1),children:[]},
      {id:'6:3',name:'State=Pressed, Size=Large',type:'COMPONENT',...at(10,60,100,40),fills:solid(0,0,.5),children:[]}]},
    {id:'6:4',name:'Logo',type:'COMPONENT',...at(400,0,40,40),children:[{id:'6:5',name:'Mark',type:'RECTANGLE',rotation:.5,...at(405,5,20,20)}]}]}]}};
  const cloud=cloudImporter(async route=>{
    routes.push(route);
    if(route.includes('variables'))throw Error('Denied');
    if(route.startsWith('images/'))return {images:Object.fromEntries(new URLSearchParams(route.split('?')[1]).get('ids').split(',').map(id=>[id,png]))};
    return /depth=4|6%3A1/.test(route)?kit:data;
  },async value=>value);
  const made=await cloud.create({url,parent,name:'Kit'},[parent]);
  assert.match(made.library,/2 components, 2 styles/);
  const json=async file=>JSON.parse(await fs.readFile(path.join(made.dir,file)));
  const m=await json('flowstage.json'), board=await json('flowstage.board.json');
  assert.deepEqual(m.components.names,['Button','Logo']);
  assert.deepEqual(m.components.sets.Button.options,['Default','Pressed']);
  assert.equal(m.components.groups.Logo,'Kit');
  assert.equal(m.components.catalog['gallery:Button'].summary,'Main action');
  assert.deepEqual(board.pages.map(p=>p.kind).slice(-2),['components','tokens']);
  assert.equal(board.pages[0].items[0].title,'Flow A');
  assert.equal(board.pages[0].items[1].parent,board.pages[0].items[0].id);
  assert.equal((await json('app/components/component-1.json'))[0].background,'#000033');
  assert.equal((await json('app/screens.json'))[0].background,'#000000');
  // Only the turned mark needs a picture.
  const pictured=routes.filter(r=>r.startsWith('images/')).flatMap(r=>new URLSearchParams(r.split('?')[1]).get('ids').split(','));
  assert.deepEqual(pictured.sort(),['1:2','6:4']);
  assert.equal((await json('app/components/component-2.json'))[0].src,'components/component-2-1.png');
  await fs.access(path.join(made.dir,'app/components/component-2-1.png'));
  assert.deepEqual((await json('tokens/figma-styles.tokens.json'))['Color styles'].Brand.Red.$value,'#ff0000');
});

test('links picture glass cards whole, picture symbol-font icons, and picture see-through frames in one piece',async()=>{
  const {data,cloud}=fixture(), home=data.document.children[0].children[0], at={absoluteBoundingBox:{x:120,y:100,width:100,height:50}};
  const ink=[{type:'SOLID',color:{r:1,g:1,b:1,a:1}}];
  home.fills=ink;
  home.children=[
    {id:'3:1',name:'Card',type:'FRAME',...at,children:[{id:'3:2',name:'Glass',type:'RECTANGLE',...at,cornerRadius:24,fills:ink,effects:[{type:'GLASS',radius:20}]},
      {id:'3:3',name:'Label',type:'TEXT',characters:'Hi',...at}]},
    {id:'3:4',name:'Icon',type:'TEXT',characters:'\u{100185}',...at,fills:ink}
  ];
  const {editableLayers,editableTokens}=await import('../host/figma-editable.js');
  const read=async()=>editableLayers((await cloud.snapshot(url,{ids:['1:2']})).frames[0],editableTokens([]));
  const [card,icon]=(await read()).children;
  assert.deepEqual([card.crop,card.style.borderRadius,card.children.length],[true,'24px',0]);
  assert.deepEqual([icon.crop,icon.text],[true,undefined]);
  // Text over a cut-out is cut out too. Text beside it stays text.
  const words=(name,x)=>({id:'4:'+x,name,type:'TEXT',characters:name,fills:ink,absoluteBoundingBox:{x,y:110,width:40,height:20}});
  home.children.push(words('Over',130),words('Beside',300));
  assert.deepEqual((await read()).children.slice(2).map(l=>[l.crop,l.text]),[[true,undefined],[undefined,'Beside']]);
  Object.assign(home,{layoutMode:'VERTICAL'});
  Object.assign(home.children[2],{layoutSizingHorizontal:'HUG',layoutSizingVertical:'HUG'});
  const {style}=(await read()).children[2];
  assert.deepEqual([style.width,style.height],['40px','20px']);
  home.fills=[];
  assert.equal((await read()).crop,true);
});

test('a busy Figma slows an import down and loses only the components it refuses to draw',async t=>{
  const parent=await temp(t), {data}=fixture(), at={absoluteBoundingBox:{x:0,y:0,width:40,height:40}};
  const part=(id,name,rotation)=>({id,name,type:'COMPONENT',...at,children:[{id:id+'1',name:'Mark',type:'RECTANGLE',rotation,...at}]});
  const kit={...data,document:{children:[{id:'6:0',name:'Kit',type:'CANVAS',children:[part('6:1','Plain',0),part('6:2','Turned',.5)]}]}};
  const run=async(name,busy)=>{
        const cloud=cloudImporter(async route=>{
        if(route.includes('variables'))throw Error('Denied');
        if(route.startsWith('images/')) {
          if(busy(route))throw Object.assign(Error('Figma rate limit reached.'),{retryAfter:.01});
          return {images:Object.fromEntries(new URLSearchParams(route.split('?')[1]).get('ids').split(',').map(id=>[id,png]))};
        }
        return /depth=4|6%3A1/.test(route)?kit:data;
    },async value=>value);
    const made=await cloud.create({url,parent,name},[parent]);
    return {made,names:JSON.parse(await fs.readFile(path.join(made.dir,'flowstage.json'))).components.names};
  };
  let left=4;
  const slow=await run('Slow',()=>left-->0);
  assert.deepEqual(slow.names,['Plain','Turned']);
  assert.doesNotMatch(slow.made.warning,/left out|not imported/);
  const refused=await run('Refused',route=>route.includes('6%3A2'));
  assert.deepEqual(refused.names,['Plain']);
  assert.match(refused.made.warning,/1 components were left out/);
});

test('screens still arrive when the components do not',async t=>{
  const parent=await temp(t), {request}=fixture();
  const cloud=cloudImporter(async route=>{ if(route.includes('depth=4'))throw Error('Too busy'); return request(route); },async value=>value);
  const made=await cloud.create({url,parent,name:'Store'},[parent]);
  assert.equal(made.imported,1);
  assert.match(made.warning,/Components were not imported: Too busy/);
});

test('a page link brings in its screens, and a cover or a page without screens the whole file',async()=>{
  const {cloud,data}=fixture();
  const box=(id,name,type,width,height)=>({id,name,type,children:[],absoluteBoundingBox:{x:0,y:0,width,height}});
  const page=(id,name,...children)=>({id,name,type:'CANVAS',children});
  const logo=box('1:10','Logo','GROUP',105,28);
  data.document.children=[
    page('0:1','Intro',logo),
    page('7:0','App',box('7:1','Home','FRAME',390,844),box('7:2','Arrow','GROUP',900,300),box('7:3','Note','FRAME',1600,120)),
    page('8:0','Admin',box('8:1','Users','FRAME',1440,1024))
  ];
  const choose=node=>cloud.choose('https://www.figma.com/design/abcdef/T'+(node?'?node-id='+node:''));
  assert.deepEqual((await choose('7-0')).ids,['7:1']);
  for(const node of ['0-1',''])assert.deepEqual((await choose(node)).ids,['7:1','8:1']);
  data.document.children[0]=page('0:1','Cover',box('1:11','Art','FRAME',1600,960));
  assert.ok((await choose('0-1')).ids.includes('7:1'));
  // Nothing screen-sized anywhere: bring in what there is.
  data.document.children=[page('0:1','Icons',logo)];
  assert.deepEqual((await choose('0-1')).ids,['1:10']);
});

test('a saved link can queue its build at creation',async t=>{
  const parent=await temp(t);
  const {publicReferences}=await import('../bin/figma-cloud.mjs');
  const references=publicReferences(async()=>new Response('',{status:404}));
  const dir=await references.create({url,parent,name:'Link',agent:true},[parent]);
  const [task]=JSON.parse(await fs.readFile(path.join(dir,'comments.json'))).comments;
  assert.equal(task.context.kind,'figma-reference-build');
  assert.equal(task.task.to,'agent');
  assert.match(task.text,/figma-reference\.json[\s\S]*node-id=1-2/);
});

test('a pasted token is checked with Figma, saved privately and never sent back',async t=>{
  const root=await temp(t);
  const {connectToken}=await import('../bin/figma.mjs');
  const file=path.join(root,'home/credentials.json'), secret='figd_sample-token';
  const answer=(status,body='{}')=>({request:async (target,init)=>{
    assert.equal(target,'https://api.figma.com/v1/files/abcdef?depth=1');
    assert.equal(init.headers['X-Figma-Token'],secret);
    return new Response(body,{status});
  }});
  const refused=await connectToken(secret,'abcdef',answer(403,'{"err":"Invalid token"}')).catch(e=>e);
  assert.match(refused.message,/didn’t accept/);
  assert.ok(!refused.message.includes(secret));
  await assert.rejects(connectToken(secret,'abcdef',answer(403,'Invalid scope(s)')),/File content set to Read/);
  await assert.rejects(connectToken('two words','abcdef',answer(200)),/no spaces/);
  await assert.rejects(fs.access(file),/ENOENT/);

  const server=await homeServer({port:0,saveFigma:(token,key)=>connectToken(token,key,answer(200))});
  t.after(()=>server.close());
  const post=origin=>fetch('http://127.0.0.1:'+server.address().port+'/api/design/token',{method:'POST',
    headers:{'Content-Type':'application/json',...(origin && {origin})},body:JSON.stringify({token:secret,url})});
  assert.equal((await post('https://example.org')).status,403);
  await assert.rejects(fs.access(file),/ENOENT/);
  const text=await (await post()).text();
  assert.equal(JSON.parse(text).connected,true);
  assert.ok(!text.includes(secret));
  assert.equal((await fs.stat(file)).mode&0o777,0o600);
});
