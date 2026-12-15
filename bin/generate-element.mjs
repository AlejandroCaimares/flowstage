import fs from 'node:fs';
import path from 'node:path';
import { cssName, toCSS } from '../host/tokens-core.js';
import { projectTokens } from './tokens.mjs';
import { appRoot, saveNewFiles } from './generated-files.mjs';

export function generateElement(project,{name,kind,label,bindings}) {
  if (typeof name!=='string' || !/^[A-Z]\w{0,63}$/.test(name) || typeof label!=='string' || !label.trim() ||
      !['button','badge','card'].includes(kind)) throw new Error('Enter a PascalCase name, a template and a label.');
  const manifest=path.join(project,'flowstage.json');
  const original=fs.readFileSync(manifest,'utf8');
  const m=JSON.parse(original);
  const root=appRoot(project,m);
  const config=m.components ||= {};
  if (config.names?.includes(name) || Object.hasOwn(config.props || {},name)) throw new Error('Choose a new component name.');
  const model=projectTokens(project,m);
  const prefix=m.tokens?.cssPrefix || '';
  const selected=new Map();
  const declarations=[];
  for (const key of ['color','background','padding','border-radius']) {
    if (!bindings?.[key] && !['color','background'].includes(key)) continue;
    const token=model.tokens.get(bindings?.[key]);
    const color=key==='color' || key==='background';
    if (!token || token.type!==(color ? 'color' : 'dimension')) throw new Error('Choose a project token for '+key+'.');
    const variable=token.css || cssName(token.path,prefix);
    if (!/^--[\w-]+$/.test(variable)) throw new Error('Invalid CSS variable for '+token.path);
    selected.set(token.path,token);
    declarations.push(key+':var('+variable+')');
  }
  const tag='fs-'+name.replace(/([a-z])([A-Z])/g,'$1-$2').toLowerCase();
  const element={button:'button',card:'article',badge:'span'}[kind];
  const stem='flowstage-'+name;
  const source=`// Import this module and use <${tag}>…</${tag}> with your project's CSS variables.
class GeneratedElement extends HTMLElement {
  static observedAttributes = ['disabled'];
  constructor() {
    super();
    const root = this.attachShadow({mode:'open'});
    const style = document.createElement('style');
    style.textContent = ':host{display:inline-block} ${element}{font:inherit;display:block;border:none;${declarations.join(';')}}';
    this.control = document.createElement('${element}');
    ${kind==='button' ? "this.control.type = 'button';" : ''}
    this.control.append(document.createElement('slot'));
    root.append(style,this.control);
  }
  attributeChangedCallback() { this.control.disabled = this.hasAttribute('disabled'); }
}
customElements.define('${tag}',GeneratedElement);
export { GeneratedElement as ${name} };
`;
  const css=toCSS({...model,tokens:selected},{prefix}).replaceAll('<','\\3c ');
  const html=`<!doctype html>
<meta charset="utf-8">
<title>${name}</title>
<style>${css}
body { display:grid; place-items:center; min-height:100vh; margin:0; font-family:system-ui }
</style>
<${tag}></${tag}>
<script type="module">
import './${stem}.js';
const query = new URLSearchParams(location.search);
const el = document.querySelector('${tag}');
el.textContent = query.get('fs.label') ?? ${JSON.stringify(label).replaceAll('<','\\u003c')};
el.toggleAttribute('disabled',query.get('fs.disabled')==='true');
if (window.name.startsWith('fs:')) document.documentElement.dataset.fsTheme = JSON.parse(window.name.slice(3)).theme || 'light';
</script>\n`;
  config.gallery ||= '/flowstage-{name}.html';
  (config.names ||= []).push(name);
  (config.generated ||= []).push(name);
  (config.props ||= {})[name]={label,...(kind==='button' && {disabled:false})};
  saveNewFiles(manifest,original,m,[[path.join(root,stem+'.js'),source],[path.join(root,stem+'.html'),html]]);
  return {id:'gallery:'+name,tag,files:[stem+'.js',stem+'.html']};
}
