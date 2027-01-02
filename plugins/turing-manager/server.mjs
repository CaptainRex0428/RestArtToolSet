import {workflowStore} from './workflow-store.mjs'
import {workflowController,workflowErrors} from './workflow-dispatch.mjs'
import {runController,runErrors} from './n8n-panel.mjs'
import {reconcileAgents} from './agent-projection.mjs'
import {launchPlan,saveLaunch,readLaunchSettings} from './launch-settings.mjs'
import {launchCapabilities} from './launch-policy.mjs'
import {usagePlan,saveUsage} from './usage-settings.mjs'
import {packErrors,packService} from './pack-service.mjs'
import {featurePackages} from './project-policy.mjs'
import {knowledgeManager,knowledgeErrors,inspectAddress} from './knowledge.mjs'
import {localView} from './local.mjs'
import {offlineHost} from './offline-host.mjs'
import {createUpdater} from './updates.mjs'
import {inspectManifest,requirementsStatus} from './requirements.mjs'
import {text} from './installed.mjs'
import {folderController,tempController} from './folders.mjs'
import {moveController} from './moves.mjs'
import {createServer} from 'node:http'
import {randomBytes} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {spawn,execFile} from 'node:child_process'
import path from 'node:path'
import {workspaceManager,projectSnapshot,workspaceErrors} from './workspace.mjs'
import {inventory,safeInfo,packageMenu,runtime,cli,sync,distillStatus,catalogQuery,installPlan,install} from './market.mjs'
import {discoverCodexProjects,mergeCodexSnapshots} from './codex-projects.mjs'

const nonce=()=>randomBytes(32).toString('hex')
const check=(ok,message='INPUT')=>{if(!ok)throw Error(message)}
const only=(v,keys)=>check(v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).every(k=>keys.includes(k)))
const pages=['projects','matrix','plugins','settings','assets','roots','knowledge','hub','workbench','graph']
const host='127.0.0.1'
const idle=60*60*1000
const safeErrors=['FLOW_STORAGE','FLOW_CONFLICT',...workflowErrors,...runErrors,...knowledgeErrors,'TEMP_PICK','TEMP_UNAVAILABLE',...packErrors,'KNOWLEDGE_URL','KNOWLEDGE_MARKET','KNOWLEDGE_KEY','KNOWLEDGE_SAVE','KNOWLEDGE_READ','KNOWLEDGE_TEST','GIT','STORAGE','TLS','REMOTE','FOLDER_OPEN','PINNED','RECOVERY','NETWORK','MOVE_BUSY','MOVE_INVALID','MOVE_UNSAFE','MOVE_OVERRIDE','MOVE_OVERLAP','MOVE_STALE','MOVE_BLOCKED','MOVE_CANCELLED','MOVE_RECOVERY','MOVE_NO_SPACE','MOVE_CONFIRM','MOVE_LOCKED',...workspaceErrors,'ACCESS','INPUT','SOURCE','FAILED','TIMEOUT','COMPAT','SYNC','STALE','BUSY','CLI','AUTO_STOP','AUTO_BASE','AUTO_SCOPE','AUTO_ACTIVE']
function launch(url){
 const [exe,args]=process.platform==='win32'?[path.join(process.env.SystemRoot||'C:\\Windows','explorer.exe'),[url]]:process.platform==='darwin'?['/usr/bin/open',[url]]:['/usr/bin/xdg-open',[url]]
 return new Promise(resolve=>{
  const child=spawn(exe,args,{windowsHide:true,shell:false,stdio:'ignore'})
  child.on('error',()=>resolve(false))
  child.on('spawn',()=>{child.unref();resolve(true)})
 })
}

