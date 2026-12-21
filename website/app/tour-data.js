// The guide uses the real host with a local transport. Agent presence and task changes are simulated in memory.
{
 const read=window.fetch.bind(window)
 const json=value=>Response.json(value)
 const agentDemo=new URLSearchParams(location.search).has('agent-demo')
 const agent={id:'brew-demo-agent',name:'Demo agent',kind:'agent',listening:true,color:'#257f73',view:'prototype'}
 const store={comments:agentDemo?[]:[{
  id:'pickup',text:'Can we show the pickup time here?',author:'Alex',
  anchor:{view:'prototype',screen:'cart',x:.55,y:.45},created:'2026-12-15T12:00:00Z',replies:[]
 }]}
 let events
 function emit(type,data){
  events?.dispatchEvent(new MessageEvent(type,{data:JSON.stringify(data)}))
 }
 window.EventSource=class extends EventTarget {
  constructor(){
   super()
   events=this
   if(agentDemo)setTimeout(()=>emit('presence',agent),0)
  }
  close(){if(events===this)events=null}
 }
 window.fetch=async(input,init={})=>{
  const url=new URL(input.url||input,location.href)
  const key=url.pathname.split('/__fs/')[1]
  const method=init.method||input.method||'GET'
  if(agentDemo&&key==='comments'&&method==='POST'){
   const {applyOps}=await import(new URL('comments-core.js',location.href).href)
   const {ops}=JSON.parse(init.body)
   applyOps(store,ops)
   for(const op of ops){
    if(op.op==='send')setTimeout(()=>{
     applyOps(store,[{op:'task',id:op.id,status:'working',by:agent.name}])
     emit('comments',{})
    },800)
   }
   return json({ok:true,store})
  }
  if(method!=='GET')return json({ok:false})
  if(!key)return read(input,init)
  if(['manifest','components','tokens','docs'].includes(key))return read('__fs/'+key+'.json')
  if(key==='board')return json({board:await (await read('flowstage.board.json')).json(),errs:[],local:false,editable:false})
  if(key==='session')return json({local:true})
  if(key==='comments')return json({store})
  if(key==='export')return json({needsBuild:false,pictures:false,chrome:true,comments:1,running:false,last:null,published:[]})
  if(key==='publish')return json({jobs:{},sites:{}})
  return json({})
 }
}
