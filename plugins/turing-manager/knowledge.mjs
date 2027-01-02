import path from 'node:path'
import {randomBytes} from 'node:crypto'
import {runtime,sync} from './market.mjs'
import {hubAddress,credentialAlias,credentialTarget,knownHostsPath} from './hub-address.mjs'
import {dedicatedKey,standardPath,reservedPath} from './knowledge-keys.mjs'
import {readMirror,pagesUrl} from './hub-reader.mjs'
import {cachedSite,downloadSite} from './offline-site.mjs'

import {validBranch} from './hub-branch.mjs'

const branch='HEAD'
const git=provider=>['github','gitlab','ssh'].includes(provider)
const check=(ok,message='KNOWLEDGE_URL')=>{if(!ok)throw Error(message)}
const profilePattern=/^(?:github-v1|(?:github|gitlab|ssh|webdav|sftp|local|smb|api)-[a-f0-9]{64})$/
const extra=['local','smb','sftp','api']
const aliasAuth=provider=>provider==='webdav'||provider==='api'
const credential=(provider,ref)=>provider==='api'&&[undefined,''].includes(ref)?'':credentialAlias(ref)
export const knowledgeErrors=['FOLDER_TARGET','FOLDER_CONFLICT','FOLDER_FORMAT','FOLDER_NETWORK','SFTP_TARGET','SFTP_NETWORK','API_TARGET',
 'FOLDER_AUTH','FOLDER_MISSING','SFTP_AUTH','SFTP_DIRECTORY','HUB_INDEX_MISSING',
 'GIT_SITE_RESPONSE','GIT_SITE_SIZE','GIT_SITE_NETWORK','GIT_PROBE_TIMEOUT','GIT_FETCH_TIMEOUT','GIT_TIMEOUT','GIT_CLEANUP','GIT_INDEX_INVALID','GIT_KEY_INVALID',
 'KNOWLEDGE_PROBE_UPDATE','KNOWLEDGE_PROBE_TIMEOUT','KNOWLEDGE_REFRESH_TIMEOUT','KNOWLEDGE_REFRESH',
 'KNOWLEDGE_KEY_UNSAFE','KNOWLEDGE_OPENSSH','KNOWLEDGE_UPDATE','KNOWLEDGE_MISSING',
 'GIT_BRANCH','GIT_SITE_READ_ONLY','GIT_DEFAULT_BRANCH','GIT_BRANCH_CHANGED','GIT_HUB_MISSING','GIT_KEY_REQUIRED','DAV_DIRECTORY','DAV_AUTH','DAV_NETWORK','DAV_CONFLICT','DAV_FORMAT','DAV_TARGET','GIT_AUTH','GIT_NETWORK','GIT_FAILED','GIT_HOST_KEY','GIT_TARGET','GIT_FORMAT']
function fail(e,fallback){
 if(e?.message==='TIMEOUT'&&fallback==='KNOWLEDGE_TEST')throw Error('KNOWLEDGE_PROBE_TIMEOUT')
 if(e?.message==='TIMEOUT'&&fallback==='KNOWLEDGE_REFRESH')throw Error('KNOWLEDGE_REFRESH_TIMEOUT')
 throw Error(knowledgeErrors.includes(e?.message)?e.message:fallback)
}
function address(value,provider){
 try{return hubAddress(value,provider)}catch(e){
  if(e.message==='The plugin marketplace is not a knowledge repository')throw Error('KNOWLEDGE_MARKET')
  if(e.message==='GIT_TARGET')throw Error('KNOWLEDGE_URL')
  fail(e,'KNOWLEDGE_URL')
 }
}
function localKey(value){
 check(typeof value==='string'&&value.length<=2048&&path.isAbsolute(value)&&!/^[\\/]{2}/.test(value)
  &&/^[\p{L}\p{N} ._+:/\\-]+$/u.test(value)&&!value.split(/[\\/]/).includes('..')
  &&(process.platform!=='win32'||/^[A-Za-z]:[\\/][^:]+$/.test(value)),'KNOWLEDGE_KEY')
 return value
}
function sameHost(a,b){
 return a?.ssh&&b.ssh&&a.host===b.host&&a.port===b.port&&a.provider===b.provider
}
function details(a){
 const descriptor={...a,branch:({webdav:'WebDAV',local:'Local',smb:'SMB',sftp:'SFTP',api:'HTTPS API'})[a.provider]||branch}
 if(a.ssh){
  descriptor.knownHosts=knownHostsPath(a)
  if(a.provider==='github')descriptor.settings='https://github.com/settings/ssh/new'
  if(a.provider==='gitlab')descriptor.settings='https://'+a.host+'/-/user_settings/ssh_keys'
 }
 return descriptor
}