// Fixed native picker. Only the selected path is returned to the input field.
// No browser data goes into the PowerShell program or command-line options.
const nativePicker=process.platform!=='win32'?null:()=>new Promise((resolve,reject)=>{
 const exe=path.join(process.env.SystemRoot||'C:\\Windows','System32/WindowsPowerShell/v1.0/powershell.exe')
 const script=[
  "$ErrorActionPreference='Stop'",
  "Add-Type -AssemblyName System.Windows.Forms",
  "$dialog=New-Object System.Windows.Forms.FolderBrowserDialog",
  "$dialog.ShowNewFolderButton=$false",
  "try {if($dialog.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK){[Console]::Write([Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($dialog.SelectedPath)))}} finally {$dialog.Dispose()}"
 ].join(';')
 execFile(exe,['-NoProfile','-NonInteractive','-STA','-Command',script],{shell:false,windowsHide:true,timeout:110000,maxBuffer:16384},(err,out)=>{
  if(err)return reject(Error('TEMP_PICK'))
  resolve(out?Buffer.from(out.trim(),'base64').toString('utf8'):null)
 })
})

function updateView(updater,args){
 const state=updater.status()
 check(!state.busy,'BUSY')
 if(args?.action==='policy'){
  only(args,['action','intervalHours','autoUpdate'])
  check([0,1,6,12,24].includes(args.intervalHours)&&typeof args.autoUpdate==='boolean')
  check(args.intervalHours!==0||!args.autoUpdate)
  return {action:'policy',before:{intervalHours:state.intervalHours,autoUpdate:state.autoUpdate},
   after:{intervalHours:args.intervalHours,autoUpdate:args.autoUpdate}}
 }
 only(args,['action','ids','revision'])
 const {action,ids,revision}=args
 check(action==='updateAll'||action==='newPlugin')
 check(typeof revision==='string'&&revision&&revision===state.revision,'STALE')
 check(!state.lastError&&!state.blocked&&!state.restart,state.blocked||'STALE')
 const available=action==='updateAll'?state.updates:state.newPlugins
 check(Array.isArray(ids)&&ids.length>0&&ids.length===new Set(ids).size)
 check(action==='updateAll'?ids.length===available.length:ids.length===1&&!state.updates.length&&!featurePackages.includes(ids[0]))
 const targets=ids.map(id=>{
  const row=available.find(x=>x.id===id)
  check(typeof id==='string'&&row,'STALE')
  return {id,installed:row.installed||null,version:row.version}
 })
 return {action,revision,targets}
}

const hubFiles=['hub.html','hub.css','hub.js']
function readPage(knowledge,data){
 only(data,['action','ticket'])
 check(data.action==='page'&&typeof data.ticket==='string'&&/^[a-f0-9]{32}$/.test(data.ticket))
 return knowledge.page(data.ticket)
}

// A direct Hub launch has no project snapshot, updater or write endpoints.
async function readerSession(site){
 const knowledge=knowledgeManager(runtime,sync,site)
 let fragment='error'
 try{
  const view=await knowledge.status()
  if(!view.blocked)fragment=view.localTicket||'missing'
 }catch{}
 return {fragment,expire(){},request(body){
  only(body,['op','data'])
  check(body.op==='knowledge')
  return readPage(knowledge,body.data)
 }}
}

