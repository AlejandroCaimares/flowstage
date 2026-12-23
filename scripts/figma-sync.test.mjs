import { validFigmaStyle, figmaStyleValue, variantDraft } from '../host/figma-styles.js';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {transfer} from '../host/figma-wire.js';

const source = file => readFileSync(new URL('../'+file,import.meta.url),'utf8');
const main = source('figma-plugin/code.js');

test('plugin and host use the same ordered transfer format and reject missing parts', async () => {
  assert.ok(source('figma-plugin/ui.html').includes(source('host/figma-wire.js').replace('export function','function')));
  const chunks = [];
  const wire = transfer({readyState:1, bufferedAmount:0, send:part=>chunks.push(part)});
  const packet = {type:'project',data:'🎨'.repeat(300000)};
  await wire.send(packet);
  assert.ok(chunks.length > 1);
  assert.throws(()=>wire.receive(chunks[1]),/Incomplete/);
  for(const c of chunks.slice(0,-1))assert.equal(wire.receive(c),null);
  assert.deepEqual(wire.receive(chunks.at(-1)),packet);
});

function scene() {
  let seq = 0;
  const variables = [], storage = new Map(), replies = [];
  const page = new Layer('PAGE');
  function Layer(type) {
    this.type=type;
    this.id='1:'+seq++;
    this.children=[];
    this.data={};
    this.fills=[];
    this.boundVariables={};
    this.getPluginData=k=>this.data[k]||'';
    this.setPluginData=(k,v)=>{this.data[k]=v;};
    this.resize=(w,h)=>{this.width=w;this.height=h;};
    this.appendChild=node=>{
      if(node.parent)node.parent.children=node.parent.children.filter(c=>c!==node);
      page.children=page.children.filter(n=>n!==node);
      this.children.push(node);
      node.parent=this;
    };
    this.insertChild=(index,node)=>{
      this.appendChild(node);
      this.children.splice(index,0,this.children.pop());
    };
    this.remove=()=>{
      const parent=this.parent || page;
      parent.children=parent.children.filter(c=>c!==this);
      this.removed=true;
    };
    this.setBoundVariable=(name,v)=>{if(!v){delete this.boundVariables[name];return;}this.boundVariables[name]={type:'VARIABLE_ALIAS',id:v.id};};
    this.setReactionsAsync=async r=>{this.reactions=r;};
    this.componentPropertyDefinitions={};
    this.addComponentProperty=(name,type,defaultValue)=>{
      const key=name+'#'+seq++;
      this.componentPropertyDefinitions[key]={type,defaultValue};
      return key;
    };
    this.setProperties=values=>{
      for(const [k,value] of Object.entries(values))this.componentProperties[k]={type:this.componentProperties[k]?.type || 'TEXT',value};
      function update(n){
        const ref=n.componentPropertyReferences?.characters;
        if(ref && values[ref]!=null)n.characters=values[ref];
        n.children.forEach(update);
      }
      update(this);
    };
    this.createInstance=()=>{
      const n=new Layer('INSTANCE');
      n.resize(this.width,this.height);
      n.componentProperties={};
      for(const [k,value] of Object.entries(this.variantProperties || {}))n.componentProperties[k]={type:'VARIANT',value};
      n.getMainComponentAsync=async()=>this.parent?.type==='COMPONENT_SET'
        ? this.parent.children.find(m=>Object.entries(m.variantProperties).every(([k,v])=>n.componentProperties[k]?.value===v))
        : this;
      function copy(src){
        const clone=new Layer(src.type);
        for(const field of ['layoutMode','layoutPositioning','layoutAlign','layoutGrow','fontSize','lineHeight','letterSpacing','fontName','characters','componentPropertyReferences','name','x','y','width','height','opacity','boundVariables','fills','cornerRadius','data'])
          clone[field]=src[field];
        if(src.componentProperties) {
          clone.componentProperties=structuredClone(src.componentProperties);
          clone.getMainComponentAsync=src.getMainComponentAsync;
        }
        clone.children=src.children.map(copy);
        for (const child of clone.children) child.parent=clone;
        return clone;
      }
      n.children=this.children.map(copy);
      n.layoutMode=this.layoutMode;
      for(const c of n.children)c.parent=n;
      n.fills=this.fills;
      n.cornerRadius=this.cornerRadius;
      n.boundVariables=this.boundVariables;
      n.opacity=this.opacity;
      return n;
    };
    if(type==='TEXT') { this.height=16;this.width=80; }
  }
  const figma = {
    showUI(){},currentPage:page,root:new Layer('DOCUMENT'),commitUndo(){},
    viewport:{scrollAndZoomIntoView(){}},loadFontAsync:async()=>{},
    createFrame:()=>{const f=new Layer('FRAME'); page.children.push(f); return f;},createText:()=>new Layer('TEXT'),
    createComponent:()=>new Layer('COMPONENT'),createNodeFromSvg:()=>new Layer('FRAME'),
    combineAsVariants(members,parent) {
      const set=new Layer('COMPONENT_SET');
      parent.appendChild(set);
      for(const m of members){
        m.variantProperties??=Object.fromEntries(m.name.split(', ').map(pair=>pair.split('=')));
        set.appendChild(m);
      }
      set.defaultVariant=members[0];
      return set;
    },
    getNodeByIdAsync:async id=>{
      function find(n){return n.id===id?n:n.children.map(find).find(Boolean);}
      return find(page);
    },
    clientStorage:{getAsync:async k=>storage.get(k),setAsync:async(k,v)=>storage.set(k,v),deleteAsync:async k=>storage.delete(k)},
    variables:{
      getLocalVariablesAsync:async()=>variables.slice(),
      createVariableCollection:()=>({id:'col:'+seq++, defaultModeId:'0',renameMode(){},addMode:name=>name}),
      createVariable(name,col,type) {
        const v = new Layer('VARIABLE');
        Object.assign(v,{name,variableCollectionId:col.id,resolvedType:type,valuesByMode:{}});
        v.setValueForMode=(mode,value)=>{v.valuesByMode[mode]=value;};
        variables.push(v);
        return v;
      },
      setBoundVariableForPaint:(p,k,v)=>({...p,boundVariables:{[k]:{id:v.id}}}),
    },
    ui:{postMessage:m=>replies.push(m)},
  };
  vm.runInNewContext(main,{figma,__html__:''});
  const call=async(action,opts={})=>{
    await figma.ui.onmessage({action,project:'brew',request:'id'+seq++,...opts});
    const r=replies.pop();
    assert.notEqual(r.type,'error',r.message);
    return r;
  };
  return {call,page,variables,figma};
}

