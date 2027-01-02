import fs from 'node:fs'
import path from 'node:path'
import {createHash,randomBytes} from 'node:crypto'
import {fold,text} from './installed.mjs'
import {check} from './access.mjs'
import {connect} from './n8n-client.mjs'

const object=v=>v!==null&&typeof v==='object'&&!Array.isArray(v)
const fields=(v,keys)=>object(v)&&Object.keys(v).every(k=>keys.includes(k))
const digest=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex')
const id=s=>typeof s==='string'&&/^[\w-]{1,128}$/.test(s)
const secret=/\b(?:bearer\s+|sk-[\w-]{16}|gh[pousr]_|eyJ[\w-]+\.)|(?:token|password|secret|authorization|api[-_ ]?key)\s*[:=]|-----BEGIN |:\/\/[^/\s]*@/i
const label=s=>typeof s==='string'&&s.trim()&&s.length<=160&&!/[\0-\x1f\x7f]/.test(s)&&!secret.test(s)
const ticketId=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v)
const valid=v=>check(v,'N8N_PROFILE')
const current=v=>check(v,'N8N_TICKET_INVALID')

function safePayload(v,depth=0){
 check(depth<10)
 if(typeof v==='string')check(!secret.test(v))
 if(typeof v==='number')check(Number.isFinite(v))
 if(v&&typeof v==='object')for(const [key,value] of Object.entries(v)){
  check(!/token|password|secret|auth|credential|cookie|key|headers|__proto__|constructor|prototype/i.test(key))
  safePayload(value,depth+1)
 }
}
function argumentsFor(r){
 const {workflowId,executionMode,triggerNodeName,inputs}=r
 check(id(workflowId)&&id(r.versionId)&&['manual','production'].includes(executionMode))
 const args={workflowId,executionMode}
 if(triggerNodeName!==undefined){
  check(label(triggerNodeName))
  args.triggerNodeName=triggerNodeName
 }
 if(inputs!==undefined){
  check(triggerNodeName&&object(inputs))
  safePayload(inputs)
  if(inputs.type==='chat')check(fields(inputs,['type','chatInput'])&&typeof inputs.chatInput==='string'&&inputs.chatInput.trim())
  else if(inputs.type==='form')check(fields(inputs,['type','formData'])&&object(inputs.formData))
  else{
   const data=inputs.webhookData
   check(inputs.type==='webhook'&&fields(inputs,['type','webhookData'])&&fields(data,['method','query','body']))
   if(data.method!==undefined)check(['GET','POST','PUT','DELETE','PATCH','HEAD','OPTIONS'].includes(data.method))
   if(data.body!==undefined)check(object(data.body))
   if(data.query!==undefined)check(object(data.query)&&Object.values(data.query).every(x=>typeof x==='string'))
  }
  args.inputs=inputs
 }
 return args
}