function controller(input,now,updater,openFolder,pickFolder,site){
 const knowledge=knowledgeManager(runtime,sync,site)
 const workflows=workflowController({now})
 const runs=runController({load:knowledge.workflows,now})
 const moves=moveController({now})
 const folders=folderController(moves,openFolder)
 const temporary=tempController({read:sync,launch:openFolder,pick:pickFolder,now})
 const packages=packService({sync,catalog:catalogQuery,now})
 const ws=workspaceManager({runtime,cli,now,discover:()=>mergeCodexSnapshots(discoverCodexProjects(),input.supplied)})
 if(input.snapshot)ws.receive(input.snapshot)
 async function overlap(projectId,root){
  const {sidebar}=await ws.run({op:'sidebar'})
  if(!sidebar)return false
  const state=await sync('private_status',{})
  const owner=state.projects.find(p=>p.projectId===projectId)
  const norm=r=>path.resolve(r).toLowerCase()
  const base=norm(root)
  return sidebar.projects.some(p=>p.projectId!==owner?.sidebarId&&p.rootPaths.some(r=>norm(r)===base||norm(r).startsWith(base+path.sep)||base.startsWith(norm(r)+path.sep)))
 }
 let review
 const summarize=async()=>{
  const local=inventory(),info=safeInfo(local),available=!!runtime('sync')
  const {sidebar}=await ws.run({op:'sidebar'})
  let bound=available&&!info.managed?false:null
  if(available&&!info.managed){
   try{
    const roots=await sync('roots_status',{})
    bound=roots.valid===true
   }catch{}
  }
  return {...info,featureIds:featurePackages,packs:packageMenu(local),available,sidebar,bound,page:input.page,currentId:input.currentId}
 }
 async function request(body){
  only(body,['op','data'])
  const {op,data={}}=body
  if(op==='workflowStore')return workflowStore(data)
  if(op==='workflow')return workflows.request(data)
  if(op==='n8n')return runs.request(data)
  if(op==='updates'){
   only(data,['action'])
   check(data.action==='status'||data.action==='check')
   if(data.action==='check')return updater.check()
   return updater.status()
  }
  if(op==='local'){
   only(data,['index','lineage','rootIndex','marketOnly','days','sidebarOnly','view'])
   if(data.view!==undefined)check(['projects','plugins','knowledge'].includes(data.view))
   if(data.sidebarOnly!==undefined)check(typeof data.sidebarOnly==='boolean')
   if(data.days!==undefined)check([0,7,30,90].includes(data.days))
   for(const id of [data.index,data.lineage])check(id===undefined||typeof id==='string'&&/^[a-f0-9]{24}$/.test(id))
   if(data.rootIndex!==undefined)check(data.lineage&&Number.isSafeInteger(data.rootIndex)&&data.rootIndex>=0&&data.rootIndex<32)
   check(!data.index||!data.lineage||data.index===data.lineage)
   const {sidebar}=await ws.run({op:'sidebar'})
   let verified=[]
   try{verified=inventory().rows}catch{}
   const marketOnly=data.marketOnly===undefined?true:data.marketOnly===true||!!data.index||!!data.lineage
   return localView({sidebar,supplied:input.supplied,sidebarOnly:data.sidebarOnly,days:data.days,focus:input.currentId,index:data.index,verified,lineage:data.lineage,rootIndex:data.rootIndex,marketOnly,distill:distillStatus,view:data.view,mirror:knowledge.graph,
    sync:verified.some(r=>r.id==='turing-sync'&&r.status==='ready')?sync:null})
  }
  if(op==='knowledge'){
   if(['status','mirror'].includes(data?.action))runs.cancel()
   if(data?.action==='status'){only(data,['action']);return knowledge.status()}
   if(data?.action==='page')return readPage(knowledge,data)
   if(data?.action==='browse'||data?.action==='online'){
    only(data,['action','revision'])
    return knowledge[data.action](data.revision)
   }
   if(data?.action==='inspect'){
    only(data,['action','url','provider','auth','credentialRef','convert'])
    check(data.convert===undefined||data.convert===true)
    return inspectAddress(data)
   }
   if(data?.action==='probe'&&data.args){
    only(data,['action','revision','confirm','args'])
    only(data.args,['url','provider','auth','credentialRef','keyPath','revision','branch'])
    check(data.confirm===true&&data.args.revision===data.revision)
    return knowledge.probe(data.revision,data.args)
   }
   if(data?.action==='cancel'){
    only(data,['action','ticket'])
    if(review?.type==='knowledge'&&data.ticket===review.ticket)review=null
    return {cancelled:true}
   }
   if(data?.action==='mirror'){
    only(data,['action','revision','confirm','includeSite'])
    check(data.confirm===true&&(data.includeSite===undefined||typeof data.includeSite==='boolean'))
    return knowledge.mirror(data.revision,data.includeSite===true)
   }
   only(data,['action','revision','confirm'])
   check(data.action==='probe'&&data.confirm===true)
   return knowledge.probe(data.revision)
  }
  if(op==='launch'){
   only(data,[])
   let capabilities
   try{capabilities=await launchCapabilities()}catch{}
   const reason=['missingCli','requiresVerification'].includes(capabilities?.reason)?capabilities.reason:'unverified'
   const host=['local','independent'].includes(capabilities?.host)?capabilities.host:'unknown'
   const checked=reason==='requiresVerification'&&host!=='unknown'
   return {...readLaunchSettings(),reason,host,archive:checked&&capabilities.archive===true,delete:checked&&capabilities.delete===true}
  }
  if(op==='summary')return summarize()
  if(op==='requirements'){
   only(data,[])
   const rows=inventory().rows
   const reports=[requirementsStatus('turing-manager','0.20.0')]
   for(const row of rows){
    if(row.status!=='ready'||row.id==='turing-manager')continue
    const doc=JSON.parse(text(path.join(path.dirname(row.file),'requirements.json'),65536))
    reports.push(inspectManifest(doc,row.id,row.version))
   }
   return {reports}
  }
  if(op==='packages'){
   if(data.op==='confirm')ws.invalidate()
   return packages.request(data)
  }
  if(op==='workspace')return ws.run(data)
  if(op==='temp')return temporary(data)
  if(op==='roots'){
   if(['apply','resume'].includes(data.action))ws.invalidate()
   return folders(data)
  }
  if(op==='assets'){
   only(data,['projectId','management'])
   check(data.management===true)
   if(Object.hasOwn(data,'projectId'))check(typeof data.projectId==='string'&&data.projectId.length>0)
   const state=await sync('private_status',{})
   const listing=await sync('asset_status',{management:true})
   const references=listing.references||[]
   check(state.revision===listing.revision,'STALE')
   return {projects:state.projects.filter(p=>p.linked&&p.grants.includes('assets')).map(({name,projectId})=>({name,projectId})),assets:listing.assets,references}
  }
  if(op==='matrix'){
   only(data,['projectId','user'])
   const state=await sync('private_status',{})
   const scope=await sync('scope_status',data)
   check(state.revision===scope.revision,'STALE')
   const {sidebar}=await ws.run({op:'sidebar'})
   if(sidebar&&data.projectId){
    const owner=state.projects.find(p=>p.projectId===data.projectId)
    const norm=r=>path.resolve(r).toLowerCase()
    for(const t of scope.targets){
     const base=norm(t.root)
     if(sidebar.projects.some(p=>p.projectId!==owner?.sidebarId&&p.rootPaths.some(r=>norm(r)===base||norm(r).startsWith(base+path.sep)||base.startsWith(norm(r)+path.sep)))){
      t.blocked=true;t.reason='SCOPE_OVERLAP'
     }
    }
   }
   return {state,scope,sidebar}
  }
  if(op==='preview'){
   review=null
   only(data,['type','args'])
   const {type,args}=data
   let view,plan,approval
   if(type==='launch'){
    only(args,['mode','revision'])
    plan=launchPlan(args)
    view=plan
   }else if(type==='usage'){
    only(args,['projectId','enabled'])
    plan=usagePlan(args)
    view={action:'usage',projectId:args.projectId,enabled:args.enabled,name:plan.name,roots:plan.roots}
   }else if(type==='knowledge'){
    only(args,['url','revision','auth','keyPath','provider','credentialRef','branch'])
    const result=await knowledge.preview(args)
    view=result.view
    plan=result.plan
   }else if(type==='updates'){
    view=updateView(updater,args)
    plan=JSON.stringify(view)
   }else if(type==='market'){
    check(['add','install'].includes(args?.action))
    only(args,['action','ids'])
    plan=installPlan(args.action,args.ids)
    view={action:args.action,commands:plan.args.map(a=>'codex '+a.join(' ')),source:'CaptainRex0428/RestArtToolSet · main',versions:safeInfo(plan.info).rows}
   }else if(type==='asset'){
    only(args,['action','asset','projectId','id','management'])
    check(args.management===true)
    if(args.action!=='register')check(typeof args.projectId==='string'&&args.projectId.length>0)
    const {previewId,expiresAt,...fields}=await sync('asset_preview',args)
    check(typeof previewId==='string'&&Number.isFinite(expiresAt)&&fields.action===args.action,'STALE')
    approval={previewId,expiresAt}
    view=fields
   }else if(type==='scope'){
    only(args,['action','projectId','root','enabled'])
    if(args.action==='project')check(!await overlap(args.projectId,args.root),'ACCESS')
    const {previewId,expiresAt,...fields}=await sync('scope_preview',args)
    check(typeof previewId==='string'&&Number.isFinite(expiresAt)&&fields.action===args.action,'STALE')
    approval={previewId,expiresAt}
    view=fields
   }else throw Error('INPUT')
   const ticket=nonce()
   review={type,ticket,plan,approval,args:structuredClone(args),until:Math.min(approval?.expiresAt??Infinity,now()+120000)}
   return {ticket,view}
  }
  check(op==='confirm')
  const held=review
  review=null
  check(held&&held.until>now()&&data.confirm===true&&held.ticket===data.ticket,'STALE')
  const destructive=held.type==='launch'&&held.plan.mode==='delete'
  only(data,destructive?['ticket','confirm','confirmDelete']:['ticket','confirm'])
  if(destructive)check(data.confirmDelete===true,'INPUT')
  if(held.type==='launch')return saveLaunch(held.plan)
  ws.invalidate()
  if(held.type==='usage')return saveUsage(held.args,held.plan)
  if(held.type==='knowledge'){runs.cancel();return knowledge.save(held.plan)}
  if(held.type==='updates'){
   const view=updateView(updater,held.args)
   check(JSON.stringify(view)===held.plan,'STALE')
   const {ids,revision}=held.args
   if(view.action==='policy')return {updates:updater.configure(view.after)}
   return {updates:view.action==='updateAll'?updater.update(ids,revision):updater.install(ids,revision)}
  }
  if(held.type==='market')return install(held.args.action,held.args.ids||[],held.plan)
  if(held.type==='scope'&&held.args.action==='project')check(!await overlap(held.args.projectId,held.args.root),'ACCESS')
  await sync(held.type==='asset'?'asset_apply':'scope_apply',{...held.args,...held.approval,confirm:true})
  return {saved:true}
 }
 return {request,isUpdate:()=>review?.type==='updates',expire(){workflows.expire();runs.expire();ws.invalidate();packages.expire();moves.expire();review=null}}
}

