// Only forward a design identity to Figma. Do not embed arbitrary pasted URLs
// or copy share, tracking or session parameters into the iframe.
export function figmaPreview(input) {
  let url;
  const text=input.trim();
  try { url=new URL(/^(www\.)?figma\.com\//i.test(text)?'https://'+text:text); } catch { return null; }
  if(url.protocol!=='https:' || url.port || url.username || url.password ||
    !['figma.com','www.figma.com'].includes(url.hostname))return null;
  // A branch has its own file key.
  const match=/^\/(design|file|proto)\/(?:[a-zA-Z0-9]{6,}\/branch\/)?([a-zA-Z0-9]{6,})(?:\/[^/]*)?\/?$/.exec(url.pathname);
  if(!match)return null;
  const node=url.searchParams.get('node-id')?.replace(':','-');
  if(node!=null && !/^\d+-\d+$/.test(node))return null;
  const path='/'+(match[1]==='proto'?'proto':'design')+'/'+match[2];
  const embed=new URL(path,'https://embed.figma.com');
  const source=new URL(path,'https://www.figma.com');
  embed.searchParams.set('embed-host','flowstage');
  if(node)for(const link of [embed,source])link.searchParams.set('node-id',node);
  let name='';
  try { name=decodeURIComponent(url.pathname.split(match[2]+'/')[1] || '').replace(/\/$/,'').replace(/[-_]+/g,' ').trim().slice(0,120); } catch {}
  return {name:name || 'Figma project',embed:embed.href,source:source.href,desktop:source.href.replace(/^https:/,'figma:')};
}

// Say what is wrong with a link that can't be imported, and what to paste instead.
export function figmaLinkProblem(input) {
  const kind=/figma\.com\/(board|slides|deck|make|site|sites|buzz|community)\//i.exec(input)?.[1].toLowerCase();
  if(kind==='community')return 'Open the Community file in Figma, duplicate it to your drafts, then paste the link to your copy.';
  if(kind)return 'This link isn’t a Figma Design file. Paste a link to a design file, frame or prototype.';
  if(/\.fig$/i.test(input.trim()))return 'To use a .fig file, choose it with the button below or drop it on this page.';
  return 'Paste a Figma design, frame or prototype link.';
}
