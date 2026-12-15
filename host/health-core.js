export function healthRows(catalog, docs, model, board) {
  const rows = [];
  const add = (title,source,items) => rows.push({title,items,total:source?.length ?? null});
  const stories = catalog?.error || catalog?.ownError || catalog?.sources?.some(s=>s.error) ? null : catalog?.stories;
  const references = new Set();
  for (const doc of docs?.docs || []) {
    for (const m of doc.markdown.matchAll(/^::(?:variants|component)\[([^\]]+)\]\s*$/gm)) references.add(m[1]);
  }
  const indexed = docs?.docs && stories;
  add('Previews without a guide embed',indexed,(indexed || []).filter(s=>![s.title,s.id,s.group,s.group?.split('/').pop()].some(k=>references.has(k))).map(s=>s.group+' / '+s.title));
  const known = new Set(stories?.map(s=>s.id));
  const instances = stories && board?.pages.flatMap(p=>p.items.filter(i=>i.type==='component'));
  add('Board instances missing a preview',instances,(instances || []).filter(i=>!known.has(i.story)).map(i=>i.id+' · '+i.story));
  const groups = new Map();
  for (const t of model?.tokens || []) {
    if (t.aliasOf || t.modeAliasOf || t.value == null) continue;
    const key = JSON.stringify([t.type,t.value,t.modes]);
    if (!groups.has(key)) groups.set(key,[]);
    groups.get(key).push(t.path);
  }
  add('Tokens sharing literal values',model?.tokens,[...groups.values()].filter(g=>g.length>1).flat());
  const modes = model?.modes || [];
  add('Tokens without explicit values for every mode',model?.tokens,(model?.tokens || []).filter(t=>modes.some(m=>t.modes?.[m]==null)).map(t=>t.path));
  return rows;
}
