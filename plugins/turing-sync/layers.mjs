// Read local, reviewed customizations as data. Never execute a skill, copy a
// project rule into the upstream package, or use text as an access decision.
import fs from 'node:fs'
import path from 'node:path'
import {readRegistry,projectEnabled,packAccess,projectScope,withinProject,skillTarget,packSelection} from './project-policy.mjs'
import {canonical,hash,check} from './scan.mjs'
import {text} from './installed.mjs'
import {approvedItems,featureInventory as inventory} from './pack-state.mjs'

const id=s=>typeof s==='string'&&/^[a-z0-9][a-z0-9._-]{0,79}$/.test(s)
const digest=s=>typeof s==='string'&&/^[0-9a-f]{64}$/.test(s)
const safe=(v,reason='PACK_INVALID')=>check(v,reason)
const keys=(o,allowed)=>safe(o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).every(k=>allowed.includes(k)))
const decode=s=>{try{return JSON.parse(s.replace(/^\uFEFF/,''))}catch{throw Error('PACK_INVALID')}}
const folder='.restart/distill/'
function readLocal(root,projectId,relative,optional=false){
  const parts=relative.split('/')
  let file=root
  for(const [i,part] of parts.entries()){
    safe(part.length>0&&part!=='.'&&part!=='..'&&!/[\\:\x00-\x1f]/.test(part))
    file=path.join(file,part)
    safe(withinProject(root,projectId,file),'PROJECT_NOT_AUTHORIZED')
    const info=fs.lstatSync(file,{throwIfNoEntry:false})
    if(!info&&optional)return null
    safe(info&&(i+1===parts.length?info.isFile()&&info.nlink===1&&info.size<=1048576:info.isDirectory()),'PACK_STALE')
  }
  return text(file,1048576)
}

export function adaptations(root,projectId){
  const raw=readLocal(root,projectId,folder+'index.json',true)
  if(raw===null)return []
  const index=decode(raw)
  safe(index?.schema===1&&index.projectId===projectId,'PROJECT_NOT_AUTHORIZED')
  safe(Array.isArray(index.capabilities)&&index.capabilities.length<=512)
  const seen=new Set()
  for(const row of index.capabilities){
    safe(id(row?.id)&&!seen.has(row.id)&&digest(row.fingerprint))
    seen.add(row.id)
    if(row.source==='pack'){
      // A historical overlay remains readable as evidence, never applied to Gamer.
      const legacy=row.pluginId==='turing-three-d'&&row.skillId==='turing-game-dev'&&/^0\.1\.\d+$/.test(row.version)
      safe((legacy||skillTarget(row.pluginId,row.skillId))&&typeof row.version==='string'&&/^\d+\.\d+\.\d+$/.test(row.version))
      safe((row.packageFingerprint==null||digest(row.packageFingerprint))&&row.master==='skills/'+row.skillId+'/SKILL.md')
    }else safe(row.source==='project')
    if(row.overlay!=null)safe(row.overlay===folder+'overlays/'+row.id+'.json'&&digest(row.overlaySha256))
  }
  return index.capabilities
}

function mergeRules(raw){
  const doc=decode(raw)
  keys(doc,['schema','organization','project'])
  safe(doc.schema===1)
  const merged=new Map()
  for(const layer of ['organization','project']){
    safe(Array.isArray(doc[layer])&&doc[layer].length<=64)
    const seen=new Set()
    for(const rule of doc[layer]){
      keys(rule,layer==='organization'?['id','text','overridable']:['id','text','replaces'])
      safe(id(rule.id)&&!seen.has(rule.id)&&typeof rule.text==='string'&&rule.text.trim()&&rule.text.length<=1000&&
        !/[\x00-\x1f\u2028\u2029]/.test(rule.text)&&(!Object.hasOwn(rule,'overridable')||typeof rule.overridable==='boolean'))
      seen.add(rule.id)
      const prior=merged.get(rule.id)
      if(prior)safe(prior.overridable===true&&rule.replaces===hash(prior.text),'PACK_CONFLICT')
      else safe(!Object.hasOwn(rule,'replaces'),'PACK_CONFLICT')
      merged.set(rule.id,{...rule,layer})
    }
  }
  return [...merged.values()]
}

export function resolvePack(input,rows){
  keys(input,['root','projectId','pluginId'])
  const {projectId,pluginId}=input
  const access=packAccess(input.root,projectId,pluginId)
  const root=canonical(input.root)
  const auth=projectScope(root,projectId,'sync',undefined,'pack_resolve')
  // A verified installation is a baseline, not project authorization.
  const row=(rows??inventory().rows).find(x=>x.id===pluginId)
  safe(projectEnabled(row,root,projectId),'PACK_UNAVAILABLE')
  safe(access.version==='market'||access.version===row.version,'PACK_VERSION_MISMATCH')
  const project=readRegistry().projects.find(p=>p.projectId===projectId)
  const granted=approvedItems(project,pluginId)
  const assigned=packSelection(project,pluginId,row.features.active).items
  const pending=assigned.filter(k=>row.features.pending.includes(k))
  const needsApproval=assigned.filter(k=>row.features.active.includes(k)&&!granted.includes(k))
  const items=assigned.filter(k=>row.features.active.includes(k)&&granted.includes(k))
  const dir=path.dirname(row.file)
  const manifest=decode(text(path.join(dir,'pack.json'),65536))
  safe(manifest.schema===1&&manifest.id===pluginId&&manifest.version===row.version&&
    Array.isArray(manifest.skills)&&items.every(id=>manifest.skills.includes(id)))
  const skills=items.map(skillId=>({
    skillId,fingerprint:hash(text(path.join(dir,'skills',skillId,'SKILL.md'),1048576))
  }))
  const overlays=[],conflicts=[]
  for(const entry of adaptations(root,projectId)){
    if(entry.source!=='pack'||entry.pluginId!==pluginId||!items.includes(entry.skillId))continue
    const capabilityId=entry.id
    try{
      const current=skills.find(s=>s.skillId===entry.skillId)
      safe(!overlays.some(o=>o.skillId===entry.skillId),'PACK_CONFLICT')
      let rules=[]
      if(entry.overlay){
        const raw=readLocal(root,projectId,entry.overlay)
        safe(hash(raw)===entry.overlaySha256,'PACK_STALE')
        rules=mergeRules(raw)
      }
      // Keep overrides intact. A changed base requires a fresh review; never
      // guess whether it is safe to replay an old semantic patch.
      safe(current.fingerprint===entry.fingerprint&&(!entry.packageFingerprint||
        (row.hash===entry.packageFingerprint&&row.version===entry.version)),'PACK_VERSION_MISMATCH')
      overlays.push({capabilityId,skillId:entry.skillId,version:entry.version,
        fingerprint:entry.fingerprint,overlaySha256:entry.overlaySha256??null,rules})
    }catch(e){
      if(!['PACK_INVALID','PACK_CONFLICT','PACK_STALE','PACK_VERSION_MISMATCH'].includes(e.message))throw e
      conflicts.push({capabilityId,reason:e.message})
    }
  }
  safe(packAccess(root,projectId,pluginId).epoch===access.epoch&&
    projectScope(root,projectId,'sync',undefined,'pack_resolve').epoch===auth.epoch,'PACK_STALE')
  return {...access,assigned,items,pending,needsApproval,installedVersion:row.version,skills,
    status:conflicts.length?'conflict':items.length?'ready':needsApproval.length?'approval_required':'pending',overlays:conflicts.length?[]:overlays,conflicts}
}
