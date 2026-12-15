// Preserve provenance when declared screen references overlap framework detections.
export function screenReferences(manifest,story,detected=[]) {
  const known=new Set(story.entry?.screens || []);
  const matches=new Set(detected.map(s=>s.id));
  return (manifest.screens || []).filter(s=>known.has(s.id)||matches.has(s.id))
    .map(s=>({...s,origin:matches.has(s.id)?'Detected':'Declared'}));
}

export function sourceExcerpt(text,symbol) {
  const lines=text.split(/\r?\n/);
  let start=-1;
  if (symbol && /^[\w$]+$/.test(symbol)) {
    const pattern=new RegExp('^\\s*(?:export\\s+)?(?:default\\s+)?(?:async\\s+)?(?:function|class|const|let|var)\\s+'+symbol.replaceAll('$','\\$')+'(?=\\W|$)');
    start=lines.findIndex(line=>pattern.test(line));
  }
  const found=start>=0;
  if (!found) start=0;
  let end=Math.min(lines.length,start+160);
  if (found) {
    const indent=lines[start].match(/^\s*/)[0];
    for(let i=start+1;i<end;i++) {
      if (!lines[i].trim() || lines[i].search(/\S/)>indent.length) continue;
      end=/^\s*\}/.test(lines[i])?i+1:i;
      break;
    }
  }
  return {line:start+1,code:lines.slice(start,end).join('\n').trimEnd(),found};
}
