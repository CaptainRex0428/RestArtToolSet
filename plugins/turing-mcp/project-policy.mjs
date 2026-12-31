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
    'design_preview','design_apply','design_context','finish'],
  sync:['knowledge_publish','plugin_publish','status','preview','apply','exchange_preview','exchange_apply','exchange_query','git_status','git_preview','git_queue','git_cancel','git_run','git_query',
    'contribution_preview','contribution_status','contribution_apply','pack_resolve','skill_find','asset_status','asset_preview','asset_apply'],
  mcp:['knowledge_publish','plugin_publish','capabilities','search','knowledge_preview','contribution_preview','asset_check','asset_preview','distill_preview','catalog_preview','pack_resolve','skill_find','install_preview'],
  distill:['status','inspect','search','preview','apply'],
  catalog:['status','preview','apply'],
  export:['list','preview','apply']
}
const toolName=(plugin,op)=>(plugin==='mcp'?'turing':plugin)+'_'+op
export function knownTool(name){
  return Object.entries(operations).some(([plugin,ops])=>ops.some(op=>name===toolName(plugin,op)))
}
export function assigned(p,plugin,op){
  const allowed=kind=>{
    const name=toolName(plugin,kind)
    if(kind==='knowledge_publish'||kind==='plugin_publish')
      return p.items.includes('mcp:'+name)&&!p.items.includes('exclude:'+name)
    return !p.items.includes('exclude:'+name) && (p.packages.includes('turing-'+plugin) ||
      p.items.includes('plugin:turing-'+plugin) || p.items.includes('mcp:'+name))
  }
  return op?operations[plugin].includes(op) && allowed(op):operations[plugin].some(allowed)
}
// Historical overlap still protects mutations and telemetry. A read may
// infer only one current owner of this root, never a preferred/granted one.
export function uniqueReadOwner(state,root){
  const matches=state?.projects.filter(p=>p.roots.includes(root))
  if(matches?.length!==1||!matches[0].linked)return
  if(state.protectedRoots.some(r=>r!==root&&(under(r,root)||under(root,r))))return
  return matches[0]
}
export function projectScope(root,projectId,grant,keeperHome=process.env.TURING_KEEPER_HOME||path.join(os.homedir(),'.turing/toolset/keeper'),operation){
  const state=readRegistry()
  if(['mcp','catalog','distill','export'].includes(grant))check(state && projectId && operation,'PROJECT_NOT_AUTHORIZED')
  const legacy={managed:false,keeperKey:digest(root),indexKey:hash(root),epoch:''}
  if(!state)return legacy
  const matches=state.projects.filter(p=>p.roots.includes(root))
  const specific=state.projects.some(p=>p.projectId===projectId) || state.retired.includes(projectId)
  if(!matches.length){
    check(!['mcp','catalog','distill','export'].includes(grant) && !isStrict(state) && !specific && !state.protectedRoots.some(r=>under(r,root)||under(root,r)),'PROJECT_NOT_AUTHORIZED')
    return legacy
  }
  if(projectId===undefined){
    const lookup=(grant==='keeper'&&['status','query','knowledge_query'].includes(operation))||
      (grant==='sync'&&['status','skill_find'].includes(operation))
    check(matches.length===1 && (!state.ambiguousRoots.includes(root)||
      (lookup&&uniqueReadOwner(state,root)===matches[0])),'PROJECT_ID_REQUIRED')
  }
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

// Package selection is portable. A grant is local and never inherited from
// a preference, another project, a dependency, or the device's installation.
export const featureIds=Object.freeze([
  'design','writing','image','presentation','three-d','garment','animation-rigging','materials-textures','unreal',
  'game-planning','gameplay','level-design','game-balance','game-programming','game-ai','game-testing','game-release',
  'development','web','ai-engineering','automation','engine-development','video','audio','media',
  'education','exam','research','project','governance','operations','sales','career'
])
// Classification is deliberately independent of the installation boundary.
// Planned IDs survive exchange but cannot become executable by guessing a prefix.
export const bundleDirections=Object.freeze({
  'turing-design':Object.freeze(['design','writing','image','presentation']),
  'turing-three-d':Object.freeze(['three-d','garment','animation-rigging','materials-textures','unreal']),
  'turing-gamer':Object.freeze(['game-planning','gameplay','level-design','game-balance','game-programming','game-ai','game-testing','game-release']),
  'turing-development':Object.freeze(['development','web','ai-engineering','automation','engine-development']),
  'turing-media':Object.freeze(['media','video','audio']),
  'turing-education':Object.freeze(['education','exam','research']),
  'turing-operations':Object.freeze(['operations','project','governance']),
  'turing-sales':Object.freeze(['sales']),
  'turing-career':Object.freeze(['career'])
})
export const featurePackages=Object.freeze(Object.keys(bundleDirections))
export const packageIds=Object.freeze(['turing-keeper','turing-sync','turing-mcp','turing-manager',
  'turing-distill','turing-catalog','turing-export',...featurePackages])
export const packageName=id=>id==='game-dev'?'turing-three-d':featurePackages.find(key=>bundleDirections[key].includes(id))??id
export const directionSkill=id=>id==='gameplay'?'turing-game-dev':'turing-'+id
export const technicalArtSkills=Object.freeze([
  'toon-sdf-normal-baker',
  'turingta-route',
  'turingta-material',
  'turingta-payload',
  'turingta-lookdev',
  'turingta-shadow',
  'turingta-transfer',
  'turingta-trace',
  'turingta-ui',
  'turingta-vfx',
  'turingta-author',
  'turingta-engine',
  'turingta-history',
  'turingta-recovery'
])
export const designMethods=Object.freeze(['design-stanford-thinking','design-double-diamond'])
// A method ID identifies one direction, never a grant. Only methods listed
// in the reviewed slot, active index and local approval can be executed.
export function methodDirection(pluginId,skillId){
  if(!featurePackages.includes(pluginId)||typeof skillId!=='string'||skillId.length>63)return
  return bundleDirections[pluginId].find(id=>skillId.startsWith(id+'-method-')&&
    /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(skillId.slice(id.length+8)))
}
export const skillTarget=(pluginId,skillId)=>skillIds(pluginId).includes(skillId)||!!methodDirection(pluginId,skillId)
export function skillIds(pluginId,active=[]){
  if(!featurePackages.includes(pluginId))return []
  const ids=bundleDirections[pluginId].map(directionSkill)
  if(pluginId==='turing-design')ids.push(...designMethods)
  if(pluginId==='turing-three-d')ids.push('three-d-blender-bridge','three-d-model-review','three-d-material-review','three-d-export-check',...technicalArtSkills)
  return ids.concat([...new Set(active.filter(k=>methodDirection(pluginId,k)))].sort())
}
export function packSelection(p,pluginId,active=[]){
  const included=p.packages.includes(pluginId)||p.items.includes('plugin:'+pluginId)
  const approved=p.approvedSkills?.[pluginId]
  const named=p.items.flatMap(key=>key.startsWith('skill:')?[key.slice(6)]:key.startsWith('exclude:')?[key.slice(8)]:[])
  const skills=skillIds(pluginId,[...active,...named,...(Array.isArray(approved)?approved:[])])
  const excluded=skills.filter(id=>p.items.includes('exclude:'+id))
  // Old game-dev and skill:turing-game-dev selections belong to the former
  // 3D package. Read those as history only, never as a new Gamer grant.
  const items=skills.filter(id=>{
    const choice=id==='turing-game-dev'?'turing-gameplay':id
    return !excluded.includes(id)&&(included||p.items.includes('skill:'+choice)||
      (choice.startsWith('turing-')&&p.packages.includes(choice.slice(7))))
  })
  return {pluginId,mode:included?'package':'items',items,excluded}
}
function mappedAccess(root,projectId,pluginId,grant){
  const denied='PROJECT_NOT_AUTHORIZED'
  check(typeof projectId==='string'&&featurePackages.includes(pluginId),denied)
  const fold=v=>process.platform==='win32'?v.toLowerCase():v
  check(typeof root==='string'&&path.isAbsolute(root)&&!/^[/\\]{2}/.test(root)&&
    fold(root)===fold(path.resolve(root))&&path.parse(root).root!==root,denied)
  let folder=path.parse(root).root
  for(const part of root.slice(folder.length).split(path.sep)){
    folder=path.join(folder,part)
    check(stat(folder)?.isDirectory(),denied)
  }
  check(fold(fs.realpathSync.native(root))===fold(root),denied)
  const state=readRegistry()
  const p=state?.projects.find(x=>x.projectId===projectId&&x.linked&&x.roots.includes(fold(root)))
  check(p?.grants.includes(grant),denied)
  const pins=[...state.preferences.items,...p.items].filter(x=>x.startsWith('version:'+pluginId+'@'))
  return {p,scope:{projectId,pluginId,epoch:digest([p.epoch,state.revision]),version:pins.at(-1)?.split('@')[1]??'market'}}
}
export function packAccess(root,projectId,pluginId){
  const {p,scope}=mappedAccess(root,projectId,pluginId,'packs')
  const selected=packSelection(p,pluginId)
  check(selected.items.length>0,'PACKAGE_NOT_ASSIGNED')
  return {...scope,...selected}
}
export function installAccess(root,projectId,pluginId){
  return mappedAccess(root,projectId,pluginId,'install').scope
}

// Only edit an unambiguous boolean in the canonical plugin tables. Unknown
// plugin encodings, multiline strings or inline tables require manual review.
// Never deserialize unrelated settings or return TOML lines to a caller.
export function parseNative(raw){
  const packages=['keeper','sync','mcp','distill','catalog','export',...featurePackages.map(k=>k.slice(7))]
  const marker=' # restart-toolset default-off'
  const noFlags=()=>({keeper:null,sync:null,mcp:null})
  const valid=ok=>check(ok,'SCOPE_TOML_CONFLICT')
  const native=noFlags(), lines=raw.split('\n'), rows={}
  let section
  for(let i=0;i<lines.length;i++){
    const line=lines[i], trimmed=line.trim()
    if(!trimmed || trimmed.startsWith('#'))continue
    valid(!/"""|'''/.test(trimmed))
    if(trimmed.startsWith('[')){
      section=undefined
      // Codex stores approval state for individual hooks outside [plugins].
      // Only accept its literal table shape; a hook's enabled key is never a
      // plugin switch. Keep every original line for scoped edits and rollback.
      if(/^\[hooks\.state\."turing-(?:manager|keeper|mcp)@restart-toolset:hooks\/hooks\.json:(?:session_start|user_prompt_submit|post_tool_use|subagent_start|interrupt|stop):[0-9]+:[0-9]+"\]\s*(?:#.*)?$/.test(trimmed))continue
      const primary=trimmed.match(/^\[\s*plugins\s*\.\s*(["'])turing-([a-z][a-z0-9-]{0,39})@restart-toolset\1\s*\]\s*(?:#.*)?$/)
      if(primary&&(packages.includes(primary[2])||primary[2]==='manager')){
        section=primary[2]
        valid(!rows[section])
        rows[section]={}
      }else{
        // Refuse disguised table aliases. Subtables of other plugins are unrelated.
        valid(!/\\[uU][0-9a-fA-F]{4}/.test(trimmed) && !/turing-([a-z][a-z0-9-]{0,39})@restart-toolset/.test(trimmed))
        valid(!/^\[\s*(?:"plugins"|'plugins'|plugins)\s*\]/.test(trimmed))
      }
      continue
    }
    const key=trimmed.slice(0,trimmed.indexOf('=')).trim()
    valid(!/^(?:plugins|"plugins"|'plugins')(?:\s*\.|$)/.test(key) && !/\\[uU][0-9a-fA-F]{4}/.test(key))
    if(!section)continue
    if(!/^(?:enabled|"enabled"|'enabled')(?:\s*\.|$)/.test(key))continue
    const pair=line.match(/^(\s*enabled\s*=\s*)(true|false)([ \t]*(?:#[^\r\n]*)?\r?)$/)
    valid(pair && rows[section].index===undefined)
    const [,prefix,value,suffix]=pair
    const tagged=suffix.startsWith(marker) && /^(?:\s|#|$)/.test(suffix.slice(marker.length))
    rows[section]={index:i,prefix,suffix,tagged}
    native[section]=value==='true'
  }
  valid(Object.values(rows).every(row=>row.index!==undefined))
  const manager=native.manager===true
  delete native.manager
  return {lines,native,manager,rows}
}

// Inventory reports user defaults. A root-specific switch may override them.
// Reject stale managed settings and ambiguous TOML rather than guessing.
export function projectEnabled(row,root,projectId,state=readRegistry()){
  if(!['ready','disabled'].includes(row?.status))return false
  const fold=x=>process.platform==='win32'?x.toLowerCase():x
  const record=state?.nativeProjects?.find(r=>fold(r.root)===fold(root))
  try{
    const dir=path.join(root,'.codex'),file=path.join(dir,'config.toml')
    if(!withinProject(root,projectId,file,state))return false
    const folder=stat(dir)
    if(folder&&!folder.isDirectory())return false
    const info=stat(file)
    if(!info)return !record&&row.status==='ready'
    if(!info.isFile()||info.nlink!==1||info.size>1048576||fold(fs.realpathSync.native(file))!==fold(file))return false
    const bytes=fs.readFileSync(file),raw=bytes.toString('utf8')
    if(!Buffer.from(raw).equals(bytes)||/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]|\r(?!\n)/.test(raw))return false
    const key=row.id.slice(7)
    const local=parseNative(raw).native[key]
    if(record&&(record.projectId!==projectId||fold(record.file)!==fold(file)||record.hash!==hash(bytes)||
      (record.applied[key]??null)!==(local??null)))return false
    if(local===true&&state.projects.some(p=>p.projectId!==projectId&&p.roots.some(r=>under(r,root)||under(root,r))))return false
    return local??(row.status==='ready')
  }catch{return false}
}