function checkout() {
  const text={text:'Place order',editable:true,size:16,line:18,fill:'rgb(255, 255, 255)',box:{w:80,h:16,x:40,y:10}};
  const cta={component:'Button',selector:'.place',target:'place',tokens:{'border-radius':'--radius'},name:'Button',
    radius:16,opacity:1,fill:'rgb(20, 30, 80)',box:{w:160,h:40,x:12,y:120},children:[text]};
  const tree={name:'Checkout',selector:'body',radius:0,opacity:1,fill:'rgb(255,255,255)',box:{w:320,h:640,x:0,y:0},children:[cta]};
  return {project:{id:'brew',name:'Brew'},theme:'light',active:{},warnings:[],bindings:{'--radius':'radius.lg'},
    tokens:[{path:'radius.lg',type:'dimension',value:'16px',modes:{}}],modes:[],
    screens:[{title:'Checkout',id:'cart',links:[],width:320,height:640,tree}]};
}

test('same screen and variable update in place, detect stale reviews and keep both sides of conflicts', async()=>{
  const {call,page,variables}=scene(),data=checkout();
  const compare=async()=> (await call('compare',{data:structuredClone(data)})).view;
  const apply=async(selected=[],includeNew=false)=>call('apply',{selected,includeNew});
  assert.equal((await compare()).added.length,1);
  const first=await apply([],true);
  assert.equal(first.view.rows.length,0);
  const frame=page.children.find(f=>f.type==='FRAME');
  const text=frame.children[0].children[0].children[0];
  const id=frame.id;
  data.screens[0].tree.children[0].children[0].text='Pay';
  data.tokens[0].value='20px';
  let plan=await compare();
  assert.equal(plan.rows.length,2);
  assert.ok(plan.rows.every(r=>r.kind==='push'));
  text.characters='Confirm';
  const stale=await apply(plan.rows.map(r=>r.i));
  assert.equal(stale.type,'plan');
  const conflict=stale.view.rows.find(r=>r.kind==='conflict');
  assert.equal(conflict.current,'Confirm');
  assert.equal(conflict.source,'Pay');
  const resolution=await call('send',{selected:[conflict.i]});
  assert.equal(resolution.changes[0].resolveFrom,'Pay');
  assert.equal(resolution.changes[0].to,'Confirm');
  await apply(stale.view.rows.filter(r=>r.kind==='push').map(r=>r.i));
  assert.equal(variables[0].valuesByMode[0],20);
  assert.equal(text.characters,'Confirm');
  plan=await compare();
  assert.equal(plan.rows.length,1);
  await apply([plan.rows[0].i]);
  assert.equal(text.characters,'Pay');
  assert.equal((await compare()).rows.length,0);
  assert.equal(frame.id,id);
  assert.equal(page.children.filter(f=>f.type==='FRAME').length,1);
  assert.equal(variables.length,1);
  text.characters='Pay now';
  plan=await compare();
  assert.equal(plan.rows[0].kind,'pull');
  const reply=await call('send',{selected:[plan.rows[0].i]});
  assert.equal(reply.changes[0].from,'Pay');
  assert.equal(reply.changes[0].to,'Pay now');
  assert.equal((await call('status')).history.length,3);
  data.screens[0].tree.children[0].children[0].text='Pay now';
  assert.equal((await compare()).matched,1);
  await apply();
  assert.equal((await compare()).matched,0);
  text.characters='Complete';
  assert.equal((await compare()).rows[0].base,'Pay now');
});

