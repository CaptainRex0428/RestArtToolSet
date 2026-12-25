import {classifyDirection} from './directions.mjs'
import path from 'node:path'
import {spawnSync} from 'node:child_process'
import {check,ticket} from './tool-store.mjs'
import {inventory} from './installed.mjs'
import {readRegistry,projectScope,projectEnabled} from './project-policy.mjs'

// Ask a verified installation, never a sibling project or unchecked program.
// The two packages share no state files and keep distinct live permissions.
function invoke(root,projectId,op,body,expected){
  const scope=projectScope(root,projectId,'distill',undefined,op)
  const state=readRegistry(),p=state.projects.find(x=>x.projectId===projectId)
  const row=inventory(['turing-distill']).rows.find(r=>r.id==='turing-distill')
  const pin=[...state.preferences.items,...p.items].filter(s=>s.startsWith('version:turing-distill@')).at(-1)?.split('@')[1]
  check(projectEnabled(row,root,projectId,state)&&(!pin||pin==='market'||pin===row.version)&&
    (!expected||expected===row.hash),'CATALOG_DISTILL_UNAVAILABLE')
  const env={}
  for(const key of ['HOME','USERPROFILE','SYSTEMROOT','SystemDrive','TMP','TEMP','TMPDIR','CODEX_HOME','DEV_ROOT','TOOLS_ROOT',
    'TURING_SYNC_HOME','TURING_KEEPER_HOME','TURING_CATALOG_HOME','TURING_TEMP_ROOT','TURING_DISTILL_HOME']){
    if(process.env[key])env[key]=process.env[key]
  }
  const proc=spawnSync(process.execPath,[row.file,op],{cwd:path.dirname(row.file),env,windowsHide:true,
    timeout:op==='status'?5000:30000,maxBuffer:3*1024*1024,encoding:'utf8',input:JSON.stringify({root,projectId,...body})})
  check(proc.status===0,'CATALOG_DISTILL_FAILED')
  const data=JSON.parse(proc.stdout)
  check((data.projectId===projectId||data.status==='unchanged')&&projectScope(root,projectId,'distill',undefined,op).epoch===scope.epoch,'CATALOG_STALE')
  return {data,installation:row.hash}
}
export function extract(root,o,apply,structure,epoch){
  const {projectId,id,paths}=o
  const body={action:'extract',id,paths}
  const {data,installation}=invoke(root,projectId,'preview',body)
  if(data.status==='unchanged'){
    check(!apply,'CATALOG_STALE')
    return data
  }
  const {previewId,expiresAt,...summary}=data
  check(data.status==='preview'&&data.structure.stamp===structure.stamp,'CATALOG_STALE')
  const token=ticket('CATALOG_EXTRACT',[root,projectId,body,installation,summary,epoch],o,apply)
  if(!apply)return {...summary,...token,localOnly:true,installs:false}
  check(projectScope(root,projectId,'catalog',undefined,'apply').epoch===epoch,'CATALOG_STALE')
  return invoke(root,projectId,'apply',{...body,previewId,expiresAt,confirm:true},installation).data
}
export function directionLookup(root,projectId){
  let custom=[],status='unavailable'
  try{
    const {data}=invoke(root,projectId,'status',{directions:true})
    if(Array.isArray(data.directions)){
      custom=data.directions.filter(r=>r.status==='project'&&r.marketActive===false)
      status='checked'
    }
  }catch{/* Standalone Catalog still has the shipped taxonomy. */}
  const classify=record=>classifyDirection(custom,{id:record.id,kind:record.kind,name:record.name,
    description:record.purpose,features:record.features})
  return {status,classify}
}
