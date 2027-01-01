import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { once } from 'node:events';
import { attachFigmaLink } from '../bin/figma-link.mjs';
import { referenceProject } from '../host/figma-project.js';
import { checkManifest } from '../bin/manifest.mjs';
import { checkBoard } from '../host/board-core.js';

test('project link pairs only matching peers, relays large frames and expires on host close', {timeout:8000}, async t => {
  const server = http.createServer();
  const issue = attachFigmaLink(server,{id:'brew',name:'Brew'});
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  const sockets = [];
  t.after(() => { sockets.forEach(ws=>ws.close()); server.close(); });
  const connect = (role,key) => {
    const socket = new WebSocket('ws://127.0.0.1:'+server.address().port+'/__fs/link/'+role+'/'+key);
    sockets.push(socket);
    return socket;
  };
  const receive = socket => new Promise(resolve=>socket.addEventListener('message', e=>resolve(e.data),{once:true}));
  const refused = socket => new Promise(resolve=>socket.addEventListener('error',()=>resolve(),{once:true}));
  const {key} = issue();
  const host = connect('host',key);
  assert.equal(JSON.parse(await receive(host)).connected,false);
  await refused(connect('plugin','1'.repeat(48)));
  const plugin = connect('plugin',key);
  const status = await Promise.all([receive(host),receive(plugin)]);
  assert.ok(status.every(msg=>JSON.parse(msg).connected));
  await refused(connect('plugin',key));
  assert.notEqual(issue({project:'brew',key}).key,key);
  for (const size of [1,126,65535,65536,1024*1024]) {
    const payload = 'a'.repeat(size);
    const incoming = receive(plugin);
    host.send(payload);
    assert.equal(await incoming,payload);
  }
  const reply = receive(host);
  plugin.send('review');
  assert.equal(await reply,'review');
  const closed = once(plugin,'close');
  host.close();
  await closed;
  await refused(connect('plugin',key));
  assert.notEqual(issue({project:'other',key}).key,key);
  assert.equal(issue({project:'brew',key}).key,key);
  assert.notEqual(issue({project:'brew',key}).key,key);
});

test('Figma file creates valid, routable reference screens with page-local positions and safe filenames', () => {
  const frame = { id:'1:3',name:'../Cart</script>',pageId:'1',page:'App',x:4,y:9,w:393,h:852,png:'AA==',
    links:[{name:'Checkout',to:'2:4',x:4,y:30,w:80,h:50},{to:'outside'}],layers:[{name:'Button'}] };
  const files = referenceProject('Brew',[frame,{...frame,id:'2:4',pageId:'2',localY:20,links:[]}],[{id:'var1',name:'color/accent',collectionId:'c',collection:'Brew',modes:[{modeId:'m',name:'Light'}],defaultModeId:'m',type:'COLOR',values:{m:{r:1,g:0,b:0,a:1}}}]);
  const manifest = JSON.parse(files.get('flowstage.json'));
  assert.deepEqual(checkManifest(manifest).errs,[]);
  assert.ok(JSON.parse(files.get('tokens/figma.tokens.json')).color.accent.$value);
  const board = JSON.parse(files.get('flowstage.board.json'));
  assert.deepEqual(checkBoard(board,manifest.screens.map(s=>s.id)).errs,[]);
  assert.equal(board.pages[1].items[0].y,20);
  assert.equal(manifest.flows.length,1);
  assert.equal(manifest.screens[0].links[0].to,manifest.screens[1].id);
  assert.equal(JSON.parse(files.get('app/screens.json'))[0].links[0].path,manifest.screens[1].path);
  assert.equal(JSON.parse(files.get('figma-specs.json')).frames[0].layers[0].name,'Button');
  assert.ok(!files.get('app/index.html').includes(frame.name));
  assert.ok(![...files.keys()].some(path=>path.includes('..')));
});


