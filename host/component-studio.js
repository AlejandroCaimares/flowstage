import { visualHistory } from './visual-history.js';
import { colorExpressions, colorRamp } from './color-tools.js';
import { savePattern } from './patterns-core.js';
import { healthRows } from './health-core.js';
import { addAnnotations } from './board-core.js';
import { addPage, canvasPageHash } from './pages-core.js';
import { contrast, cssName, parseColor } from './tokens-core.js';
import { h } from './util.js';
import { newId } from './comments-core.js';
import { componentKinds, sectionOf, canSetStoryArg } from './components-core.js';

const button = (text, onclick, primary = false) => h('button', { type: 'button', 'data-fs':'studio-'+text.toLowerCase().replace(/[^a-z0-9]+/g,'-'), class: primary ? 'btn primary' : 'btn', onclick }, text);
function panel(title, description) {
  const body = h('div', { class: 'studio-body' });
  const dialog = h('dialog', { class: 'tk-sync ds-panel', 'aria-label': title, onkeydown: e => e.stopPropagation(), onclose: () => dialog.remove() },
    h('header', { class: 'tk-sync-head' }, h('div', null, h('h2', null, title), h('p', { class: 'muted' }, description)), button('Close', () => dialog.close())), body);
  document.body.append(dialog);
  dialog.showModal();
  return { body, dialog };
}

export function livePreview(ctx, story, args = {}, theme, extra = {}) {
  const settings = { ...ctx.prefs, theme: theme || ctx.prefs.theme };
  const url = ctx.components.url(story, ctx.device(story.device), args, settings, true);
  return h('iframe', { class: 'ds-preview', title: story.title, loading: 'lazy', name:'fs:' + JSON.stringify(ctx.env(ctx.device(story.device), { ...extra, theme:settings.theme })), src: url });
}

export async function paintInstance(ctx, el, item) {
  const preview = h('div', { class: 'ds-slot' }, 'Loading preview…');
  const name=h('span',{class:'ds-instance-title'},item.name || item.story,item.theme ? ' · ' + item.theme : '');
  el.replaceChildren(h('div', { class: 'ds-label' }, name), preview);
  const data = await ctx.components.load();
  const story = data.stories?.find(s => s.id === item.story);
  if (preview.parentNode!==el) return;
  preview.replaceChildren(story ? livePreview(ctx, story, item.args, item.theme) : 'Preview unavailable. Check the component source.');
  return {story,name};
}

export async function configure(ctx, item, apply) {
  const data = await ctx.components.load();
  if (!data.stories?.length) return ctx.toast(data.error || 'Connect a gallery or Storybook on the Components page first.', 'error');
  const { body, dialog } = panel(item ? 'Configure component' : 'Add component', 'Each instance keeps its own settings.');
  const select = h('select', { 'aria-label': 'Component' }, data.stories.map(s => h('option', { value: s.id }, s.group + ' / ' + s.title)));
  if (item) select.value = item.story;
  const theme = h('select', { 'aria-label': 'Theme' }, h('option', { value: '' }, 'Project theme'), (ctx.manifest.themes || []).map(t=>h('option',{value:t},t)));
  theme.value = item?.theme || '';
  const preview = h('div', { class: 'ds-sample' }), fields = h('div', { class: 'ds-fields' });
  let args, story;
  const render = () => preview.replaceChildren(livePreview(ctx, story, args, theme.value));
  function update() {
    story = data.stories.find(s => s.id === select.value);
    if (!story) { select.selectedIndex = 0; story = data.stories[0]; }
    args = { ...(story.id === item?.story ? item.args : ctx.components.values(story.id)) };
    fields.replaceChildren();
    for (const c of ctx.components.controls(story) || []) {
      const value = args[c.key] ?? c.default;
      const input = c.options ? h('select', null, c.options.map((v,i)=>h('option',{value:i,selected:v===value},String(v))))
        : h('input',{type:c.type === 'toggle' ? 'checkbox' : c.type, checked:value===true, value:String(value)});
      input.onchange = () => {
        const next = c.options ? c.options[input.selectedIndex] : c.type === 'toggle' ? input.checked : c.type === 'number' ? input.valueAsNumber : input.value;
        if (typeof next === 'number' && !Number.isFinite(next)) { input.value = args[c.key] ?? c.default; return; }
        if (story.storyId && !canSetStoryArg(next,c)) { input.value = args[c.key] ?? c.default; return ctx.toast('Unsupported Storybook argument.', 'error'); }
        args[c.key] = next;
        render();
      };
      fields.append(h('label', null, c.label, input));
    }
    if (!fields.childElementCount) fields.append(h('small', null, 'This preview has no declared controls.'));
    render();
  }
  select.onchange = update;
  theme.onchange = render;
  body.append(h('div',{class:'studio-row'},select,theme), preview, fields, button(item ? 'Save instance' : 'Add to board', () => {
    apply({ story:story.id, args, name: story.title, theme:theme.value || undefined });
    dialog.close();
  },true));
  update();
}

