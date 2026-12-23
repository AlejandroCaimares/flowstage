import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { cssGradient } from '../host/figma-paint.js';
import { editableLayers, editableTokens } from '../host/figma-editable.js';
import { addProjectFonts, referenceProject } from '../host/figma-project.js';

const bounds={x:0,y:0,w:200,h:120};
const red={r:1,g:0,b:0},blue={r:0,g:0,b:1};
const stops=[{position:0,color:red},{position:1,color:blue}];
const linear={type:'GRADIENT_LINEAR',gradientTransform:[[1,0,0],[0,1,0]],gradientStops:stops};
const root={id:'1:1',type:'FRAME',bounds,layout:'HORIZONTAL',wrap:'WRAP',gap:12,counterGap:18,fills:[linear]};
const vector={id:'1:2',parent:'1:1',type:'VECTOR',bounds:{...bounds,w:16,h:16},
  paths:[{winding:'EVENODD',data:'M 0 0 L 16 16 Z'}],fills:[{type:'SOLID',color:red}]};
const text={id:'1:3',parent:'1:1',type:'TEXT',text:'Hello',font:{family:'Inter'},bounds,
  horizontal:'FILL',minWidth:60,letterSpacing:{unit:'PERCENT',value:4},lineHeight:{unit:'PERCENT',value:125}};
const frame={...bounds,id:root.id,name:'Card',layers:[root,vector,text],png:'iVBORw0KGgo='};

test('gradient axes, stop ranges, opacity and radial centers survive conversion',()=>{
  assert.equal(cssGradient(linear,bounds),'linear-gradient(90deg, #ff0000 0%, #0000ff 100%)');
  assert.equal(cssGradient({...linear,gradientTransform:[[0,2,-.5],[-1,0,1]]},bounds),'linear-gradient(180deg, #ff0000 25%, #0000ff 75%)');
  assert.equal(cssGradient({...linear,type:'GRADIENT_RADIAL'},bounds),'radial-gradient(ellipse 50% 50% at 50% 50%, #ff0000 0%, #0000ff 100%)');
  assert.match(cssGradient({...linear,opacity:.4},bounds),/rgba\(255, 0, 0, 0.4\)/);
  assert.equal(cssGradient({...linear,gradientTransform:null},bounds),null);
});

test('gradient containers retain editable children, independent radii, responsive bounds and type',()=>{
  const tree=editableLayers({layers:[{...root,corners:[1,2,3,4],effects:[{type:'BACKGROUND_BLUR',radius:12}]},vector,text]},editableTokens([]));
  assert.equal(tree.style.borderRadius,'1px 2px 3px 4px');
  assert.equal(tree.style.backdropFilter,'blur(6px)');
  assert.equal(tree.style.columnGap,'12px');
  assert.equal(tree.style.rowGap,'18px');
  const [icon,title]=tree.children;
  assert.equal(icon.vector.paths[0].rule,'evenodd');
  assert.equal(title.style.flex,'1 1 0px');
  assert.equal(title.style.minWidth,'60px');
  assert.equal(title.style.letterSpacing,'0.04em');
  assert.equal(title.style.lineHeight,'125%');
});

test('invalid paths fall back to PNG, masked artwork is isolated and legacy viewers keep crops',()=>{
  const bad={...vector,paths:[{data:'<script>alert(1)</script>'}]};
  assert.equal(editableLayers({layers:[root,bad]},editableTokens([])).children[0].crop,true);
  const masked={...root,masked:true,raster:true,svgImage:'PHN2Zy8+'};
  const tree=editableLayers({layers:[masked,text]},editableTokens([]));
  assert.equal(tree.children.length,0);
  assert.equal(tree.svgImage,masked.svgImage);
  assert.equal(editableLayers(frame,editableTokens([]),false).children[0].crop,true);
  assert.equal(editableLayers({layers:[masked,text]},editableTokens([]),false).crop,true);
});

test('mode selectors, scoped overrides and the bundled font remain portable',async()=>{
  const variable={id:'v',name:'color/brand',collectionId:'c',collection:'Brand',type:'COLOR',defaultModeId:'a',
    modes:[{name:'Light',modeId:'a'},{name:'Dark',modeId:'b'}],values:{a:red,b:blue}};
  const files=referenceProject('Card',[frame],[variable],true);
  await addProjectFonts(files,[frame],url=>readFile(url));
  assert.match(files.get('app/variables.css'),/data-fs-theme="dark"\] \{\s+--color-brand: #0000ff/);
  assert.equal(files.get('app/inter.woff2').toString('ascii',0,4),'wOF2');
  assert.match(files.get('app/inter-license.txt').toString(),/SIL Open Font License/);
  const scoped=editableLayers({layers:[{...root,explicitModes:{c:'b'}}]},editableTokens([variable]));
  assert.equal(scoped.variables['--color-brand'],'#0000ff');
});
