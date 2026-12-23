import { transfer } from './figma-wire.js';
const $=q=>document.querySelector(q);
const form=$('form'), status=text=>$('#status').textContent=text;
const key=location.hash.slice(1);
history.replaceState(null,'',location.pathname);
async function api(route,data) {
  const r=await fetch('/api/'+route,data?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)}:{});
  const result=await r.json();
  if(!r.ok) throw Error(result.error || 'Update Flowstage Home and try again.');
  return result;
}
let packet,created,wire,source;
async function receive() {
  if(!/^[a-f0-9]{48}$/.test(key)) throw Error('Start a new import from the Flowstage plugin in Figma.');
  await api('figma-link',{key});
  const socket=new WebSocket('ws://'+location.host+'/__fs/link/host/'+key+'/bound');
  wire=transfer(socket,(verb,i,n)=>status(verb+' · '+i+'/'+n));
  socket.onclose=()=>{
    wire.cancel();
    if(!packet)status('Disconnected. Restart Flowstage Home and try the import again in Figma.');
  };
  socket.onmessage=async e=>{
    try {
      const m=wire.receive(e.data);
      if(m?.type==='link') {
        wire.cancel();
        if(!m.connected && packet)status('Plugin disconnected. You can still save this project and pair it manually.');
        wire=transfer(socket,(verb,i,n)=>status(verb+' · '+i+'/'+n),m.channel);
        return;
      }
      if(!m || m.type!=='create' || packet || !m.frames?.length)return;
      source=wire;
      packet=m;
      $('#summary').textContent=[m.frames.length+' frames',new Set(m.frames.map(f=>f.pageId)).size+' pages',m.variables.length+' variables'].join(' · ');
      $('#name').value=m.name;
      $('#mode').textContent=m.editable?'Includes editable layers, responsive layouts, tokens and the original PNGs.':m.agent?'Includes linked references and a local agent task to build the prototype.':'Includes reference screens, supported links, layer specs and variables.';
      status('Choose a location. Existing projects stay unchanged.');
      form.hidden=false;
    } catch(err){status(err.message);}
  };
  const state=await api('state');
  $('#pick').hidden=state.home.platform!=='darwin';
  $('#parent').value=state.locations[0]||'';
  for(const folder of state.folders)$('#locations').append(new Option(folder.display,folder.path));
  if(!state.locations.length) {
    status('Add a location in Projects before importing.');
    $('a').hidden=false;
  }
}
$('#pick').onclick=async()=>{
  try {
    const {path}=await api('pick-folder',{prompt:'Choose a folder inside a Flowstage location'});
    if(path)$('#parent').value=path;
  } catch(e){status(e.message);}
};
form.onsubmit=async e=>{
  e.preventDefault();
  if(created || !packet)return;
  const button=$('button[type=submit]');
  button.disabled=true;
  status('Creating your project…');
  try {
    const {frames,variables,agent,editable,sourceId}=packet;
    created=await api('figma-create',{frames,variables,agent,editable,sourceId,name:$('#name').value,parent:$('#parent').value});
    for(let i=0;i<100;i++) {
      const boot=await api('projects/'+created.id+'/boot');
      if(boot.error) throw Error('Project saved. Open it from Projects to retry startup.');
      if(boot.ready && boot.url==='http://localhost:'+created.port+'/') {
        let paired=false;
        if(/^44\d\d$/.test(created.port)) {
          try { await source.send({type:'created',port:created.port,key:created.pairing}); paired=true; } catch {}
        }
        location.replace(boot.url+(paired?'?figma=created':'')+'#/canvas');
        return;
      }
      await new Promise(resolve=>setTimeout(resolve,200));
    }
    throw Error('Project saved. Open it from Projects when it finishes starting.');
  } catch(err) {
    status(err.message);
    $('a').hidden=false;
    button.disabled=!!created;
  }
};
receive().catch(err=>{status(err.message);$('a').hidden=false;});
