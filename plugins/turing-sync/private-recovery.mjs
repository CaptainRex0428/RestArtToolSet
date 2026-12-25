// Read only conventional project definitions. Plans and proposals stay under local Sync storage.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {createHash,randomUUID} from 'node:crypto'
import {withinProject,readRegistry,knownTool} from './project-policy.mjs'

const hash=v=>createHash('sha256').update(v).digest('hex')
const digest=v=>hash(JSON.stringify(v))
const fold=s=>process.platform==='win32'?s.toLowerCase():s
const stat=p=>fs.lstatSync(p,{throwIfNoEntry:false})
const validId=s=>typeof s==='string' && /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,79}$/.test(s)
const hex=s=>typeof s==='string' && /^[a-f0-9]{64}$/.test(s)
const exists=(p,q)=>p===q || q.startsWith(p+path.sep)
const limit=12*1024*1024
class PlanError extends Error {}
function check(value,code='PRIVATE_INVALID_INPUT'){if(!value)throw new PlanError(code)}
function literalPath(value,allowMissing=false){
  check(typeof value==='string' && path.isAbsolute(value) && value.length<=2048 &&
    !/^[\\/]{2}|[\x00-\x1f\x7f]|(?:^|[\\/])\.\.?(?:[\\/]|$)/.test(value),'PRIVATE_UNSAFE')
  if(process.platform==='win32')check(/^[a-z]:[\\/]/i.test(value) && !/[:"<>|?*]|[. ](?:[\\/]|$)/.test(value.slice(2)),'PRIVATE_UNSAFE')
  const full=path.resolve(value), base=path.parse(full).root
  check(full!==base && fold(full)!==fold(os.homedir()),'PRIVATE_UNSAFE')
  let current=base
  for(const part of full.slice(base.length).split(path.sep)){
    current=path.join(current,part)
    const info=stat(current)
    if(allowMissing && !info)return null
    check(info?.isDirectory() && !info.isSymbolicLink(),'PRIVATE_UNSAFE')
  }
  const real=fs.realpathSync.native(full)
  check(fold(real)===fold(full),'PRIVATE_UNSAFE')
  return real
}
const destinations=['project','company','generic']
function validate(op,input,c){
  check(/^(?:recovery|contribution)_(?:status|preview|apply)$/.test(op))
  const [type,action]=op.split('_')
  const allowed=['projectId']
  if(type==='recovery')allowed.push('candidateRoot','devicePackages','deviceItems','deviceVersions')
  else if(action!=='status')allowed.push('ids','destination')
  if(action==='apply')allowed.push('previewId','expiresAt','confirm')
  check(input && Object.keys(input).every(k=>allowed.includes(k)) && validId(input.projectId))
  const p=c.projects.find(p=>p.projectId===input.projectId)
  check(p && p.linked===true && p.grants.includes(type) && p.roots.length>0 && p.roots.length<=32,'PROJECT_NOT_AUTHORIZED')
  check(Number.isSafeInteger(c.revision) && c.revision>0)
  if(input.ids!==undefined)check(Array.isArray(input.ids) && input.ids.length>0 && input.ids.length<=4096 &&
    input.ids.every(hex) && new Set(input.ids).size===input.ids.length)
  if(type==='contribution'&&action!=='status')check(destinations.includes(input.destination))
  for(const value of [input.devicePackages,input.deviceItems])if(value!==undefined)
    check(Array.isArray(value)&&value.length<=4096 && value.every(x=>typeof x==='string' && /^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,160}$/.test(x)))
  if(input.deviceVersions!==undefined){
    const v=input.deviceVersions
    check(v && typeof v==='object' && !Array.isArray(v) && Object.entries(v).every(([k,n])=>
      ['turing-keeper','turing-sync','turing-manager','turing-mcp'].includes(k) && typeof n==='string' && /^(?:0|[1-9][0-9]{0,5})(?:\.(?:0|[1-9][0-9]{0,5})){2}$/.test(n)))
  }
  const home=literalPath(c.home)
  for(const root of p.roots){
    const normalized=fold(path.resolve(root))
    check(!exists(normalized,fold(home))&&!exists(fold(home),normalized),'PRIVATE_UNSAFE')
  }
  const binding=digest([c.generation??0,p.projectId,p.sidebarId??null,p.roots])
  return {type,action,p,home,binding,file:path.join(home,'work-'+binding+'.json')}
}

function load(file,binding){
  const info=stat(file)
  if(!info)return {schema:1,binding,plan:null,baseline:[],proposals:[]}
  check(info.isFile() && info.nlink===1 && info.size<=limit,'PRIVATE_STORAGE')
  const state=JSON.parse(fs.readFileSync(file,'utf8'))
  check(state.schema===1 && state.binding===binding && Array.isArray(state.baseline) && Array.isArray(state.proposals),'PRIVATE_STORAGE')
  return state
}
function save(file,state){
  const text=JSON.stringify(state)
  check(Buffer.byteLength(text)<=limit,'PRIVATE_SIZE')
  const tmp=file+'.'+randomUUID()+'.tmp'
  fs.writeFileSync(tmp,text,{flag:'wx',mode:0o600,flush:true})
  try{
    fs.renameSync(tmp,file)
    check(fs.readFileSync(file,'utf8')===text,'PRIVATE_STORAGE')
  }finally{fs.rmSync(tmp,{force:true})}
}

function desired(values,installed){
  return [...new Set(values)].sort().map(id=>({id,status:
    installed===undefined?'unknown':installed.includes(id)?'present':'missing'}))
}
function plan(input,c,{home,p}){
  const candidateRoot=input.candidateRoot===undefined?null:literalPath(input.candidateRoot)
  if(candidateRoot)check(!exists(fold(home),fold(candidateRoot)) && !exists(fold(candidateRoot),fold(home)),'PRIVATE_UNSAFE')
  const items=[...(c.items||[]),...(p.items||[])]
  const catalog=JSON.parse(fs.readFileSync(new URL('./catalog.json',import.meta.url),'utf8'))
  const planned=new Set(catalog.categories.flatMap(g=>g.items).filter(row=>row.status==='planned').map(row=>row.id))
  const pins=new Map(items.filter(x=>x.startsWith('version:')).map(x=>x.slice(8).split('@')))
  const operation=x=>/^mcp:(keeper|sync)_/.test(x) || (x.startsWith('mcp:turing_') && knownTool(x.slice(4)))
  const operations=items.filter(operation).map(x=>x.startsWith('mcp:turing_')?'turing-mcp':'turing-'+x.slice(4).split('_')[0])
  const packages=desired([...operations,...(c.packages||[]),...(p.packages||[]),
    ...items.filter(id=>id.startsWith('plugin:')).map(id=>id.slice(7))],input.devicePackages)
  for(const row of packages){
    if(planned.has(row.id) && row.status==='missing')row.status='unknown'
    row.baseline=pins.get(row.id)==='market'?null:pins.get(row.id)??null
    row.installedVersion=Object.hasOwn(input.deviceVersions??{},row.id)?input.deviceVersions[row.id]:null
    if(row.installedVersion){
      check(row.status!=='missing')
      row.status=row.baseline && row.installedVersion!==row.baseline?'mismatch':'present'
    }else if(row.baseline && row.status==='present')row.status='unknown'
  }
  return {
    projectId:p.projectId,roots:p.roots.map(root=>({path:root,exists:!!literalPath(root,true)})),candidateRoot,
    packages,planned:packages.filter(row=>planned.has(row.id)).map(row=>row.id),
    items:desired(items.filter(id=>!/^(?:version:|exclude:|plugin:)/.test(id)&&!operation(id)),input.deviceItems)
  }
}
const safeName=s=>typeof s==='string' && /^[\p{L}\p{N}][\p{L}\p{N}_ +@.()-]{0,119}$/u.test(s) &&
  !/(?:^|[-. ])(?:secret|password|private[-_]?key|token|credentials|cache|node_modules|vendor)(?:$|[-. ])|冲突文件|[. ]$|^(?:sk-|gh[pousr]_|github_pat_|AKIA|ASIA)/i.test(s)
function scan(p){
  const registry=readRegistry()
  const entries=new Map(), skipped=[]
  let bytesRead=0
  p.roots.forEach((value,rootIndex)=>{
    const root=literalPath(value,true)
    check(root,'PROJECT_LINK_REQUIRED')
    function omit(relative){skipped.push({rootIndex,path:relative})}
    function checkPath(relative,isDir){
      let absolute=root
      const parts=relative.split('/')
      for(let i=0;i<parts.length;i++){
        absolute=path.join(absolute,parts[i])
        if(!withinProject(root,p.projectId,absolute,registry)){omit(relative);return null}
        const info=stat(absolute)
        if(!info)return null
        const valid=(i<parts.length-1||isDir)?info.isDirectory():info.isFile()&&info.nlink===1&&info.size<=2*1024*1024
        if(!valid||info.isSymbolicLink()){
          omit(relative)
          return null
        }
      }
      if(fold(fs.realpathSync.native(absolute))!==fold(absolute)){omit(relative);return null}
      return absolute
    }
    function names(relative){
      const dir=checkPath(relative,true)
      if(!dir)return []
      const names=fs.readdirSync(dir)
      check(names.length<=8192,'PRIVATE_SIZE')
      return names.filter(safeName).sort()
    }
    function add(kind,relative){
      const filename=checkPath(relative,false)
      if(!filename)return
      const info=stat(filename)
      check(info?.isFile() && info.nlink===1 && info.size<=2*1024*1024,'PRIVATE_UNSAFE')
      bytesRead+=info.size
      check(bytesRead<=64*1024*1024 && entries.size<4096,'PRIVATE_SIZE')
      const id=digest([rootIndex,relative])
      entries.set(id,{id,path:relative,rootIndex,kind,after:hash(fs.readFileSync(filename))})
    }
    // Do not walk arbitrary workspaces, dependency trees or host caches.
    for(const dir of ['.agents/skills','.codex/skills'])
      for(const name of names(dir))add('skill',dir+'/'+name+'/SKILL.md')
    for(const name of names('.codex/agents'))if(name.endsWith('.toml'))add('agent','.codex/agents/'+name)
    for(const f of ['.codex/hooks.json','.codex/hooks/hooks.json','hooks/hooks.json'])add('hook',f)
    for(const dir of ['.codex/hooks','hooks'])
      for(const name of names(dir))if(/\.(?:m?js|cjs|ps1|sh|py)$/.test(name))add('hook',dir+'/'+name)
    if(checkPath('.codex-plugin/plugin.json',false)||checkPath('plugin.json',false))
      for(const name of names('skills'))add('skill','skills/'+name+'/SKILL.md')
  })
  const blocked=row=>skipped.some(skip=>skip.rootIndex===row.rootIndex &&
    (skip.path===row.path || row.path.startsWith(skip.path+'/')))
  return {entries,blocked,omitted:skipped.length}
}
function changes(state,snapshot){
  const prior=new Map(state.baseline.map(r=>[r.id,r]))
  const rows=[]
  for(const [id,row] of snapshot.entries){
    const before=prior.get(id)?.after??null
    if(before!==row.after)rows.push({...row,change:before?'modified':'added',before})
    prior.delete(id)
  }
  for(const row of prior.values()){
    if(!snapshot.blocked(row))rows.push({...row,change:'removed',before:row.after,after:null})
  }
  return rows
}
function contribution(input,s,state){
  const snapshot=scan(s.p)
  const rows=changes(state,snapshot)
  const common={projectId:s.p.projectId,initialized:state.proposals.length>0,omitted:snapshot.omitted}
  if(s.action==='status'){
    const proposals=state.proposals.slice(-20).reverse().map(proposal=>({...proposal,
      items:proposal.items.map(row=>({...row,current:!snapshot.blocked(row) &&
        (snapshot.entries.get(row.id)?.after??null)===row.after}))}))
    return {...common,total:state.proposals.length,changes:rows.length,proposals}
  }
  const selected=input.ids?new Set(input.ids):null
  const items=selected?rows.filter(row=>selected.has(row.id)):rows
  check(!selected || selected.size===items.length,'PRIVATE_STALE_PREVIEW')
  return {...common,destination:input.destination,items,remaining:rows.length-items.length}
}
function capture(state,result,at,id){
  const proposal={id,destination:result.destination,at,items:result.items}
  const baseline=new Map(state.baseline.map(row=>[row.id,row]))
  for(const row of result.items){
    if(!row.after)baseline.delete(row.id)
    else baseline.set(row.id,{id:row.id,path:row.path,kind:row.kind,rootIndex:row.rootIndex,after:row.after})
  }
  state.baseline=[...baseline.values()]
  state.proposals.push(proposal)
  return proposal.id
}

function evaluate(input,c,s){
  const state=load(s.file,s.binding)
  const result=s.type==='recovery'?plan(input,c,s):contribution(input,s,state)
  if(s.action==='status')return s.type==='recovery'?{...result,status:'ready',plan:state.plan}:result
  const applying=s.action==='apply'
  const now=Date.now()
  const expiresAt=applying?input.expiresAt:now+900000
  const {previewId:submitted,confirm,expiresAt:unused,...options}=input
  check(!applying || (confirm===true && Number.isSafeInteger(expiresAt) && expiresAt>now && expiresAt<=now+900000 &&
    typeof submitted==='string' && /^[a-f0-9-]{36}\.[a-f0-9]{64}$/.test(submitted)),'PRIVATE_CONFIRM_REQUIRED')
  const nonce=applying?submitted.split('.')[0]:randomUUID()
  const previewId=nonce+'.'+digest([c.revision,s.type,s.binding,nonce,expiresAt,options,digest(state),result])
  check(!applying || previewId===submitted,'PRIVATE_STALE_PREVIEW')
  const unchanged=s.type==='contribution' && result.items.length===0
  if(!applying)return {...result,previewId,expiresAt,status:unchanged?'unchanged':'review'}
  if(unchanged)return {...result,status:'unchanged'}
  const at=new Date(now).toISOString()
  if(s.type==='recovery'){
    state.plan={...result,at}
    save(s.file,state)
    return {...result,status:'planned',plan:state.plan}
  }
  const proposalId=capture(state,result,at,digest(previewId))
  save(s.file,state)
  return {...result,status:'saved',proposalId}
}
export function recovery(op,input,context){
  try{
    const s=validate(op,input,context)
    if(s.action!=='apply')return evaluate(input,context,s)
    const lock=path.join(s.home,'state.lock')
    let fd
    try{fd=fs.openSync(lock,'wx',0o600)}catch{throw new PlanError('PRIVATE_CONFLICT')}
    try{
      const registry=path.join(s.home,'state.json')
      const info=stat(registry)
      check(info?.isFile() && info.nlink===1 && info.size<=16*1024*1024 &&
        JSON.parse(fs.readFileSync(registry,'utf8')).revision===context.revision,'PRIVATE_STALE_PREVIEW')
      return evaluate(input,context,s)
    }finally{fs.closeSync(fd);fs.unlinkSync(lock)}
  }catch(err){
    if(err instanceof PlanError)throw err
    throw new PlanError('PRIVATE_STORAGE')
  }
}