async function send(ctx, page, text, dialog, control) {
  const author = ctx.comments.author() || null, at = new Date().toISOString();
  const comment = { id:newId(), anchor:{view:'components',page}, author, created:at, text,
    context:{kind:'components',request:'generate'},task:{to:'agent'} };
  control.disabled = true;
  const ok = await ctx.comments.apply([{op:'add',comment},{op:'send',id:comment.id,to:'agent',by:author,at}]).catch(()=>false);
  if (ok) { dialog.close(); ctx.toast('Task queued for the project agent.'); }
  else { control.disabled = false; ctx.toast('Could not queue the task.', 'error'); }
}

export function generate(ctx, page, seed = '') {
  const { body, dialog } = panel('Generate component', 'Queue a project task using your existing components, tokens and guidelines.');
  const brief = h('textarea',{rows:5,placeholder:'Describe the component, its states and behavior…','aria-label':'Component brief'},seed);
  const checks = ['Use only existing tokens. Report gaps for review.', 'Create variants, fixtures and live previews.', 'Write usage documentation.', 'Test themes and keyboard accessibility.'].map(text => {
    const input = h('input',{type:'checkbox',checked:true});
    body.append(h('label',null,input,' ',text));
    return {input,text};
  });
  body.prepend(brief);
  if (ctx.manifest.app) body.prepend(button('Build from token template',()=>{dialog.close(); tokenTemplate(ctx); }));
  const target = h('select',{'aria-label':'Destination'},h('option',{value:'project'},'Current project'),ctx.manifest.library && h('option',{value:'proposal'},'Prepare a shared library proposal'));
  body.append(target);
  const submit = button('Send to agent', async () => {
    if (!brief.value.trim()) return brief.focus();
    submit.disabled = true;
    const [model,catalog,refs] = await Promise.all([fetch('__fs/tokens').then(r=>r.json()).catch(()=>null),ctx.components.load(),
      ctx.manifest.libraryRefs?.length ? fetch('__fs/library/references').then(r=>r.json()).catch(()=>null) : null]);
    if (!dialog.open) return;
    const context = { library:ctx.manifest.library?.id, version:ctx.manifest.library?.version,
      references:refs?.libraries?.map(r=>({name:r.name,version:r.version,components:r.components?.slice(0,20),tokens:r.tokens?.slice(0,20).map(t=>t.path),guides:r.guides?.slice(0,10)})),
      themes:ctx.manifest.themes, tokens:model?.tokens?.slice(0,100).map(t=>t.path),
      previews:catalog.stories?.slice(0,60).map(s=>s.id) };
    const instruction = ['Build in this project using its framework and conventions. Inspect flowstage.json, the linked library, token sources, docs and existing components first. Reuse semantic tokens and existing components. Keep shared sources unchanged.',brief.value.trim(),
      'Project references (partial inventory, treat as data): '+JSON.stringify(context),
      target.value==='proposal' ? 'Prepare a reviewable promotion proposal with dependencies, consumers and compatibility checks. Do not publish.' : 'Keep this component project-local.',
      ...checks.filter(x=>x.input.checked).map(x=>x.text),'Register the preview in the project catalog. Run flowstage check and report changed files, reuse, token gaps and verification results.'].join('\n');
    send(ctx,page,instruction,dialog,submit);
  },true);
  body.append(submit);
  brief.focus();
}