export function dashboard({onReady=null,pruneEvery=30000,openBrowser=launch,openFolder=launch,pickFolder=nativePicker,now=Date.now,updaterFactory=createUpdater}={}){
  reconcileAgents()
 const assets=new Map(['index.html','app.js','knowledge.js','packages.js','workspace.js','moves.js','app.css','workspace.css','workbench.js','workbench.css','graph.js','graph.css','workflow.js',...hubFiles].map(n=>[n,readFileSync(new URL(n,import.meta.url))]))
 assets.set('workflow.html',assets.get('hub.html').toString().replace('<script src="hub.js"','<script src="workflow.js" defer></script><script src="hub.js"'))
 const pagesById=new Map(),invites=new Map(),site=offlineHost(now)
 let server,origin,timer,busy=false,opening,updater,usingPackages=false
 function prune(){
  site.prune()
  for(const [k,c] of invites)if(c.until<=now())invites.delete(k)
  for(const [k,c] of pagesById)if(c.until<=now()){c.controller?.abort();c.app.expire();pagesById.delete(k)}
 }
 async function handle(req,res){
  const reject=n=>res.writeHead(n).end()
  const json=(v,n=200)=>res.writeHead(n,{'Content-Type':'application/json; charset=utf-8'}).end(JSON.stringify(v))
  res.setHeader('Cache-Control','no-store')
  res.setHeader('Content-Security-Policy',"default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'")
  res.setHeader('X-Content-Type-Options','nosniff')
  res.setHeader('Cross-Origin-Resource-Policy','same-origin')
  res.setHeader('Referrer-Policy','no-referrer')
  if(req.socket.remoteAddress!==host||req.headers.host!==origin?.slice(7)||req.headers.origin&&req.headers.origin!==origin)return reject(403)
  prune()
  const entry=req.url.match(/^\/open\/([a-f0-9]{64})$/)
  if(entry&&req.method==='GET'){
   if(![undefined,'none','same-origin'].includes(req.headers['sec-fetch-site']))return reject(403)
   const invite=invites.get(entry[1])
   if(!invite)return reject(404)
   invites.delete(entry[1])
   const id=nonce().slice(0,24),key=nonce()
   const base='/panel/'+id+'/'
   const app=invite.reader||controller(invite.input,now,updater,openFolder,pickFolder,site)
   const location=invite.reader?base+'hub.html#'+app.fragment:base
   pagesById.set(id,{receipt:invite.receipt,loaded:false,app,hubOnly:!!invite.reader,until:now()+(invite.receipt?120000:idle),key})
   res.writeHead(303,{Location:location,'Set-Cookie':'tm_'+id+'='+key+'; HttpOnly; SameSite=Strict; Path='+base})
   return res.end()
  }
  const match=req.url.match(/^\/panel\/([a-f0-9]{24})\/([a-z.]*)$/)
  if(!match)return reject(404)
  const [,id,file]=match
  const entryData=pagesById.get(id)
  if(!entryData||!req.headers.cookie?.split(/;\s*/).includes('tm_'+id+'='+entryData.key))return reject(403)
  if(req.method==='GET'){
   if(entryData.hubOnly&&!hubFiles.includes(file))return reject(403)
   if((hubFiles.includes(file)||file.startsWith('workflow.'))&&![undefined,'none','same-origin'].includes(req.headers['sec-fetch-site']))return reject(403)
   const content=assets.get(file||'index.html')
   if(!content||file==='index.html')return reject(404)
   if(!file)entryData.loaded=true
   const type=!file||file.endsWith('.html')?'text/html':file.endsWith('.js')?'text/javascript':'text/css'
   return res.writeHead(200,{'Content-Type':type+'; charset=utf-8'}).end(content)
  }
  if(req.method!=='POST'||file!=='api'||req.headers.origin!==origin||req.headers['content-type']!=='application/json'||req.headers['x-manager']!=='1'||req.headers['sec-fetch-site']!=='same-origin')return reject(403)
  try{
   const large=!entryData.hubOnly&&req.headers['x-workflow-store']==='1'
   const chunks=[]
   let size=0
   for await(const chunk of req){
    if((size+=chunk.length)>(large?6400000:1048576))return reject(413)
    chunks.push(chunk)
   }
   const body=JSON.parse(Buffer.concat(chunks).toString('utf8'))
   check(pagesById.get(id)===entryData&&entryData.until>now(),'STALE')
   if(large&&body?.op!=='workflowStore')return reject(403)
   if(entryData.hubOnly&&(body?.op!=='knowledge'||body?.data?.action!=='page'))return reject(403)
   if(body?.op==='pageReady'){
    only(body,['op','data'])
    only(body.data,[])
    check(entryData.loaded&&entryData.summary&&entryData.graph&&!entryData.reported,'STALE')
    entryData.reported=true
    entryData.until=now()+idle
    const receipt=entryData.receipt
    entryData.receipt=null
    if(receipt&&onReady){
     entryData.controller=new AbortController()
     const {signal}=entryData.controller
     Promise.resolve().then(()=>onReady(receipt,{signal})).catch(()=>{})
    }
    return json({ready:true})
   }
   if(!entryData.receipt&&!(body?.op==='updates'&&body.data?.action==='status'))entryData.until=now()+idle
   if(body?.op==='workspace'&&body.data?.op==='autoStop')return json(await entryData.app.request(body))
   if(body?.op==='updates'&&body.data?.action==='status')return json(await entryData.app.request(body))
   check(!busy,'BUSY')
   const updateOperation=body?.op==='updates'||body?.op==='confirm'&&entryData.app.isUpdate()
   const changing=body?.op==='workflow'||body?.op==='n8n'||body?.op==='temp'&&body.data?.action!=='status'||body?.op==='packages'&&['confirm','preview'].includes(body.data?.op)||body?.op==='confirm'||body?.op==='knowledge'||body?.op==='preview'&&body.data?.type==='knowledge'||body?.op==='workspace'&&['apply','archive','contributionApply','autoStart','autoCommit'].includes(body.data?.op)||body?.op==='roots'&&['apply','resume','open'].includes(body.data?.action)
   if(changing&&!updateOperation&&updater)check(!['install','update'].includes(updater.status().busy),'BUSY')
   busy=true
   usingPackages=changing&&!updateOperation
   try{
    const result=await entryData.app.request(body)
    if(body.op==='knowledge'&&body.data?.action==='page')check(pagesById.get(id)===entryData&&entryData.until>now(),'STALE')
    if(body.op==='summary'&&entryData.loaded)entryData.summary=true
    if(body.op==='local'&&entryData.summary)entryData.graph=true
    return json(result)
   }finally{busy=false;usingPackages=false}
  }catch(e){return json({error:safeErrors.includes(e.message)?e.message:'FAILED'},422)}
 }
 function close(){
  clearInterval(timer)
  site.close()
  updater?.close()
  updater=null
  for(const row of pagesById.values()){row.controller?.abort();row.app.expire()}
  pagesById.clear();invites.clear()
  server?.close();server?.closeAllConnections()
  server=null;origin=null
  return {running:false}
 }
 async function start(){
  if(opening)return opening
  if(server?.listening)return
  server=createServer({requestTimeout:10000,headersTimeout:10000},(req,res)=>handle(req,res).catch(()=>res.destroy()))
  opening=new Promise((resolve,reject)=>{
   server.once('error',reject)
   server.listen(0,host,()=>{
    origin='http://'+host+':'+server.address().port
    timer=setInterval(()=>{prune();if(!busy&&!invites.size&&!pagesById.size)close()},pruneEvery)
    timer.unref()
    resolve()
   })
  })
  try{await opening}finally{opening=null}
 }
 async function open(input={},receipt=null){
  only(input,['page','snapshot','currentId'])
  const page=input.page??'graph'
  check(pages.includes(page))
  const direct=page==='hub'
  if(direct)only(input,['page'])
  const supplied=input.snapshot===undefined?undefined:projectSnapshot(input.snapshot)
  const snapshot=direct?undefined:mergeCodexSnapshots(discoverCodexProjects(),supplied)
  if(input.currentId!==undefined)check(snapshot?.projects.some(p=>p.projectId===input.currentId),'SIDEBAR')
  prune()
  if(!busy&&!pagesById.size&&!invites.size&&updater){updater.close();updater=null}
  check(pagesById.size+invites.size<12,'BUSY')
  const reader=direct?await readerSession(site):null
  await start()
  if(!direct&&!updater){
   updater=updaterFactory({now,isBusy:()=>usingPackages})
   updater.start()
  }
  const ticket=nonce()
  invites.set(ticket,{reader,receipt:onReady&&input.page==='graph'?receipt:null,input:{page,snapshot,supplied,currentId:input.currentId},until:now()+30000})
  let opened=false
  try{opened=await openBrowser(origin+'/open/'+ticket)}catch{}
  if(!opened)invites.delete(ticket)
  return {opened:!!opened,page,candidates:snapshot?.projects.length||0,
   message:opened?'Browser launch requested. If no page appears, reopen Manager in a local desktop task with a default browser.':'Check the default browser and reopen Manager in a local desktop task.'}
 }
 return {open,close,status(){prune();return {running:!!server?.listening,sessions:pagesById.size}}}
}
