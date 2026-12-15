// Generated code runs inside the project's Vite build. The host loads no framework.
export function singleFileCandidate(source,file) {
  const framework = file.endsWith('.vue') ? 'vue' : 'svelte';
  const parts = file.split('/');
  const stem = parts.pop().split('.')[0];
  const name = (stem === 'index' ? parts.pop() || stem : stem).replace(/(^|[-_])(\w)/g,(_,sep,c)=>c.toUpperCase());
  if (!/^[A-Z]\w*$/.test(name)) return [];
  const script = source.match(/<script\b[^>]*>([\s\S]*?)<\/script>/)?.[1] || '';
  const props = new Map();
  const add = (key,type,required,literal) => {
    const t = type?.trim().toLowerCase();
    let value = ({string:key,number:1,boolean:false})[t];
    if (literal != null) {
      const v = literal.trim();
      if (/^(['"]).*\1$/.test(v)) value=v.slice(1,-1);
      else if (/^-?\d+(?:\.\d+)?$/.test(v)) value=Number(v);
      else if (/^(true|false)$/.test(v)) value=v==='true';
      else value=undefined;
    }
    props.set(key,{key,type:t || typeof value,required,value,options:[]});
  };
  const fields = script.match(/defineProps\s*(?:<|\()\s*\{([^{}]+)\}/)?.[1] ||
    script.match(/(?:interface Props|type Props\s*=)\s*\{([^{}]+)\}/)?.[1] || '';
  for (const [,key,opt,type] of fields.matchAll(/(?:^|[,;\n])\s*(\w+)(\?)?\s*:\s*([^;,\n]+)/g)) add(key,type,!opt);
  for (const [,key,type,value] of script.matchAll(/export\s+let\s+(\w+)\s*(?::\s*(\w+))?\s*(?:=\s*([^;\n]+))?/g)) add(key,type,value==null,value);
  return [{name,file,entry:'default',framework,props:[...props.values()],
    tokens:[...new Set([...source.matchAll(/var\(\s*(--[\w-]+)/g)].map(m=>m[1]))],
    uses:[...new Set([...source.matchAll(/<([A-Z]\w*)\b/g)].map(m=>m[1]))]}];
}

export const adapters = {
  react: `import React from 'react';
import { createRoot } from 'react-dom/client';
class Boundary extends React.Component {
  state = {failed:false};
  static getDerivedStateFromError() { return {failed:true}; }
  render() { return this.state.failed ? 'Preview failed. Check provider and fixture requirements.' : this.props.children; }
}
function render(Component,props,Provider,target) {
  const child = React.createElement(Component,props);
  createRoot(target).render(React.createElement(Boundary,null,Provider ? React.createElement(Provider,null,child) : child));
}`,
  vue: `import { createApp, h } from 'vue';
function render(Component,props,Provider,target) {
  const app = createApp({ render:()=>h(Component,props) });
  if (Provider) app.use(Provider);
  app.mount(target);
}`,
  svelte: `import * as Svelte from 'svelte';
function render(Component,props,Provider,target) {
  const options = {target,props,context:Provider ? Provider() : new Map()};
  if (typeof Svelte['mount']==='function') Svelte['mount'](Component,options);
  else new Component(options);
}`,
};

export function packageRows(config,deps,framework) {
  const rows = [];
  for (const [spec,exports] of Object.entries(config || {})) {
    if (!/^(?:@[\w.-]+\/)?[\w-][\w.-]*$/.test(spec) || !Object.hasOwn(deps,spec) || !Array.isArray(exports)) {
      throw new Error('List named component exports from a declared dependency: '+spec);
    }
    for (const name of exports) {
      if (!/^[A-Z]\w*$/.test(name)) throw new Error('Invalid component export in '+spec);
      rows.push({name,entry:name,file:spec,package:spec,framework,props:[],tokens:[],uses:[]});
    }
  }
  return rows;
}
