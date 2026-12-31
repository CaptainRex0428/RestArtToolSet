// A package can be installed before it contains a released, reviewed skill.
// Keep installation, native visibility and the local grant independent.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {inventory,text} from './installed.mjs'
import {featurePackages,bundleDirections,directionSkill,skillIds,packSelection,technicalArtSkills,designMethods,methodDirection} from './project-policy.mjs'

const legacy3D=['turing-three-d','turing-garment','turing-unreal','turing-game-dev','three-d-blender-bridge','three-d-model-review','three-d-material-review','three-d-export-check']
const equal=(a,b)=>JSON.stringify(a)===JSON.stringify(b)
const check=ok=>{if(!ok)throw Error('PACK_INVALID')}
export function describeFeatures(dir,id,version,building=false){
  const doc=JSON.parse(text(path.join(dir,'pack.json'),65536))
  check(doc.schema===1&&doc.id===id&&doc.version===version&&Array.isArray(doc.skills))
  const active=doc.skills,pending=[],methods=[]
  check(active.length<=128&&new Set(active).size===active.length)
  // Verify the complete historical list, but only expose surviving 3D skills.
  if(id==='turing-three-d'&&/^0\.1\.\d+$/.test(version)&&!Object.hasOwn(doc,'slots')){
    check(equal(active,legacy3D))
    const kept=active.filter(name=>name!=='turing-game-dev')
    return {status:'partial',active:kept,pending:skillIds(id).filter(name=>!kept.includes(name))}
  }
  // 0.2 did not ship the technical art helpers. Updating the manager alone must not invalidate it.
  if(id==='turing-three-d'&&/^0\.2\.\d+$/.test(version))pending.push(...technicalArtSkills)
  const directions=[...bundleDirections[id]]
  // Development 0.1.x was published before the engine slot existed.
  if(id==='turing-development'&&/^0\.1\.\d+$/.test(version)&&doc.slots?.length===4){
    directions.splice(directions.indexOf('engine-development'),1)
    pending.push('turing-engine-development')
  }
  check(doc.index==='skill-index.json'&&Array.isArray(doc.slots)&&doc.slots.length===directions.length)
  for(const direction of directions){
    const slot=doc.slots.find(item=>item.id===direction)
    check(slot&&slot.skillId===directionSkill(direction)&&['pending','active'].includes(slot.status))
    if(slot.status==='pending')pending.push(slot.skillId)
    if(Object.hasOwn(slot,'methods')){
      check(Array.isArray(slot.methods)&&slot.methods.length<=128&&
        slot.methods.every(k=>methodDirection(id,k)===direction)&&new Set(slot.methods).size===slot.methods.length)
      methods.push(...slot.methods)
    }
  }
  // Design 0.1 shipped only the four legacy directions. Never infer authorisation for the two methods.
  if(id==='turing-design'&&/^0\.1\.\d+$/.test(version))pending.push(...designMethods)
  const sameMembers=list=>equal([...list].sort(),[...active].sort())
  check(sameMembers(skillIds(id,methods).filter(k=>!pending.includes(k))))
  const meta=JSON.parse(text(path.join(dir,'.codex-plugin/plugin.json'),65536))
  const folder=path.join(dir,'skills')
  if(!active.length){
    check(!Object.hasOwn(meta,'skills')&&!fs.lstatSync(folder,{throwIfNoEntry:false}))
    check(Array.isArray(doc.tools)&&doc.tools.length===0)
  }else{
    check(['./skills/','./skills'].includes(meta.skills)&&fs.lstatSync(folder).isDirectory())
    check(sameMembers(fs.readdirSync(folder)))
    for(const key of active)check(text(path.join(folder,key,'SKILL.md'),1048576).trim())
  }
  if(!building){
    const index=JSON.parse(text(path.join(dir,doc.index),1048576))
    check(index.schema===1&&index.pluginId===id&&index.version===version&&
      Array.isArray(index.skills)&&sameMembers(index.skills.map(s=>s.skillId)))
  }
  return {status:!active.length?'pending':pending.length?'partial':'active',active,pending}
}
// Called only on a validated pack in a staged release or a preview copy.
// New methods leave the standard entry untouched, even while it is pending.
export function activateSkill(pack,meta,skillId){
  const direction=methodDirection(pack.id,skillId)
  const slot=pack.slots?.find(s=>direction?s.id===direction:s.skillId===skillId)
  if(!slot)throw Error('INVALID_SLOT')
  if(pack.skills.includes(skillId)||!direction&&slot.status!=='pending')throw Error('SLOT_OCCUPIED')
  check(pack.skills.length<128)
  if(direction)(slot.methods??=[]).push(skillId)
  else slot.status='active'
  pack.skills=skillIds(pack.id,[...pack.skills,skillId]).filter(id=>id===skillId||pack.skills.includes(id))
  meta.skills='./skills/'
  const subject=meta.interface.shortDescription.split(' · ')[0]
  const count=pack.slots.filter(s=>s.status==='active').length+'/'+pack.slots.length
  meta.interface.shortDescription=subject+' · 已收录 '+pack.skills.length+' 项技能'
  meta.description=subject+'。已收录 '+pack.skills.length+' 项技能，常规入口 '+count+'。请在 Manager 中按项目分配和授权。'
}
export function featureInventory(){
  const result=inventory()
  for(const row of result.rows){
    if(!featurePackages.includes(row.id)||!row.hash||row.status==='unverified')continue
    try{
      const dir=row.file?path.dirname(row.file):path.join(process.env.CODEX_HOME||path.join(os.homedir(),'.codex'),
        '.tmp/marketplaces/restart-toolset/plugins',row.id)
      row.features=describeFeatures(dir,row.id,row.version)
    }catch{row.status='unverified'}
  }
  return result
}
export function approvedItems(project,id){
  const assigned=packSelection(project,id).items
  const approved=project.approvedSkills?.[id]
  return assigned.filter(item=>id==='turing-three-d'&&legacy3D.includes(item)||Array.isArray(approved)&&approved.includes(item))
}
export function approvalSnapshot(project){
  const approved={}
  const requested=featurePackages.filter(id=>{
    const choice=packSelection(project,id)
    return choice.mode==='package'||choice.items.some(k=>id!=='turing-three-d'||!legacy3D.includes(k))
  })
  if(requested.length){
    const {rows}=featureInventory()
    for(const id of requested){
      const row=rows.find(r=>r.id===id)
      const ready=['ready','disabled'].includes(row?.status)?row.features?.active:[]
      approved[id]=packSelection(project,id,ready).items.filter(k=>ready?.includes(k))
    }
  }
  return approved
}
