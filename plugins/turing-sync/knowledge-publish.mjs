// Single-record publication. Freeze completion fields, never duplicate the body.
import {describe} from './intake.mjs'
// A claimed ticket cannot be replayed, even after an interrupted write.
import fs from 'node:fs'
import path from 'node:path'
import {companion,selected,provenance} from './publication-source.mjs'
import {randomBytes} from 'node:crypto'
import {canonical,check} from './scan.mjs'
import {approvedSource,digest,directory,stat,read,identifier} from './exchange.mjs'
import {projectScope,readRegistry} from './project-policy.mjs'
import {currentProfile} from './hub-profile.mjs'
import {siteFor} from './hub-branch.mjs'
import {hub} from './hub.mjs'
import {contentId} from './knowledge-contract.mjs'

const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x)
const keys=(o,allowed)=>check(o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).every(k=>allowed.includes(k)),'INVALID_INPUT')
const writeOnce=(file,value)=>fs.writeFileSync(file,JSON.stringify(value),{flag:'wx',mode:0o600,flush:true})
function prepare(scope,input){
  keys(input,['knowledgeId','version','supersedes','title','summary','section','scenario','assetType','body','source','recordRef','metadata','related','readPublicSource','level','validation','visibility'])
  const {recordRef,...draft}=input
  if(recordRef){
    check(!Object.hasOwn(input,'readPublicSource')&&!Object.hasOwn(input,'source')&&!Object.hasOwn(input,'body'),'INVALID_INPUT')
    Object.assign(draft,selected(scope,recordRef))
  }
  check(input.visibility===undefined||input.visibility==='public','PRIVATE_SOURCE')
  check(['verified','adopted'].includes(input.validation)&&['reviewed','reusable'].includes(input.level),'INVALID_INPUT')
  return {...draft,visibility:'public',knowledgeRequested:true}
}
export async function knowledgePublish(o,resolveGit){
  const {projectId,profile,action}=o
  const scope={root:canonical(o.root),projectId}
  const common=['root','projectId','profile','action']
  const preview=action==='preview',apply=action==='apply',verify=action==='verify'
  check((preview||apply||verify)&&identifier(projectId),'INVALID_INPUT')
  keys(o,[...common,...(preview?['input','metadata','knowledgeId','version','contentId']:['previewId','confirm',...(apply?['input','expiresAt']:[])])])
  const {config,epoch}=currentProfile()
  check(config&&profile===config.profile&&!['local','smb'].includes(config.provider)&&
    (!siteFor(config.url,config.provider)||config.siteUrl),'HUB_NOT_CONFIGURED')
  const authorize=()=>{
    const current=currentProfile()
    check(current.epoch===epoch&&current.config?.profile===profile,'STALE_AUTHORIZATION')
    for(const op of ['knowledge_publish','git_status',...(!verify?['git_preview','git_queue','git_run']:[])])
      check(projectScope(scope.root,projectId,'knowledge',undefined,op).managed,'PROJECT_NOT_AUTHORIZED')
    projectScope(scope.root,projectId,'mcp',undefined,'knowledge_publish')
    if(o.input)for(const op of ['knowledge_preview','knowledge_apply'])projectScope(scope.root,projectId,'keeper',undefined,op)
    return approvedSource(scope)
  }
  const source=authorize()
  const binding=digest([profile,epoch,projectId,source.indexKey,source.epoch,readRegistry().revision])
  const dir=directory(path.join(path.dirname(config.mirror),'publication',source.indexKey),preview)
  const previewId=preview?randomBytes(32).toString('hex'):o.previewId
  check(hex(previewId),'INVALID_INPUT')
  const file=path.join(dir,previewId+'.json')
  if(preview){
    let entry,approval,metadata
    if(o.input){
      check(!['metadata','knowledgeId','version','contentId'].some(k=>Object.hasOwn(o,k)),'INVALID_INPUT')
      const input=prepare(scope,o.input)
      const plan=companion(scope,'keeper','knowledge_preview',input)
      entry=plan.record
      metadata=describe({...entry,projectId,metadata:plan.metadata})
      if(plan.status==='preview'){
        const frozen={}
        for(const k of ['knowledgeId','version','title','summary','section','scenario','assetType','related','capabilities','metadata']){
          if(plan.input?.[k]!==undefined&&JSON.stringify(plan.input[k])!==JSON.stringify(input[k]))frozen[k]=plan.input[k]
        }
        approval={previewId:plan.previewId,expiresAt:plan.expiresAt,frozen}
      }
      else check(plan.status==='unchanged','SOURCE')
    }else{
      const local=source.knowledge.get(o.knowledgeId)
      check(local&&local.id===o.contentId&&local.entry.version===o.version,'SOURCE')
      entry=local.entry
      metadata=describe({...entry,projectId,metadata:o.metadata})
    }
    provenance(scope,entry,source.indexKey)
    const ref={profile,knowledgeId:entry.knowledgeId,version:entry.version,contentId:contentId(projectId,entry)}
    const expiresAt=approval?.expiresAt??Date.now()+900000
    check(authorize().bindingRevision===source.bindingRevision,'STALE_AUTHORIZATION')
    const ticket={previewId,binding,revision:source.bindingRevision,expiresAt,ref,approval,metadata,input:o.input?digest(prepare(scope,o.input)):null}
    writeOnce(file,{...ticket,proof:digest(JSON.parse(JSON.stringify(ticket)))})
    return {projectId,status:'review',target:config.url,branch:config.branch,previewId,expiresAt,ref,metadata,record:entry,onlineSynced:false}
  }
  check(o.confirm===true,'INVALID_INPUT')
  const {proof,...ticket}=JSON.parse(read(file,32768))
  check(ticket.previewId===previewId&&ticket.binding===binding&&digest(ticket)===proof,'STALE_AUTHORIZATION')
  const {ref}=ticket
  const single={...scope,...ref}
  const guard=()=>{
    const now=authorize(),local=now.knowledge.get(ref.knowledgeId)
    check(now.epoch===source.epoch&&now.indexKey===source.indexKey&&local?.id===ref.contentId&&
      local.entry.version===ref.version,'STALE_AUTHORIZATION')
    provenance(scope,local.entry,source.indexKey)
  }
  const isGit=['github','gitlab','ssh'].includes(config.provider)
  const gitPath=verify&&isGit?undefined:resolveGit()
  const pending=(reason='READBACK_PENDING')=>({projectId,previewId,ref,status:'unknown',reason,onlineSynced:false,nextAction:'仅用 verify 核对这一版，不要重发。'})
  let readOnly=verify,accepted
  if(apply){
    check(ticket.revision===source.bindingRevision&&ticket.expiresAt===o.expiresAt&&o.expiresAt>Date.now()&&
      o.expiresAt<=Date.now()+900000&&!stat(file+'.used'),'STALE_AUTHORIZATION')
    const input=o.input?prepare(scope,o.input):null
    check((input?digest(input):null)===ticket.input,'STALE_AUTHORIZATION')
    writeOnce(file+'.used',{previewId,at:Date.now()})
    if(ticket.approval){
      const {frozen,...approval}=ticket.approval
      const {readPublicSource,...draft}=input
      const saved=companion(scope,'keeper','knowledge_apply',{...draft,...frozen,...approval,confirm:true})
      check(saved.contentId===ref.contentId,'SOURCE')
    }
    guard()
    const marker=path.join(dir,ref.contentId+'.attempt')
    readOnly=!!stat(marker)
    if(!readOnly)try{
      const run=await hub('git_run',{...scope,profile,confirm:true},null,gitPath,{
        metadata:ticket.metadata,contentId:ref.contentId,guard,
        accepted(head,branch,checkedAt){
          const delivery={projectId,...ref,head,branch,checkedAt,status:'pushed',pushed:true,verified:true,
            gitConfirmed:true,onlineSynced:true,onlineReason:'confirmed',onlineHead:head,onlineCheckedAt:checkedAt,
            targetKind:config.siteUrl?'site':'remote',nextAction:'指定分支已接受该版提交。'}
          accepted={projectId,previewId,ref,status:'verified',onlineSynced:true,pushedThisCall:true,network:true,delivery}
        },
        beforeWrite(){
          check(ticket.expiresAt>Date.now(),'STALE_AUTHORIZATION')
          writeOnce(marker,{previewId,at:Date.now()})
        }})
      if(accepted)return run.warning?{...accepted,warning:run.warning}:accepted
    }catch(error){
      if(accepted)return {...accepted,warning:'LOCAL_RECEIPT_FAILED'}
      if(!stat(marker))throw error
      readOnly=true
    }
  }else check(stat(file+'.used')?.isFile(),'STALE_AUTHORIZATION')
  // Git's push result is final. Verification is local even on a Pages target.
  guard()
  if(readOnly&&!isGit){
    try{await hub('git_refresh',{...single,confirm:true},null,gitPath)}
    catch{return pending('READBACK_FAILED')}
    guard()
  }
  const {delivery}=hub('git_status',single)
  if(delivery.onlineSynced===true&&(!isGit||delivery.gitConfirmed)){
    return {projectId,previewId,ref,status:'verified',onlineSynced:true,delivery,
      pushedThisCall:!isGit&&!readOnly&&delivery.pushed,network:!isGit||!readOnly}
  }
  if(delivery.onlineReason==='conflict')return {...pending(),status:'conflict'}
  return pending(isGit?'PUSH_NOT_CONFIRMED':'READBACK_PENDING')
}