test('pairing secrets stay out of document data and can be forgotten', async()=>{
  const {call,figma}=scene();
  await call('remember',{code:'private value',name:'Brew'});
  assert.equal((await call('init')).pairing.project,'brew');
  assert.ok(!JSON.stringify(figma.root.data).includes('private value'));
  await call('forget');
  assert.ok(!(await call('init')).pairing);
});

test('refresh checks Figma again and a version keeps the original frame intact', async()=>{
  const {call,page}=scene(),data=checkout();
  await call('compare',{data});
  await call('apply',{selected:[],includeNew:true});
  const original=page.children.find(n=>n.type==='FRAME');
  const label=original.children[0].children[0].children[0];
  label.characters='Edited in Figma';
  assert.equal((await call('refresh')).view.rows[0].current,'Edited in Figma');
  const copy=await call('version');
  assert.equal(copy.view.rows.length,0);
  assert.equal(page.children.filter(n=>n.type==='FRAME').length,2);
  assert.equal(label.characters,'Edited in Figma');
});

test('native sets combine actual states, expose properties and keep per-instance labels',async()=>{
  const {call,page}=scene(),data=checkout(),button=data.screens[0].tree.children[0];
  button.axes={State:'Default'};
  const other=structuredClone(data.screens[0]);
  other.id='other';
  other.tree.children[0].children[0].text='Pay';
  data.screens.push(other);
  const disabled=structuredClone(button);
  disabled.axes={State:'Disabled'};
  disabled.children[0].visibleProp='Show label';
  data.gallery=[disabled];
  const preview=await call('compare',{data});
  assert.equal(preview.view.families[0].count,2);
  assert.equal(preview.view.families[0].tokens[0].path,'radius.lg');
  const result=await call('apply',{selected:[],includeNew:true});
  const set=page.children.find(n=>n.type==='COMPONENT_SET');
  assert.equal(set.name,'Button');
  assert.equal(set.children.length,2);
  assert.ok(set.children[1].name.includes('State=Disabled'));
  assert.deepEqual(Object.values(set.componentPropertyDefinitions).map(p=>p.type),['TEXT','BOOLEAN']);
  const labels=page.children.filter(n=>n.type==='FRAME').map(n=>n.children[0].children[0].children[0].characters);
  assert.deepEqual(labels,['Place order','Pay']);
  assert.equal(result.view.rows.length,0);
});

test('selected main component is reused, preserves bindings and supports label round trips',async()=>{
  const {call,figma,page}=scene(),data=checkout();
  const main=figma.createComponent();
  main.name='Library CTA';
  const key=main.addComponentProperty('Label','TEXT','Default');
  page.appendChild(main);
  page.selection=[main.createInstance()];
  await call('compare',{data});
  const mapped=await call('map',{name:'Button'});
  assert.equal(mapped.view.families[0].local.id,main.id);
  const result=await call('apply',{selected:[],includeNew:true});
  assert.equal(result.view.rows.length,0);
  const instance=page.children.find(n=>n.type==='FRAME').children[0].children[0];
  assert.equal(await instance.getMainComponentAsync(),main);
  assert.equal(instance.componentProperties[key].value,'Place order');
  instance.setProperties({[key]:'From library'});
  const plan=await call('refresh');
  assert.equal(plan.view.rows[0].kind,'pull');
  const reply=await call('send',{selected:[plan.view.rows[0].i]});
  assert.equal(reply.changes[0].to,'From library');
  assert.equal((await call('map',{name:'Button',unlink:true})).view.families[0].local,null);
});

test('published set maps axes and text names, and missing keys fall back locally',async()=>{
  for(const available of [true,false]){
    const {call,page,figma}=scene(),data=checkout();
    data.screens[0].tree.children[0].axes={State:'Pressed'};
    data.library={Button:{kind:'set',key:'testkey',properties:{State:'Interaction',Label:'Caption'}}};
    const a=figma.createComponent(),b=figma.createComponent();
    a.variantProperties={Interaction:'Idle'};
    b.variantProperties={Interaction:'Pressed'};
    const set=figma.combineAsVariants([a,b],page);
    const key=set.addComponentProperty('Caption','TEXT','');
    figma.importComponentSetByKeyAsync=async k=>{assert.equal(k,'testkey');if(!available)throw Error('Offline');return set;};
    await call('compare',{data});
    const r=await call('apply',{selected:[],includeNew:true});
    const instance=page.children.find(n=>n.type==='FRAME').children[0].children[0];
    if(available){
      assert.equal(await instance.getMainComponentAsync(),b);
      assert.equal(instance.componentProperties[key].value,'Place order');
      const update=structuredClone(data);
      update.screens[0].tree.children[0].axes.State='Idle';
      const plan=(await call('compare',{data:update})).view;
      assert.equal(plan.rows[0].source,'Interaction=Idle');
      await call('apply',{selected:[plan.rows[0].i]});
      assert.equal(await instance.getMainComponentAsync(),a);
      assert.equal(instance.componentProperties[key].value,'Place order');
    }else {
      assert.match(r.message,/mapping unavailable/);
      assert.equal(instance.children[0].characters,'Place order');
    }
  }
});

