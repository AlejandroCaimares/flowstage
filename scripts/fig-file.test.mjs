import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { readFig } from '../bin/fig-file.mjs';
import { openDesign, withoutProfile } from '../bin/fig-design.mjs';
import { importFig, figUploads } from '../bin/fig-upload.mjs';
import { homeServer } from '../bin/home.mjs';
import { addLocation } from '../bin/projects.mjs';
import { checkManifest } from '../bin/manifest.mjs';
import { editableLayers, editableTokens } from '../host/figma-editable.js';

// ---------- a small Kiwi and ZIP writer, so the reader is tested on real bytes ----------
const uint=n=>{const out=[];n>>>=0;do{let b=n&127;n>>>=7;out.push(n?b|128:b);}while(n);return out;};
const text=s=>[...Buffer.from(s),0];
const float=v=>{
  const d=new DataView(new ArrayBuffer(4));d.setFloat32(0,v);
  const bits=d.getUint32(0), turned=(bits>>>23|bits<<9)>>>0;
  return turned&255?[turned&255,turned>>>8&255,turned>>>16&255,turned>>>24]:[0];
};
const NATIVE={bool:-1,byte:-2,uint:-4,float:-5,string:-6};
// Field names ending in [] are lists. Names that aren't native are other definitions.
const SCHEMA={
  NodeType:['enum','DOCUMENT','CANVAS','FRAME','TEXT','SYMBOL','INSTANCE','VECTOR','ROUNDED_RECTANGLE','VARIABLE','VARIABLE_SET','SECTION'],
  Enum:['enum','SOLID','IMAGE','GRADIENT_LINEAR','GRADIENT_ANGULAR','NORMAL','HORIZONTAL','VERTICAL','FILL','NONZERO','ODD','COLOR','INTERNAL_NODE','NAVIGATE','RESIZE_TO_FIT','VISIBLE','TEXT_DATA','OVERRIDDEN_SYMBOL_ID','STRETCH','CENTER','TEXT','MULTIPLY','DROP_SHADOW'],
  GUID:['struct',['sessionID','uint'],['localID','uint']],
  Color:['struct',['r','float'],['g','float'],['b','float'],['a','float']],
  Vector:['struct',['x','float'],['y','float']],
  Matrix:['struct',['m00','float'],['m01','float'],['m02','float'],['m10','float'],['m11','float'],['m12','float']],
  Parent:['struct',['guid','GUID'],['position','string']],
  Blob:['message',['bytes','byte[]']],
  Image:['message',['hash','byte[]']],
  Ref:['message',['guid','GUID']],
  Value:['message',['colorValue','Color'],['alias','Ref'],['floatValue','float']],
  Data:['message',['value','Value']],
  Stop:['struct',['color','Color'],['position','float']],
  Paint:['message',['type','Enum'],['color','Color'],['opacity','float'],['visible','bool'],['colorVar','Data'],['image','Image'],['imageScaleMode','Enum'],['imageShouldColorManage','bool'],['stops','Stop[]'],['transform','Matrix'],['blendMode','Enum']],
  Path:['message',['windingRule','Enum'],['commandsBlob','uint'],['styleID','uint']],
  TextData:['message',['characters','string'],['characterStyleIDs','uint[]'],['styleOverrideTable','Node[]']],
  PropSpec:['message',['propDefId','GUID'],['value','string']],
  PropDef:['message',['id','GUID'],['name','string']],
  Effect:['message',['type','Enum'],['color','Color'],['offset','Vector'],['radius','float'],['visible','bool']],
  Font:['message',['family','string'],['style','string']],
  GuidPath:['message',['guids','GUID[]']],
  PropValue:['message',['boolValue','bool'],['textValue','TextData'],['guidValue','GUID']],
  Assign:['message',['defID','GUID'],['value','PropValue']],
  PropRef:['message',['defID','GUID'],['componentPropNodeField','Enum']],
  Action:['message',['transitionNodeID','GUID'],['connectionType','Enum'],['navigationType','Enum']],
  Interaction:['message',['actions','Action[]']],
  ModeValue:['message',['modeID','GUID'],['variableData','Data']],
  ModeValues:['message',['entries','ModeValue[]']],
  Mode:['message',['id','GUID'],['name','string'],['sortPosition','string']],
  SetMode:['message',['variableSetID','Ref'],['variableModeID','GUID']],
  SetModes:['message',['entries','SetMode[]']],
  SymbolData:['message',['symbolID','GUID'],['symbolOverrides','Node[]']],
  Node:['message',['guid','GUID'],['type','NodeType'],['name','string'],['parentIndex','Parent'],['visible','bool'],['size','Vector'],['transform','Matrix'],
    ['fillPaints','Paint[]'],['strokePaints','Paint[]'],['strokeWeight','float'],['fillGeometry','Path[]'],['textData','TextData'],['fontSize','float'],['fontName','Font'],
    ['guidPath','GuidPath'],['symbolData','SymbolData'],['derivedSymbolData','Node[]'],['overriddenSymbolID','GUID'],['componentPropAssignments','Assign[]'],
    ['componentPropRefs','PropRef[]'],['mask','bool'],['stackMode','Enum'],['stackSpacing','float'],['stackPrimarySizing','Enum'],['stackChildAlignSelf','Enum'],
    ['prototypeInteractions','Interaction[]'],['variableSetID','Ref'],['variableResolvedType','Enum'],['variableDataValues','ModeValues'],['variableSetModes','Mode[]'],
    ['variableModeBySetMap','SetModes'],['internalOnly','bool'],['resizeToFit','bool'],['isStateGroup','bool'],['frameMaskDisabled','bool'],['componentPropDefs','PropDef[]'],['variantPropSpecs','PropSpec[]'],
    ['styleID','uint'],['styleType','Enum'],['effects','Effect[]'],['strokeGeometry','Path[]'],['cornerRadius','float'],['rectangleBottomLeftCornerRadius','float'],
    ['rectangleBottomRightCornerRadius','float'],['rectangleCornerRadiiIndependent','bool'],['derivedTextData','Derived'],['textAutoResize','Enum']],
  Line:['message',['position','Vector'],['width','float'],['lineHeight','float'],['firstCharacter','uint'],['endCharacter','uint']],
  Glyph:['message',['commandsBlob','uint'],['position','Vector'],['fontSize','float'],['firstCharacter','uint']],
  Derived:['message',['baselines','Line[]'],['glyphs','Glyph[]'],['truncationStartIndex','uint'],['truncatedHeight','float']],
  Message:['message',['nodeChanges','Node[]'],['blobs','Blob[]']]
};
const names=Object.keys(SCHEMA);
const typed=t=>{const array=t.endsWith('[]'), name=t.replace('[]','');return {array,name,id:NATIVE[name] ?? names.indexOf(name)};};
function schemaBytes() {
  const out=uint(names.length);
  for(const name of names) {
    const [kind,...fields]=SCHEMA[name];
    out.push(...text(name),['enum','struct','message'].indexOf(kind),...uint(fields.length));
    fields.forEach((f,i)=>{
      const t=kind==='enum'?{id:0}:typed(f[1]);
      out.push(...text(kind==='enum'?f:f[0]),...uint(t.id<0?-t.id*2-1:t.id*2),t.array?1:0,...uint(i+1));
    });
  }
  return Buffer.from(out);
}
function encode(type,value) {
  if(type==='bool')return [value?1:0];
  if(type==='uint')return uint(value);
  if(type==='float')return float(value);
  if(type==='string')return text(value);
  const [kind,...fields]=SCHEMA[type];
  if(kind==='enum') { assert.ok(fields.includes(value),value); return uint(fields.indexOf(value)+1); }
  const out=[];
  fields.forEach(([key,t],i)=>{
    if(kind==='message') { if(value[key]===undefined)return; out.push(...uint(i+1)); }
    const {array,name}=typed(t);
    if(name==='byte')out.push(...uint(value[key].length),...value[key]);
    else if(array)out.push(...uint(value[key].length),...value[key].flatMap(v=>encode(name,v)));
    else out.push(...encode(name,value[key]));
  });
  if(kind==='message')out.push(0);
  return out;
}
function zip(files) {
  const parts=[], central=[];let at=0;
  for(const [name,bytes] of Object.entries(files)) {
    const n=Buffer.from(name), local=Buffer.alloc(30), dir=Buffer.alloc(46);
    local.writeUInt32LE(0x04034b50,0);local.writeUInt32LE(bytes.length,18);local.writeUInt32LE(bytes.length,22);local.writeUInt16LE(n.length,26);
    dir.writeUInt32LE(0x02014b50,0);dir.writeUInt32LE(bytes.length,20);dir.writeUInt32LE(bytes.length,24);dir.writeUInt16LE(n.length,28);dir.writeUInt32LE(at,42);
    parts.push(local,n,bytes);central.push(dir,n);at+=30+n.length+bytes.length;
  }
  const dir=Buffer.concat(central), end=Buffer.alloc(22), count=Object.keys(files).length;
  end.writeUInt32LE(0x06054b50,0);end.writeUInt16LE(count,8);end.writeUInt16LE(count,10);end.writeUInt32LE(dir.length,12);end.writeUInt32LE(at,16);
  return Buffer.concat([...parts,dir,end]);
}
const chunk=b=>{const size=Buffer.alloc(4);size.writeUInt32LE(b.length);return Buffer.concat([size,b]);};
function fig(message,{magic='fig-kiwi',extra={}}={}) {
  const pack=zlib.zstdCompressSync || zlib.deflateRawSync;
  const canvas=Buffer.concat([Buffer.from(magic),Buffer.alloc(4),chunk(zlib.deflateRawSync(schemaBytes())),chunk(pack(Buffer.from(encode('Message',message))))]);
  return zip({'canvas.fig':canvas,'meta.json':Buffer.from('{"file_name":"Shop"}'),...extra});
}

