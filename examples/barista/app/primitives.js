// Standalone controls for the Brew gallery. The host supplies scalar overrides through the URL.
function renderPrimitive(name) {
  const q = new URLSearchParams(location.search);
  const escape = value => String(value).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('"','&quot;');
  const get = (key,fallback) => q.get('fs.'+key) ?? fallback;
  const flag = (key,fallback=false) => get(key,String(fallback))==='true';
  const state = get('state','Default');
  const disabled = state==='Disabled' ? 'disabled' : '';
  const label = text => escape(get('label',text));
  const value = n => Math.min(100,Math.max(0,Number(get('value',n)) || 0));
  const attrs = 'data-fs="preview-control" '+disabled+(flag('required')?' required':'')+(state==='Invalid'?' aria-invalid="true"':'');
  const on = state==='Checked' || state==='On';
  const field = multiline=>{
    const hint=escape(get('placeholder',multiline?'Add a note…':'Your name'));
    const sample=state==='Filled' ? (multiline?'Leave at the front desk.':'Sam') : '';
    const control=multiline ? `<textarea ${attrs} maxlength="120" rows="2" placeholder="${hint}">${sample}</textarea>`
      : `<input ${attrs} type="text" placeholder="${hint}" value="${sample}">`;
    return `<label class="pr-field"><span>${label(multiline?'Notes':'Name')}${flag('required')?' *':''}</span>${control}</label>`+
      (state==='Invalid'?'<small class="pr-error">Enter a value</small>':multiline && flag('counter',true)?'<output>'+sample.length+' / 120</output>':'');
  };
  const check = toggle=>`<label class="pr-choice"><input type="checkbox" ${toggle?'role="switch"':''} ${attrs} ${on?'checked':''}>${label(toggle?'Notifications':'Send updates')}</label>`;
  const options=['First','Second','Third'];
  const tabs=['Overview','Activity','Saved'];
  const active=tabs.includes(state)?tabs.indexOf(state):0;
  const views={
    EmptyState:()=>{
      const message=state==='Filtered'?'No matches':state==='Error'?'Could not load items':label('Nothing here yet.');
      return (flag('icon',true)?'<span class="pr-symbol" aria-hidden="true">'+(state==='Error'?'!':state==='Filtered'?'⌕':'∅')+'</span>':'')+emptyState(message);
    },
    TextField:()=>field(false),
    Textarea:()=>field(true),
    Switch:()=>check(true),
    Checkbox:()=>check(false),
    RadioGroup:()=>`<fieldset><legend>${label('Size')}</legend>${['S','M','L'].map((s,i)=>`<label><input type="radio" name="size" data-fs="choice-${i}" ${disabled} ${i===Math.max(0,options.indexOf(state))?'checked':''}>${s}</label>`).join('')}</fieldset>`,
    Select:()=>`<label class="pr-field">${label('Region')}${flag('required')?' *':''}<select ${attrs}><option value="">Choose a region</option><option ${state==='Selected'?'selected':''}>North</option><option>South</option><option>West</option></select></label>`,
    Slider:()=>`<label class="pr-field">${label('Volume')}<input type="range" ${attrs} value="${value(65)}"></label>${flag('showValue',true)?'<output>'+value(65)+'%</output>':''}`,
    Badge:()=>`<span class="pr-badge ${flag('rounded',true)?'pill':''}">${flag('dot',true)?'<i></i>':''}${label('Active')}</span>`,
    Avatar:()=>`<span role="img" aria-label="${label('Sam Lee')} · ${escape(state)}" class="pr-avatar ${flag('square')?'square':''} ${flag('large')?'large':''}">${escape(get('label','Sam Lee').trim().split(/\s+/).slice(0,2).map(s=>s[0]).join('').toUpperCase())}${state==='Default'?'':'<i></i>'}</span>`,
    Progress:()=>{
      const n=state==='Complete'?100:value(48);
      return `<label class="pr-field">${label('Uploading')}<progress max="100" ${state==='Indeterminate'?'':'value="'+n+'"'}></progress></label>`+
        (flag('showValue',true)?'<output>'+(state==='Indeterminate'?'Pending':n+'%')+'</output>':'');
    },
    Tabs:()=>`<div role="tablist" aria-label="${label('Workspace')}">${tabs.map((tab,i)=>`<button id="tab-${i}" data-fs="tab-${i}" role="tab" aria-controls="panel" aria-selected="${i===active}" tabindex="${i===active?0:-1}">${tab}</button>`).join('')}</div><div id="panel" role="tabpanel" tabindex="0"></div>`,
  };
  return `<div class="pr-stage ${flag('compact')?'compact':''}" data-state="${escape(state)}"><div class="pr-control">${views[name]()}</div></div>`;
}
const primitiveGallery=Object.fromEntries(['TextField','Checkbox','Switch','RadioGroup','Select','Slider','Badge','Avatar','Progress','Tabs','Textarea','EmptyState'].map(name=>[name,{title:name,render:()=>renderPrimitive(name)}]));
function connectPrimitive() {
  const root=document.querySelector('.pr-stage');
  if (!root) return;
  const checkbox=root.querySelector('[type=checkbox]');
  if (checkbox) checkbox.indeterminate=root.dataset.state==='Mixed';
  const output=root.querySelector('output');
  const field=root.querySelector('textarea,[type=range]');
  if (output && field) field.oninput=()=>output.textContent=field.type==='range'?field.value+'%':field.value.length+' / 120';
  const tabs=[...root.querySelectorAll('[role=tab]')];
  function show(i) {
    tabs.forEach((t,j)=>{ t.setAttribute('aria-selected',String(i===j)); t.tabIndex=i===j?0:-1; });
    const panel=root.querySelector('#panel');
    panel.setAttribute('aria-labelledby',tabs[i].id);
    panel.textContent=['Project summary','Recent changes','Saved items'][i];
  }
  if (tabs.length) show(tabs.findIndex(t=>t.tabIndex===0));
  tabs.forEach((tab,i)=>{
    tab.onclick=()=>show(i);
    tab.onkeydown=e=>{
      const next={ArrowLeft:(i+2)%3,ArrowRight:(i+1)%3,Home:0,End:2}[e.key];
      if (next===undefined) return;
      e.preventDefault(); show(next); tabs[next].focus();
    };
  });
}