test('adding a second screen reuses the original component with independent labels',async()=>{
  const {call,page}=scene(),data=checkout();
  await call('compare',{data:structuredClone(data)});
  await call('apply',{selected:[],includeNew:true});
  data.screens[0].id='cart2';
  data.screens[0].tree.children[0].children[0].text='Pay';
  const plan=await call('compare',{data});
  assert.equal(plan.view.families[0].tokens[0].value,'16px');
  await call('apply',{selected:[],includeNew:true});
  const instances=page.children.filter(n=>n.type==='FRAME').map(f=>f.children[0].children[0]);
  assert.equal(instances.length,2);
  assert.equal(await instances[0].getMainComponentAsync(),await instances[1].getMainComponentAsync());
  assert.deepEqual(instances.map(n=>n.children[0].characters),['Place order','Pay']);
});

test('nested component swaps use the actual child master ID',async()=>{
  const {call,page}=scene(),data=checkout(),button=data.screens[0].tree.children[0];
  const icon={component:'Icon',name:'Star',selector:'.icon',swapProp:'Leading icon',box:{x:5,y:5,w:12,h:12},opacity:1,radius:0,children:[]};
  button.children.push(icon);
  await call('compare',{data});
  await call('apply',{selected:[],includeNew:true});
  const parent=page.children.find(n=>n.name==='Button');
  const child=page.children.find(n=>n.name==='Icon');
  const key=parent.children[1].componentPropertyReferences.mainComponent;
  assert.equal(parent.componentPropertyDefinitions[key].type,'INSTANCE_SWAP');
  assert.equal(parent.componentPropertyDefinitions[key].defaultValue,child.id);
});

test('variant review preserves instance identity and refuses missing or ambiguous combinations',async()=>{
  const {call,page}=scene(),data=checkout(),button=data.screens[0].tree.children[0];
  button.axes={State:'Default'};
  const other=structuredClone(data.screens[0]);
  other.id='pressed';
  other.tree.children[0].axes.State='Pressed';
  data.screens.push(other);
  const compare=async()=> (await call('compare',{data:structuredClone(data)})).view;
  await compare();
  await call('apply',{includeNew:true,selected:[]});
  const body=page.children.find(f=>f.type==='FRAME').children[0],instance=body.children[0];
  const set=page.children.find(f=>f.type==='COMPONENT_SET');
  button.axes.State='Missing';
  assert.match((await compare()).warnings.join(' '),/No exact variant/);
  button.axes.State='Pressed';
  set.children.push(set.children[1]);
  assert.match((await compare()).warnings.join(' '),/No exact variant/);
  set.children.pop();
  const plan=await compare();
  assert.equal(plan.rows[0].prop,'variant');
  const result=await call('apply',{selected:[plan.rows[0].i]});
  assert.equal(result.view.rows.length,0);
  assert.equal(instance.componentProperties.State.value,'Pressed');
  assert.equal(body.children[0],instance);
  instance.setProperties({State:'Default'});
  const edit=(await compare()).rows[0];
  assert.equal(edit.kind,'pull');
  assert.equal(edit.canPull,false);
});

function rowFixture(){
  const data=checkout(),tree=data.screens[0].tree;
  tree.box.h=160;
  tree.geometry={fluidX:true,layout:{mode:'HORIZONTAL',padding:[16,16,16,16],gap:16,justify:'flex-start',align:'center'}};
  tree.tokens={gap:'--radius','padding-top':'--radius'};
  const item=(name,x,y,w,h,geometry={})=>({name,selector:'.'+name,box:{x,y,w,h},geometry,opacity:1,fill:'rgb(0,0,0)',radius:0,children:[]});
  tree.children=[item('icon',16,60,40,40),item('body',72,16,232,128,{grow:1}),item('badge',260,126,40,24,{floating:true,anchorX:'MAX',anchorY:'MAX'})];
  return data;
}