// ---------- a design with the parts that have gone wrong before ----------
const id=(a,b)=>({sessionID:a,localID:b}), at=(x,y)=>({m00:1,m01:0,m02:x,m10:0,m11:1,m12:y});
const rgb=(r,g,b,a=1)=>({r,g,b,a}), solid=(c,more={})=>({type:'SOLID',color:c,...more});
const PNG=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64');
const HASH='ab'.repeat(20);
const outline=points=>Buffer.concat([...points.map(([x,y],i)=>{const b=Buffer.alloc(9);b[0]=i?2:1;b.writeFloatLE(x,1);b.writeFloatLE(y,5);return b;}),Buffer.from([0])]);
const node=(guid,type,name,parent,position,more={})=>({guid,type,name,parentIndex:{guid:parent,position},size:{x:100,y:40},transform:at(0,0),...more});
const at1=(...guids)=>({guidPath:{guids}});
const design=()=>({
  blobs:[{bytes:outline([[0,0],[20,0],[20,20]])}],
  nodeChanges:[
    {guid:id(0,0),type:'DOCUMENT',name:'Document'},
    {guid:id(0,1),type:'CANVAS',name:'Screens',parentIndex:{guid:id(0,0),position:'a'}},
    {guid:id(0,2),type:'CANVAS',name:'Internal',internalOnly:true,parentIndex:{guid:id(0,0),position:'b'}},
    // Two themes for one color.
    {guid:id(5,1),type:'VARIABLE_SET',name:'Theme',parentIndex:{guid:id(0,2),position:'a'},variableSetModes:[{id:id(5,10),name:'Light',sortPosition:'a'},{id:id(5,11),name:'Dark',sortPosition:'b'}]},
    {guid:id(5,2),type:'VARIABLE',name:'surface',parentIndex:{guid:id(0,2),position:'b'},variableSetID:{guid:id(5,1)},variableResolvedType:'COLOR',
      variableDataValues:{entries:[{modeID:id(5,10),variableData:{value:{colorValue:rgb(1,1,1)}}},{modeID:id(5,11),variableData:{value:{colorValue:rgb(0,0,0)}}}]}},
    // A button in two variants. Its label sits inside a plain frame, which override paths leave out.
    node(id(2,1),'SYMBOL','Row',id(0,2),'c',{stackMode:'HORIZONTAL',fillPaints:[solid(rgb(0,0,1))]}),
    node(id(2,2),'FRAME','Inner',id(2,1),'a',{size:{x:80,y:20}}),
    node(id(2,3),'TEXT','Label',id(2,2),'a',{size:{x:50,y:20},textData:{characters:'Button'},fontSize:14,fontName:{family:'Inter',style:'Bold'},
      fillPaints:[solid(rgb(1,1,1))],componentPropRefs:[{defID:id(9,1),componentPropNodeField:'TEXT_DATA'}]}),
    node(id(2,5),'SYMBOL','Column',id(0,2),'d',{stackMode:'VERTICAL',fillPaints:[solid(rgb(0,1,0))]}),
    // A card holding a button, so changes come from two levels.
    node(id(3,1),'SYMBOL','Card',id(0,2),'e',{size:{x:200,y:100}}),
    node(id(3,2),'INSTANCE','Button',id(3,1),'a',{stackMode:'HORIZONTAL',symbolData:{symbolID:id(2,1),symbolOverrides:[{...at1(id(2,3)),fillPaints:[solid(rgb(1,0,0))]}]}}),
    node(id(1,2),'FRAME','Home',id(0,1),'b',{size:{x:390,y:844},transform:at(500,20),fillPaints:[solid(rgb(.5,.5,.5),{colorVar:{value:{alias:{guid:id(5,2)}}}})],
      variableModeBySetMap:{entries:[{variableSetID:{guid:id(5,1)},variableModeID:id(5,11)}]},
      prototypeInteractions:[{actions:[{transitionNodeID:id(1,1),connectionType:'INTERNAL_NODE',navigationType:'NAVIGATE'}]}]}),
    node(id(1,1),'FRAME','Welcome',id(0,1),'a',{size:{x:390,y:844}}),
    node(id(1,3),'VECTOR','Loose arrow',id(0,1),'c'),
    node(id(1,10),'INSTANCE','Card one',id(1,2),'a',{size:{x:200,y:100},transform:at(20,30),symbolData:{symbolID:id(3,1),symbolOverrides:[
      {...at1(id(3,2)),componentPropAssignments:[{defID:id(9,1),value:{textValue:{characters:'Buy now'}}}]}]},
      derivedSymbolData:[{...at1(id(3,2),id(2,3)),size:{x:64,y:20}}]}),
    node(id(1,11),'INSTANCE','Card two',id(1,2),'b',{size:{x:200,y:100},transform:at(20,150),symbolData:{symbolID:id(3,1),symbolOverrides:[{...at1(id(3,2)),overriddenSymbolID:id(2,5)}]}}),
    node(id(1,12),'ROUNDED_RECTANGLE','Photo',id(1,2),'c',{fillPaints:[{type:'IMAGE',image:{hash:Buffer.from(HASH,'hex')},imageScaleMode:'FILL'}]}),
    node(id(1,13),'VECTOR','Icon',id(1,2),'d',{size:{x:20,y:20},transform:{m00:0,m01:-1,m02:50,m10:1,m11:0,m12:60},fillPaints:[solid(rgb(1,0,0))],fillGeometry:[{windingRule:'ODD',commandsBlob:0}]}),
    node(id(1,14),'FRAME','Masked',id(1,2),'e',{resizeToFit:true}),
    node(id(1,15),'VECTOR','Shape',id(1,14),'a',{mask:true,transform:at(5,6),fillPaints:[solid(rgb(0,0,0))],fillGeometry:[{windingRule:'NONZERO',commandsBlob:0}]}),
    node(id(1,16),'ROUNDED_RECTANGLE','Under',id(1,14),'b',{fillPaints:[solid(rgb(0,1,0))]}),
    node(id(1,17),'ROUNDED_RECTANGLE','Hidden',id(1,2),'f',{visible:false})
  ]
});
const file=(o)=>fig(design(),{extra:{['images/'+HASH]:PNG},...o});
const temp=async t=>{
  const root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'fs-fig-')));
  t.after(()=>fs.rm(root,{recursive:true,force:true}));
  return root;
};