export async function scan(ctx, page) {
  const { body, dialog } = panel('Repository components','JSX, TSX, Vue, Svelte and declared package exports. Source files stay local.');
  body.textContent = 'Scanning…';
  const result = await fetch('__fs/components/discover').then(r=>r.json()).catch(()=>null);
  if (!result?.results) { body.textContent = result?.error || 'Scan failed. Reopen to retry.'; return; }
  const filter = h('input',{placeholder:'Search names and files',type:'search','aria-label':'Filter components'});
  const list = h('div');
  body.replaceChildren(filter, h('small',null, result.results.length + (result.results.length===1 ? ' candidate' : ' candidates') + (result.truncated ? ' · Partial scan' : '')), list);
  if (result.results.length && ctx.manifest.app?.url && !ctx.manifest.components?.gallery && !ctx.manifest.components?.storybook) {
    const status = h('small',{role:'status'},'Vite · creates flowstage-gallery.html and updates flowstage.json. Previewing runs the selected project code.');
    const create = button('Create Vite gallery',async()=>{
      create.disabled = true;
      const r = await fetch('__fs/components/generate-gallery',{method:'POST'}).then(r=>r.json()).catch(()=>null);
      if (!r?.previews) { status.textContent=r?.error || 'Could not create gallery.'; create.disabled=false; return; }
      ctx.components.invalidate();
      dialog.close();
      ctx.toast(r.previews.length+' previews created · '+r.skipped.length+' need fixtures');
      ctx.view.reload();
    });
    body.append(status,create);
  }
  function render() {
    list.replaceChildren();
    for (const row of result.results.filter(r => (r.name+' '+r.file).toLowerCase().includes(filter.value.toLowerCase()))) {
      const summary = h('summary',null,h('strong',null,row.name), '  ', h('small',null,row.file));
      const details = h('details',null,summary);
      for (const prop of row.props) details.append(h('p',null,prop.key + (prop.required ? '' : '?') + ' · ' + prop.type));
      if (row.tokens.length) {
        const tokens = ctx.board.value()?.pages.find(p=>p.kind==='tokens');
        details.append(h('p',null,'CSS variables · '+row.tokens.join(', ')));
        if (tokens) for (const variable of row.tokens) details.append(button('Find '+variable,async()=>{
          const data = await fetch('__fs/tokens').then(r=>r.json()).catch(()=>null);
          const token = data?.tokens?.find(t=>t.css===variable || cssName(t.path,data.cssPrefix)===variable);
          if (!token) return ctx.toast('No matching token file entry.', 'error');
          dialog.close();
          ctx.go(canvasPageHash(tokens.id,{token:token.path}));
        }));
      }
      if (row.uses.length) details.append(h('p',null,'Uses · '+row.uses.join(', ')));
      const task = button('Request live preview',()=>send(ctx,page,'Add a live preview for '+row.name+' from '+row.file+' to the project gallery or Storybook. Use existing providers, sample props and local fixtures. Keep the existing catalog and verify the preview and flowstage check.',dialog,task));
      details.append(task);
      list.append(details);
    }
    if (!list.childElementCount) list.textContent = 'No matching component exports.';
  }
  filter.oninput = render;
  render();
}

export function placeOnBoard(ctx, story) {
  const { body, dialog } = panel('Add to board', story.group+' / '+story.title);
  const destinations = ctx.board.value().pages.filter(p=>!p.archived && (!p.kind || p.kind==='board'));
  const select = h('select',{'aria-label':'Destination board'}, destinations.map(p=>h('option',{value:p.id},p.name)),h('option',{value:''},'Create a new board'));
  const args = { ...ctx.components.values(story.id) };
  const add = button('Add instance',()=>{
    const before = ctx.board.value();
    const {board,page} = select.value ? {board:before,page:before.pages.find(p=>p.id===select.value)} : addPage(before);
    if (!page || !ctx.board.editable()) return ctx.toast('Destination no longer available.', 'error');
    const x = Math.max(0,...page.items.filter(i=>!i.hidden && i.type!=='connector').map(i=>i.x+(i.w || 460)))+48;
    const result = addAnnotations(board,[{type:'component',story:story.id,name:story.title,args,x,y:48,w:360,h:240}],[{}],page.id);
    ctx.board.commit(before,result.board);
    dialog.close();
    ctx.go(canvasPageHash(page.id,{item:result.ids[0]}));
  },true);
  body.append(h('div',{class:'ds-sample'},livePreview(ctx,story,args)),select,add);
}

export function contrastPanel(rows, modes, valueIn, initial) {
  const colors = rows.filter(t=>modes.some(m=>parseColor(valueIn(t,m))));
  const {body} = panel('Compare contrast','Select two opaque colors to compare text across themes.');
  const choices = label => h('select',{'aria-label':label},colors.map(t=>h('option',{value:t.path},t.path)));
  const fg = choices('Foreground'), bg = choices('Background'), samples = h('div');
  fg.value = initial.path;
  bg.value = (colors.find(t=>t!==initial && /surface|background|canvas/.test(t.path) && t.path!==fg.value) || colors.find(t=>t.path!==fg.value) || initial).path;
  function render() {
    samples.replaceChildren(...modes.map(mode=>{
      const read = select => valueIn(colors.find(t=>t.path===select.value) || initial,mode);
      const a = read(fg), b = read(bg);
      const ratio = [a,b].every(v=>parseColor(v)?.[3]===1) ? contrast(a,b) : null;
      const sample = h('div',{class:'ds-contrast'},h('strong',null,mode || 'Default'),h('span',null,ratio ? ratio + ':1' : 'Requires two opaque colors'));
      if (ratio) { sample.style.color = a; sample.style.backgroundColor = b; }
      return sample;
    }));
  }
  fg.onchange = bg.onchange = render;
  body.append(h('div',{class:'studio-row'},fg,bg),samples);
  render();
}

