// Read-only candidate discovery. Never import or execute project modules.
import { singleFileCandidate, adapters, packageRows } from './preview-adapters.mjs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { directoryRules, isIgnored, relativeSourcePath } from './source-files-core.mjs';

const skip = new Set(['node_modules','dist','build','coverage','vendor','storybook-static','out','target','Pods']);
export function candidates(source, file) {
  if (/\.(vue|svelte)$/.test(file)) return singleFileCandidate(source,file);
  const code = source.replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, '');
  const rows = [];
  const component = /^\s*export\s+(default\s+)?(?:async\s+)?(?:function\s+|const\s+|class\s+)([A-Z]\w*)\b/gm;
  const matches = [...code.matchAll(component)];
  for (const [index, m] of matches.entries()) {
    const block = code.slice(m.index, matches[index+1]?.index);
    if (!/(?:<[a-zA-Z>]|\bcreateElement\(|\b(?:forwardRef|memo)\()/.test(block)) continue;
    const type = block.match(/:\s*(\w+)(?=\s*[,)=])/)?.[1];
    const fields = (type && code.match(new RegExp('(?:interface|type)\\s+' + type + '\\s*=?\\s*\\{([^{}]*)\\}'))?.[1])
      || block.match(/:\s*\{([^{}]*)\}\s*\)/)?.[1] || '';
    const params = block.match(/\(\s*\{([^{}]+)\}/)?.[1] || '';
    const defaults = new Map([...params.matchAll(/(?:^|,)\s*(\w+)\s*=\s*("[^"]*"|'[^']*'|true|false|-?\d+(?:\.\d+)?)(?=\s*(?:,|$))/g)].map(([,key,v])=>[key,v.startsWith("'") || v.startsWith('"') ? v.slice(1,-1) : v === "true" || v === "false" ? v==="true" : Number(v)]));
    const props = [...fields.matchAll(/(?:^|[;,\n])\s*(\w+)(\?)?\s*:\s*([^;,\n]+)/g)].map(([,key,opt,t]) => {
      const kind = t.trim();
      const options = /^(?:['"][\w -]+['"]\s*\|\s*)+['"][\w -]+['"]$/.test(kind) ? kind.split('|').map(v => v.trim().slice(1,-1)) : [];
      const value = defaults.get(key) ?? options[0] ?? ({ string: key === 'children' ? m[2] : key, number: 1, boolean: false, 'React.ReactNode': m[2] })[kind];
      return { key, type: kind, required: !opt, options, value };
    });
    for (const [key,value] of defaults) if (!props.some(p=>p.key===key)) props.push({key,type:typeof value,value,required:false,options:[]});
    rows.push({ name: m[2], file, entry: m[1] ? 'default' : m[2], props,
      tokens: [...new Set([...block.matchAll(/var\((--[\w-]+)/g)].map(x=>x[1]))],
      uses: [...new Set([...block.matchAll(/<([A-Z]\w*)\b/g)].map(x=>x[1]))] });
  }
  return rows;
}

export async function discover(dir) {
  const results = [];
  let visited = 0, bytes = 0, truncated = false;
  async function walk(folder, depth, inherited = []) {
    const rules = inherited.concat(directoryRules(dir,path.relative(dir,folder).split(path.sep).join('/')));
    const entries = await fs.readdir(folder, { withFileTypes: true });
    for (const e of entries.sort((a,b)=>a.name.localeCompare(b.name))) {
      if (++visited > 12000 || bytes > 16000000) { truncated = true; return; }
      if (e.name.startsWith('.') || skip.has(e.name) || e.isSymbolicLink()) continue;
      const file = path.join(folder, e.name);
      const relative = path.relative(dir,file).split(path.sep).join('/');
      if (!relativeSourcePath(relative) || isIgnored(relative,e.isDirectory(),rules)) continue;
      if (e.isDirectory()) { if (depth < 10) await walk(file, depth+1,rules); else truncated = true; continue; }
      if (!e.isFile() || !/\.(?:[jt]sx|vue|svelte)$/.test(e.name) || /\.(stories|test|spec)\./.test(e.name)) continue;
      const { size } = await fs.stat(file);
      if (size > 256000) { truncated = true; continue; }
      bytes += size;
      results.push(...candidates(await fs.readFile(file,'utf8'), relative));
    }
  }
  await walk(dir,0);
  const read = file=>fs.readFile(path.join(dir,file),'utf8').then(JSON.parse).catch(()=>({}));
  const [pkg,m] = await Promise.all([read('package.json'),read('flowstage.json')]);
  const deps = {...pkg.dependencies,...pkg.devDependencies};
  const framework = m.components?.framework || (deps.vue && !deps.react ? 'vue' : deps.svelte && !deps.react ? 'svelte' : 'react');
  results.push(...packageRows(m.components?.packages,deps,framework));
  return { results, truncated, framework };
}

// Vite handles JSX, module resolution and the React refresh preamble in an HTML entry.
export function galleryPlan(rows, { framework='react', setup='', fixtures={} }={}) {
  const names = [], props = Object.create(null), imports = [], skipped = [];
  for (const row of rows) {
    if ((row.framework || 'react') !== framework) continue;
    const fixture = fixtures[row.name] || {};
    if (!setup && row.props.some(p=>p.required && p.value === undefined && !Object.hasOwn(fixture,p.key))) { skipped.push(row.file+'#'+row.name); continue; }
    const key = names.includes(row.name) ? row.name+' · '+row.file : row.name;
    names.push(key);
    props[key] = Object.fromEntries(row.props.filter(p=>p.value !== undefined).map(p=>[p.key,p.value]));
    Object.assign(props[key],fixture);
    const route = row.package || './'+row.file.split('/').map(encodeURIComponent).join('/');
    imports.push('['+JSON.stringify(key)+', async () => (await import('+JSON.stringify(route)+'))['+JSON.stringify(row.entry)+']]');
  }
  const safe = text=>text.replaceAll('<','\\u003c');
  const html = `<!doctype html>
<meta charset="utf-8">
<title>Flowstage components</title>
<style>body { margin: 0; padding: 16px; font: 14px system-ui; }</style>
<div id="preview"></div>
<script type="module">
${adapters[framework]}
${setup ? 'import * as setup from '+safe(JSON.stringify('./'+setup))+';' : 'const setup = {};'}
const loaders = new Map([${safe(imports.join(',\n'))}]);
const defaults = JSON.parse(${safe(JSON.stringify(JSON.stringify(props)))});
const query = new URLSearchParams(location.search);
const name = query.get('name');
const target = document.getElementById('preview');
try {
  const Component = await loaders.get(name)();
  const props = defaults[name];
  for (const [key,value] of Object.entries(props)) {
    const next = query.get('fs.'+key);
    if (next !== null) props[key] = typeof value === 'boolean' ? next==='true' : typeof value === 'number' ? Number(next) : next;
  }
  if (window.name.startsWith('fs:')) {
    const theme = JSON.parse(window.name.slice(3)).theme;
    document.documentElement.dataset.theme = theme;
    document.documentElement.dataset.fsTheme = theme;
  }
  const context = {name,theme:document.documentElement.dataset.theme,props};
  const extra = await setup.fixture?.(context);
  render(Component,{...props,...extra},setup.default,target);
} catch { target.textContent = 'Preview unavailable. Check the export and its imports.'; }
</script>
`;
  return { html, skipped, config: { gallery:'/flowstage-gallery.html?name={name}', names, props } };
}

export async function writeGallery(dir, report) {
  const file = path.join(dir,'flowstage.json');
  const original = await fs.readFile(file,'utf8');
  const manifest = JSON.parse(original);
  if (!manifest.app?.url || manifest.components?.gallery || manifest.components?.storybook) throw new Error('Use a project with an app URL and no existing gallery or Storybook.');
  const pkg = JSON.parse(await fs.readFile(path.join(dir,'package.json'),'utf8'));
  const deps = { ...pkg.dependencies, ...pkg.devDependencies };
  const framework = report.framework || 'react';
  if (!deps.vite || !Object.hasOwn(adapters,framework) || !deps[framework] || (framework==='react' && !deps['react-dom'])) throw new Error('Preview generation needs Vite with React DOM, Vue or Svelte.');
  const setup = manifest.components?.setup || (await fs.access(path.join(dir,'src/flowstage.preview.js')).then(()=> 'src/flowstage.preview.js',()=> ''));
  if (setup && (!relativeSourcePath(setup) || !/^[\w./-]+\.[jt]sx?$/.test(setup))) throw new Error('Expected a project-relative setup module.');
  if (setup) await fs.access(path.join(dir,setup));
  const { html, config, skipped } = galleryPlan(report.results,{framework,setup,fixtures:manifest.components?.props});
  if (!config.names.length) throw new Error('No previews with simple props found. Add a fixture for required complex props.');
  const out = path.join(dir,'flowstage-gallery.html');
  await fs.writeFile(out,html,{flag:'wx'});
  manifest.components = { ...manifest.components, ...config };
  const temp = file+'.'+crypto.randomUUID()+'.tmp';
  try {
    await fs.writeFile(temp, JSON.stringify(manifest,null,2)+'\n',{flag:'wx',mode:(await fs.stat(file)).mode});
    if (await fs.readFile(file,'utf8')!==original) throw new Error('The manifest changed. Retry discovery.');
    await fs.rename(temp,file);
  } catch (error) { await fs.unlink(out); throw error; }
  finally { await fs.rm(temp,{force:true}); }
  return { previews:config.names, skipped };
}