function directory(dir){
 valid(path.isAbsolute(dir)&&!/^[/\\]{2}/.test(dir)&&fs.lstatSync(dir).isDirectory()&&fold(fs.realpathSync.native(dir))===fold(dir))
}
function profileAt(dir,{projectId,root}){
 directory(dir)
 const file=path.join(dir,'n8n.json')
 const profile=JSON.parse(text(file,65536))
 valid(Array.isArray(profile)&&profile.length<=128)
 const matches=profile.filter(p=>p?.projectId===projectId&&typeof p.root==='string'&&fold(p.root)===fold(root))
 valid(matches.length===1)
 const p=matches[0]
 valid(fields(p,['projectId','root','endpoint','workflows'])&&typeof p.endpoint==='string')
 const url=new URL(p.endpoint)
 valid(p.endpoint===url.origin+'/mcp-server/http'&&
  (url.protocol==='https:'||url.protocol==='http:'&&['127.0.0.1','[::1]'].includes(url.hostname)))
 valid(Array.isArray(p.workflows)&&p.workflows.length>=1&&p.workflows.length<=200)
 const ids=new Set()
 for(const w of p.workflows){
  valid(fields(w,['id','manual','production'])&&id(w.id)&&!ids.has(w.id))
  ids.add(w.id)
  for(const mode of ['manual','production'])if(w[mode]!==undefined)valid(id(w[mode]))
 }
 return p
}
function summary(w,token){
 const live=w.publicationStatus?w.publicationStatus.liveVersionId:w.activeVersionId
 return {workflowId:w.id,name:label(w.name)&&!w.name.includes(token)?w.name:null,
  active:w.active===true,versionId:id(w.versionId)?w.versionId:null,liveVersionId:id(live)?live:null}
}
function record(dir,ticket){
 const base=path.join(dir,'n8n-receipts')
 function file(kind){
  directory(base)
  return path.join(base,ticket+'.'+kind)
 }
 return {
  write(kind,value){
   if(kind==='preview'&&!fs.existsSync(base))fs.mkdirSync(base,{mode:0o700})
   fs.writeFileSync(file(kind),JSON.stringify(value),{flag:'wx',mode:0o600,flush:true})
  },
  read(kind){
   try{return JSON.parse(text(file(kind),2048))}catch{throw Error('N8N_TICKET_INVALID')}
  },
  claimed(){return fs.existsSync(file('claim'))}
 }
}
const keys=['action','workflowId','executionMode','triggerNodeName','inputs','versionId']
const schemas={plan:['action'],targets:['action'],search:['action','searchText'],details:['action','workflowId'],
 preview:keys,execute:[...keys,'ticket','confirm'],status:['action','ticket','executionId','workflowId']}