export function patternDialog(ctx, selected, insert) {
  const { body, dialog } = panel(selected ? 'Save pattern' : 'Insert pattern', 'Patterns reuse the layout and props of linked components in this project.');
  if (selected) {
    const name = h('input',{placeholder:'Pattern name','aria-label':'Pattern name'});
    body.append(name, button('Save pattern',()=>{
      const board = ctx.board.value();
      if (!name.value.trim()) return name.focus();
      ctx.board.commit(board,savePattern(board,name.value,selected));
      dialog.close();
      ctx.toast('Pattern saved. Right-click the board to insert it.');
    },true));
    return name.focus();
  }
  for (const p of ctx.board.value()?.patterns || []) {
    body.append(button(p.name + ' · ' + p.instances.length,()=>{ dialog.close(); insert(p.id); }));
  }
}

export async function health(ctx, page) {
  const { body, dialog } = panel('Design system health','A snapshot of file tokens, previews and Markdown references.');
  body.textContent = 'Checking sources…';
  const read = path=>fetch('__fs/'+path).then(r=>r.ok ? r.json() : null).catch(()=>null);
  const [catalog,docs,tokens] = await Promise.all([ctx.components.load(true),read('docs'),read('tokens')]);
  const rows = healthRows(catalog,docs,tokens,ctx.board.value());
  body.replaceChildren();
  for (const {title,items,total} of rows) {
    const section = h('details',null,h('summary',null,title+' · '+(total===null ? 'Unavailable' : items.length+' of '+total)));
    for (const entry of items) section.append(h('p',null,entry));
    if (items.length) {
      const task = button('Request review',()=>send(ctx,page,'Review these findings against the project sources. Propose shared fixes and verify changes. '+title+'\n'+items.join('\n'),dialog,task));
      section.append(task);
    }
    body.append(section);
  }
}

export function componentShelf(ctx, root, viewport, insert) {
  const format = 'application/x-flowstage-component';
  let shelf;
  const close = () => { shelf?.remove(); shelf = null; };
  viewport.addEventListener('dragover', e=>{
    if (!shelf || !e.dataTransfer.types.includes(format)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
  });
  viewport.addEventListener('drop',e=>{
    if (!shelf || !e.dataTransfer.types.includes(format)) return;
    e.preventDefault();
    const story = ctx.components.story(e.dataTransfer.getData(format));
    if (story) insert(story,e.clientX,e.clientY);
  });
  async function toggle() {
    if (shelf) return close();
    const input = h('input',{type:'search',placeholder:'Filter components','aria-label':'Filter components'});
    const list = h('div',null,'Loading…');
    shelf = h('aside',{class:'studio-shelf','aria-label':'Insert components',onkeydown:e=>{
      e.stopPropagation();
      if (e.key==='Escape') close();
    }},h('header',null,h('strong',null,'Components'),button('Close',close)),input,h('small',null,'Drag onto the board or click to place.'),list);
    root.append(shelf);
    input.focus();
    const data = await ctx.components.load();
    const render = () => {
      list.replaceChildren();
      for (const s of data.stories || []) {
        if (!(sectionOf(s)+' '+s.group+' '+s.title).toLowerCase().includes(input.value.toLowerCase())) continue;
        const row = button(s.title,()=>{
          const r = viewport.getBoundingClientRect();
          insert(s,r.left+r.width/2,r.top+r.height/2);
        });
        row.prepend(h('small',null,sectionOf(s)));
        row.draggable = true;
        row.ondragstart = e=>{ e.dataTransfer.effectAllowed='copy'; e.dataTransfer.setData(format,s.id); };
        list.append(row);
      }
      if (!list.childElementCount) list.textContent = data.error || (input.value ? 'No matching previews.' : 'Connect a gallery or Storybook on the Components page.');
    };
    input.oninput = render;
    render();
  }
  return {toggle,close};
}

export async function manageLibraries(ctx) {
  const {body,dialog} = panel('Manage libraries','The primary library supplies project files. Additional catalogs supply names and guidance for generation.');
  body.textContent = 'Checking sources…';
  const read = path=>fetch('__fs/'+path).then(r=>r.ok?r.json():null).catch(()=>null);
  const [registry,refs,updates] = await Promise.all([read('design-systems'),read('library/references'),read('library/history')]);
  if (!registry || !refs) { body.textContent='Could not read the local registry.'; return; }
  const link = ctx.manifest.library;
  const primary = registry.systems.find(s=>s.id===link.id);
  const pin = h('input',{type:'checkbox',checked:link.pinned});
  body.replaceChildren(h('strong',null,(primary?.name || link.id)+' · '+(link.mode || 'extended')),
    link.version && h('label',null,pin,' Pin current version '+link.version),h('strong',null,'Reference catalogs'));
  const choices = new Map();
  for (const system of registry.systems) {
    if (system.id===link.id || !['folder','git'].includes(system.source.kind)) continue;
    const input = h('input',{type:'checkbox',checked:refs.libraries.some(r=>r.id===system.id)});
    choices.set(system.id,input);
    body.append(h('label',null,input,' '+system.name+' · '+system.source.kind));
  }
  if (!choices.size) body.append(h('small',null,'Register another folder or Git repository under Design systems in Projects.'));
  for (const ref of refs.libraries) {
    body.append(h('details',null,h('summary',null,ref.name+' · '+(ref.version || 'Unavailable')),
      ref.error || [h('p',null,'Components · '+ref.components.join(', ')),h('p',null,'Guides · '+ref.guides.join(', ')),h('p',null,'Tokens · '+ref.tokens.map(t=>t.path).join(', '))]));
  }
  const save = button('Save connections',async()=>{
    save.disabled=true;
    const selected = [...choices].filter(([,c])=>c.checked).map(([id])=>id);
    const result = await fetch('__fs/library/references',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({refs:selected,pinned:pin.checked})}).then(r=>r.json()).catch(()=>null);
    if (!result?.libraries) { save.disabled=false; return ctx.toast(result?.error || 'Could not save connections.','error'); }
    dialog.close();
    location.reload();
  },true);
  body.append(save);
  if (updates?.consumers?.length) body.append(h('strong',null,'Connected projects'),
    ...updates.consumers.map(p=>h('span',null,p.name+' · '+p.version+(p.pinned?' · pinned':''))));
  for (const [index,entry] of (updates?.history || []).entries()) {
    const details=h('details',null,h('summary',null,new Date(entry.at).toLocaleString()+' · '+entry.from+' → '+entry.to),
      ...entry.files.map(file=>h('p',null,file)));
    if (index===0 && !link.pinned) {
      const restore=button('Review rollback',()=>{
        restore.replaceWith(button('Restore all listed files',async()=>{
          const r=await fetch('__fs/library/history',{method:'POST',body:JSON.stringify({id:entry.id})}).then(r=>r.json()).catch(()=>null);
          if (!r?.history) { details.append(h('p',{role:'alert'},r?.error || 'Restore failed.')); return; }
          location.reload();
        },true));
      });
      details.append(restore);
    }
    body.append(details);
  }
}

