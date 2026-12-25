// Shared by the standalone packages. Local policy never travels with preferences.
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import {createHash} from 'node:crypto'

const hash = s => createHash('sha256').update(s).digest('hex')
const digest = s => hash(JSON.stringify(s))
const stat = p => fs.lstatSync(p,{throwIfNoEntry:false})
const check = (ok,reason='PRIVATE_INVALID_STATE') => {if(!ok) throw Error(reason)}
export function privateHome(){
  const home=process.env.TURING_SYNC_HOME || path.join(os.homedir(),'.turing/toolset/sync')
  check(path.isAbsolute(home) && !/^[\\/]{2}/.test(home))
  const dir=path.join(home,'private')
  for(let d=dir;;d=path.dirname(d)){
    const info=stat(d)
    check(!info || info.isDirectory())
    if(path.dirname(d)===d)break
  }
  return dir
}
export function readRegistry(){
  const file=path.join(privateHome(),'state.json')
  const info=stat(file)
  if(!info)return null
  check(info.isFile() && info.nlink===1 && info.size<=16*1024*1024)
  const data=JSON.parse(fs.readFileSync(file,'utf8'))
  check(data?.schema===1 && Array.isArray(data.projects) && Array.isArray(data.protectedRoots)
    && Number.isSafeInteger(data.revision) && data.revision>0 && Array.isArray(data.retired))
  check(data.strict===undefined || typeof data.strict==='boolean')
  return data
}

export function isStrict(state){
  return state?.strict ?? Boolean(state && (state.protectedRoots.length || state.projects.length || state.retired.length))
}
const under=(dir,file)=>{
  const relative=path.relative(dir,file)
  return !path.isAbsolute(relative) && relative!=='..' && !relative.startsWith('..'+path.sep)
}
// Input paths must have passed the caller's physical path and link checks.
// A child project remains a boundary even after its binding has been retired.
export function withinProject(root,projectId,file,state=readRegistry()){
  if(!path.isAbsolute(file)||!under(root,file))return false
  if(!state)return true
  const matches=state.projects.filter(p=>p.roots.some(r=>path.relative(r,root)===''))
  if(matches.length){
    if(!matches.some(p=>p.linked && p.projectId===projectId))return false
  }else if(isStrict(state)||state.protectedRoots.some(r=>under(r,root)))return false
  return !state.protectedRoots.some(r=>path.relative(root,r)!=='' && under(root,r) && under(r,file))
}

const operations={
  keeper:['status','bind','query','preview','apply','pause','resume','knowledge_query','knowledge_preview','knowledge_apply',
    'design_preview','design_apply','design_context'],
  sync:['status','preview','apply','exchange_preview','exchange_apply','exchange_query','git_status','git_preview','git_queue','git_cancel','git_run','git_query',
    'contribution_preview','asset_status','asset_preview','asset_apply'],
  mcp:['capabilities','search','knowledge_preview','contribution_preview','asset_check','asset_preview']
}
const toolName=(plugin,op)=>(plugin==='mcp'?'turing':plugin)+'_'+op
export function knownTool(name){
  return Object.entries(operations).some(([plugin,ops])=>ops.some(op=>name===toolName(plugin,op)))
}
export function assigned(p,plugin,op){
  const allowed=kind=>{
    const name=toolName(plugin,kind)
    return !p.items.includes('exclude:'+name) && (p.packages.includes('turing-'+plugin) ||
      p.items.includes('plugin:turing-'+plugin) || p.items.includes('mcp:'+name))
  }
  return op?operations[plugin].includes(op) && allowed(op):operations[plugin].some(allowed)
}
export function projectScope(root,projectId,grant,keeperHome=process.env.TURING_KEEPER_HOME||path.join(os.homedir(),'.turing/toolset/keeper'),operation){
  const state=readRegistry()
  if(grant==='mcp')check(state && projectId && operation,'PROJECT_NOT_AUTHORIZED')
  const legacy={managed:false,keeperKey:digest(root),indexKey:hash(root),epoch:''}
  if(!state)return legacy
  const matches=state.projects.filter(p=>p.roots.includes(root))
  const specific=state.projects.some(p=>p.projectId===projectId) || state.retired.includes(projectId)
  if(!matches.length){
    check(grant!=='mcp' && !isStrict(state) && !specific && !state.protectedRoots.some(r=>under(r,root)||under(root,r)),'PROJECT_NOT_AUTHORIZED')
    return legacy
  }
  check((matches.length===1 && !state.ambiguousRoots.includes(root)) || projectId!==undefined,'PROJECT_ID_REQUIRED')
  const p=projectId===undefined?matches[0]:matches.find(p=>p.projectId===projectId)
  check(p?.linked && p.grants.includes(grant),'PROJECT_NOT_AUTHORIZED')
  const plugin=grant==='knowledge'?'sync':grant
  check(Object.hasOwn(operations,plugin),'PROJECT_NOT_AUTHORIZED')
  check(assigned(p,plugin,operation),'PACKAGE_NOT_ASSIGNED')
  if(grant==='knowledge')check(assigned(p,'keeper','query') && assigned(p,'keeper','knowledge_query') && state.switches.knowledge && p.grants.includes('sync') && p.grants.includes('keeper'),'KNOWLEDGE_NOT_AUTHORIZED')
  // Old Keeper files carry a stable ID. Reuse only the exact matching file.
  // Legacy indexes have no owner ID and are never silently adopted.
  const key=digest(['sidebar',p.projectId,root])
  const old=path.join(keeperHome,legacy.keeperKey+'.json')
  let keeperKey=key
  if((grant==='keeper'||grant==='knowledge') && stat(old) && !stat(path.join(keeperHome,key+'.json'))){
    const info=stat(old)
    check(info.isFile() && info.nlink===1 && info.size<=64*1024*1024)
    if(JSON.parse(fs.readFileSync(old,'utf8')).projectId===p.projectId)keeperKey=legacy.keeperKey
  }
  // Re-scope indexes and invalidate outstanding approvals when the project
  // acquires a nested boundary. Do not import rows from the old, broader index.
  const descendants=state.protectedRoots.filter(r=>p.roots.some(parent=>r!==parent && under(parent,r))).sort()
  return {managed:true,projectId:p.projectId,keeperKey,indexKey:descendants.length?digest([key,descendants]):key,
    epoch:descendants.length?digest([p.epoch,descendants]):p.epoch,roots:p.roots}
}
