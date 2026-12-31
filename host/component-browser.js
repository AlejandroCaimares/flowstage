import { COMPONENT_MODES } from './page-layout.js';
import { h } from './util.js';
import { canvasPageHash } from './pages-core.js';
import { canSetStoryArg, sectionOf, groupStories, matchesStory, storyTags, readinessScore } from './components-core.js';
import { livePreview, placeOnBoard, componentDetails } from './component-studio.js';
import { propFields } from './component-set.js';
import { renderMarkdown, docTitle } from './docs-core.js';
import { codeTokens } from './code-core.js';
import { screenReferences, sourceExcerpt } from './component-reference.js';

const box=(name,...children)=>h('div',{class:'lib-'+name},...children);
const link=(label,href,cls='lib-link')=>h('a',{href,class:cls},label);
const btn=(label,onclick,key)=>h('button',{type:'button',class:'lib-btn','data-fs':key,onclick},label);
const muted=text=>h('p',{class:'lib-muted'},text);
const row=(name,value)=>box('row',h('span',null,name),h('strong',null,value));
const read=async url=>fetch('__fs/'+url).then(r=>r.ok?r.json():null).catch(()=>null);

export function createComponentBrowser(ctx,pageId,refreshProps) {
  const el=box('browser');
  let mode='grid';
  const indexHash=(view=mode,q=search)=>canvasPageHash(pageId(),{view,...(q && {q})});
  const detailHash=component=>canvasPageHash(pageId(),{component,view:mode});
  const boardHash=story=>canvasPageHash(pageId(),story?{focus:story.id,...(story.axis && {expanded:'1'})}:{view:'board',...(search && {q:search})});
  let search='',group='',scroll=0,dispose,controlsModel,theme,filterGrid;
  function showGroup(name='') {
    group=name; search=''; scroll=0;
    if (filterGrid) filterGrid();
    else ctx.go(indexHash());
  }
  const catalog=ctx.components;
  const clear=()=>{
    dispose?.(); dispose=controlsModel=theme=filterGrid=null;
    el.replaceChildren();
  };
  const copy=async text=>{
    try {await navigator.clipboard.writeText(text);ctx.toast('Copied.');}
    catch {ctx.toast('Clipboard unavailable.','error');}
  };

  function browse(data) {
    const list=mode==='list';
    const groups=groupStories(data.stories,ctx.prefs.componentGroup);
    if (!groups.has(group)) group='';
    const results=box('results');
    const input=h('input',{type:'search',placeholder:'Search components…',value:search,'aria-label':'Search components','data-fs':'library-search'});
    const filters=box('filters');
    const count=h('span',{class:'lib-count','aria-live':'polite'});
    const views=h('nav',{class:'lib-views','aria-label':'Component view'});
    for (const [key,title] of COMPONENT_MODES) {
      views.append(h('a',{href:key==='board'?boardHash():indexHash(key),'data-fs':'library-'+key,
        'aria-current':key===mode?'page':null},title));
    }
    const page=box('page',box('head',h('h1',null,'Components'),views),
      box('tools',h('label',null,'Group by ',h('select',{'aria-label':'Group by',onchange:e=>{ctx.prefs.componentGroup=e.target.value;ctx.savePrefs();clear();browse(data);ctx.refreshLayers?.();}},[['type','Type'],['category','Category']].map(([value,title])=>h('option',{value,selected:ctx.prefs.componentGroup===value},title)))),filters,input),count,results);
    page.dataset.view=mode;
    el.append(page);
    const observer=new IntersectionObserver(events=>{
      for (const {target,isIntersecting} of events) {
        if (!target.isConnected) continue;
        const story=catalog.story(target.dataset.id);
        if (!story) continue;
        if (isIntersecting && !target.firstChild) {
          const frame=livePreview(ctx,story,catalog.values(story.id),undefined,{catalogPreview:true});
          frame.tabIndex=-1;
          // A component of a known size shows whole, centered in its tile.
          if (story.entry?.size) {
            const [w,h]=story.entry.size, pad=12;
            const k=Math.min(1,(target.clientWidth-2*pad)/w,(target.clientHeight-2*pad)/h);
            Object.assign(frame.style,{position:'absolute',left:(target.clientWidth-w*k)/2+'px',top:(target.clientHeight-h*k)/2+'px',width:w+'px',height:h+'px',transform:'scale('+k+')',transformOrigin:'0 0'});
          }
          target.append(frame);
        } else if (!isIntersecting) target.replaceChildren();
      }
    },{root:el,rootMargin:'250px'});
    function render() {
      observer.disconnect();
      results.replaceChildren();
      const query=search.trim().toLowerCase();
      let total=0;
      for (const [name,stories] of groups) {
        if (group && name!==group) continue;
        const matches=stories.filter(s=>matchesStory(s,query));
        if (!matches.length) continue;
        total+=matches.length;
        const tiles=box('tiles');
        for (const story of matches) {
          const stage=!list && h('div',{class:'lib-tile-stage',inert:true,'aria-hidden':'true','data-id':story.id});
          const axis=story.controls?.find(c=>c.key===story.axis);
          const tile=h('a',{class:'lib-tile',href:detailHash(story.id),'data-fs':'open-'+story.id,'data-story':story.id},
            stage,box('caption',h('b',null,story.title),
              list && h('span',{class:'lib-description'},story.entry?.summary || story.entry?.file || story.importPath || story.group),
              axis && h('span',null,axis.options.length+' states'),h('i',{'aria-hidden':'true'},'↗')));
          const tags=box('tags',storyTags(story).map(tag=>link('#'+tag,indexHash(mode,'#'+tag),'lib-tag')));
          tiles.append(box('tile-wrap',tile,tags));
          if (stage) observer.observe(stage);
        }
        results.append(h('section',null,h('h2',null,name,h('small',null,matches.length)),tiles));
      }
      count.textContent=total+' of '+data.stories.length+' match';
      if (!total) results.append(muted('No matches. Try another name or category.'));
      for (const b of filters.children) b.setAttribute('aria-pressed',String(b.dataset.group===group));
    }
    for (const name of ['',...groups.keys()]) {
      const b=btn(name || 'All',()=>{group=name;render();},'filter-'+(name || 'all'));
      b.dataset.group=name; filters.append(b);
    }
    filterGrid=()=>{input.value=search;render();el.scrollTop=0;};
    input.oninput=()=>{search=input.value;render();history.replaceState(null,'',indexHash());ctx.refreshLayers?.();};
    render();
    el.scrollTop=scroll;
    dispose=()=>{scroll=el.scrollTop;observer.disconnect();};
    theme=render;
  }

  function detail(story) {
    const entry=story.entry || {};
    const board=ctx.board.value();
    const all=catalog.data.stories;
    const controls=catalog.controls(story) || [];
    const values=()=>catalog.values(story.id);
    const preview=box('preview'),fields=box('fields'),specs=box('measure'),usage=box('usage'),source=box('source'),states=box('states');
    const location=box('location');
    const usageSummary=btn('Usage',()=>showTab('Usage'),'show-component-usage');
    const api=box('api');
    const title=h('h1',null,story.title);
    const actions=box('actions',link('Open on board',boardHash(story),'lib-btn'),
      ctx.board.editable() && !ctx.guest && btn('Add to board',()=>placeOnBoard(ctx,story),'place-component'),
      btn('More…',()=>componentDetails(ctx,story),'component-options'));
    const page=box('page',box('crumb',link('← Components',indexHash()),' / ',sectionOf(story,ctx.prefs.componentGroup)),
      box('head',title,actions),entry.summary && muted(entry.summary),entry.status && muted('Status · '+entry.status),box('tags',storyTags(story).map(tag=>link('#'+tag,indexHash(mode,'#'+tag),'lib-tag'))));
    const panels=new Map();
    const nav=box('tabs');
    const content=box('content');
    function section(name,...nodes) {
      const panel=box('section',...nodes);
      const button=btn(name,()=>showTab(name),'component-'+name.toLowerCase().replaceAll(' ','-'));
      panels.set(name,{panel,button}); nav.append(button); content.append(panel);
    }
    function showTab(name) {
      if (name==='Code') requestAnimationFrame(()=>{
        const code=source.querySelector('.lib-code');
        const highlighted=code?.querySelector('.lib-highlight');
        if (highlighted) code.scrollTop=highlighted.getBoundingClientRect().top-code.getBoundingClientRect().top+code.scrollTop-70;
      });
      if (name==='Specs' && preview.firstChild) measure(preview.firstChild);
      for (const [key,{panel,button}] of panels) {
        panel.hidden=key!==name;
        button.setAttribute('aria-pressed',String(key===name));
      }
    }
    const useLinks=box('links');
    const parts=entry.parts || [];
    const parents=all.filter(s=>s.entry?.parts?.includes(story.id));
    function relationships(label,ids) {
      if (!ids.length) return;
      useLinks.append(h('h3',null,label),box('links',ids.map(id=>{
        const target=catalog.story(id);
        return target?link(target.title,detailHash(id),'lib-btn'):muted(id+' unavailable');
      })));
    }
    relationships('Examples',all.filter(s=>s.entry?.of===story.id).map(s=>s.id));
    relationships('Component',entry.of?[entry.of]:[]);
    relationships('Made from',parts);
    relationships('Used in',parents.map(s=>s.id));
    const aside=box('aside',h('h3',null,'Location'),location,usageSummary,useLinks);
    const playground=box('playground',preview,box('properties',box('head',h('h3',null,'Properties'),
      controls.length>0 && btn('Reset',()=>update({}),'reset-component')),fields));
    section('Preview',playground,states);
    section('Usage',usage);
    const docSpec=box('doc-spec');
    section('Specs',docSpec,h('h3',null,'Rendered styles'),specs,h('h3',null,'Props'),api);
    section('Code',source);
    const guides=box('guides');
    section('Docs',guides,btn('Copy Markdown embed',()=>copy('::component['+story.id+']'),'copy-embed'));
    page.append(nav,box('columns',content,aside)); el.append(page); el.scrollTop=0;
    showTab('Preview');

    function measure(frame) {
      if (preview.firstChild!==frame) return;
      try {
        const doc=frame.contentDocument;
        const target=doc?.querySelector('[data-fs-spec]') ||
          doc?.querySelector('button,input,select,textarea,[role],#preview > *,#storybook-root > *');
        if (!target) return;
        const css=doc.defaultView.getComputedStyle(target);
        const rect=target.getBoundingClientRect();
        if (!rect.width && !rect.height) return;
        specs.replaceChildren(row('Element',target.localName),row('Width × height',Math.round(rect.width)+' × '+Math.round(rect.height)+' px'),
          row('Padding',css.padding),row('Radius',css.borderRadius),row('Text',css.fontSize+' / '+css.fontWeight),
          row('Foreground',css.color),row('Background',css.backgroundColor));
      } catch { /* Cross-origin previews keep their declared specs. */ }
    }
    const axis=controls.find(c=>c.key===story.axis);
    function render() {
      const frame=livePreview(ctx,story,values());
      const currentLink=location.querySelector('a[target="_blank"]');
      if (currentLink) currentLink.href=frame.src;
      frame.loading='eager';
      specs.replaceChildren(muted('Rendered styles require a readable preview element.'));
      frame.addEventListener('load',()=>requestAnimationFrame(()=>measure(frame)));
      preview.replaceChildren(frame);
      fields.replaceChildren(...propFields(controls,values(),set));
      if (!controls.length) fields.append(muted('No editable properties declared.'));
      api.replaceChildren(...controls.map(c=>box('prop',h('code',null,c.key),h('span',null,c.options?.join(' · ') || c.type),
        h('span',null,'Default '+JSON.stringify(c.default)))));
      if (!controls.length) api.append(muted('No declared props.'));
      if (entry.tokens?.length) api.append(h('h3',null,'Design tokens'),...entry.tokens.map(token=>h('code',null,token)));
      if (axis) {
        const selected=values()[axis.key] ?? axis.default;
        states.replaceChildren(h('h3',null,'States'),box('variants',axis.options.map(option=>{
          const choice=btn(option,()=>set(axis.key,option),'state-'+option);
          choice.setAttribute('aria-pressed',String(option===selected));
          const variant=livePreview(ctx,story,{...values(),[axis.key]:option});
          variant.title=story.title+' · '+option;
          return box('variant',choice,variant);
        })));
      }
    }
    function update(args) {
      catalog.set(story.id,args);
      controlsModel.values=args;
      render(); refreshProps?.(); ctx.tweaksPanel?.refresh();
    }
    function set(key,value) {
      const control=controls.find(c=>c.key===key);
      if (!control || (story.storyId && !canSetStoryArg(value,control))) return ctx.toast('Unsupported story argument.','error');
      update({...values(),[key]:value});
    }
    controlsModel={title:story.title,controls,values:values(),set,reset:()=>update({})};
    theme=render;
    render();
    const instances=board.pages.flatMap(p=>p.items.filter(i=>i.type==='component' && i.story===story.id).map(i=>
      link(p.name+' / '+(i.name || i.id),canvasPageHash(p.id,{item:i.id}),'lib-list-link')));
    const patterns=(board.patterns || []).filter(p=>p.instances.some(i=>i.story===story.id));
    function showUsage() {
      const status=ctx.whereUsed?.status();
      const screens=screenReferences(ctx.manifest,story,ctx.whereUsed?.storyUses(story)?.screens);
      usageSummary.textContent=screens.length+' screen'+(screens.length===1?'':'s')+' · '+instances.length+' board instance'+(instances.length===1?'':'s')+' →';
      usage.replaceChildren(h('h3',null,'Screens · '+screens.length),
        ...screens.map(s=>link((s.title || s.id)+' · '+s.origin,'#/prototype?screen='+encodeURIComponent(s.id),'lib-list-link')),
        !screens.length ? muted('No screen references found.') : document.createDocumentFragment(),
        muted(!status?.complete ? 'Checking app screens…' : status.available ? 'Detected matches use framework component names.' : 'Automatic detection unavailable. Only declared screen references are shown.'),
        h('h3',null,'Board instances · '+instances.length),...instances,
        h('h3',null,'Patterns · '+patterns.length),...patterns.map(p=>muted(p.name)),
        h('h3',null,'Parent components · '+parents.length),...parents.map(s=>link(s.title,detailHash(s.id),'lib-list-link')));
    }
    showUsage();
    dispose=ctx.whereUsed?.subscribe(showUsage);
    void ctx.whereUsed?.ensure();
    const docsPage=board.pages.find(p=>p.kind==='docs');
    guides.append(muted(entry.summary || 'No usage description supplied.'));
    function appendSpec(doc, projectPath) {
      const spec=box('spec-document');
      spec.classList.add('dc-doc');
      spec.innerHTML=renderMarkdown(doc.markdown);
      const base='https://project.invalid/'+projectPath.split('/').map(encodeURIComponent).join('/');
      for (const img of spec.querySelectorAll('img')) {
        const src=img.getAttribute('src');
        if (!src || /^(?:[a-z]+:|\/\/|#)/i.test(src)) continue;
        try {
          const rel=decodeURIComponent(new URL(src,base).pathname.slice(1));
          if (!ctx.static) img.src='__fs/project-image/'+rel.split('/').map(encodeURIComponent).join('/');
        } catch {}
      }
      // Preserve the authored spec, and give its anatomy and guidance sections clear visual boundaries.
      for (const heading of spec.querySelectorAll('h2,h3,h4')) {
        if (/^(?:anatomy|do(?:'s)?|don['’]?t(?:s)?|readiness)(?:\b|$)/i.test(heading.textContent)) heading.classList.add('lib-spec-heading');
        if (/^anatomy\b/i.test(heading.textContent) && /^(OL|UL)$/.test(heading.nextElementSibling?.tagName)) heading.nextElementSibling.classList.add('lib-anatomy');
      }
      const score=readinessScore(doc.markdown);
      if (score) {
        const heading=[...spec.querySelectorAll('h2,h3,h4')].find(h=>/^readiness\b/i.test(h.textContent));
        const meter=h('meter',{min:0,max:score.max,value:score.value,'aria-label':'Readiness score',class:'lib-readiness'});
        if (heading) heading.after(meter);
        else spec.prepend(meter);
      }
      docSpec.append(spec);
    }
    read(ctx.static?'docs.json':'docs').then(async data=>{
      const name=story.storyId ? story.group.split('/').pop().trim() : story.title;
      const docs=(data?.docs || []).filter(doc=>doc.path===entry.doc?.replace(/^docs\//,'') ||
        doc.title===story.title || doc.title===name || doc.markdown.includes('['+story.id+']') ||
        doc.markdown.includes('['+story.title+']') || doc.markdown.includes('['+name+']'));
      for (const doc of docs) {
        if (docsPage) guides.append(link(doc.title,canvasPageHash(docsPage.id,{focus:doc.path}),'lib-list-link'));
        appendSpec(doc,'docs/'+doc.path);
      }
      if (!docs.length && entry.doc && !ctx.static && !ctx.guest) {
        const data=await read('code?file='+encodeURIComponent(entry.doc));
        if (data?.text) appendSpec({title:docTitle(data.text,entry.doc),markdown:data.text},entry.doc);
      }
    });
    if (story.figma) guides.append(link('Open Figma reference ↗',story.figma));
    location.append(row('Project',ctx.manifest.name || 'Current project'),row('Category',entry.category || sectionOf(story)),row('Source',story.storyId?'Storybook':'App gallery'),
      row('Catalog ID',story.id),story.path?link('Open preview ↗',catalog.url(story,ctx.device(story.device))):row('Group',story.group));
    const previewLink=location.querySelector('a');
    if (previewLink) { previewLink.target='_blank';previewLink.rel='noopener'; }
    if (story.storyId && (story.base || catalog.data.base)) {
      const open=link('Open Storybook preview ↗',catalog.url(story,ctx.device(story.device)));
      open.target='_blank'; open.rel='noopener'; location.append(open);
    }
    void showCode(ctx,story,location,source,copy);
  }

  function show(data,id) {
    const query=new URLSearchParams(location.hash.split('?')[1]);
    search=query.get('q') || '';
    if (search) group='';
    if (id==='grid' || id==='list') {
      if (id!==mode) scroll=0;
      mode=id;
      return browse(data);
    }
    const from=new URLSearchParams(location.hash.split('?')[1]).get('view');
    if (from==='list' || from==='grid') mode=from;
    const story=data.stories.find(s=>s.id===id);
    if (story) detail(story);
    else el.append(box('page',link('← Components',indexHash()),muted('This component is no longer available.')));
  }
  return {el,clear,show,indexHash,detailHash,showGroup,theme:()=>theme?.(),tweaks:()=>controlsModel};
}

async function showCode(ctx,story,location,source,copy) {
  const entry=story.entry || {};
  const local=!ctx.static && !ctx.guest && !story.external;
  let file=entry.file || story.importPath?.replace(/^\.\//,'');
  let symbol=entry.symbol || (story.storyId ? story.group.split('/').pop().trim() : story.title);
  let inferred=false;
  source.append(muted('Finding source…'));
  if (!file && ctx.manifest.components?.generated?.includes(story.title) && ctx.manifest.app?.serve) {
    file=[ctx.manifest.app.serve.replace(/^\.\//,'').replace(/\/$/,''),'flowstage-'+story.title+'.js'].filter(part=>part && part!=='.').join('/');
    symbol='GeneratedElement';
  }
  if (!file && local) {
    const report=await read('components/discover');
    const candidates=report?.results?.filter(c=>c.name===story.title) || [];
    if (candidates.length===1) {
      const candidate=candidates[0];
      if (candidate.package) {
        location.append(row('Package',candidate.package));
        source.replaceChildren(muted('Installed dependency'),h('pre',{class:'lib-code'},'import { '+candidate.name+' } from '+JSON.stringify(candidate.package)));
        return;
      }
      file=candidate.file; inferred=true;
    }
  }
  if (!file || !local) {
    if (file) location.append(row('File',file));
    source.replaceChildren(muted(local?'No unique source found. Map a file and symbol in components.catalog.':'Source code is available in the local project workspace.'));
    return;
  }
  const codePage=ctx.board.value().pages.find(p=>p.kind==='code');
  const url=(file,line)=>canvasPageHash(codePage?.id || ctx.board.value().pages[0].id,{file,line,...(!codePage && {code:'1'})});
  const data=await read('code?file='+encodeURIComponent(file));
  const snippet=data?.text && sourceExcerpt(data.text,symbol);
  const line=snippet?.line || 1;
  location.append(h('h3',null,inferred?'Possible source':'Source file'),link(file+(snippet?.found?':'+line:''),url(file,line)));
  if (entry.styles) location.append(h('h3',null,'Stylesheet'),link(entry.styles,url(entry.styles,1)));
  if (!snippet) {source.replaceChildren(muted('Could not read this file from the project.'));return;}
  const lines=snippet.code.split('\n');
  const focus=lines.findIndex(line=>line.trimStart().startsWith(story.title+':'));
  if (focus>=0) {
    const anchor=location.querySelector('a[href*="file="]');
    if (anchor) {anchor.href=url(file,line+focus);anchor.textContent=file+':'+(line+focus);}
  }
  const code=h('pre',{class:'lib-code',tabindex:0},lines.map((text,i)=>h('div',{class:i===focus?'lib-highlight':''},h('span',{class:'lib-line'},i+line),
    ...codeTokens(text.slice(0,4096),file).map(t=>t.kind?h('span',{class:'fs-syntax-'+t.kind},t.text):t.text))));
  if (focus>=0) code.dataset.highlight=String(focus);
  source.replaceChildren(box('head',link(file+':'+(line+Math.max(0,focus)),url(file,line+Math.max(0,focus))),btn('Copy code',()=>copy(snippet.code),'copy-code')),
    muted(snippet.found?'Source excerpt · '+symbol:'File preview'),code);
}