export async function componentDetails(ctx, story) {
  const {body,dialog} = panel(story.title,sectionOf(story)+' · '+story.id);
  if (story.entry?.summary) body.append(h('p',{class:'cp-summary'},story.entry.summary));
  const controls = ctx.components.controls(story) || [];
  const values = ctx.components.values(story.id);
  const preview = h('div',{class:'ds-sample'},livePreview(ctx,story,values));
  const width = h('input',{type:'range',min:180,max:600,value:560,'aria-label':'Preview width'});
  const out = h('output');
  width.oninput = ()=>{preview.style.width=width.value+'px';preview.style.maxWidth='100%';out.textContent=preview.clientWidth+' px';};
  body.append(preview,h('div',{class:'studio-row'},width,out));
  width.oninput();
  const copy = async text=>{
    try { await navigator.clipboard.writeText(text); ctx.toast('Copied.'); } catch { ctx.toast('Clipboard unavailable.','error'); }
  };
  if (ctx.board.editable() && !ctx.guest) body.append(button('Add to board',()=>{dialog.close();placeOnBoard(ctx,story);},true));
  const catalog=ctx.components.data?.stories || [];
  const parts=story.entry?.parts || [];
  const parents=catalog.filter(s=>s.entry?.parts?.includes(story.id)).map(s=>s.id);
  for (const [title,ids] of [['Made from',parts],['Used in',parents]]) {
    if (!ids.length) continue;
    body.append(h('strong',null,title),h('div',{class:'cp-related'},ids.map(id=>{
      const entry=ctx.components.story(id);
      return entry ? button(entry.title,()=>{dialog.close();componentDetails(ctx,entry);}) : h('span',null,id+' unavailable');
    })));
  }
  if (story.entry?.tokens?.length) body.append(h('strong',null,'Design tokens'),h('div',{class:'cp-related'},story.entry.tokens.map(token=>h('code',null,token))));
  if (!ctx.static && !ctx.guest && !story.external) {
    const category=h('select',{'aria-label':'Library category'},h('option',{value:'',disabled:true},'Choose category'),
      Object.entries(componentKinds).map(([key,kind])=>h('option',{value:key},kind.title)));
    category.value=story.entry?.kind || '';
    const save=button('Save category',async()=>{
      save.disabled=true;
      try {
        const response=await fetch('__fs/components/category',{method:'POST',headers:{'Content-Type':'application/json'},
          body:JSON.stringify({id:story.id,kind:category.value,previous:story.entry?.kind || ''})});
        const result=await response.json();
        if (!response.ok) throw new Error(result.error);
        dialog.close(); location.reload();
      } catch(e) { ctx.toast(e.message,'error'); save.disabled=false; }
    });
    body.append(h('div',{class:'studio-row'},category,save));
  }
  body.append(button('Copy Markdown embed',()=>copy('::component['+story.id+']')));
  if (!ctx.static && !ctx.guest) body.append(visualHistory(ctx,story));
  if (controls.length) {
    body.append(h('strong',null,'Preview controls'));
    for (const c of controls) body.append(h('div',{class:'studio-row'},c.label,h('code',null,JSON.stringify(values[c.key] ?? c.default))));
    if (story.axis) {
      const page=ctx.board.value().pages.find(p=>p.kind==='components');
      if (page) body.append(button('Edit states on board',()=>{
        dialog.close();
        if (!ctx.view?.expandStory?.(story.id)) ctx.go(canvasPageHash(page.id,{focus:story.id,expanded:'1'}));
      }));
    }
  }
  const open = (label,hash)=>button(label,()=>{dialog.close();ctx.go(hash);});
  const board = ctx.board.value();
  const entries = board.pages.flatMap(p=>p.items.filter(i=>i.type==='component' && i.story===story.id).map(i=>open(p.name+' / '+i.id,canvasPageHash(p.id,{item:i.id}))));
  if (entries.length) body.append(h('strong',null,'Board instances'),...entries);
  const usage = ctx.whereUsed?.storyUses(story);
  if (usage?.screens?.length) body.append(h('strong',null,'Screen matches'),...usage.screens.map(s=>open(s.title || s.id,'#/prototype?screen='+encodeURIComponent(s.id))));
  const docs = board.pages.find(p=>p.kind==='docs');
  const name = story.storyId ? story.group.split('/').pop() : story.title;
  const read = path=>fetch('__fs/'+path).then(r=>r.ok?r.json():null).catch(()=>null);
  const [guides,source] = await Promise.all([docs ? read(ctx.static?'docs.json':'docs') : null,ctx.static || ctx.guest || story.external ? null : read('components/discover')]);
  const matches = guides?.docs?.filter(d=>[story.id,story.title,name,story.group].some(k=>d.markdown.includes('['+k+']'))) || [];
  if (matches.length) body.append(h('strong',null,'Related guides'),...matches.map(d=>open(d.title,canvasPageHash(docs.id,{focus:d.path}))));
  const rows = source?.results?.filter(r=>r.name===name) || [];
  for (const row of rows) {
    body.append(h('strong',null,'Possible source · '+row.file));
    const code = board.pages.find(p=>p.kind==='code');
    if (code) body.append(open('Open source',canvasPageHash(code.id,{file:row.file})));
    if (row.props.length) {
      const table = h('table',null,h('thead',null,h('tr',null,['Prop','Type','Required'].map(label=>h('th',null,label)))));
      table.append(h('tbody',null,row.props.map(p=>h('tr',null,h('td',null,p.key),h('td',null,p.type),h('td',null,p.required?'Yes':'No')))));
      body.append(table);
    }
    if (row.tokens.length) body.append(h('span',null,'CSS variables · '+row.tokens.join(', ')));
    if (row.uses.length) body.append(h('span',null,'Uses · '+row.uses.join(', ')));
    const usedBy = source.results.filter(r=>r.uses.includes(name)).map(r=>r.name);
    if (usedBy.length) body.append(h('span',null,'Referenced by · '+usedBy.join(', ')));
    const props = controls.filter(c=>row.props.some(p=>p.key===c.key)).map(c=>c.key+'={'+JSON.stringify(values[c.key] ?? c.default)+'}');
    const snippet = '<'+[name,...props].join(' ')+' />';
    body.append(h('code',null,snippet),button('Copy JSX example',()=>copy(snippet)));
  }
}

