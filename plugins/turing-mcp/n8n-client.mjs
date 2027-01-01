// Streamable HTTP, one session per host request. No redirect, reconnect, fallback or retry.
import {check} from './access.mjs'
const protocol='2025-06-18'
const allowed=['search_workflows','get_workflow_details','execute_workflow','get_workflow_execution']
const valid=(v)=>check(v,'N8N_PROTOCOL')

async function receive(response,id){
 const type=response.headers.get('content-type')?.split(';')[0].trim().toLowerCase()
 const stream=type==='text/event-stream'
 valid(stream||type==='application/json')
 const decoder=new TextDecoder('utf-8',{fatal:true})
 let size=0,buffer=''
 function read(data){
  const rpc=JSON.parse(data)
  valid(rpc?.jsonrpc==='2.0')
  if(stream&&rpc.method?.startsWith('notifications/')&&rpc.id===undefined)return
  valid(rpc.id===id)
  check(!rpc.error&&rpc.result&&typeof rpc.result==='object','N8N_RPC_ERROR')
  return rpc.result
 }
 for await(const chunk of response.body){
  check((size+=chunk.length)<=4_194_304,'N8N_RESPONSE_LIMIT')
  buffer+=decoder.decode(chunk,{stream:true})
  if(!stream)continue
  const events=buffer.split(/\r?\n\r?\n/)
  buffer=events.pop()
  for(const event of events){
   const data=event.split(/\r?\n/).filter(s=>s.startsWith('data:')).map(s=>s.slice(5).trimStart()).join('\n')
   if(data){
    const result=read(data)
    if(result)return result
   }
  }
 }
 valid(!stream)
 return read(buffer+decoder.decode())
}

export async function connect(endpoint,token,guard){
 const headers={'Content-Type':'application/json',Accept:'application/json, text/event-stream',Authorization:'Bearer '+token}
 let sequence=0
 async function post(method,params){
  guard()
  const id=method==='notifications/initialized'?undefined:++sequence
  const response=await fetch(endpoint,{method:'POST',headers,signal:AbortSignal.timeout(12000),
   body:JSON.stringify({jsonrpc:'2.0',id,method,params}),redirect:'error',cache:'no-store'})
  try{
   check(response.ok,'N8N_HTTP_ERROR')
   if(!id)return
   const result=await receive(response,id)
   if(id===1){
    valid(['2025-03-26',protocol,'2025-11-25'].includes(result.protocolVersion)&&result.capabilities?.tools)
    headers['MCP-Protocol-Version']=result.protocolVersion
    const session=response.headers.get('mcp-session-id')
    if(session!==null){
     valid(/^[!-~]{1,512}$/.test(session))
     headers['MCP-Session-Id']=session
    }
   }
   return result
  }finally{await response.body?.cancel().catch(()=>{})}
 }
 await post('initialize',{protocolVersion:protocol,capabilities:{},clientInfo:{name:'turing-mcp',version:'1.0.0'}})
 await post('notifications/initialized',{})
 const registry=new Map()
 let cursor
 for(let page=0;page<5;page++){
  const {tools,nextCursor}=await post('tools/list',{cursor})
  valid(Array.isArray(tools))
  for(const {name,inputSchema} of tools){
   if(!allowed.includes(name))continue
   valid(!registry.has(name))
   registry.set(name,inputSchema?.properties??{})
  }
  if(!nextCursor)break
  valid(typeof nextCursor==='string'&&nextCursor.length<2048)
  cursor=nextCursor
 }
 function supports(name,...keys){
  const entry=registry.get(name)
  check(entry&&keys.every(k=>Object.hasOwn(entry,k)),'N8N_TOOL_UNSUPPORTED')
  return entry
 }
 return {
  supports,
  async call(name,args){
   supports(name,...Object.keys(args))
   const reply=await post('tools/call',{name,arguments:args})
   check(!reply.isError,'N8N_TOOL_ERROR')
   if(reply.structuredContent)return reply.structuredContent
   const [item]=reply.content??[]
   valid(item?.type==='text')
   return JSON.parse(item.text)
  }
 }
}