test('measured row binds spacing, stretches content, pins overlays and reviews padding',async()=>{
  const {call,page,variables}=scene(),data=rowFixture();
  const compare=async()=> (await call('compare',{data:structuredClone(data)})).view;
  await compare();
  const first=await call('apply',{selected:[],includeNew:true});
  assert.equal(first.view.rows.length,0);
  const row=page.children[0].children[0];
  assert.equal(row.layoutMode,'HORIZONTAL');
  assert.equal(row.boundVariables.itemSpacing.id,variables[0].id);
  assert.equal(row.boundVariables.paddingTop.id,variables[0].id);
  assert.equal(row.children[1].layoutGrow,1);
  assert.equal(row.children[1].layoutAlign,'STRETCH');
  assert.equal(row.children[2].layoutPositioning,'ABSOLUTE');
  assert.equal(row.children[2].constraints.horizontal,'MAX');
  row.children[1].x=82;
  const tree=data.screens[0].tree;
  tree.geometry.layout.padding[1]=24;
  tree.children[1].box.w-=8;
  const plan=await compare();
  assert.deepEqual(Array.from(plan.rows,r=>r.prop),['padding-right']);
  await call('apply',{selected:[plan.rows[0].i]});
  assert.equal(row.paddingRight,24);
  assert.equal((await compare()).rows.length,0);
});

test('opt-out and incompatible geometry retain measured positions',async()=>{
  for(const responsive of [false,true]){
    const {call,page}=scene(),data=rowFixture();
    data.responsive=responsive;
    if(responsive)data.screens[0].tree.children[0].box.x=25;
    await call('compare',{data});
    await call('apply',{selected:[],includeNew:true});
    const row=page.children[0].children[0];
    assert.ok(!row.layoutMode || row.layoutMode==='NONE');
    assert.equal(row.children[0].x,responsive?25:16);
  }
});

test('rendering uses available fonts, shadows, gradients and asymmetric edges',async()=>{
  const {call,page,figma}=scene(),data=checkout(),tree=data.screens[0].tree;
  figma.listAvailableFontsAsync=async()=>[{fontName:{family:'Example',style:'Bold'}}];
  Object.assign(tree.children[0].children[0],{family:'Example, sans-serif',bold:700});
  tree.geometry={gradient:'linear-gradient(to right, rgb(0, 0, 0), rgb(255, 255, 255))',
    shadow:'rgba(0, 0, 0, 0.25) 0px 2px 4px 0px',corners:[4,8,0,0],widths:[0,0,2,0],stroke:'rgb(0,0,0)'};
  await call('compare',{data});
  await call('apply',{selected:[],includeNew:true});
  const row=page.children.find(f=>f.type==='FRAME').children[0];
  assert.equal(row.fills.at(-1).type,'GRADIENT_LINEAR');
  assert.equal(row.effects[0].radius,4);
  assert.equal(row.topRightRadius,8);
  assert.equal(row.strokeBottomWeight,2);
  assert.equal(row.children[0].children[0].fontName.family,'Example');
});

test('a selected section resolves a single set and an implicit label requires a unique text property',async()=>{
  for(const mode of ['unique','ambiguous','explicit']){
    const {call,page,figma}=scene(),data=checkout();
    const main=figma.createComponent();
    main.variantProperties={Variant:'Primary',State:'Default'};
    const set=figma.combineAsVariants([main],page);
    set.name='Button';
    const label=set.addComponentProperty('Button Text','TEXT','Button');
    if(mode==='ambiguous')set.addComponentProperty('Hint','TEXT','');
    const button=data.screens[0].tree.children[0];
    button.axes=main.variantProperties;
    if(mode==='explicit')button.children[0].textProp='Title';
    page.selection=[{type:'SECTION',findAllWithCriteria:query=>query.types.includes('COMPONENT_SET')?[set]:[]}];
    await call('compare',{data});
    const mapped=await call('map',{name:'Button'});
    assert.equal(mapped.view.families[0].local.id,set.id);
    const result=await call('apply',{selected:[],includeNew:true});
    const instance=page.children.find(n=>n.type==='FRAME').children[0].children[0];
    if(mode==='unique'){
      assert.equal(await instance.getMainComponentAsync(),main);
      assert.equal(instance.componentProperties[label].value,'Place order');
    }else assert.match(result.message,/Local fallback/);
  }
});

test('typography and opacity round trip through sync and import with conflict detection',async()=>{
  const {call,page}=scene(),data=checkout(),button=data.screens[0].tree.children[0];
  button.children[0].spacing=0;
  const compare=async()=> (await call('compare',{data:structuredClone(data)})).view;
  await compare();
  await call('apply',{selected:[],includeNew:true});
  const instance=page.children.find(n=>n.type==='FRAME').children[0].children[0],label=instance.children[0];
  label.fontSize=20;
  label.lineHeight={unit:'PIXELS',value:24};
  label.letterSpacing={unit:'PIXELS',value:-0.25};
  instance.opacity=0.75;
  const plan=await compare();
  assert.equal(plan.rows.length,4);
  assert.ok(plan.rows.every(r=>r.kind==='pull' && r.canPull));
  const sent=await call('send',{selected:plan.rows.map(r=>r.i)});
  const imported=await call('review',{scope:'changes'});
  assert.deepEqual(imported.changes,sent.changes);
  for(const c of sent.changes){
    assert.equal(validFigmaStyle(c.prop,c.to),true);
    assert.equal(figmaStyleValue(button,c.prop),c.from);
  }
  Object.assign(button.children[0],{size:18,line:24,spacing:-0.25});
  button.opacity=0.75;
  const conflict=await compare();
  assert.equal(conflict.matched,3);
  assert.equal(conflict.rows[0].kind,'conflict');
  await call('apply',{selected:[conflict.rows[0].i]});
  assert.equal(label.fontSize,18);
  assert.equal((await compare()).rows.length,0);
  assert.equal((await call('review',{scope:'changes'})).changes.length,0);
  label.boundVariables.fontSize={id:'token'};
  label.fontSize=22;
  label.lineHeight={unit:'PERCENT',value:120};
  assert.equal((await compare()).rows.length,0);
});