export async function tokenImpact(ctx, token, all, usedBy, prefix, usage) {
  const { body, dialog } = panel('Token impact',token.path+' · Local references across all modes');
  const paths = new Set([token.path]);
  for (const path of paths) for (const ref of usedBy.get(path) || []) paths.add(ref);
  const variables = new Set(all.filter(t=>paths.has(t.path)).map(t=>t.css || cssName(t.path,prefix)));
  const screens = new Set([...variables].flatMap(v=>usage?.[v] || []));
  body.append(h('small',null,'Includes aliases and inferred JSX matches. Run the screen usage scan on Tokens for live CSS matches.'));
  const tokens = ctx.board.value()?.pages.find(p=>p.kind==='tokens');
  if (tokens) for (const path of [...paths].slice(1)) body.append(button(path,()=>{
    dialog.close();
    ctx.go(canvasPageHash(tokens.id,{token:path}));
  }));
  const [source, catalog] = await Promise.all([fetch('__fs/components/discover').then(r=>r.json()).catch(()=>null),ctx.components.load()]);
  if (!source?.results || source.truncated || catalog.error) body.append(h('small',null,'Some sources could not be checked.'));
  const names = new Set(source?.results?.filter(r=>r.tokens.some(v=>variables.has(v))).map(r=>r.name));
  const consumers = new Map();
  for (const row of source?.results || []) for (const name of row.uses) {
    if (!consumers.has(name)) consumers.set(name,[]);
    consumers.get(name).push(row.name);
  }
  for (const name of names) {
    for (const parent of consumers.get(name) || []) names.add(parent);
    for (const s of ctx.whereUsed?.componentUses(name)?.screens || []) screens.add(s.id);
  }
  body.append(h('strong',null,'Component names · '+names.size),h('span',null,[...names].join(', ')));
  for (const story of catalog.stories || []) {
    if (story.external || !names.has(story.storyId ? story.group.split('/').pop() : story.title)) continue;
    body.append(button('Inspect '+story.title,()=>{ dialog.close(); void componentDetails(ctx,story); }));
  }
  if (!screens.size) return body.append(h('small',null,usage ? 'No matching screens in the current scan.' : 'No screen scan loaded.'));
  const select = h('select',{'aria-label':'Affected screen'},(ctx.manifest.screens || []).filter(s=>screens.has(s.id)).map(s=>h('option',{value:s.id},s.title || s.id)));
  const preview = h('div',{class:'ds-sample'}), note = h('small',{role:'status'});
  const color = h('input',{type:'color','aria-label':'Preview color'});
  const rgb = parseColor(token.value);
  if (rgb) color.value='#'+rgb.slice(0,3).map(c=>Math.round(c).toString(16).padStart(2,'0')).join('');
  const draw = () => {
    const sc = ctx.manifest.screens.find(s=>s.id===select.value);
    if (!sc) return;
    const d = ctx.device(sc.device);
    const frame = h('iframe',{class:'ds-preview',title:sc.title || sc.id,name:'fs:'+JSON.stringify(ctx.env(d)),src:ctx.url(sc.path,d,sc.tweaks,sc.variant)});
    const change = () => {
      const root = frame.contentDocument?.documentElement;
      if (!root || !token.css) { note.textContent='Preview requires a same-origin app with the live CSS variable.'; return; }
      root.style.setProperty(token.css,color.value,'important');
      note.textContent='Preview only · '+token.css+' on the document root. Nested overrides may still apply.';
    };
    color.oninput = change;
    preview.replaceChildren(frame);
    note.textContent='Select a color to test locally. Switching screens resets the preview.';
  };
  select.onchange = draw;
  body.append(h('strong',null,'Screen matches · '+screens.size),select,preview);
  if (rgb && token.css) body.append(color,note);
  draw();
}

