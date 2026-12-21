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
  const button = { id:'2:1', type:'INSTANCE', visible:true, name:'Checkout',absoluteBoundingBox:{...bounds,x:116,width:358},
    reactions:[{trigger:{type:'ON_CLICK'},actions:[{type:'NODE',destinationId:'1:2'}]}],
    getPluginData:()=>JSON.stringify({selector:'.cta',target:'place',radius:16}), cornerRadius:20 };
  const screen = { id:'1:1', type:'FRAME', visible:true, name:'Brew',x:100,y:0,width:390,height:800,
    absoluteBoundingBox:bounds,children:[button],getPluginData:()=>JSON.stringify({project:'brew',screen:'cart'}),
    exportAsync:async()=>Buffer.from('png') };
  const variable = {id:'1',name:'radius/lg',variableCollectionId:'c',resolvedType:'FLOAT',valuesByMode:{a:24},
    getPluginData:()=>JSON.stringify({project:'brew',token:'radius.lg',base:[{id:'a',value:16,from:'16px'}]})};
  const page = { id:'p',name:'Page',children:[screen,{type:'COMPONENT',getPluginData:()=>JSON.stringify({component:'Button'})}] };
  const figma = {currentPage:page,root:{name:'Brew',children:[page]},loadAllPagesAsync:async()=>{},base64Encode:b=>b.toString('base64'),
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
  const packet = await run('file');
  assert.equal(packet.frames.length,1);
  assert.equal(packet.frames[0].links[0].x,16);
  assert.equal(packet.frames[0].layers[1].parent,'1:1');
  assert.equal(packet.variables[0].collectionId,'c');
});
