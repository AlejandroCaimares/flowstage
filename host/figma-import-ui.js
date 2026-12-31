export function pendingFigmaScreen(ctx, screen) {
  if (!screen?.figmaImportTask) return false;
  return ctx.comments.all().find((comment) => comment.id === screen.figmaImportTask)?.task?.status !== 'done';
}

export function paintFigmaWaiting(ctx, screen, frame) {
  const current = frame.screen.querySelector('.figma-import-placeholder');
  if (!pendingFigmaScreen(ctx, screen)) { current?.remove(); return; }
  if (current) return;
  const label = document.createElement('div');
  label.className = 'figma-import-placeholder';
  label.setAttribute('role', 'status');
  label.textContent = 'Waiting for the agent';
  frame.screen.append(label);
}

import { h,copyText } from './util.js';
import { newId } from './comments-core.js';
import { figmaBuildPrompt } from './figma-import-core.js';

const BUILDS=['figma-reference-build','figma-references'];
const builds=ctx=>ctx.comments.all().filter(c=>BUILDS.includes(c.context?.kind));

/** Projects made from Figma keep a Build with agent button until an agent has built them. */
export function canBuildFigma(ctx) {
  const {figma,importedFrom,app}=ctx.manifest;
  return !!figma?.reference || ((!!figma?.file || !!importedFrom) && app?.serve==='app' && !builds(ctx).some(c=>c.task?.status==='done'));
}

const NOTES={
  capped:'Imported the first 50 frames. Paste a link to another frame or section to bring in more.',
  noaccess:'Figma didn’t give access to the layers, so this project starts from the link. Your agent can still build it.',
  limit:'Figma’s rate limit was reached, so this project starts from the link. Your agent can still build it.',
  unread:'The layers couldn’t be read this time, so this project starts from the link. Your agent can still build it.'
};
/** Home opens a new project with ?figma=new: say what happened and, if asked, pick up the build. */
export function welcomeFigma(ctx,params) {
  const note=NOTES[params.get('note')];
  if(note)ctx.toast(note,'info',10000);
  if(params.get('note')==='file') {
    const {screens,components}=ctx.manifest, count=(n,word)=>n+' '+word+(n===1?'':'s');
    const parts=[count(screens.length,'screen'),...(components?.names?.length?[count(components.names.length,'component')]:[])];
    // Family names come from the file: shown as text, and only when they read like names.
    const fonts=(params.get('fonts') || '').split(',').filter(f=>/^[\p{L}\p{N} ._-]{1,60}$/u.test(f)).slice(0,6);
    ctx.toast('Imported '+parts.join(' and ')+'.'+(fonts.length?' Not installed on this computer: '+fonts.join(', ')+'. That text is drawn as outlines, so it looks right but can’t reflow.':''),'info',fonts.length?14000:6000);
  }
  if(params.get('build')==='1')openReferenceBuild(ctx,true);
}

export function openReferenceBuild(ctx,queued=false) {
  const {reference,file}=ctx.manifest.figma || {};
  const screen=ctx.manifest.screens.find(s=>s.id==='reference') || ctx.manifest.screens[0];
  const dialog=h('dialog',{class:'fs-figma',onkeydown:e=>e.stopPropagation()});
  const agents=ctx.mp?.agents?.() || [];
  const open=queued || builds(ctx).some(c=>!c.resolved && c.task?.status!=='done');
  const status=h('p',{role:'status'},open?(agents.length?'Queued. '+agents.join(', ')+' can start now.':
    'Queued. An agent already listening to this project picks it up. Otherwise copy the prompt into Claude or Codex to start now.'):
    agents.length?agents.join(', ')+' listening.':'No agent is listening. Queue the task or copy the prompt into Claude or Codex.');
  const instructions=h('textarea',{rows:3,placeholder:'Optional instructions, for example “Build the checkout screens first”',
    'aria-label':'Build instructions',style:'width:100%;resize:vertical;padding:10px;font:inherit;color:inherit;background:var(--bg2);border:1px solid var(--line);border-radius:8px'});
  const prompt=()=>figmaBuildPrompt({name:ctx.manifest.name,reference,origin:location.origin,extra:instructions.value.trim()});
  const copy=h('button',{class:open && !agents.length?'btn primary':'btn',onclick:async()=>{
    const text=prompt();
    if(await copyText(text))status.textContent='Copied. Paste into Claude or Codex with this project open.';
    else {const field=h('textarea',{readonly:true,rows:6,style:'width:100%'});field.value=text;status.replaceChildren(field);field.select();}
  }},'Copy prompt');
  const send=h('button',{class:'btn primary',onclick:async()=>{
    send.disabled=true;
    try {
      const at=new Date().toISOString(),author=ctx.comments.author()||null;
      const comment={id:newId(),author,created:at,anchor:{view:'prototype',screen:screen.id},
        context:{kind:BUILDS[reference?0:1],...(reference && {file})},task:{to:'agent'},text:prompt()};
      const ok=await ctx.comments.apply([{op:'add',comment},{op:'send',id:comment.id,to:'agent',by:author,at}]);
      if(!ok)throw Error('Could not queue the task.');
      status.textContent='Build task added to Agent tasks.';
      send.textContent='Queued';
    } catch(e){status.textContent=e.message;send.disabled=false;}
  }},'Send to agent');
  dialog.append(h('div',{class:'ff-row'},h('strong',null,'Build with agent'),h('button',{class:'btn ghost','aria-label':'Close',onclick:()=>dialog.close()},'×')),
    h('h2',null,ctx.manifest.name),...(open?[status]:[instructions,status]),h('div',{class:'ff-row'},copy,open?null:send));
  document.body.append(dialog);
  dialog.onclose=()=>dialog.remove();
  dialog.showModal();
}
