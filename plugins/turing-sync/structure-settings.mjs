// Portable choices never authorize a write. Only private_apply calls this writer.
import fs from 'node:fs'
import path from 'node:path'
import {randomUUID} from 'node:crypto'
import {probeStructure,structureStatus,canStructure} from './project-structure.mjs'
import {check} from './scan.mjs'
const valid=v=>check(v,'PRIVATE_STRUCTURE_UNSAFE')
const stale=v=>check(v,'PRIVATE_STALE_PREVIEW')

export function structurePlan(s,o){
  const p=s.projects.find(p=>p.projectId===o.projectId)
  valid(p?.linked&&typeof o.allowReorganize==='boolean'&&typeof o.portable==='boolean')
  valid(canStructure(p))
  const probe=probeStructure(s,p)
  const {allowReorganize,portable}=o
  // Local off remains available even with a broken or conflicting checkout.
  if(allowReorganize||portable)valid(!probe.reason)
  const write=portable&&probe.detected!==allowReorganize
  if(write)valid(probe.files.length<=1)
  if(allowReorganize&&!portable)valid(probe.detected!==false)
  if(!allowReorganize&&!portable)delete p.structurePolicy
  else p.structurePolicy={allowReorganize,portable,binding:probe.binding}
  const target=portable?p.roots.findIndex(r=>path.join(r,'.restart','toolset.json')===probe.target.file):null
  const next=structureStatus(s,p,write?{...probe,detected:allowReorganize}:probe)
  const view={allowReorganize,portable,effective:next.effective,write,target}
  return {view,stamp:probe.stamp,commit(save){
    if(!write)return save()
    const file=probe.target.file,dir=path.dirname(file)
    const snapshot=()=>probeStructure(s,p)
    stale(snapshot().stamp===probe.stamp)
    const original=probe.files.length?fs.readFileSync(file):null
    const bytes=Buffer.from(JSON.stringify({schema:1,projectId:p.projectId,allowReorganize},null,2)+'\n')
    if(!fs.existsSync(dir))fs.mkdirSync(dir,{mode:0o700})
    const base=snapshot()
    stale(base.binding===probe.binding&&base.target?.file===file&&base.detected===probe.detected)
    if(original)stale(base.stamp===probe.stamp)
    const tmp=path.join(dir,'.toolset-'+randomUUID()+'.tmp')
    let replaced=false
    try{
      fs.writeFileSync(tmp,bytes,{flag:'wx',mode:0o600,flush:true})
      stale(snapshot().stamp===base.stamp)
      if(original)fs.renameSync(tmp,file)
      else{
        fs.linkSync(tmp,file)
        fs.unlinkSync(tmp)
      }
      replaced=true
      const after=snapshot()
      stale(after.binding===probe.binding&&after.target?.file===file&&after.detected===allowReorganize)
      save()
    }catch(e){
      if(replaced){
        const now=snapshot()
        if(now.binding===probe.binding&&now.target?.file===file&&now.detected===allowReorganize&&fs.readFileSync(file).equals(bytes)){
          if(original){
            fs.writeFileSync(tmp,original,{flag:'wx',mode:0o600,flush:true})
            fs.renameSync(tmp,file)
          }else fs.unlinkSync(file)
        }
      }
      throw e
    }finally{
      if(fs.existsSync(tmp)&&snapshot().binding===probe.binding)fs.unlinkSync(tmp)
    }
  }}
}