test('plugin review carries layer specs, skips generated masters and isolates token changes by project', async () => {
  const plugin = readFileSync(new URL('../figma-plugin/code.js',import.meta.url),'utf8');
  const messages = [];
  const bounds = {x:100,y:0,width:390,height:800};
  const button = { id:'2:1', type:'INSTANCE', visible:true,
    getMainComponentAsync:async()=>({id:'4:2',key:'designkey',name:'State=Active',variantProperties:{State:'Active'},parent:{type:'COMPONENT_SET',name:'Button',id:'4:0',key:'setkey'}}), name:'Checkout',absoluteBoundingBox:{...bounds,x:116,width:358},
    reactions:[{trigger:{type:'ON_CLICK'},actions:[{type:'NODE',destinationId:'1:2'}]}],
    getPluginData:()=>JSON.stringify({selector:'.cta',target:'place',radius:16}), cornerRadius:20 };
  const screen = { id:'1:1', type:'FRAME', visible:true, name:'Brew',x:100,y:0,width:390,height:800,
    absoluteBoundingBox:bounds,children:[button],getPluginData:()=>JSON.stringify({project:'brew',screen:'cart'}),
    exportAsync:async()=>Buffer.from('png') };
  const variable = {id:'1',name:'radius/lg',variableCollectionId:'c',resolvedType:'FLOAT',valuesByMode:{a:24},
    getPluginData:()=>JSON.stringify({project:'brew',token:'radius.lg',base:[{id:'a',value:16,from:'16px'}]})};
  const page = { id:'p',name:'Page',children:[screen,{type:'COMPONENT',getPluginData:()=>JSON.stringify({component:'Button'})}] };
  const figma = {currentPage:page,root:{name:'Brew',children:[page],getPluginData:()=> 'source-file'},loadAllPagesAsync:async()=>{},base64Encode:b=>b.toString('base64'),
    variables:{getLocalVariablesAsync:async()=>[variable],getLocalVariableCollectionsAsync:async()=>[{id:'c',name:'Store',defaultModeId:'a',modes:[{modeId:'a',name:'Light'}]}]},
    showUI(){},ui:{postMessage:m=>messages.push(m)}};
  vm.runInNewContext(plugin,{figma,__html__:''});
  const run = async (scope,project='brew')=>{
    await figma.ui.onmessage({action:'review',scope,project,request:'123'});
    const response = messages.pop();
    assert.equal(response.request,'123');
    assert.equal(response.type,'review',response.message);
    return response;
  };
  assert.equal((await run('changes','other')).changes.length,0);
  const {changes} = await run('changes');
  assert.equal(changes.length,2);
  assert.equal(changes[0].to,'20px');
  assert.equal(changes[1].to,'24px');
  const icon={id:'2:2',type:'VECTOR',visible:true,absoluteBoundingBox:bounds,fills:[],getPluginData:()=>'',
    vectorPaths:[{data:'M0 0 L10 10',windingRule:'NONZERO'}]};
  const mask={id:'2:3',type:'GROUP',visible:true,absoluteBoundingBox:bounds,getPluginData:()=>'',
    children:[{...icon,id:'2:4',isMask:true}],exportAsync:async options=>Buffer.from(options.format)};
  screen.children.push(icon,mask);
  const packet = await run('file');
  assert.equal(packet.frames[0].layers[2].paths[0].data,'M0 0 L10 10');
  assert.equal(packet.frames[0].layers[3].svgImage,Buffer.from('SVG').toString('base64'));
  screen.children.splice(1);
  assert.equal(packet.sourceId,'source-file');
  figma.getNodeByIdAsync=async id=>id==='1:8'?{id,visible:false}:null;
  await figma.ui.onmessage({action:'review',scope:'file',project:'brew',request:'full',known:['1:1','1:8','3:4']});
  const full=messages.pop();
  assert.equal(full.scope,'file');
  assert.equal(full.missing.join(','),'3:4');
  assert.equal(packet.frames.length,1);
  assert.equal(packet.frames[0].links[0].x,16);
  assert.equal(packet.frames[0].layers[1].parent,'1:1');
  assert.equal(packet.frames[0].layers[1].mainComponent.set.key,'setkey');
  assert.equal(packet.frames[0].layers[1].mainComponent.variants.State,'Active');
  assert.equal(packet.variables[0].collectionId,'c');
  page.type='PAGE';
  screen.parent=page;
  page.selection=[screen];
  const poll=async(action='poll')=>{
    await figma.ui.onmessage({action,project:'brew',request:'watch-one',watchId:'watch-one'});
    return messages.pop();
  };
  assert.equal((await poll('watch')).frames[0].id,'1:1');
  page.selection=[];
  assert.equal((await poll()).type,'unchanged');
  button.cornerRadius=30;
  assert.equal((await poll()).frames[0].layers[1].radius,30);
  assert.equal((await poll()).type,'unchanged');
  figma.currentPage={id:'another'};
  assert.equal((await poll()).type,'error');
  figma.currentPage=page;
  let loaded=false;
  page.loadAsync=async()=>{loaded=true;};
  figma.root.children.push({id:'excluded',name:'Other',loadAsync:()=>assert.fail('Unselected page loaded')});
  await figma.ui.onmessage({action:'pages',request:'list'});
  assert.equal(messages.pop().pages.length,2);
  await figma.ui.onmessage({action:'review',scope:'pages',pageIds:['p'],request:'new'});
  assert.ok(loaded);
  assert.equal(messages.pop().frames[0].id,'1:1');
  const key='b'.repeat(48);
  let opened;
  figma.openExternal=url=>{opened=url;};
  await figma.ui.onmessage({action:'openHome',key,request:'open'});
  assert.equal(opened,'http://localhost:4400/figma.html#'+key);
  await figma.ui.onmessage({action:'openHome',key:'invalid',request:'invalid'});
  assert.equal(messages.pop().type,'error');
});

