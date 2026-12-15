import { addAnnotations, makeId } from './board-core.js';

export function savePattern(board, name, items) {
  if (!name.trim() || !items.length || items.some(i=>i.type!=='component')) throw new Error('Select components and enter a pattern name.');
  const patterns = board.patterns || [];
  const id = makeId(new Set(patterns.map(p=>p.id)), 'pattern', name);
  const left = Math.min(...items.map(i=>i.x)), top = Math.min(...items.map(i=>i.y));
  const instances = items.map(({story,name,x,y,w,h,args,theme})=>({type:'component',story,name,x:x-left,y:y-top,w,h,args,theme}));
  return { ...board, patterns:[...patterns,{id,name:name.trim(),instances}] };
}

export function insertPattern(board, id, pageId, point) {
  const pattern = board.patterns?.find(p=>p.id===id);
  if (!pattern) throw new Error('This pattern is no longer available.');
  return addAnnotations(board,pattern.instances.map(i=>({...i,x:i.x+point.x,y:i.y+point.y})),[],pageId);
}
