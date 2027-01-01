import { showWhole } from './component-size.js';
import { h } from './util.js';
import { livePreview } from './component-studio.js';

// Both the board and the inspector bind to the same scalar values.
export function propFields(controls, values, set) {
  return controls.map(c=>{
    const value=values[c.key] ?? c.default;
    const attrs={'aria-label':c.label,'data-fs':'prop-'+c.key};
    let input;
    if (c.type==='toggle') {
      input=h('input',{...attrs,type:'checkbox',role:'switch',checked:value,onchange:e=>set(c.key,e.target.checked)});
    } else if (c.options) {
      input=h('select',{...attrs,onchange:e=>set(c.key,c.options[e.target.selectedIndex])},
        c.options.map(v=>h('option',{selected:v===value},String(v))));
    } else {
      input=h('input',{...attrs,type:c.type==='number'?'number':c.type==='color'?'color':'text',value,
        onkeydown:e=>{if(e.key==='Enter') input.blur();},
        onchange:()=>{if(c.type!=='number' || Number.isFinite(input.valueAsNumber)) set(c.key,c.type==='number'?input.valueAsNumber:input.value);}});
    }
    return h('label',{class:'cs-field'},c.label,input);
  });
}

export function componentSet(ctx,card,{select,change,focus,get=()=>ctx.components.values(card.screen.id),theme,expanded=false}) {
  const story=card.screen;
  const axis=story.controls.find(c=>c.key===story.axis);

  const toggle=h('button',{type:'button',class:'cs-toggle','data-fs':'toggle-states'});
  const current=h('span',{class:'cs-current'});
  const props=h('div',{class:'cs-fields'});
  const grid=h('div',{class:'cs-grid'});
  const extra=h('div',{class:'cs-extra',hidden:true},props,grid);
  card.el.classList.add('cs-set');
  card.name.before(h('span',{class:'cs-mark','aria-hidden':'true'},'❖'));
  card.name.after(current,toggle);
  card.el.append(extra);
  let cells=[];
  function paint() {
    const values=get();
    const state=values[axis.key] ?? axis.default;
    current.textContent=state;
    toggle.setAttribute('aria-expanded',String(!extra.hidden));
    toggle.textContent=extra.hidden ? 'Show '+axis.options.length+' states' : 'Collapse';
    if (extra.hidden) return;
    const active=props.contains(document.activeElement) && document.activeElement.dataset.fs;
    props.replaceChildren(...propFields(story.controls.filter(c=>c!==axis),values,change));
    if (active) props.querySelector('[data-fs="'+active+'"]')?.focus({preventScroll:true});
    for (const cell of cells) {
      const args={...values,[axis.key]:cell.value};
      const key=JSON.stringify([ctx.prefs.theme,args]);
      if (cell.key!==key) {
        const frame=livePreview(ctx,story,args,theme);
        frame.title=story.title+' · '+cell.value;
        frame.loading='eager';
        cell.slot.replaceChildren(frame);
        showWhole(cell.slot,frame,{size:story.entry?.size});
        cell.key=key;
      }
      cell.pick.setAttribute('aria-pressed',String(cell.value===state));
    }
  }
  function expand(open,initial=false) {
    if (!initial) select();
    extra.hidden=!open;
    card.el.classList.toggle('cs-open',open);
    cells=open ? axis.options.map(value=>{
      const pick=h('button',{type:'button',class:'cs-pick','data-fs':'choose-'+value.toLowerCase().replaceAll(' ','-'),
        onclick:()=>{ select(); change(axis.key,value); }},value);
      const slot=h('div',{class:'cs-slot'});
      return {pick,slot,value,el:h('div',{class:'cs-cell'},pick,slot)};
    }) : [];
    grid.replaceChildren(...cells.map(c=>c.el));
    paint();
    if (!initial) focus();
  }
  toggle.onclick=()=>expand(extra.hidden);
  expand(expanded,true);
  return {paint,expand,open:()=>!extra.hidden};
}