// Local parsing only. The browser never receives the private key path from Sync.
export function inspectAddress({url,provider,convert,credentialRef,auth}){
 let a=address(url,provider)
 if(convert){
  check(!a.ssh&&['github','gitlab'].includes(a.provider))
  a=address('git@'+a.host+':'+new URL(a.url).pathname.slice(1),a.provider)
 }
 const view=details(a)
 if(aliasAuth(a.provider)&&credentialRef)view.target=credentialTarget(a.url,credentialRef,a.provider)
 if(a.ssh&&auth==='dedicated')view.pair=dedicatedKey(a)
 return view
}

export function knowledgeManager(resolve=runtime,call=sync,host=null){
 let verified
 const scope=({url,expectedProfile,provider,keyPath})=>JSON.stringify([url,expectedProfile,provider,keyPath])
 async function current(){
  const tool=resolve('sync')
  if(!tool)return {view:{blocked:'SYNC'}}
  if(tool.managed)return {view:{blocked:'MANAGED'}}
  const [major,minor,patch]=tool.version.split('.').map(Number)
  if(!(major>0||minor>5||minor===5&&patch>=4))return {view:{blocked:'UPGRADE'}}
  const modern=major>0||minor>=8,extended=major>0||minor>=9,branchSupport=major>0||minor>=10
  const quickProbe=major>0||minor>11||minor===11&&patch>=2
  let config
  try{config=await call('git_profile',{})}catch{throw Error('KNOWLEDGE_READ')}
  check(typeof config?.configured==='boolean','KNOWLEDGE_READ')
  if(!config.configured)return {view:{configured:false,modern,extended,branchSupport,quickProbe,url:'',provider:'github',revision:'',hasKey:false,branch,needsCorrection:config.needsCorrection===true}}
  const a=address(config.url,config.provider),view=details(a)
  if(git(a.provider)){
   check(config.branch===branch||validBranch(config.branch)||!branchSupport&&config.branch==='codex/knowledge','KNOWLEDGE_READ')
   view.branch=config.branch
   view.defaultBranch=validBranch(config.defaultBranch)?config.defaultBranch:''
  }
  check(config.branch===view.branch&&profilePattern.test(config.profile)&&typeof config.keyPath==='string','KNOWLEDGE_READ')
  const credentialRef=aliasAuth(a.provider)?credential(a.provider,config.credentialRef):''
  const key=config.keyPath
  const dedicated=!!(a.ssh&&key&&path.relative(standardPath(a),key)==='')
  check(!key||dedicated||!reservedPath(key),'KNOWLEDGE_KEY')
  return {view:{...view,modern,extended,branchSupport,quickProbe,configured:true,credentialRef,revision:config.profile,hasKey:!!key,needsKey:a.ssh&&!key,dedicated,
    onlineUrl:branchSupport&&(view.branch===branch||view.branch===view.defaultBranch)&&config.siteUrl===pagesUrl(a)?config.siteUrl:''},key}
 }
 async function reviewed(revision){
  const state=await current()
  check(!state.view.blocked&&revision===state.view.revision,'STALE')
  return state
 }
 async function preview(args,testing=false){
  const a=address(args.url,args.provider)
  const {view:before,key}=await reviewed(args.revision)
  const {auth}=args
  check(args.branch===undefined||git(a.provider)&&(args.branch===''||validBranch(args.branch)),'GIT_BRANCH')
  if(git(a.provider))check(before.branchSupport,'KNOWLEDGE_UPDATE')
  if(testing&&git(a.provider))check(before.quickProbe,'KNOWLEDGE_PROBE_UPDATE')
  check(before.extended||!extra.includes(a.provider),'KNOWLEDGE_UPDATE')
  check(before.modern||a.provider==='github'&&!a.ssh,'KNOWLEDGE_UPDATE')
  check(a.ssh?['dedicated','file','keep','generate'].includes(auth):auth==='default','KNOWLEDGE_KEY')
  check(auth!=='keep'||key&&sameHost(before,a)&&!before.dedicated,'KNOWLEDGE_KEY')
  check(auth==='file'||args.keyPath===undefined,'KNOWLEDGE_KEY')
  const dav=aliasAuth(a.provider)
  check(dav||args.credentialRef===undefined)
  const credentialRef=dav?credential(a.provider,args.credentialRef):''
  const pair=['generate','dedicated'].includes(auth)?dedicatedKey(a):null
  if(auth==='generate')check(!pair,'STALE')
  if(auth==='dedicated')check(pair,'KNOWLEDGE_MISSING')
  const keyPath=auth==='keep'?key:auth==='file'?localKey(args.keyPath):pair?standardPath(a):''
  if(auth==='file'){
   check(!reservedPath(keyPath),'KNOWLEDGE_KEY')
   if(key&&path.relative(key,keyPath)==='')check(sameHost(before,a),'KNOWLEDGE_KEY')
  }
  const next={url:a.url,expectedProfile:before.revision,...before.modern?{provider:a.provider}:{},...dav?{credentialRef}:{keyPath}}
  const draft=details(a)
  if(git(a.provider)){
   next.branch=args.branch||''
   draft.branch=next.branch||branch
   if(next.branch&&!testing)check(verified?.scope===scope(next)&&verified.names.includes(next.branch),'GIT_BRANCH')
   draft.defaultBranch=verified?.scope===scope(next)?verified.primary:''
  }
  const differentTarget=draft.branch!==before.branch||before.url!==a.url||before.provider!==a.provider||(key||'')!==keyPath||(before.credentialRef||'')!==credentialRef
  if(!testing&&draft.defaultBranch&&(differentTarget||draft.defaultBranch!==before.defaultBranch))next.defaultBranch=draft.defaultBranch
  if(git(a.provider))draft.recheck=!!(next.defaultBranch||next.branch)
  const changed=auth==='generate'||!!next.defaultBranch||differentTarget
  return {plan:{next,auth,fingerprint:pair?.fingerprint},
   view:{...draft,beforeBranch:before.configured&&git(before.provider)?before.branch:'',action:'knowledge',before:before.url,auth,credentialRef,fingerprint:pair?.fingerprint,changes:changed?['profile']:[]}}
 }
 async function save({next,auth,fingerprint}){
  const {view,key}=await reviewed(next.expectedProfile)
  const a=address(next.url,next.provider)
  check(view.extended||!extra.includes(a.provider),'KNOWLEDGE_UPDATE')
  if(git(a.provider)){
   check(view.branchSupport,'KNOWLEDGE_UPDATE')
   if(next.branch)check(verified?.scope===scope(next)&&verified.names.includes(next.branch),'GIT_BRANCH')
  }
  const targetBranch=git(a.provider)?next.branch||branch:details(a).branch
  if(auth==='generate')return {prepared:true,pair:dedicatedKey(a,true)}
  if(auth==='dedicated')check(dedicatedKey(a)?.fingerprint===fingerprint,'STALE')
  check(!!next.defaultBranch||view.branch!==targetBranch||view.url!==next.url||view.provider!==a.provider||(key||'')!==(next.keyPath||'')||(view.credentialRef||'')!==(next.credentialRef||''),'STALE')
  try{
   const result=await call('git_configure',{...next,confirm:true},45000)
   check(result?.url===a.url&&(result.keyPath||'')===(next.keyPath||'')&&(result.provider||'github')===a.provider&&
    (result.credentialRef||'')===(next.credentialRef||'')&&result.branch===targetBranch,'KNOWLEDGE_SAVE')
  }catch(e){fail(e,'KNOWLEDGE_SAVE')}
  verified=null
  binding=null
  host?.close()
  return {saved:true}
 }
 function usable(view){
  check(view.configured,'STALE')
  check(view.extended||!extra.includes(view.provider),'KNOWLEDGE_UPDATE')
  if(view.ssh){
   check(view.modern,'KNOWLEDGE_UPDATE')
   check(view.hasKey&&(!view.dedicated||dedicatedKey(view)),'KNOWLEDGE_MISSING')
  }
 }
 async function probe(revision,args){
  let input,provider
  verified=null
  if(args){
   const {plan}=await preview({...args,revision},true)
   check(plan.next.provider&&plan.auth!=='generate','KNOWLEDGE_UPDATE')
   input=plan.next
   provider=input.provider
  }else{
   const saved=(await reviewed(revision)).view
   usable(saved)
   provider=saved.provider
   if(git(provider))check(saved.quickProbe,'KNOWLEDGE_PROBE_UPDATE')
   input={expectedProfile:revision}
  }
  // Never fall back to a full repository fetch when lightweight discovery is unavailable.
  const quick=git(provider)
  if(quick)input.connectionOnly=true
  let row
  try{row=await call('git_probe',input,provider==='sftp'?100000:45000)}catch(e){fail(e,'KNOWLEDGE_TEST')}
  check((args?profilePattern.test(row?.profile):row?.profile===revision)&&typeof row.empty==='boolean','KNOWLEDGE_TEST')
  await reviewed(revision)
  if(!quick){
   check(row.hub===!row.empty,'KNOWLEDGE_TEST')
   return {hub:row.hub,empty:row.empty}
  }
  check(row.empty?row.indexStatus==='absent'&&row.hub===false:row.indexStatus==='unchecked'&&!Object.hasOwn(row,'hub'),'KNOWLEDGE_TEST')
  const names=row.branchNames
  check(Array.isArray(names)&&names.every(validBranch)&&Number.isSafeInteger(row.branches)&&row.branches>=names.length,'KNOWLEDGE_TEST')
  check((row.empty&&!row.branch||validBranch(row.branch))&&(row.empty&&!row.defaultBranch||validBranch(row.defaultBranch)),'GIT_BRANCH')
  check(row.empty?row.branches===0:names.includes(row.branch)&&names.includes(row.defaultBranch),'GIT_BRANCH')
  if(args){
   check(!input.branch||input.branch===row.branch,'GIT_BRANCH')
   verified={scope:scope(input),names,primary:row.empty?'':row.defaultBranch}
  }
  return {empty:row.empty,indexStatus:row.indexStatus,...row.empty?{hub:false}:{},
   branch:row.branch,branches:row.branches,defaultBranch:row.defaultBranch,branchNames:names}
 }
 async function mirror(revision,includeSite=false){
  const {view}=await reviewed(revision)
  if(includeSite)check(view.onlineUrl,'KNOWLEDGE_URL')
  if(!(view.configured&&view.onlineUrl&&view.branch===branch))usable(view)
  let row
  try{row=await call('git_refresh',{profile:revision,confirm:true},view.provider==='sftp'?100000:90000)}catch(e){fail(e,'KNOWLEDGE_REFRESH')}
  check(row?.branch===view.branch&&Number.isSafeInteger(row.received)&&row.received>=0,'KNOWLEDGE_REFRESH')
  await reviewed(revision)
  if(view.branchSupport&&git(view.provider)){
   check((row.resolvedBranch===''&&view.onlineUrl||validBranch(row.resolvedBranch))&&(view.branch===branch||!row.resolvedBranch||row.resolvedBranch===view.branch),'KNOWLEDGE_REFRESH')
   const result={received:row.received,resolvedBranch:row.resolvedBranch}
   if(includeSite){
    const currentHead=()=>readMirror(revision,{page:true,site:true}).siteHead
    const head=currentHead()
    result.offline=await downloadSite({profile:revision,site:view.onlineUrl,head},async()=>{
     const after=await reviewed(revision)
     check(after.view.onlineUrl===view.onlineUrl&&head===currentHead(),'STALE')
    })
   }
   return result
  }
  return {received:row.received}
 }
 // One opaque handle per saved target and panel session. An old tab cannot
 // silently follow a target switch, even when a new profile is already saved.
 let binding
 const matches=(entry,view)=>entry&&view.configured&&['revision','provider','url','branch'].every(k=>entry[k]===view[k])
 async function status(){
  const {view}=await current()
  if(!view.configured){binding=null;return view}
  if(!matches(binding,view)){
   const {revision,provider,url,branch}=view
   binding={revision,provider,url,branch,ticket:randomBytes(16).toString('hex')}
  }
  return {...view,localTicket:binding.ticket}
 }
 async function page(ticket){
  const target=binding
  check(target&&target.ticket===ticket,'STALE')
  const recheck=async()=>{
   const {view}=await current()
   if(binding!==target||!matches(target,view)){
    if(binding===target)binding=null
    throw Error('STALE')
   }
   return view
  }
  await recheck()
  const {siteHead,...result}=readMirror(target.revision,{page:true,site:true})
  const latest=await recheck()
  if(host&&latest.onlineUrl&&siteHead){
   const saved=cachedSite(target.revision,siteHead)
   if(saved){
    try{result.siteEntry=await host.open(target.revision,siteHead,saved)}
    catch{result.offline='unavailable'}
   }else result.offline='missing'
  }
  return result
 }
 async function browse(revision){
  const {view}=await reviewed(revision)
  check(view.configured,'STALE')
  // Offline access never depends on a current SSH key or remote connectivity.
  const result=readMirror(revision)
  const after=await reviewed(revision)
  check(after.view.provider===view.provider&&after.view.url===view.url,'STALE')
  return result
 }
 async function online(revision){
  const {view}=await reviewed(revision)
  check(view.configured,'STALE')
  check(view.onlineUrl,'KNOWLEDGE_URL')
  if(view.branch!==branch){
   const row=await probe(revision)
   check(row.branch===view.branch&&row.defaultBranch===view.branch,'GIT_BRANCH_CHANGED')
  }
  return {onlineUrl:view.onlineUrl}
 }
 async function graph(){
  const {view}=await current()
  check(view.configured,'KNOWLEDGE_READ')
  const result=readMirror(view.revision,{graph:true})
  const after=await reviewed(view.revision)
  check(after.view.provider===view.provider&&after.view.url===view.url,'STALE')
  return result
 }
 async function workflows(){
  const {view}=await current()
  check(view.configured,'N8N_MIRROR')
  const snapshot=readMirror(view.revision)
  const {view:after}=await reviewed(view.revision)
  check(view.url===after.url&&view.branch===after.branch,'N8N_STALE')
  return {...snapshot,revision:view.revision}
 }
 return {status,page,preview,save,probe,mirror,browse,online,graph,workflows}
}
