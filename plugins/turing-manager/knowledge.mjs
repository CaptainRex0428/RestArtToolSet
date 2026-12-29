import path from 'node:path'
import {runtime,sync} from './market.mjs'
import {hubAddress,credentialAlias,credentialTarget,knownHostsPath} from './hub-address.mjs'
import {dedicatedKey,standardPath,reservedPath} from './knowledge-keys.mjs'
import {readMirror,pagesUrl} from './hub-reader.mjs'

const branch='codex/knowledge'
const check=(ok,message='KNOWLEDGE_URL')=>{if(!ok)throw Error(message)}
const profilePattern=/^(?:github-v1|(?:github|gitlab|ssh|webdav|sftp|local|smb|api)-[a-f0-9]{64})$/
const extra=['local','smb','sftp','api']
const aliasAuth=provider=>provider==='webdav'||provider==='api'
const credential=(provider,ref)=>provider==='api'&&[undefined,''].includes(ref)?'':credentialAlias(ref)
export const knowledgeErrors=['FOLDER_TARGET','FOLDER_CONFLICT','FOLDER_FORMAT','FOLDER_NETWORK','SFTP_TARGET','SFTP_NETWORK','API_TARGET',
 'KNOWLEDGE_KEY_UNSAFE','KNOWLEDGE_OPENSSH','KNOWLEDGE_UPDATE','KNOWLEDGE_MISSING',
 'GIT_KEY_REQUIRED','DAV_DIRECTORY','DAV_AUTH','DAV_NETWORK','DAV_CONFLICT','DAV_FORMAT','DAV_TARGET','GIT_AUTH','GIT_NETWORK','GIT_FAILED','GIT_HOST_KEY','GIT_TARGET','GIT_FORMAT']
function fail(e,fallback){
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

export function knowledgeManager(resolve=runtime,call=sync){
 async function current(){
  const tool=resolve('sync')
  if(!tool)return {view:{blocked:'SYNC'}}
  if(tool.managed)return {view:{blocked:'MANAGED'}}
  const [major,minor,patch]=tool.version.split('.').map(Number)
  if(!(major>0||minor>5||minor===5&&patch>=4))return {view:{blocked:'UPGRADE'}}
  const modern=major>0||minor>=8,extended=major>0||minor>=9
  let config
  try{config=await call('git_profile',{})}catch{throw Error('KNOWLEDGE_READ')}
  check(typeof config?.configured==='boolean','KNOWLEDGE_READ')
  if(!config.configured)return {view:{configured:false,modern,extended,url:'',provider:'github',revision:'',hasKey:false,branch,needsCorrection:config.needsCorrection===true}}
  const a=address(config.url,config.provider),view=details(a)
  check(config.branch===view.branch&&profilePattern.test(config.profile)&&typeof config.keyPath==='string','KNOWLEDGE_READ')
  const credentialRef=aliasAuth(a.provider)?credential(a.provider,config.credentialRef):''
  const key=config.keyPath
  const dedicated=!!(a.ssh&&key&&path.relative(standardPath(a),key)==='')
  check(!key||dedicated||!reservedPath(key),'KNOWLEDGE_KEY')
  return {view:{...view,modern,extended,configured:true,credentialRef,revision:config.profile,hasKey:!!key,needsKey:a.ssh&&!key,dedicated,
    onlineUrl:pagesUrl(a)},key}
 }
 async function reviewed(revision){
  const state=await current()
  check(!state.view.blocked&&revision===state.view.revision,'STALE')
  return state
 }
 async function preview(args){
  const a=address(args.url,args.provider)
  const {view:before,key}=await reviewed(args.revision)
  const {auth}=args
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
  const changed=auth==='generate'||before.url!==a.url||before.provider!==a.provider||(key||'')!==keyPath||(before.credentialRef||'')!==credentialRef
  return {plan:{next,auth,fingerprint:pair?.fingerprint},
   view:{...details(a),action:'knowledge',before:before.url,auth,credentialRef,fingerprint:pair?.fingerprint,changes:changed?['profile']:[]}}
 }
 async function save({next,auth,fingerprint}){
  const {view,key}=await reviewed(next.expectedProfile)
  const a=address(next.url,next.provider)
  check(view.extended||!extra.includes(a.provider),'KNOWLEDGE_UPDATE')
  if(auth==='generate')return {prepared:true,pair:dedicatedKey(a,true)}
  if(auth==='dedicated')check(dedicatedKey(a)?.fingerprint===fingerprint,'STALE')
  check(view.url!==next.url||view.provider!==a.provider||(key||'')!==(next.keyPath||'')||(view.credentialRef||'')!==(next.credentialRef||''),'STALE')
  try{
   const result=await call('git_configure',{...next,confirm:true})
   check(result?.url===a.url&&(result.keyPath||'')===(next.keyPath||'')&&(result.provider||'github')===a.provider&&
    (result.credentialRef||'')===(next.credentialRef||'')&&result.branch===details(a).branch,'KNOWLEDGE_SAVE')
  }catch(e){fail(e,'KNOWLEDGE_SAVE')}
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
  let input
  if(args){
   const {plan}=await preview({...args,revision})
   check(plan.next.provider&&plan.auth!=='generate','KNOWLEDGE_UPDATE')
   input=plan.next
  }else{
   usable((await reviewed(revision)).view)
   input={expectedProfile:revision}
  }
  let row
  try{row=await call('git_probe',input,45000)}catch(e){fail(e,'KNOWLEDGE_TEST')}
  check((args?profilePattern.test(row?.profile):row?.profile===revision)&&typeof row.hub==='boolean'&&typeof row.empty==='boolean','KNOWLEDGE_TEST')
  await reviewed(revision)
  return {hub:row.hub,empty:row.empty}
 }
 async function mirror(revision){
  const {view}=await reviewed(revision)
  usable(view)
  let row
  try{row=await call('git_refresh',{profile:revision,confirm:true},90000)}catch(e){fail(e,'KNOWLEDGE_TEST')}
  check(row?.branch===view.branch&&Number.isSafeInteger(row.received)&&row.received>=0,'KNOWLEDGE_TEST')
  await reviewed(revision)
  return {received:row.received}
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
  return {onlineUrl:view.onlineUrl}
 }
 return {status:async()=>(await current()).view,preview,save,probe,mirror,browse,online}
}
