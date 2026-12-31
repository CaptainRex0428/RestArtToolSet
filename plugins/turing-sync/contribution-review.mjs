import {approvedItems} from './pack-state.mjs'
// Never include file contents during discovery. Only a selected, reviewed
// change may bring bounded text into the per-project local proposal store.
import fs from 'node:fs'
import path from 'node:path'
import {spawnSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {inventory} from './installed.mjs'
import {readRegistry,projectEnabled,projectScope,withinProject,packAccess} from './project-policy.mjs'

const hash=value=>createHash('sha256').update(value).digest('hex')
const safe=(ok,code='PRIVATE_INVALID_INPUT')=>{if(!ok)throw Error(code)}
const fields=(v,keys)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).every(k=>keys.includes(k))
const sensitive=/(?:password|passwd|api[-_ ]?key|authorization|secret|token|cookie|密码|密钥|令牌)\s*[:=：]|\bbearer\s+\S+|-----BEGIN |(?:sk-|gh[pousr]_|github_pat_)[\w-]{8,}|[\w.+-]+@[\w.-]+\.\w+|[a-z]:[\\/]|(?:^|[\s"'=])\/(?:home|users|mnt|private|root|var|etc|tmp)\/|[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\u202a-\u202e\u2066-\u2069]/i
const note=s=>typeof s==='string'&&s.trim()&&s.length<=320&&!/[\r\n]/.test(s)&&!sensitive.test(s)
const content=text=>{
  safe(typeof text==='string'&&Buffer.byteLength(text)<=32768&&!sensitive.test(text),'PRIVATE_UNSAFE')
  return text
}

export function validateReview(review,ids){
  safe(fields(review,['scope','tests','candidate'])&&note(review.scope)&&Array.isArray(review.tests)&&
    review.tests.length>0&&review.tests.length<=8&&review.tests.every(note))
  if(!Object.hasOwn(review,'candidate')){
    safe(ids?.length>0&&ids.length<=8)
    return
  }
  const c=review.candidate
  safe(!ids&&fields(c,['id','version','sha256','rootIndex'])&&typeof c.id==='string'&&/^[a-z][a-z0-9-]{0,62}$/.test(c.id)&&
    Number.isSafeInteger(c.version)&&c.version>0&&typeof c.sha256==='string'&&/^[a-f0-9]{64}$/.test(c.sha256)&&
    Number.isSafeInteger(c.rootIndex)&&c.rootIndex>=0)
}

export function readDistill(p,ref,purpose){
  const {rootIndex,...select}=ref
  const root=p.roots[rootIndex],projectId=p.projectId
  safe(root,'PROJECT_NOT_AUTHORIZED')
  const access=projectScope(root,projectId,'distill',undefined,'search')
  const state=readRegistry()
  const row=inventory().rows.find(x=>x.id==='turing-distill')
  const pin=[...state.preferences.items,...p.items].filter(k=>k.startsWith('version:turing-distill@')).at(-1)?.split('@')[1]
  safe(projectEnabled(row,root,projectId,state)&&(!pin||pin==='market'||pin===row.version),'PROJECT_NOT_AUTHORIZED')
  const env={GIT_ALLOW_PROTOCOL:'file',GIT_TERMINAL_PROMPT:'0',HTTP_PROXY:'http://127.0.0.1:1',HTTPS_PROXY:'http://127.0.0.1:1'}
  for(const k of ['HOME','USERPROFILE','LOCALAPPDATA','SYSTEMROOT','SystemDrive','TEMP','TMP','TMPDIR','CODEX_HOME',
    'TURING_SYNC_HOME','TURING_KEEPER_HOME','TURING_DISTILL_HOME','TURING_TEMP_ROOT','DEV_ROOT','TOOLS_ROOT'])if(process.env[k])env[k]=process.env[k]
  const result=spawnSync(process.execPath,[row.file,'search'],{cwd:path.dirname(row.file),shell:false,windowsHide:true,env,
    timeout:8000,maxBuffer:512*1024,encoding:'utf8',input:JSON.stringify({root,projectId,select,purpose})})
  safe(result.status===0,'PRIVATE_STALE_PREVIEW')
  const data=JSON.parse(result.stdout)
  safe(data.projectId===projectId&&data.id===select.id&&data.version===select.version&&data.sha256===select.sha256&&
    (purpose==='solution'?data.type==='solution':['skill','agent'].includes(data.type))&&data.reference==='distill:'+select.id+'@'+select.version+'#'+select.sha256&&
    projectScope(root,projectId,'distill',undefined,'search').epoch===access.epoch,'PRIVATE_STALE_PREVIEW')
  if(data.type==='solution'){
    safe(typeof data.content==='string'&&!sensitive.test(data.content)&&!sensitive.test(JSON.stringify(data.manifest)),'PRIVATE_UNSAFE')
  }
  return data
}
export function candidate(p,ref){
  const {rootIndex,...select}=ref
  const projectId=p.projectId
  const data=readDistill(p,ref,'contribution')
  const body=content(data.content)
  const id=hash(JSON.stringify([rootIndex,'distill',select.id]))
  return {body,row:{id,kind:data.type,rootIndex,path:'distill:'+select.id,after:hash(body),
    origin:{visibility:data.current===true&&data.visibility==='public'?'public':'private',reference:data.reference,projectId,source:'distill',version:select.version,recordSha256:select.sha256}}}
}

function selectedText(p,row){
  if(row.after===null)return null
  const root=p.roots[row.rootIndex]
  let file=root
  for(const part of row.path.split('/')){
    safe(part&&part!=='.'&&part!=='..'&&!/[\\:]/.test(part))
    file=path.join(file,part)
    safe(withinProject(root,p.projectId,file),'PROJECT_NOT_AUTHORIZED')
    const info=fs.lstatSync(file)
    safe(info.isDirectory()||info.isFile()&&info.nlink===1&&info.size<=32768,'PRIVATE_UNSAFE')
  }
  const body=content(fs.readFileSync(file,'utf8'))
  safe(hash(body)===row.after,'PRIVATE_STALE_PREVIEW')
  return body
}

// One bounded replacement hunk. Context outside the affected range is omitted.
function delta(before,after){
  const a=before==null?[]:before.split('\n'),b=after==null?[]:after.split('\n')
  let start=0,end=0
  while(start<a.length&&start<b.length&&a[start]===b[start])start++
  while(end<a.length-start&&end<b.length-start&&a[a.length-1-end]===b[b.length-1-end])end++
  return {line:start+1,removed:a.slice(start,a.length-end),added:b.slice(start,b.length-end)}
}
export function authorizeRows(p,rows,operation){
  for(const row of rows){
    const root=p.roots[row.rootIndex]
    safe(root,'PROJECT_NOT_AUTHORIZED')
    projectScope(root,p.projectId,'sync',undefined,operation)
    if(row.origin?.pluginId)safe(approvedItems(p,row.origin.pluginId).includes(row.origin.skillId)&&packAccess(root,p.projectId,row.origin.pluginId).items.includes(row.origin.skillId),'PACKAGE_NOT_ASSIGNED')
    if(row.origin?.source==='distill')projectScope(root,p.projectId,'distill',undefined,'search')
  }
}
export function reviewFiles(p,rows,proposals,review,body,op){
  authorizeRows(p,rows,op)
  const files=rows.map(row=>{
    const prior=proposals.findLast(pr=>pr.items.some(i=>i.id===row.id&&i.after===row.before))
    const base=row.before&&prior?.review?.files.find(f=>f.id===row.id)
    const next=body??selectedText(p,row)
    const missing=!!row.before&&!base
    if(base)safe(hash(content(base.content))===row.before,'PRIVATE_STORAGE')
    return {id:row.id,content:next,
      baseline:missing?'digest-only':row.before?'reviewed':'new',
      diff:missing?null:delta(base?.content,next)}
  })
  const result={scope:review.scope,tests:review.tests,verification:'user-supplied',files}
  safe(Buffer.byteLength(JSON.stringify(result))<=256*1024,'PRIVATE_SIZE')
  return result
}