// Only n8n-run supplies the local trust context. None of it comes from workflow files.
export async function runInstance(input,{dir,authorize,getToken,now=Date.now}){
 check(fields(input,['projectId','root','query','request','selection']))
 const {query,request:r}=input
 check(typeof query==='string'&&query.trim()&&query.length<=4096&&object(r)&&typeof r.action==='string'&&
  Object.hasOwn(schemas,r.action)&&fields(r,schemas[r.action]))
 const action=r.action
 const auth=digest(authorize())
 if(action==='plan')return {status:'offline',connected:false,executed:false}
 if(action==='search')check(label(r.searchText))
 else if(action!=='targets')check(id(r.workflowId))
 if(action==='status')check(ticketId(r.ticket)&&id(r.executionId))
 if(action==='execute')check(ticketId(r.ticket)&&r.confirm===true,'N8N_CONFIRM_REQUIRED')
 const args=['execute','preview'].includes(action)?argumentsFor(r):undefined
 let profile
 try{profile=profileAt(dir,input)}catch{throw Error('N8N_PROFILE')}
 const allowed=profile.workflows.find(w=>w.id===r.workflowId)
 if(!['search','targets'].includes(action))check(allowed,'N8N_NOT_ALLOWED')
 if(args)check(allowed[r.executionMode]===r.versionId,'N8N_VERSION_NOT_ALLOWED')
 const token=getToken()
 check(typeof token==='string'&&/^[a-zA-Z0-9._~+/-]{12,8192}={0,2}$/.test(token),'N8N_TOKEN_REQUIRED')
 check(!JSON.stringify(r).includes(token))
 // The local Manager may list allowed IDs only after this project's full host checks.
 // Pin the selected instance before the first HTTP request, including read-only inspection.
 const selection=digest([profile,auth,digest(token)])
 if(action==='targets'){
  check(!JSON.stringify(profile).includes(token),'N8N_PROFILE')
  return {status:'offline',selection,origin:new URL(profile.endpoint).origin,
   workflows:profile.workflows.map(({id,manual})=>({id,manual:manual??null}))}
 }
 if(input.selection!==undefined)check(input.selection===selection,'STALE_AUTHORIZATION')
 const binding=digest([profile,auth,digest(token),r.workflowId])
 const payload=digest([args,r.versionId])
 const ticket=r.ticket??randomBytes(32).toString('hex')
 const journal=record(dir,ticket)
 function guard(){
  check(getToken()===token&&digest(profileAt(dir,input))===digest(profile),'STALE_AUTHORIZATION')
 }
 function recheck(){
  check(digest(authorize())===auth,'STALE_AUTHORIZATION')
  guard()
 }
 function validateTicket(){
  const stored=journal.read('preview')
  current(stored.binding===binding&&stored.payload===payload&&stored.expiresAt>now()&&
    stored.expiresAt<=now()+300000&&!journal.claimed())
 }
 if(action==='execute')validateTicket()
 if(action==='status'){
  const saved=journal.read('started')
  current(saved.binding===binding&&saved.executionId===r.executionId)
 }
 const client=await connect(profile.endpoint,token,guard)
 if(action==='search'){
  const schema=client.supports('search_workflows','query','limit')
  const result=await client.call('search_workflows',{query:r.searchText,limit:200,
   ...(schema.availableInMCP?{availableInMCP:true}:{})})
  check(Array.isArray(result?.data),'N8N_PROTOCOL')
  const items=result.data.filter(w=>w&&profile.workflows.some(a=>a.id===w.id)&&
   w.availableInMCP!==false&&!w.isArchived).map(w=>summary(w,token))
  recheck()
  return {status:'listed',items,partial:result.data.length>=200||result.count>result.data.length}
 }
 const {workflowId,versionId,executionMode,executionId}=r
 if(action==='status'){
  const {execution:e}=await client.call('get_workflow_execution',{workflowId,executionId,includeData:false})
  check(e?.id===executionId&&e.workflowId===workflowId,'N8N_PROTOCOL')
  recheck()
  const status=['new','running','waiting','canceled','crashed','error','success'].includes(e.status)?e.status:'unknown'
  return {workflowId,executionId,status,completed:['success','error','canceled','crashed'].includes(status)}
 }
 const {workflow:w}=await client.call('get_workflow_details',{workflowId})
 check(w?.id===workflowId&&!w.isArchived&&w.availableInMCP!==false,'N8N_NOT_ALLOWED')
 const info=summary(w,token)
 if(action==='details'){
  recheck()
  return {status:'inspected',...info}
 }
 client.supports('execute_workflow',...Object.keys(args))
 check(w.canExecute!==false,'N8N_NOT_ALLOWED')
 if(executionMode==='production'){
  check(info.active&&info.liveVersionId===versionId&&(!w.publicationStatus||
    w.publicationStatus.status==='published'),'N8N_VERSION_CHANGED')
 }else check(info.versionId===versionId,'N8N_VERSION_CHANGED')
 check(!(w.triggerCount>1&&!r.triggerNodeName),'N8N_TRIGGER_REQUIRED')
 recheck()
 if(action==='preview'){
  const expiresAt=now()+300000
  journal.write('preview',{binding,payload,expiresAt})
  return {status:'awaiting_confirmation',ticket,expiresAt,workflowId,executionMode,versionId,
   triggerNodeName:r.triggerNodeName,inputType:r.inputs?.type,payload,executed:false}
 }
 validateTicket()
 try{journal.write('claim',{at:now()})}catch{throw Error('N8N_TICKET_INVALID')}
 // A timeout may mean the server already started the job. Never retry or remove a claim.
 try{
  const job=await client.call('execute_workflow',args)
  if(job.status==='error'&&job.executionId===null)return {status:'rejected',workflowId,retry:false}
  check(job.status==='started'&&id(job.executionId)&&job.executionId!==token)
  journal.write('started',{binding,executionId:job.executionId})
  return {status:'started',executionId:job.executionId,workflowId,completed:false}
 }catch{throw Error('N8N_EXECUTION_UNCERTAIN')}
}