test('unbound spacing uses CSS padding excluding inside strokes and leaves bound properties alone',async()=>{
  const {call,page}=scene(),data=rowFixture(),tree=data.screens[0].tree;
  tree.geometry.widths=[0,2,0,0];
  tree.geometry.stroke='rgb(0,0,0)';
  delete tree.tokens.gap;
  await call('compare',{data});
  await call('apply',{selected:[],includeNew:true});
  const row=page.children[0].children[0];
  row.paddingRight=22;
  row.paddingTop=45;
  row.itemSpacing=12;
  const plan=(await call('refresh')).view;
  assert.equal(plan.rows.length,2);
  const sent=await call('send',{selected:plan.rows.map(r=>r.i)});
  assert.deepEqual(Object.fromEntries(sent.changes.map(c=>[c.prop,c.to])),{'padding-right':'20px',gap:'12px'});
  for(const c of sent.changes)assert.equal(figmaStyleValue(tree,c.prop),c.from);
  assert.equal(JSON.stringify((await call('review',{scope:'changes'})).changes),JSON.stringify(sent.changes));
  row.itemSpacing=-5;
  assert.equal((await call('refresh')).view.rows.find(r=>r.prop==='gap').canPull,false);
});

test('review rejects unsupported CSS values and invalid dimensions',()=>{
  for(const [prop,value] of [['opacity','1.1'],['opacity','0'],['font-size','-1px'],['gap','-2px'],['padding-left','4px!important'],['width','24px'],['line-height','auto'],['letter-spacing',22]])
    assert.equal(validFigmaStyle(prop,value),false);
});

test('locate selects the exact nested layer in a pending review without applying edits',async()=>{
  const {call,page,figma}=scene(),data=checkout();
  await call('compare',{data});
  await call('apply',{selected:[],includeNew:true});
  const frame=page.children.find(n=>n.type==='FRAME');
  frame.parent=page;
  const layer=frame.children[0].children[0].children[0];
  layer.characters='Review me';
  const plan=(await call('refresh')).view;
  let focused;
  figma.viewport.scrollAndZoomIntoView=nodes=>{focused=nodes[0];};
  const response=await call('locate',{i:plan.rows[0].i});
  assert.equal(response.type,'located');
  assert.equal(focused,layer);
  assert.equal(page.selection[0],layer);
  assert.equal((await call('refresh')).view.rows.length,1);
});

test('returning a renamed Figma axis creates a reviewable variant draft and supports conflict resolution',async()=>{
  const {call,figma,page}=scene(),data=checkout(),button=data.screens[0].tree.children[0];
  button.variant='Size=Large, State=Default';
  button.axes={Size:'Large',State:'Default'};
  data.library={Button:{kind:'set',key:'test',properties:{State:'Interaction'}}};
  const members=['Default','Pressed','Hover'].map(Interaction=>{
    const main=figma.createComponent();
    main.variantProperties={Size:'Large',Interaction};
    return main;
  });
  const set=figma.combineAsVariants(members,page);
  set.addComponentProperty('Label','TEXT','');
  figma.importComponentSetByKeyAsync=async()=>set;
  const compare=async()=> (await call('compare',{data:structuredClone(data)})).view;
  await compare();
  await call('apply',{selected:[],includeNew:true});
  const instance=page.children.find(f=>f.type==='FRAME').children[0].children[0];
  instance.setProperties({Interaction:'Pressed'});
  const row=(await compare()).rows[0];
  assert.equal(row.canPull,true);
  const sent=(await call('send',{selected:[row.i]})).changes[0];
  assert.equal(sent.prop,'data-fs-variant');
  assert.equal(sent.to,'Size=Large, State=Pressed');
  assert.deepEqual((await call('review',{scope:'changes'})).changes[0],sent);
  assert.equal(variantDraft(button,sent).conflict,false);
  button.axes.State='Hover';
  button.variant='Size=Large, State=Hover';
  assert.equal(variantDraft(button,sent).conflict,true);
  const conflict=(await compare()).rows[0];
  assert.equal(conflict.kind,'conflict');
  const choice=(await call('send',{selected:[conflict.i]})).changes[0];
  assert.equal(choice.resolveFrom,button.variant);
  button.variant=variantDraft(button,choice).to;
  button.axes.State='Pressed';
  assert.equal((await compare()).matched,1);
  await call('apply',{selected:[]});
  assert.equal((await compare()).rows.length,0);
  assert.equal((await call('review',{scope:'changes'})).changes.length,0);
});

