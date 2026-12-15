import { h } from './util.js';

export function pixelChanges(current, reference, tolerance=0) {
  if (current.length!==reference.length) throw new Error('Baseline dimensions differ.');
  let count=0;
  const diff=new Uint8ClampedArray(current.length);
  for (let i=0;i<current.length;i+=4) {
    let delta=0;
    for (let j=0;j<4;j++) delta=Math.max(delta,Math.abs(current[i+j]-reference[i+j]));
    if (delta>tolerance) { count++; diff.set([217,50,90,255],i); }
    else diff.set([current[i],current[i+1],current[i+2],45],i);
  }
  return {count,diff};
}

async function bitmap(url) {
  const response=await fetch(url,{cache:'no-store'});
  if (!response.ok) throw new Error('Capture failed. Check Chrome and the preview source.');
  const blob=await response.blob();
  const image=await createImageBitmap(blob);
  const canvas=h('canvas',{width:image.width,height:image.height,style:'width:100%;height:auto'});
  const context=canvas.getContext('2d');
  context.drawImage(image,0,0);
  image.close();
  return {canvas,blob,pixels:context.getImageData(0,0,canvas.width,canvas.height).data};
}

export function visualHistory(ctx,story) {
  const result=h('div');
  const start=h('button',{class:'btn','data-fs':'compare-baseline'},'Compare visual baseline');
  start.onclick=async()=>{
    start.disabled=true;
    const query=new URLSearchParams({screen:story.id,theme:ctx.prefs.theme || 'light',
      tweaks:JSON.stringify(Object.fromEntries(Object.entries(ctx.components.values(story.id)).sort(([a],[b])=>a.localeCompare(b))))});
    const url='__fs/baselines?'+query;
    result.textContent='Capturing this preview…';
    try {
      const [current,versions]=await Promise.all([bitmap('__fs/shot.png?'+query+'&fresh=1'),fetch(url).then(r=>r.json())]);
      if (!Array.isArray(versions)) throw new Error('Baseline history unavailable.');
      const approve=h('button',{class:'btn','data-fs':'approve-baseline'},'Save current as approved baseline');
      approve.onclick=async()=>{
        approve.disabled=true;
        const saved=await fetch(url,{method:'POST',body:current.blob}).catch(()=>null);
        if (!saved?.ok) { approve.disabled=false; return ctx.toast('Could not save baseline.','error'); }
        result.replaceChildren('Baseline saved for this theme and configuration.');
      };
      result.replaceChildren(h('p',null,'Current · '+query.get('theme')),current.canvas,approve);
      if (versions.length) {
        const select=h('select',{'aria-label':'Approved version'},versions.map(id=>h('option',{value:id},new Date(Number(id)).toLocaleString())));
        const report=h('div');
        const tolerance=h('input',{type:'range',min:0,max:64,value:0,'aria-label':'Channel tolerance'});
        result.append(h('p',null,'Approved'),select,report);
        select.onchange=async()=>{
          const id=select.value;
          try {
            const ref=await bitmap(url+'&version='+id);
            if (id!==select.value) return;
            if (ref.canvas.width!==current.canvas.width || ref.canvas.height!==current.canvas.height) return report.replaceChildren(ref.canvas,'Dimensions changed.');
            const overlay=h('canvas',{width:ref.canvas.width,height:ref.canvas.height,style:'width:100%;height:auto'});
            const label=h('p');
            tolerance.oninput=()=>{
              const {count,diff}=pixelChanges(current.pixels,ref.pixels,Number(tolerance.value));
              overlay.getContext('2d').putImageData(new ImageData(diff,overlay.width,overlay.height),0,0);
              label.textContent=count.toLocaleString()+' changed pixels · '+(400*count/current.pixels.length).toFixed(2)+'% · tolerance '+tolerance.value;
            };
            report.replaceChildren(ref.canvas,label,tolerance,overlay);
            tolerance.oninput();
          } catch(e) { report.textContent=e.message; }
        };
        await select.onchange();
      }
    } catch(e) { result.textContent=e.message; }
    finally { start.disabled=false; }
  };
  return h('div',null,start,result);
}