test('.fig bytes decode with the schema they carry',()=>{
  const {name,nodes,blobs,image}=readFig(file());
  assert.equal(name,'Shop');
  assert.equal(nodes.length,design().nodeChanges.length);
  const home=nodes.find(n=>n.name==='Home');
  assert.deepEqual([home.size.x,home.transform.m02,home.type],[390,500,'FRAME']);
  assert.equal(blobs[0].length,28);
  assert.deepEqual(image(HASH),PNG);
  assert.equal(image('../meta.json'),null);
});

test('Files that are not Figma designs say what to do',()=>{
  assert.throws(()=>readFig(Buffer.from('hello world, not a design')),/Save local copy/);
  assert.throws(()=>readFig(file({magic:'fig-jam.'})),/FigJam/);
  assert.throws(()=>readFig(file({magic:'fig-deck'})),/Slides/);
  assert.throws(()=>readFig(zip({'other.txt':Buffer.from('x')})),/Save local copy/);
  const whole=file();
  for(const cut of [30,200,whole.length-40])assert.throws(()=>readFig(whole.subarray(0,cut)),/damaged|Save local copy/);
  const broken=Buffer.from(whole);broken.fill(255,120,400);
  assert.throws(()=>readFig(broken),/damaged|Save local copy/);
});

test('Screens, components, variables and pictures come out of the file',()=>{
  const design=openDesign(readFig(file())), list=design.list();
  // A layer placed straight on the page is part of the file too.
  assert.deepEqual(list.map(f=>f.name),['Welcome','Home','Loose arrow']);
  const {frames:[home],variables,images}=design.read(['1:2']);
  const layer=name=>home.layers.find(l=>l.name===name), all=name=>home.layers.filter(l=>l.name===name);
  assert.deepEqual([home.x,home.y,home.w,home.h],[500,20,390,844]);
  // The dark mode chosen on the frame wins over the color stored on the layer.
  assert.deepEqual(home.layers[0].fills[0].color,rgb(0,0,0));
  assert.deepEqual(home.layers[0].bindings.fills,[{id:'VariableID:5:2'}]);
  assert.deepEqual(variables[0].modes.map(m=>m.name),['Light','Dark']);
  // Text from the card, color from the component inside it, size from the finished layout.
  const [label]=all('Label');
  assert.equal(label.id,'I1:10;3:2;2:3');
  assert.equal(label.text,'Buy now');
  assert.deepEqual(label.fills[0].color,rgb(1,0,0));
  assert.equal(label.bounds.w,64);
  assert.equal(label.weight,700);
  assert.deepEqual([label.bounds.x,label.bounds.y],[20,30]);
  // A swapped variant uses its own look and layout.
  const swapped=home.layers.find(l=>l.id==='I1:11;3:2');
  assert.deepEqual([swapped.fills[0].color,swapped.layout,swapped.componentName],[rgb(0,1,0),'VERTICAL','Column']);
  assert.equal(layer('Hidden'),undefined);
  assert.deepEqual([...images.keys()],['images/'+HASH+'.png']);
  assert.deepEqual(home.links.map(l=>l.to),['1:1']);
  // Masked layers are cut to the outline, in the group's coordinates. The mask isn't drawn.
  const under=layer('Under'), cut=home.layers.find(l=>l.id===under.parent);
  assert.equal(cut.clip[0].data,'M5 6L25 6L25 26Z');
  assert.equal(all('Shape').filter(l=>l.paths).length,0);
  assert.throws(()=>design.read(['9:9']),/not in this file/);

  const tree=editableLayers(home,editableTokens(variables)), find=(n,name)=>n.name===name?n:n.children.map(c=>find(c,name)).find(Boolean);
  assert.equal(find(tree,'Photo').style.backgroundImage,'url("./images/'+HASH+'.png")');
  assert.equal(find(tree,'Photo').style.backgroundSize,'cover');
  assert.equal(find(tree,'Icon').style.transform,'matrix(0, 1, -1, 0, 0, 0)');
  assert.equal(find(tree,'Icon').vector.paths[0].rule,'evenodd');
  assert.match(tree.style.backgroundColor,/^var\(--surface, /);
  assert.equal(find(tree,'Card one').crop,undefined);
});

test('Picture and outline values from project files cannot add CSS',()=>{
  const layer=more=>editableLayers({layers:[{id:'1',type:'RECTANGLE',name:'x',bounds:{x:0,y:0,w:10,h:10},...more}]},editableTokens([]));
  assert.equal(layer({fills:[{type:'IMAGE',file:'https://example.com/x.png'}]}).style.backgroundImage,undefined);
  assert.equal(layer({clip:[{data:'M0 0") url(x'}]}).style.clipPath,undefined);
  assert.equal(layer({matrix:['1','0','0','url(x)']}).style.transform,undefined);
});

test('A .fig file becomes a project that passes check',async t=>{
  const root=await temp(t), source=path.join(root,'My shop.fig');
  await fs.writeFile(source,file());
  const result=await importFig(source,{parent:root});
  assert.deepEqual([path.basename(result.dir),result.imported,result.total],['my-shop',3,3]);
  const read=async name=>JSON.parse(await fs.readFile(path.join(result.dir,name),'utf8'));
  const manifest=await read('flowstage.json');
  assert.deepEqual(checkManifest(manifest).errs,[]);
  assert.equal(manifest.importedFrom,'My shop.fig');
  assert.equal(manifest.figma,undefined);
  assert.equal(manifest.flows.length,1);
  // Each screen's layers are in a file of their own.
  for(const s of await read('app/screens.json'))assert.ok(!s.tree && !s.src && (await read('app/'+s.file)).tree,s.file);
  assert.deepEqual(await fs.readFile(path.join(result.dir,'app/images',HASH+'.png')),PNG);
  assert.equal(path.basename((await importFig(source,{parent:root,ids:['1:1']})).dir),'my-shop-2');
});

// A library page: a section, a two-variant set whose shadow layer reaches outside, a private part, styles and mixed text.
const libraryDesign=()=>{
  const d=design(), page=id(0,1), set=id(7,1), size=id(7,9);
  const variant=(n,value,x)=>node(id(7,n),'SYMBOL','Size='+value,set,'v'+n,{transform:at(x,0),frameMaskDisabled:true,variantPropSpecs:[{propDefId:size,value}],fillPaints:[solid(rgb(1,1,1))]});
  d.nodeChanges.push(
    node(id(6,1),'SECTION','Checkout',page,'d',{size:{x:900,y:900},transform:at(2000,100)}),
    node(id(6,2),'FRAME','Cart',id(6,1),'a',{size:{x:390,y:844},transform:at(40,50),fillPaints:[solid(rgb(1,1,1))]}),
    node(id(6,3),'TEXT','Total',id(6,2),'a',{textData:{characters:'Total $9',characterStyleIDs:[0,0,0,0,0,0,4,4],styleOverrideTable:[{styleID:4,fontName:{family:'Lobster',style:'Bold'},fillPaints:[solid(rgb(1,0,0))]}]},
      fontSize:14,fontName:{family:'Inter',style:'Regular'},fillPaints:[solid(rgb(0,0,0))]}),
    node(id(6,4),'ROUNDED_RECTANGLE','Tint',id(6,2),'b',{fillPaints:[solid(rgb(1,0,0),{blendMode:'MULTIPLY'})]}),
    node(set,'FRAME','Badge',page,'e',{size:{x:300,y:100},transform:at(3000,0),isStateGroup:true,componentPropDefs:[{id:size,name:'Size'}]}),
    variant(2,'Small',0),variant(3,'Large',150),
    node(id(7,4),'ROUNDED_RECTANGLE','Ring',id(7,2),'a',{size:{x:120,y:60},transform:at(-10,-10),fillPaints:[solid(rgb(0,0,1))]}),
    node(id(7,5),'SYMBOL','_Dot',page,'f',{transform:at(3400,0),fillPaints:[solid(rgb(0,0,1))]}),
    {guid:id(8,1),type:'ROUNDED_RECTANGLE',name:'Brand/Red',styleType:'FILL',parentIndex:{guid:id(0,2),position:'s'},fillPaints:[solid(rgb(1,0,0))]},
    {guid:id(8,2),type:'TEXT',name:'Heading/Large',styleType:'TEXT',parentIndex:{guid:id(0,2),position:'t'},fontSize:32,fontName:{family:'SF Pro',style:'Bold'}}
  );
  return d;
};

test('Mixed text, blends and sections come across',()=>{
  const {frames:[cart],sections,fonts}=openDesign(readFig(fig(libraryDesign()))).read(['6:2'],{library:true});
  assert.deepEqual([cart.x,cart.y],[2040,150]);
  assert.deepEqual([sections[0].name,sections[0].x,sections[0].y,cart.section===sections[0].id],['Checkout',2000,100,true]);
  const find=(n,name)=>n.name===name?n:n.children.map(c=>find(c,name)).find(Boolean), tree=editableLayers(cart,editableTokens([]));
  const runs=find(tree,'Total').runs;
  assert.deepEqual(runs.map(r=>r.text),['Total ','$9']);
  assert.match(runs[1].style.fontFamily,/^"Lobster"/);
  assert.notEqual(runs[1].style.color,runs[0].style.color);
  assert.match(JSON.stringify(find(tree,'Tint')),/"(mixBlendMode|backgroundBlendMode)":"multiply/);
  assert.ok(fonts.includes('Lobster') && fonts.includes('Inter'));
});

test('Details checked against Figma: outer modes, variable transparency, corners, cut text, lines and raw colors',()=>{
  const part=(type,...data)=>{const b=Buffer.concat(data), n=Buffer.alloc(4);n.writeUInt32BE(b.length);return Buffer.concat([n,Buffer.from(type),b,Buffer.alloc(4)]);};
  const tagged=Buffer.concat([PNG.subarray(0,33),part('cICP',Buffer.from([12,13,0,1])),PNG.subarray(33)]);
  const line=(firstCharacter,endCharacter,y,width)=>({position:{x:0,y},width,lineHeight:12,firstCharacter,endCharacter});
  const base=design(), veil=a=>({value:{colorValue:rgb(1,1,1,a)}});
  base.nodeChanges=base.nodeChanges.filter(n=>n.guid.sessionID===0 || n.guid.sessionID===5);
  base.nodeChanges.push(
    {guid:id(5,3),type:'VARIABLE',name:'faint',parentIndex:{guid:id(0,2),position:'c'},variableSetID:{guid:id(5,1)},variableResolvedType:'COLOR',
      variableDataValues:{entries:[{modeID:id(5,10),variableData:veil(.6)},{modeID:id(5,11),variableData:veil(.5)}]}},
    node(id(1,1),'SECTION','Dark examples',id(0,1),'a',{size:{x:900,y:900},variableModeBySetMap:{entries:[{variableSetID:{guid:id(5,1)},variableModeID:id(5,11)}]}}),
    node(id(1,2),'FRAME','Home',id(1,1),'a',{size:{x:390,y:844},fillPaints:[solid(rgb(.5,.5,.5),{colorVar:{value:{alias:{guid:id(5,2)}}}})]}),
    node(id(1,3),'ROUNDED_RECTANGLE','Veil',id(1,2),'a',{fillPaints:[solid(rgb(1,1,1),{opacity:.6,colorVar:{value:{alias:{guid:id(5,3)}}}})]}),
    node(id(1,4),'ROUNDED_RECTANGLE','Level',id(1,2),'b',{cornerRadius:20,rectangleBottomLeftCornerRadius:20,rectangleBottomRightCornerRadius:20,rectangleCornerRadiiIndependent:true,fillPaints:[solid(rgb(1,0,0))]}),
    node(id(1,5),'TEXT','Cut',id(1,2),'c',{size:{x:40,y:12},textData:{characters:'Destructive'},fontSize:10,fontName:{family:'Inter',style:'Regular'},fillPaints:[solid(rgb(1,1,1))],
      derivedTextData:{baselines:[line(0,8,9,40),line(8,11,21,12)],glyphs:[],truncationStartIndex:7,truncatedHeight:12}}),
    node(id(1,6),'VECTOR','Rule',id(1,2),'d',{size:{x:100,y:0},strokeWeight:1,strokePaints:[solid(rgb(0,0,1))],strokeGeometry:[{windingRule:'NONZERO',commandsBlob:0}]}),
    node(id(1,7),'ROUNDED_RECTANGLE','Photo',id(1,2),'e',{fillPaints:[{type:'IMAGE',image:{hash:Buffer.from(HASH,'hex')},imageScaleMode:'FILL',imageShouldColorManage:false}]}),
    node(id(1,8),'TEXT','Mixed',id(1,2),'f',{size:{x:60,y:12},fontSize:10,fontName:{family:'Inter',style:'Regular'},fillPaints:[solid(rgb(1,1,1))],
      textData:{characters:'See more',characterStyleIDs:[0,0,0,0,1,1,1,1],styleOverrideTable:[{styleID:1,fillPaints:[solid(rgb(0,0,1))]}]},
      derivedTextData:{baselines:[line(0,8,9,44)],glyphs:[{commandsBlob:0,position:{x:0,y:9},fontSize:10,firstCharacter:0}]}})
  );
  const {frames:[home],variables,images}=openDesign(readFig(fig(base,{extra:{['images/'+HASH]:tagged}}))).read(['1:2']);
  const layer=name=>home.layers.find(l=>l.name===name);
  // The section around the frame is dark, so the frame is too.
  assert.deepEqual(home.layers[0].fills[0].color,rgb(0,0,0));
  assert.deepEqual(Object.values(home.layers[0].explicitModes),['5:11']);
  // The paint repeats the variable's transparency; it counts once, and in the mode shown.
  const [veiled]=layer('Veil').fills;
  assert.deepEqual([veiled.color.a,veiled.opacity],[.5,1]);
  assert.deepEqual(layer('Level').corners,[0,0,20,20]);
  assert.equal(layer('Cut').lines,1);
  assert.deepEqual(layer('Mixed').line,['See more',44,[[0,'See '],[1,'more']]]);
  assert.ok(layer('Rule').paths.length);
  const [[name,bytes]]=[...images];
  assert.match(name,/^images\/[a-f0-9]{40}\.png$/);
  assert.notEqual(name,'images/'+HASH+'.png');
  assert.deepEqual(bytes,PNG);
  assert.equal(withoutProfile(PNG,'png'),PNG);
  const tree=editableLayers(home,editableTokens(variables)), find=(n,name)=>n.name===name?n:n.children.map(c=>find(c,name)).find(Boolean);
  assert.equal(find(tree,'Cut').style.textOverflow,'ellipsis');
  assert.match(find(tree,'Photo').style.backgroundImage,/images/);
});

test('What lies under a frame on the canvas comes along as color',()=>{
  const base=design();
  base.nodeChanges=base.nodeChanges.filter(n=>n.guid.sessionID===0 || n.guid.sessionID===5);
  const at=(x,y)=>({transform:{m00:1,m01:0,m02:x,m10:0,m11:1,m12:y}});
  base.nodeChanges.push(
    node(id(1,1),'SECTION','Bars',id(0,1),'a',{size:{x:900,y:900},fillPaints:[solid(rgb(1,1,1))]}),
    node(id(1,2),'ROUNDED_RECTANGLE','Sheet',id(1,1),'a',{...at(0,0),size:{x:500,y:500},fillPaints:[solid(rgb(0,0,0))]}),
    node(id(1,3),'ROUNDED_RECTANGLE','Half',id(1,1),'b',{...at(0,0),size:{x:150,y:500},fillPaints:[solid(rgb(0,0,1))]}),
    node(id(1,4),'FRAME','Bar',id(1,1),'c',{...at(100,20),size:{x:200,y:40}}),
    node(id(1,5),'ROUNDED_RECTANGLE','Above',id(1,1),'d',{...at(100,20),size:{x:200,y:40},fillPaints:[solid(rgb(1,0,0))]})
  );
  const {frames:[bar]}=openDesign(readFig(fig(base))).read(['1:4']);
  assert.equal(bar.background,'#000000');
  assert.deepEqual(bar.under,[[0,0,50,40,'#0000ff']]);
});

test('Components with variants, styles and themes fill the library pages',async t=>{
  const root=await temp(t), source=path.join(root,'Kit.fig');
  await fs.writeFile(source,fig(libraryDesign(),{extra:{['images/'+HASH]:PNG}}));
  const result=await importFig(source,{parent:root});
  const read=async name=>JSON.parse(await fs.readFile(path.join(result.dir,name),'utf8'));
  const manifest=await read('flowstage.json'), {names,sets,props,catalog}=manifest.components;
  assert.deepEqual(checkManifest(manifest).errs,[]);
  // The internal page and parts named with _ don't come before the library.
  assert.deepEqual(names,['Badge','_Dot']);
  assert.equal(catalog['gallery:_Dot'].category,'Internal');
  assert.deepEqual([sets.Badge.options,props.Badge],[['Small','Large'],{Size:'Small'}]);
  const badge=(await read('app/components.json')).find(c=>c.name==='Badge');
  assert.deepEqual(badge.variants.map(v=>v.values),[['Small'],['Large']]);
  // The ring reaches past the component, so its preview has room for it.
  assert.deepEqual(badge.variants.map(v=>v.pad),[[10,10,10,10],undefined]);
  assert.deepEqual(catalog['gallery:Badge'].size,[120,60]);
  assert.equal((await read('app/'+badge.file)).length,2);
  const styles=await read('tokens/figma-styles.tokens.json');
  assert.ok(styles['Color styles'].Brand.Red.$value);
  // The system font shows on a Mac under its generic name.
  assert.match(styles['Text styles'].Heading.Large.$value.fontFamily,/^system-ui, "SF Pro"/);
  assert.deepEqual(manifest.themes.map(x=>x.id ?? x),['light','dark']);
  const board=await read('flowstage.board.json');
  assert.deepEqual(board.pages.slice(-2).map(p=>p.kind),['components','tokens']);
  const items=board.pages[0].items, section=items.find(i=>i.type==='section');
  assert.equal(section.title,'Checkout');
  assert.equal(items.filter(i=>i.parent===section.id).length,1);
  assert.match(result.library,/2 components/);
});

test('Home takes one uploaded file and creates the project in one step',{timeout:30000},async t=>{
  const parent=await temp(t);
  process.env.FLOWSTAGE_HOME=path.join(parent,'registry');
  await addLocation(parent);
  const server=await homeServer({port:0,checkManifest});
  t.after(()=>server.close());
  const base='http://127.0.0.1:'+server.address().port;
  const send=(body,headers={})=>fetch(base+'/api/design/fig?name=Shop%20v2.fig',{method:'POST',headers:{'Content-Type':'application/octet-stream',...headers},body});
  const create=body=>fetch(base+'/api/design/fig-create',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
  assert.equal((await send(file(),{Origin:'https://example.com'})).status,403);
  const bad=await send(Buffer.from('nope'));
  assert.equal(bad.status,400);
  assert.match((await bad.json()).error,/Save local copy/);
  const upload=await (await send(file())).json();
  assert.deepEqual([upload.name,upload.total,upload.frames.every(f=>f.picked)],['Shop v2',3,true]);
  assert.equal((await create({upload:'f'.repeat(32),parent,name:'x'})).status,400);
  const made=await (await create({upload:upload.id,parent,name:'Shop v2',agent:true})).json();
  assert.deepEqual([made.imported,made.total],[3,3]);
  assert.ok(made.id);
  const comments=JSON.parse(await fs.readFile(path.join(parent,'shop-v2/comments.json'),'utf8'));
  assert.equal(comments.comments[0].task.to,'agent');
  // The copy Home held is gone.
  assert.equal((await create({upload:upload.id,parent,name:'Again'})).status,400);
});