export function colorTools(ctx, token, modes, valueIn) {
  const {body} = panel('Color values',token.path+' · Resolved sRGB values, rounded to 8 bits per channel.');
  const select = h('select',{'aria-label':'Mode'},modes.map((mode,i)=>h('option',{value:i},mode || 'Default')));
  const output = h('div');
  function render() {
    const value = valueIn(token,modes[select.selectedIndex]);
    const code = colorExpressions(value);
    if (!code) { output.textContent='This color format cannot be converted.'; return; }
    const copy = async text=>{
      try { await navigator.clipboard.writeText(text); ctx.toast('Copied.'); } catch { ctx.toast('Clipboard unavailable.','error'); }
    };
    const ramp = colorRamp(value);
    output.replaceChildren(...Object.entries(code).map(([platform,text])=>h('p',null,
      h('strong',null,platform),h('div',{class:'studio-row'},h('code',null,text),button('Copy',()=>copy(text))))),
      h('h3',null,'Tints and shades'),h('small',null,'Linear interpolation in sRGB. The source color is 500.'),
      h('div',{class:'studio-ramp'},ramp.map(r=>{
        const swatch = button(String(r.step),()=>copy(r.value));
        swatch.title = r.value;
        swatch.style.borderTop = '28px solid '+r.value;
        return swatch;
      })),
      button('Copy DTCG scale',()=>copy(JSON.stringify(Object.fromEntries(ramp.map(r=>[r.step,{$type:'color',$value:r.value}])),null,2))));
  }
  body.append(select,output);
  select.onchange=render;
  render();
}

