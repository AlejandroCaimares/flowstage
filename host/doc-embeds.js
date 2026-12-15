import { renderMarkdown } from './docs-core.js';
import { h, debounce } from './util.js';
import { livePreview } from './component-studio.js';

export async function embeds(ctx, root, measure) {
  let tokens;
  for (const p of root.querySelectorAll('p')) {
    if (p.children.length) continue;
    const m = /^::(token|component|variants|screen|flow)\[([^\]]+)\]$/.exec(p.textContent.trim());
    if (!m) continue;
    const [,kind,key] = m;
    const output = h('div', { class:'ds-embed' }, 'Loading ' + key + '…');
    p.replaceWith(output);
    try {
      const missing = 'Unavailable ' + kind + ' · ' + key;
      if (kind === 'token') {
        tokens ||= fetch(ctx.static ? '__fs/tokens.json' : '__fs/tokens').then(r=>r.json());
        const token = (await tokens).tokens?.find(t=>t.path===key || t.css===key);
        if (!token) { output.textContent = missing; continue; }
        const value = token.modes?.[ctx.prefs.theme] ?? token.value;
        const page = ctx.board.value()?.pages.find(p=>p.kind==='tokens');
        const swatch = h('span');
        if (typeof value==='string' && CSS.supports('color',value)) swatch.style.backgroundColor = value;
        output.replaceChildren(swatch,page ? h('a',{href:'#/canvas?'+new URLSearchParams({page:page.id,token:token.path})},key) : key,
          h('code',null,typeof value==='object' ? JSON.stringify(value) : String(value)));
      } else if (kind==='flow') {
        const flow = ctx.manifest.flows?.find(f=>f.id===key);
        if (flow) player(output,'#/flow/'+encodeURIComponent(key),flow.title || key,true,measure);
        else output.textContent=missing;
      } else if (kind==='screen') {
        const screen = ctx.manifest.screens?.find(s=>s.id===key);
        if (screen) player(output,'#/prototype?screen='+encodeURIComponent(key),screen.title || key,false,measure);
        else output.textContent=missing;
      } else {
        const data = await ctx.components.load();
        const matches = (data.stories || []).filter(s=>s.id===key || s.title===key || s.group===key || s.group?.split('/').pop()===key);
        const stories = kind==='variants' ? matches : [matches.find(s=>s.id===key) || matches[0]].filter(Boolean);
        output.replaceChildren(...stories.map(s=>h('figure',null,h('figcaption',null,s.title),livePreview(ctx,s))));
        if (!stories.length) output.textContent = missing;
      }
    } catch { output.textContent = 'Could not load ' + key; }
    finally { measure(); }
  }
}

export function editGuide(ctx, doc, refresh) {
  const editor = h('textarea',{rows:15,'aria-label':'Markdown source'});
  const creating=!doc;
  const file=h('input',{'aria-label':'Guide filename',placeholder:'button-guide.md'});
  const templates={
    Component:'# Button\n\nOwner · Team  |  Status · Draft\n\n::component[gallery:Button]\n\n## When to use\n\n## States and props\n\n## Accessibility\n',
    Token:'# Action colors\n\n::token[color.action.primary]\n\n## Purpose\n\n## Modes and contrast\n',
    Flow:'# Checkout\n\n::flow[checkout]\n\n## Starting point\n\n## Decisions and exceptions\n',
    Blank:'# New guide\n',
  };
  const template=h('select',{'aria-label':'Guide template'},Object.keys(templates).map(k=>h('option',{value:k},k)));
  editor.value = doc?.markdown ?? templates.Component;
  const preview = h('div',{class:'dc-doc'});
  const error = h('div',{role:'alert'});
  const cancel = h('button',{class:'btn'},'Cancel');
  const save = h('button',{class:'btn primary'},'Save changes');
  const dialog = h('dialog',{class:'tk-sync','aria-label':'Edit Markdown',onkeydown:e=>e.stopPropagation(),onclose:()=>dialog.remove()},
    h('header',{class:'tk-sync-head'},h('h2',null,doc?.path || 'New guide'),creating && template,creating && file,cancel),
    h('div',{class:'studio-body'},editor,preview),
    h('footer',{class:'tk-sync-foot'},error,save));
  const paint = () => {
    preview.innerHTML = renderMarkdown(editor.value);
    void embeds(ctx,preview,()=>{});
  };
  template.onchange=()=>{editor.value=templates[template.value]; paint();};
  editor.oninput = ()=>{ template.disabled=true; schedule(); };
  const schedule=debounce(paint,300);
  cancel.onclick = ()=>dialog.close();
  save.onclick = async ()=>{
    save.disabled = true;
    try {
      const r = await fetch('__fs/docs/save',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({path:doc?.path ?? file.value.trim(),original:doc?.markdown ?? null,markdown:editor.value})});
      const data = await r.json();
      if (!data.ok) throw new Error(data.error);
      dialog.close();
      refresh();
    } catch(e) { error.textContent = e.message; save.disabled = false; }
  };
  document.body.append(dialog);
  dialog.showModal();
  paint();
  editor.focus();
}

// Load a second workspace only on demand, and dispose it when the reader closes it.
function player(output,href,title,flow,measure) {
  const label=flow ? 'Play inline' : 'Preview inline';
  const toggle=h('button',{class:'btn','data-fs':'inline-preview','aria-expanded':'false'},label);
  let frame;
  toggle.onclick=()=>{
    if (frame) { frame.remove(); frame=null; }
    else {
      frame=h('iframe',{title,style:'width:100%;height:460px;border:0;border-radius:8px'});
      if (flow) frame.onload=()=>{
        const win=frame?.contentWindow;
        if (!win) return;
        function start() {
          if (!win.__fsFlow?.ready) return;
          win.removeEventListener('fs-flow',start);
          if (!win.__fsFlow.playing) win.__fsFlow.play();
        }
        win.addEventListener('fs-flow',start);
        start();
      };
      frame.src=href+(flow ? '?' : '&')+'present=1';
      output.append(frame);
    }
    toggle.textContent=frame ? 'Close preview' : label;
    toggle.setAttribute('aria-expanded',String(!!frame));
    measure();
  };
  output.replaceChildren(h('a',{href},'Open '+title),toggle);
}