test('a reconnected plugin cannot receive buffered work from the previous connection', {timeout:10000}, async t=>{
  const server=http.createServer();
  const {key}=attachFigmaLink(server,{id:'test',name:'Release'})();
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  const root='ws://127.0.0.1:'+server.address().port+'/__fs/link/';
  const host=new WebSocket(root+'host/'+key+'/bound');
  t.after(()=>{host.close();server.close();});
  const read=ws=>new Promise(resolve=>ws.addEventListener('message',e=>resolve(JSON.parse(e.data)),{once:true}));
  assert.equal((await read(host)).connected,false);
  async function pair(){
    const ws=new WebSocket(root+'plugin/'+key);
    const [a,b]=await Promise.all([read(host),read(ws)]);
    assert.equal(b.connected,true);
    assert.equal(b.channel,undefined);
    assert.match(a.channel,/^[a-f0-9]{16}$/);
    return {ws,channel:a.channel};
  }
  const first=await pair();
  first.ws.close();
  assert.equal((await read(host)).connected,false);
  const second=await pair();
  assert.notEqual(first.channel,second.channel);
  const received=read(second.ws);
  host.send(first.channel+'{"old":true}');
  host.send(second.channel+'{"new":true}');
  assert.deepEqual(await received,{new:true});
  second.ws.close();
});

test('plugin download contains only the matching manifest, runtime, UI and guide',async()=>{
  const {figmaPackage}=await import('../bin/figma-package.mjs');
  const {zipEntries}=await import('../bin/setup-browser-core.mjs');
  const archive=await figmaPackage();
  const entries=zipEntries(archive);
  const manifest=JSON.parse(entries[0].read());
  const names=['manifest.json',manifest.main,manifest.ui,'README.md'].map(f=>'figma-plugin/'+f);
  assert.deepEqual(entries.map(e=>e.relative.replaceAll('\\','/')),names);
  for(const entry of entries)assert.deepEqual(entry.read(),readFileSync(new URL('../'+entry.relative.replaceAll('\\','/'),import.meta.url)));
  new vm.Script(entries[1].read().toString());
  new vm.Script(entries[2].read().toString().split('<script>')[1].split('</script>')[0]);
  assert.deepEqual(manifest.networkAccess.allowedDomains,Array.from({length:100},(_,i)=>'ws://localhost:'+(4400+i)));
});

test('plugin offers the selected frames and reports each frame while it reads them', async () => {
  const plugin = readFileSync(new URL('../figma-plugin/code.js',import.meta.url),'utf8');
  const messages = [], events = {};
  const bounds = {x:0,y:0,width:390,height:800};
  const frame = (id,name,visible=true) => ({id,name,type:'FRAME',visible,...bounds,absoluteBoundingBox:bounds,children:[],
    getPluginData:()=>'',exportAsync:async()=>Buffer.from('png')});
  const page = {id:'p',name:'Page',selection:[frame('1:1','Home'),frame('1:2','Hidden',false),frame('1:3','Menu')]};
  const figma = {currentPage:page,root:{name:'Brew',children:[page],getPluginData:()=>''},base64Encode:b=>b.toString('base64'),
    variables:{getLocalVariablesAsync:async()=>[],getLocalVariableCollectionsAsync:async()=>[]},
    on:(event,fn)=>{events[event]=fn;},showUI(){},ui:{postMessage:m=>messages.push(structuredClone(m))}};
  vm.runInNewContext(plugin,{figma,__html__:''});
  await figma.ui.onmessage({action:'init',request:'start'});
  assert.deepEqual(messages.map(m=>m.type),['ready','selection']);
  assert.deepEqual(messages[1].names,['Home','Menu']);
  messages.length=0;
  await figma.ui.onmessage({action:'review',scope:'selection',request:'read'});
  assert.deepEqual(messages.map(m=>m.type),['progress','progress','review']);
  assert.deepEqual(messages.slice(0,2).map(m=>[m.request,m.name,m.done,m.count]),[['read','Home',1,2],['read','Menu',2,2]]);
  page.selection=[];
  events.selectionchange();
  assert.equal(messages.at(-1).count,0);
});
