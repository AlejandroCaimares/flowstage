import { transfer } from './figma-wire.js';
const $=q=>document.querySelector(q);
const form=$('form');
function status(text,error=false) {
  $('#status').textContent=text;
  $('#status').classList.toggle('error',error);
  $('#bar').hidden=true;
}
function moving(verb,i,n) {
  status(verb+' your frames · '+Math.round(i/n*100)+'%');
  $('#bar').value=i/n;
  $('#bar').hidden=false;
}
function place(folder) {
  $('#parent').value=folder;
  $('#place').textContent=[...$('#locations').options].find(o=>o.value===folder)?.text || folder;
}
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
  wire=transfer(socket,moving);
  socket.onclose=()=>{
    wire.cancel();
    if(!packet)status('The connection closed. Go back to Figma and choose Open Flowstage again.',true);
  };
  socket.onmessage=async e=>{
    try {
      const m=wire.receive(e.data);
      if(m?.type==='link') {
        wire.cancel();
        if(!m.connected && packet)status('The plugin closed. You can still create the project and connect it later.');
        wire=transfer(socket,moving,m.channel);
        return;
      }
      if(!m || m.type!=='create' || packet || !m.frames?.length)return;
      source=wire;
      packet=m;
      const count=(n,word)=>n+' '+word+(n===1?'':'s');
      $('#summary').textContent=[count(m.frames.length,'frame'),count(new Set(m.frames.map(f=>f.pageId)).size,'page'),count(m.variables.length,'variable')].join(' · ');
      $('#thumbs').replaceChildren(...m.frames.slice(0,3).map(f=>{
        const img=new Image();
        img.alt='';
        img.src='data:image/png;base64,'+f.png;
        return img;
      }));
      $('#name').value=m.name;
      $('#mode').textContent=m.editable?'You get editable screens, with your variables and the original pictures to compare against.':m.agent?'You get linked pictures of the frames and a build task for your coding agent.':'You get linked pictures of the frames, with their specs and variables.';
      if($('#parent').value)status('');
      form.hidden=false;
      $('button[type=submit]').focus(); // Everything is filled in: Enter creates it.
    } catch(err){status(err.message,true);}
  };
  const state=await api('state');
  $('#pick').hidden=state.home.platform!=='darwin';
  for(const folder of state.folders)$('#locations').append(new Option(folder.display,folder.path));
  place(state.locations[0]||'');
  if(!state.locations.length) {
    $('#where').open=true;
    status('First choose where Flowstage keeps projects. Open Projects, add a location, then come back to Figma.',true);
    $('a').hidden=false;
  }
}
$('#pick').onclick=async()=>{
  try {
    const {path}=await api('pick-folder',{prompt:'Choose a folder inside a Flowstage location'});
    if(path)place(path);
  } catch(e){status(e.message,true);}
};
$('#parent').onchange=()=>place($('#parent').value);
form.onsubmit=async e=>{
  e.preventDefault();
  if(created || !packet)return;
  const button=$('button[type=submit]');
  button.disabled=true;button.textContent='Creating project…';
  status('Your Canvas opens in a moment.');
  try {
    const {frames,variables,agent,editable,sourceId}=packet;
    created=await api('figma-create',{frames,variables,agent,editable,sourceId,name:$('#name').value,parent:$('#parent').value,unique:true});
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
    status(err.message,true);
    $('a').hidden=false;
    button.disabled=!!created;button.textContent='Create project';
  }
};
receive().catch(err=>{status(err.message,true);$('a').hidden=false;});
