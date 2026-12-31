import path from 'node:path'
import os from 'node:os'
import {spawnSync} from 'node:child_process'
import {check,hash} from './scan.mjs'
import {directory,stat} from './exchange.mjs'
import {inventory} from './installed.mjs'
import {projectScope,projectEnabled,readRegistry} from './project-policy.mjs'
import {validKnowledge} from './knowledge-contract.mjs'
const keys=(o,allowed)=>check(o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).every(k=>allowed.includes(k)),'INVALID_INPUT')
const norm=s=>s.replace(/\r\n/g,'\n').trim()
const fingerprint=s=>hash(s.normalize('NFKC').replace(/\s+/gu,''))
const exactRef=(source)=>{
  if(!/^distill[:/]/i.test(source))return
  const match=/^distill:([a-z][a-z0-9-]{0,62})@([1-9][0-9]*)#([a-f0-9]{64})$/.exec(source)
    ??/^distill\/([a-z][a-z0-9-]{0,62})\/v([1-9][0-9]*)\/([a-f0-9]{64})$/.exec(source)
  check(match,'SOURCE')
  return {id:match[1],version:Number(match[2]),sha256:match[3]}
}
export function companion(scope,plugin,op,params){
  const {root,projectId}=scope
  const grant=projectScope(root,projectId,plugin,undefined,op)
  const state=readRegistry(),project=state.projects.find(p=>p.projectId===projectId)
  const id='turing-'+plugin
  const row=inventory([id]).rows.find(r=>r.id===id)
  const pin=[...state.preferences.items,...project.items].filter(k=>k.startsWith('version:'+id+'@')).at(-1)?.split('@')[1]
  check(grant.managed&&projectEnabled(row,root,projectId,state)&&(!pin||pin==='market'||pin===row.version),'PACKAGE_NOT_ASSIGNED')
  const env={GIT_ALLOW_PROTOCOL:'file',GIT_TERMINAL_PROMPT:'0',HTTP_PROXY:'http://127.0.0.1:1',HTTPS_PROXY:'http://127.0.0.1:1'}
  for(const k of ['HOME','USERPROFILE','LOCALAPPDATA','SYSTEMROOT','SystemDrive','TEMP','TMP','TMPDIR','CODEX_HOME',
    'TURING_SYNC_HOME','TURING_KEEPER_HOME','TURING_DISTILL_HOME','TURING_TEMP_ROOT','DEV_ROOT','TOOLS_ROOT'])if(process.env[k])env[k]=process.env[k]
  const result=spawnSync(process.execPath,[row.file,op],{cwd:path.dirname(row.file),shell:false,windowsHide:true,env,
    timeout:12000,maxBuffer:256*1024,encoding:'utf8',input:JSON.stringify({...params,...scope})})
  check(result.status===0&&projectScope(root,projectId,plugin,undefined,op).epoch===grant.epoch,'SOURCE')
  const output=JSON.parse(result.stdout)
  check(output.projectId===projectId,'SOURCE')
  return output
}
export function selected(scope,select){
  keys(select,['id','version','sha256'])
  const item=companion(scope,'distill','search',{purpose:'knowledge',select})
  check(item.visibility==='public'&&item.current===true&&item.id===select.id&&item.version===select.version&&
    item.sha256===select.sha256&&item.reference==='distill:'+select.id+'@'+select.version+'#'+select.sha256&&
    ['method','architecture','experience','standard'].includes(item.type),'PRIVATE_SOURCE')
  return {body:norm(item.content),source:'distill/'+item.id+'/v'+item.version+'/'+item.sha256}
}
export function provenance(scope,entry,indexKey){
  check(validKnowledge(entry)&&entry.visibility==='public'&&['verified','adopted'].includes(entry.validation)&&
    ['reviewed','reusable'].includes(entry.level),'PRIVATE_SOURCE')
  const ref=exactRef(entry.source)
  if(ref)check(selected(scope,ref).body===entry.body,'SOURCE')
  const home=process.env.TURING_DISTILL_HOME||path.join(os.homedir(),'.turing/toolset/distill')
  if(ref||stat(directory(path.join(home,indexKey)))){
    for(const s of new Set([entry.body,entry.summary,entry.title].filter(Boolean))){
      const result=companion(scope,'distill','search',{purpose:'publication_check',contentSha256:fingerprint(s)})
      check(result.blocked===false,'PRIVATE_SOURCE')
    }
  }
}