test('variant drafts reject extra axes, duplicate keys, and a different component',()=>{
  const node={component:'Button',variant:'Tone=Primary,Size = M'};
  const change={component:'Button',from:node.variant,to:'Size=L, Tone=Secondary'};
  assert.equal(variantDraft(node,change).to,'Tone=Secondary,Size = L');
  for(const to of ['Size=L','Size=L, Tone=A, Appearance=1','Tone=A,Tone=B','Tone=A,Size=L=bad'])
    assert.equal(variantDraft(node,{...change,to}),undefined);
  assert.equal(variantDraft(node,{...change,component:'Icon'}),undefined);
});

test('reorders uniquely named Auto Layout siblings in place and keeps Figma-only layers',async()=>{
  const {call,page,figma}=scene(),data=rowFixture(),tree=data.screens[0].tree;
  tree.box.w=184;
  tree.children=['one','two','three'].map((target,i)=>({
    ...structuredClone(tree.children[0]),target,name:target,selector:'[data-fs="'+target+'"]',
    box:{x:16+56*i,y:60,w:40,h:40},
  }));
  const compare=async()=> (await call('compare',{data:structuredClone(data)})).view;
  await compare();
  await call('apply',{selected:[],includeNew:true});
  const row=page.children[0].children[0],initial=row.children.slice();
  row.insertChild=(index,child)=>{
    row.children.splice(row.children.indexOf(child),1);
    row.children.splice(index,0,child);
  };
  function reorder(indices){
    tree.children=indices.map((i,j)=>({...tree.children[i],box:tree.children[j].box}));
  }
  reorder([2,0,1]);
  const push=(await compare()).rows[0];
  assert.equal(push.prop,'layer order');
  assert.equal(push.kind,'push');
  assert.equal(push.source,'three → one → two');
  await call('apply',{selected:[push.i]});
  assert.equal(row.children[0],initial[2]);
  assert.equal((await compare()).rows.length,0);
  row.insertChild(0,initial[1]);
  const pull=(await compare()).rows[0];
  assert.equal(pull.kind,'pull');
  assert.equal(pull.canPull,false);
  reorder([1,0,2]);
  const conflict=(await compare()).rows[0];
  assert.equal(conflict.kind,'conflict');
  const extra=figma.createFrame();
  row.appendChild(extra);
  const stale=await call('apply',{selected:[conflict.i]});
  assert.equal(stale.type,'plan');
  assert.match(stale.view.warnings.join(' '),/1 added/);
  assert.equal(stale.view.rows.length,0);
  assert.equal(row.children.at(-1),extra);
  assert.equal(row.children[0],initial[1]);
});

test('reviewed additions and removals keep survivors, archive originals, and roll back an interrupted insert',async()=>{
  const {call,page}=scene(),data=rowFixture(),tree=data.screens[0].tree;
  function setTargets(keys){
    const item=tree.children[0];
    tree.box.w=16+keys.length*56;
    tree.children=keys.map((target,i)=>({...item,target,name:target,selector:'.'+target,box:{x:16+i*56,y:60,w:40,h:40}}));
  }
  setTargets(['left','middle','right']);
  const compare=async()=> (await call('compare',{data:structuredClone(data)})).view;
  await compare();
  await call('apply',{selected:[],includeNew:true});
  const row=page.children[0].children[0],original=row.children.slice();
  setTargets(['right','replace','left']);
  const plan=await compare();
  assert.equal(plan.warnings.length,0);
  assert.equal(plan.rows.length,1);
  assert.equal(plan.rows[0].source,'Add replace · Archive middle');
  await call('apply',{selected:[]});
  assert.equal(row.children[1],original[1]);
  const insert=row.insertChild;
  row.insertChild=(i,c)=>{if(c.name==='replace')throw Error('Interrupted');insert(i,c);};
  const failed=await call('apply',{selected:[plan.rows[0].i]});
  assert.match(failed.message,/Interrupted/);
  assert.deepEqual(row.children.map(c=>c.id),original.map(c=>c.id));
  row.insertChild=insert;
  const done=await call('apply',{selected:[plan.rows[0].i]});
  assert.equal(done.view.rows.length,0);
  assert.equal(done.view.warnings.length,0);
  assert.equal(row.children[0],original[2]);
  assert.equal(row.children[1].name,'replace');
  assert.equal(row.children[2],original[0]);
  assert.equal(original[1].parent.visible,false);
  assert.match(original[1].parent.name,/Archived/);
});

