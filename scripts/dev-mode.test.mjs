import assert from 'node:assert/strict';
import test from 'node:test';
import { componentRef, devHash, variableRefs } from '../host/dev-mode.js';

test('handoff isolates a live screen and encodes its layer and theme', () => {
  const selector = '[data-fs="place & pay"]';
  const hash = devHash({ view: 'canvas', screen: 'cart' }, selector, 'dark');
  const [path, search] = hash.split('?');
  assert.equal(path, '#/prototype');
  assert.deepEqual(Object.fromEntries(new URLSearchParams(search)), {
    dev: '1', screen: 'cart', solo: 'auto', layer: selector, theme: 'dark',
  });
});

test('flow handoff keeps the step and surface', () => {
  const hash = devHash({ view: 'flow', flow: 'order', step: 5, surface: 'staff' }, '.card');
  assert.equal(hash, '#/flow/order?step=5&dev=1&surface=staff&layer=.card');
});

test('only explicit component names with catalog entries are linked', () => {
  const components = { catalog: { 'gallery:Button': { tokens: ['color.action'] } } };
  assert.ok(componentRef({ component: 'Button' }, components).linked);
  assert.ok(!componentRef({ source: { components: ['Button'] } }, components).linked);
  assert.ok(!componentRef({ component: 'Custom' }, components).linked);
});

test('a live variable with the right name can still differ in a theme', () => {
  const model = { tokens: [{ path: 'color.accent', type: 'color', value: '#123456', modes: { dark: '#334455' } }] };
  const snap = { variables: { '--accent': '#123456', '--unrelated': '#123456' } };
  assert.deepEqual(variableRefs(snap, model, 'light').map(r => r.name), ['--accent']);
  assert.equal(variableRefs(snap, model, 'light')[0].same, true);
  assert.equal(variableRefs(snap, model, 'dark')[0].same, false);
  assert.deepEqual(variableRefs(snap, null, 'dark'), []);
});

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

test('published handoffs preserve the selected layer and isolate exported comments from live storage', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fs-publish-handoff-'));
  t.after(() => fs.rmSync(dir, { recursive:true, force:true }));
  const root = fileURLToPath(new URL('..', import.meta.url));
  fs.cpSync(path.join(root,'examples/barista'),dir,{recursive:true,filter:p=>!/(flowstage-export|\.flowstage$)/.test(p)});
  fs.writeFileSync(path.join(dir,'comments.json'),JSON.stringify({comments:[{id:'review',text:'Private note',anchor:{view:'prototype',screen:'cart'}}]}));
  const publish = (...args) => spawnSync(process.execPath, [path.join(root,'bin/flowstage.mjs'),'publish',dir,'--to','cloudflare','--dry-run','--open','--no-pictures',...args],{encoding:'utf8'});
  const hash = devHash({screen:'cart'},'[data-fs="place"]','dark');
  const project = path.join(dir,'.flowstage','publish','cloudflare','brew-flowstage');
  const read = name => JSON.parse(fs.readFileSync(path.join(project,'site','__fs',name+'.json')));
  const first = publish('--handoff='+hash,'--handoff-version=Checkout v2');
  assert.equal(first.status,0,first.stderr);
  assert.deepEqual(read('manifest').__handoff,{hash,version:'Checkout v2'});
  assert.ok(read('tokens').tokens.length);
  assert.deepEqual(read('comments').comments,[]);
  assert.doesNotMatch(fs.readFileSync(path.join(project,'site/index.html'),'utf8'), /flowstage-live-(room|comments)/);
  const record = JSON.parse(fs.readFileSync(path.join(dir,'.flowstage/published.json'))).sites.cloudflare;
  assert.equal(record.handoff.version,'Checkout v2');
  assert.equal(record.live,false);
  const {createHandler} = await import(path.join(project,'lib/handler.js'));
  const config = (await import(path.join(project,'lib/config.js'))).default;
  const handler = createHandler(config);
  for (const route of ['comments','room','sync']) {
    const response = await handler(new Request('https://example.test/__fs/'+route),{store:{},next:()=>new Response('page')});
    assert.equal(response.status,404);
  }
  const flow = devHash({view:'flow',flow:'order',step:2,surface:'phone'},null,'light');
  const second = publish('--handoff='+flow,'--include-comments');
  assert.equal(second.status,0,second.stderr);
  assert.equal(read('manifest').__handoff.hash,flow);
  assert.equal(read('comments').comments[0].text,'Private note');
  assert.notEqual(publish('--handoff=#/prototype?dev=0').status,0);
});
