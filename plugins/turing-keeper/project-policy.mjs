// Shared by both standalone packages. An absent registry preserves legacy bindings.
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
  return data
}

const operations={
  keeper:['status','bind','query','preview','apply','pause','resume','knowledge_query','knowledge_preview','knowledge_apply'],
  sync:['status','preview','apply','exchange_preview','exchange_apply','exchange_query','git_status','git_preview','git_queue','git_cancel','git_run','git_query']
}
export function knownTool(name){
  return Object.entries(operations).some(([plugin,ops])=>ops.some(op=>name===plugin+'_'+op))
}
export function assigned(p,plugin,op){
  const allowed=kind=>{
    const name=plugin+'_'+kind
    return !p.items.includes('exclude:'+name) && (p.packages.includes('turing-'+plugin) ||
      p.items.includes('plugin:turing-'+plugin) || p.items.includes('mcp:'+name))
  }
  return op?operations[plugin].includes(op) && allowed(op):operations[plugin].some(allowed)
}
export function projectScope(root,projectId,grant,keeperHome=process.env.TURING_KEEPER_HOME||path.join(os.homedir(),'.turing/toolset/keeper'),operation){
  const state=readRegistry()
  const legacy={managed:false,keeperKey:digest(root),indexKey:hash(root),epoch:''}
  if(!state)return legacy
  const matches=state.projects.filter(p=>p.roots.includes(root))
  const specific=state.projects.some(p=>p.projectId===projectId) || state.retired.includes(projectId)
  if(!matches.length && !state.protectedRoots.includes(root) && !specific)return legacy
  check((matches.length===1 && !state.ambiguousRoots.includes(root)) || projectId!==undefined,'PROJECT_ID_REQUIRED')
  const p=projectId===undefined?matches[0]:matches.find(p=>p.projectId===projectId)
  check(p?.linked && p.grants.includes(grant),'PROJECT_NOT_AUTHORIZED')
  const plugin=grant==='keeper'?'keeper':'sync'
  check(assigned(p,plugin,operation),'PACKAGE_NOT_ASSIGNED')
  if(grant==='knowledge')check(assigned(p,'keeper','query') && assigned(p,'keeper','knowledge_query') && state.switches.knowledge && p.grants.includes('sync') && p.grants.includes('keeper'),'KNOWLEDGE_NOT_AUTHORIZED')
  // Old Keeper files carry a stable ID. Reuse only the exact matching file.
  // Legacy indexes have no owner ID and are never silently adopted.
  const key=digest(['sidebar',p.projectId,root])
  const old=path.join(keeperHome,legacy.keeperKey+'.json')
  let keeperKey=key
  if(stat(old) && !stat(path.join(keeperHome,key+'.json'))){
    const info=stat(old)
    check(info.isFile() && info.nlink===1 && info.size<=64*1024*1024)
    if(JSON.parse(fs.readFileSync(old,'utf8')).projectId===p.projectId)keeperKey=legacy.keeperKey
  }
  return {managed:true,projectId:p.projectId,keeperKey,indexKey:key,epoch:p.epoch,roots:p.roots}
}