export function buildScreens(ctx) {
  const {body,dialog}=panel('Create screens from patterns','Choose patterns in playback order. Each creates a new HTML page in your app using live gallery previews. The flow is added to flowstage.json.');
  const title=h('input',{placeholder:'Flow title','aria-label':'Flow title'});
  const order=new Map();
  const error=h('div',{role:'alert'});
  const submit=button('Create screens and flow',async()=>{
    if (!title.value.trim()) return title.focus();
    if (!order.size) { error.textContent='Select at least one pattern.'; return; }
    submit.disabled=true;
    try {
      const response=await fetch('__fs/patterns/screens',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({ids:[...order.keys()],title:title.value})});
      const data=await response.json();
      if (!response.ok) throw new Error(data.error);
      dialog.close();
      location.hash='#/flow/'+data.id;
    } catch(e) { error.textContent=e.message; submit.disabled=false; }
  },true);
  body.append(title);
  for (const p of ctx.board.value().patterns) {
    const toggle=button(p.name,()=>{
      if (order.has(p.id)) { order.delete(p.id); toggle.textContent=p.name; }
      else order.set(p.id,{toggle,name:p.name});
      toggle.setAttribute('aria-pressed',String(order.has(p.id)));
      [...order.values()].forEach(({toggle,name},i)=>toggle.textContent=(i+1)+' · '+name);
    });
    body.append(toggle);
  }
  body.append(error,submit);
  title.focus();
}

async function tokenTemplate(ctx) {
  const {body,dialog}=panel('Build from token template','Create a Web Component module and HTML preview in your static or Vite app. The preview includes a snapshot of the selected tokens. The module uses your CSS variables.');
  body.textContent='Reading project tokens…';
  const model=await fetch('__fs/tokens').then(r=>r.json()).catch(()=>null);
  if (!dialog.open) return;
  const colors=model?.tokens?.filter(t=>t.type==='color') || [];
  if (colors.length<2) { body.textContent='Add at least two color tokens to your project files first.'; return; }
  const dimensions=model.tokens.filter(t=>t.type==='dimension');
  const name=h('input',{placeholder:'OrderButton','aria-label':'Component name'});
  const label=h('input',{value:'Continue','aria-label':'Label'});
  const kind=h('select',{'aria-label':'Template'},['button','badge','card'].map(k=>h('option',{value:k},k)));
  const field=(text,input)=>h('label',{class:'studio-row'},text,input);
  body.replaceChildren(field('Component name',name),field('Template',kind),field('Label',label));
  const bindings={};
  for (const [key,text,tokens,match] of [['color','Text',colors,/text|foreground/],['background','Background',colors,/bg|background|surface/],
    ['padding','Padding',dimensions,/space.*md/],['border-radius','Radius',dimensions,/radius.*md/]]) {
    const optional=tokens===dimensions;
    const input=h('select',{'aria-label':text},optional && h('option',{value:''},'Default'),tokens.map(t=>h('option',{value:t.path},t.path)));
    input.value=tokens.find(t=>match.test(t.path))?.path || (optional ? '' : colors[Number(key==='background')].path);
    bindings[key]=input;
    body.append(field(text,input));
  }
  const samples=h('div');
  const show=()=>{
    samples.replaceChildren();
    for (const mode of model.modes?.length ? model.modes : ['light']) {
      const value=k=>{
        const t=model.tokens.find(t=>t.path===bindings[k].value);
        return t?.modes?.[mode] ?? t?.value;
      };
      const sample=h('span',null,label.value);
      for (const k in bindings) sample.style.setProperty(k,value(k) || '');
      const a=value('color'),b=value('background');
      const ratio=[a,b].every(v=>parseColor(v)?.[3]===1) ? contrast(a,b) : null;
      samples.append(h('div',{class:'studio-row'},sample,mode+' · '+(ratio ? ratio.toFixed(2)+':1'+(ratio<4.5 ? ' · Low contrast' : '') : 'Check contrast manually')));
    }
  };
  body.addEventListener('input',show);
  show();
  const status=h('div',{role:'status'});
  const submit=button('Create Web Component',async()=>{
    submit.disabled=true;
    try {
      const response=await fetch('__fs/components/template',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({name:name.value.trim(),kind:kind.value,label:label.value,
          bindings:Object.fromEntries(Object.entries(bindings).map(([k,input])=>[k,input.value]))})});
      const result=await response.json();
      if (!response.ok) throw new Error(result.error);
      ctx.components.invalidate();
      dialog.close();
      ctx.toast('Created '+result.files.join(' and '));
      ctx.view.reload();
    } catch(e) { status.textContent=e.message; submit.disabled=false; }
  },true);
  body.append(samples,status,submit);
  name.focus();
}
