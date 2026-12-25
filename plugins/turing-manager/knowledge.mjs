import path from 'node:path'
import {runtime,sync} from './market.mjs'

const branch='codex/knowledge'
const check=(ok,message='KNOWLEDGE_URL')=>{if(!ok)throw Error(message)}
function address(value){
 const match=typeof value==='string'&&value.length<=180&&/^(git@github\.com:|https:\/\/github\.com\/)([a-zA-Z0-9][a-zA-Z0-9-]{0,38})\/([a-zA-Z0-9_][a-zA-Z0-9._-]{0,99}?)(?:\.git)?$/.exec(value)
 check(match&&!match[2].endsWith('-')&&!match[3].endsWith('.')&&!match[3].endsWith('.git'))
 check(!/^CaptainRex0428\/RestArtToolSet(?:\.git)*$/i.test(match[2]+'/'+match[3]),'KNOWLEDGE_MARKET')
 return match[1]+match[2]+'/'+match[3]+'.git'
}
function localKey(value){
 check(typeof value==='string'&&value.length<=2048&&path.isAbsolute(value)&&!/^[\\/]{2}/.test(value)
  &&/^[\p{L}\p{N} ._+:/\\-]+$/u.test(value)&&!value.split(/[\\/]/).includes('..')
  &&(process.platform!=='win32'||/^[A-Za-z]:[\\/][^:]+$/.test(value)),'KNOWLEDGE_KEY')
 return value
}
function compatible(version){
 const [major,minor,patch]=version.split('.').map(Number)
 return major>0||minor>5||minor===5&&patch>=4
}

// Ask only a verified, active Sync. A pre-0.5.4 git_profile can report an implicit destination.
export function knowledgeManager(resolve=runtime,call=sync){
 async function current(){
  const tool=resolve('sync')
  if(!tool)return {view:{blocked:'SYNC'}}
  if(tool.managed)return {view:{blocked:'MANAGED'}}
  if(!compatible(tool.version))return {view:{blocked:'UPGRADE'}}
  let config
  try{config=await call('git_profile',{})}catch{throw Error('KNOWLEDGE_READ')}
  check(config?.branch===branch&&typeof config.configured==='boolean','KNOWLEDGE_READ')
  if(!config.configured)return {view:{configured:false,url:'',revision:'',hasKey:false,branch,needsCorrection:config.needsCorrection===true}}
  check(/^github-(?:v1|[a-f0-9]{64})$/.test(config.profile)&&typeof config.keyPath==='string','KNOWLEDGE_READ')
  return {view:{configured:true,url:address(config.url),revision:config.profile,hasKey:!!config.keyPath,branch},key:config.keyPath}
 }
 async function reviewed(revision){
  const state=await current()
  check(!state.view.blocked&&revision===state.view.revision,'STALE')
  return state
 }
 async function preview(args){
  const url=address(args.url)
  const {view:before,key}=await reviewed(args.revision)
  check(['keep','default','file'].includes(args.auth)&&(args.auth==='default'||url.startsWith('git@')),'KNOWLEDGE_KEY')
  check(args.auth!=='keep'||key,'KNOWLEDGE_KEY')
  check(args.auth==='file'||args.keyPath===undefined,'KNOWLEDGE_KEY')
  const keyPath=args.auth==='keep'?key:args.auth==='file'?localKey(args.keyPath):''
  const changed=before.url!==url||(key||'')!==keyPath
  return {plan:{url,keyPath,expectedProfile:before.revision},
   view:{action:'knowledge',before:before.url,url,auth:args.auth,branch,changes:changed?['profile']:[]}}
 }
 async function save(plan){
  const {view,key}=await reviewed(plan.expectedProfile)
  check(view.url!==plan.url||(key||'')!==plan.keyPath,'STALE')
  try{
   const result=await call('git_configure',{...plan,confirm:true})
   check(result?.url===plan.url&&result.keyPath===plan.keyPath&&result.branch===branch,'KNOWLEDGE_SAVE')
  }catch{throw Error('KNOWLEDGE_SAVE')}
  return {saved:true}
 }
 async function probe(revision){
  const {view}=await reviewed(revision)
  check(view.configured,'STALE')
  let row
  try{row=await call('git_probe',{expectedProfile:revision},45000)}catch{throw Error('KNOWLEDGE_TEST')}
  check(row?.profile===revision&&typeof row.hub==='boolean'&&typeof row.empty==='boolean','KNOWLEDGE_TEST')
  await reviewed(revision)
  return {hub:row.hub,empty:row.empty}
 }
 async function mirror(revision){
  const {view}=await reviewed(revision)
  check(view.configured,'STALE')
  let row
  try{row=await call('git_refresh',{profile:revision,confirm:true},90000)}catch{throw Error('KNOWLEDGE_TEST')}
  check(row?.branch===branch&&Number.isSafeInteger(row.received)&&row.received>=0,'KNOWLEDGE_TEST')
  await reviewed(revision)
  return {received:row.received}
 }
 return {status:async()=>(await current()).view,preview,save,probe,mirror}
}