test('linked screens review names, dimensions, positions, navigation and reversible removal',async()=>{
  const {call,page}=scene(),data=checkout();
  const first=data.screens[0];
  first.x=40;first.y=30;
  const second={...structuredClone(first),id:'receipt',title:'Receipt',x:500};
  data.screens.push(second);
  const compare=async()=> (await call('compare',{data:structuredClone(data)})).view;
  const apply=async rows=>call('apply',{selected:rows.map(r=>r.i),includeNew:true});
  await compare();
  await apply([]);
  const frame=page.children.find(n=>n.name==='Brew / Checkout'),initialX=frame.x;
  const receipt=page.children.find(n=>n.name==='Brew / Receipt');
  first.title='Confirm';
  first.width=380;
  first.x+=70;
  first.links=[{target:'place',to:'receipt'}];
  const plan=await compare();
  assert.deepEqual(plan.rows.map(r=>r.prop).join(','),'screen name,screen size,screen position,prototype link');
  await apply(plan.rows);
  assert.equal(frame.name,'Brew / Confirm');
  assert.equal(frame.width,380);
  assert.equal(frame.x,initialX+70);
  const button=frame.children[0].children[0];
  assert.equal(button.reactions[0].actions[0].destinationId,receipt.id);
  assert.equal((await compare()).rows.length,0);
  first.links=[];
  await apply((await compare()).rows);
  assert.equal(button.reactions.length,0);
  data.screens.pop();
  assert.equal((await compare()).rows.length,0);
  data.complete=true;
  const removal=await compare();
  assert.equal(removal.rows[0].prop,'archive screen');
  await apply(removal.rows);
  assert.equal(receipt.visible,false);
  data.screens.push(second);
  const restore=await compare();
  assert.equal(restore.rows[0].prop,'restore screen');
  await apply(restore.rows);
  assert.equal(receipt.visible,true);
});

test('a reviewed move between sibling stacks keeps the original Figma object',async()=>{
  const {call,page}=scene(),data=checkout();
  const row=(name,y,keys)=>{
    const tree=rowFixture().screens[0].tree;
    tree.name=name;tree.selector='.'+name;tree.target=name;tree.box.y=y;
    tree.box.w=16+keys.length*56;
    tree.children=keys.map((key,i)=>({...tree.children[0],name:key,target:key,selector:'.'+key,box:{x:16+i*56,y:60,w:40,h:40}}));
    return tree;
  };
  const tree=data.screens[0].tree;
  tree.children=[row('top',0,['a','b']),row('bottom',170,['c','d'])];
  const compare=async()=> (await call('compare',{data:structuredClone(data)})).view;
  await compare();
  await call('apply',{selected:[],includeNew:true});
  const [first,last]=page.children[0].children[0].children;
  const original=first.children[1];
  tree.children=[row('top',0,['a']),row('bottom',170,['c','b','d'])];
  const review=await compare();
  assert.ok(review.rows.some(r=>r.prop==='move layers'),JSON.stringify(review));
  await call('apply',{selected:review.rows.map(r=>r.i)});
  assert.equal(last.children[1],original);
  assert.equal(first.children.length,1);
  assert.equal((await compare()).rows.length,0);
});

test('cancelling a stalled send also discards queued previews and permits a fresh connection',async()=>{
  const sent=[];
  const socket={readyState:1,bufferedAmount:1e6,send:part=>sent.push(part)};
  const first=transfer(socket);
  const pending=[first.send({type:'project'}),first.send({type:'inventory'})];
  await new Promise(resolve=>setImmediate(resolve));
  first.cancel();
  await Promise.all(pending.map(p=>assert.rejects(p,/Connection lost/)));
  assert.deepEqual(sent,[]);
  socket.bufferedAmount=0;
  const next=transfer(socket,()=>{},'abcdef0123456789');
  await next.send({data:'🙂'.repeat(300000)});
  assert.ok(sent.length>1);
  assert.ok(sent.every(part=>part.startsWith('abcdef0123456789')));
  assert.equal(next.receive(sent[0].slice(16)),null);
  assert.throws(()=>next.receive('invalid'),/Unreadable/);
  assert.throws(()=>next.receive(sent[1].slice(16)),/Incomplete/);
});

test('stalled sockets time out and the next explicit send can succeed',async t=>{
  t.mock.timers.enable({apis:['Date','setTimeout'],now:1});
  const sent=[];
  const socket={readyState:1,bufferedAmount:1e6,send:part=>sent.push(part)};
  const wire=transfer(socket);
  const blocked=wire.send({type:'project'});
  await Promise.resolve();
  t.mock.timers.tick(30001);
  await assert.rejects(blocked,/stalled/);
  socket.bufferedAmount=0;
  await wire.send({type:'retry'});
  assert.deepEqual(sent,['{"type":"retry"}']);
});
