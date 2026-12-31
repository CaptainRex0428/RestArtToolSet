import {complete,describe,metadataSchema} from './intake.mjs'
import {createHash} from 'node:crypto'
import {canonicalKnowledge,contentId,filters,identifier,latestKnowledge,validKnowledge} from './knowledge-contract.mjs'

const requireThat=(condition,message)=>{if (!condition) throw new Error(message)}
const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex')
const ttl=900000
const inputKeys=['knowledgeRequested','knowledgeId','version','supersedes','title','summary','section','scenario','assetType',
  'body','source','metadata','related','capabilities','validation','visibility','level','baseEntry']
const queryKeys=['knowledgeId','query','history','limit','offset',...Object.keys(filters)]
const text=maxLength=>({type:'string',maxLength})
const list={type:'array',maxItems:16,uniqueItems:true,items:text(80)}
export const knowledgeFields={
  knowledgeRequested:{type:'boolean',const:true,description:'仅当用户明确指定这一条要存入自己的知识库时填写。记在项目里、建议入库和普通聊天都不能代替这项指示。'},
  baseEntry:{type:'object',description:'可选的已核对远端前一版。请在 supersedes 填写它在该项目的内容标识。'},
  knowledgeId:text(80),version:{type:'integer',minimum:1},supersedes:text(64),title:text(120),summary:text(500),
  metadata:metadataSchema,readPublicSource:{type:'boolean',const:true,description:'仅限用户明确提供并要求收录的公开 HTTPS 链接。匿名读取一次，不跟随跳转。'},body:text(6000),source:text(1024),related:list,capabilities:list,history:{type:'boolean'},
  limit:{type:'integer',minimum:1,maximum:100},offset:{type:'integer',minimum:0},
  ...Object.fromEntries(Object.entries(filters).map(([key,values])=>[key,{type:'string',enum:values}]))
}
export function knowledgeTools(tool) {
  const required=['knowledgeRequested','knowledgeId','version','title','summary','section','scenario','assetType']
  return [
    tool('knowledge_catalog','列出本机可用的知识分类和生命周期选项。',[],true,[],false),
    tool('knowledge_query','查找本机条目，默认返回尚未过时的最新版本。查到条目不能证明知识库已收到。',[],true,queryKeys),
    tool('knowledge_preview','仅当用户明确指定这条内容要存入自己的知识库时，预览整理好的结论和必要依据。默认是本机私有草稿，不发送。只需提供正文或来源，核对补齐的 input。',['knowledgeRequested'],true,[...inputKeys,'readPublicSource']),
    tool('knowledge_apply','用户核准后原样保存本机预览，按 handoff 指示核对下一步。私有内容不外传，公开另需授权。本机保存不算入库。只有 Sync 对同一目标和版本的有效回执显示 onlineSynced=true，才可报告已入库。',
      [...required,'previewId','expiresAt','confirm'],false,[...inputKeys,'previewId','expiresAt','confirm'])
  ]
}

// Returned to the caller only. A local save can describe a next step,
// but cannot observe Sync, grant permission, or attest remote delivery.
function handoff({projectId,record,contentId,status}) {
  const {knowledgeId,version,visibility,validation}=record
  const ref={projectId,knowledgeId,version,contentId,verified:false,pushed:false,onlineSynced:false}
  if(status==='preview')return {...ref,status:'preview',nextTool:'keeper_knowledge_apply',
    nextAction:'仅生成本机预览。请核对内容与范围，用户确认这一版后才可在本机保存。'}
  const local={...ref,status:'local_only'}
  if(validation==='obsolete'||validation==='disputed')return {...local,
    nextAction:'这条记录已过时或有争议。先核对依据，停止交接。'}
  if(visibility==='private')return {...local,
    nextAction:'仅在本机保留私有版本，不外传。如用户明确要求交接定稿，请核对可见范围，另行预览并审定下一版。',
    revision:{tool:'keeper_knowledge_preview',version:version+1,supersedes:contentId}}
  if(visibility==='shared')return {...local,nextTool:'sync_exchange_preview',
    nextAction:'仅限另行授权的私有目录交换。预览时设置 includeKnowledge=true，逐条确认。目录写入不能证明知识库已收到。'}
  return {...local,nextTool:'sync_git_profile',
    nextAction:'核对目标后用 turing_knowledge_publish 预览这一版。用户批准该条后自动执行。Git 推送成功就完成，未确认时不要重发。'}
}
// Design uses the same revision validator on its own local-only collection.
// The target is supplied by the trusted caller and never taken from JSON.
export function versioned(action,input,state,project,save,target='knowledge') {
  const {projectId,revision}=state
  const records=state.knowledge??[]
  requireThat(Array.isArray(records) && records.every(validKnowledge),'Invalid local knowledge store')
  const rows=records.map(entry=>({id:contentId(projectId,entry),entry}))
  const latest=latestKnowledge(rows)
  const query=action==='knowledge_query',apply=action==='knowledge_apply'
  const allowed=query?queryKeys:apply?[...inputKeys,'previewId','expiresAt','confirm']:inputKeys
  requireThat(Object.keys(input).every(k=>k==='root'||k==='projectId'||allowed.includes(k)),'Unexpected knowledge field')
  if (query) {
    const {limit=25,offset=0,history=false}=input
    requireThat(typeof history==='boolean' && Number.isSafeInteger(limit) && limit>0 && limit<=100
      && Number.isSafeInteger(offset) && offset>=0 && (input.query===undefined||typeof input.query==='string')
      && (input.knowledgeId===undefined||identifier(input.knowledgeId)),'Invalid knowledge filter')
    for(const [key,values] of Object.entries(filters)) {
      requireThat(input[key]===undefined||values.includes(input[key]),'Unknown knowledge category')
    }
    const q=(input.query||'').trim().toLowerCase()
    const hits=rows.filter(({id,entry:e})=>
      (history||(latest.get(e.knowledgeId).id===id && e.validation!=='obsolete')) &&
      (!input.knowledgeId||input.knowledgeId===e.knowledgeId) &&
      Object.keys(filters).every(k=>input[k]===undefined||input[k]===e[k]) &&
      (!q||[id,...Object.values(e)].flat().some(x=>String(x).toLowerCase().includes(q)))).reverse()
    return {projectId,revision,total:hits.length,items:hits.slice(offset,offset+limit),next:offset+limit<hits.length?offset+limit:null}
  }
  requireThat(apply||action==='knowledge_preview','Unknown knowledge operation')
  requireThat(target==='project'||input.knowledgeRequested===true,'An explicit user request to save this item to the knowledge base is required')
  if(target==='knowledge'&&!apply){
    const previous=input.supersedes&&(rows.find(r=>r.id===input.supersedes)?.entry??input.baseEntry)
    input=complete(input,{},previous)
  }
  const metadata=target==='knowledge'?describe({...input,projectId}):undefined
  const now=Date.now()
  const expiresAt=apply?input.expiresAt:now+ttl
  requireThat(Number.isSafeInteger(expiresAt) && expiresAt>now && expiresAt<=now+ttl,'Invalid or expired knowledge preview')
  const record=canonicalKnowledge(input,new Date(expiresAt-ttl).toISOString())
  requireThat(validKnowledge(record),'Check ID, revision, category, body or source, sensitive data and visibility requirements')
  const receipt=fields=>{
    const result={projectId,record,target,transfer:false,...fields}
    return target==='knowledge'?{...result,metadata,...(!apply?{input}:{}),handoff:handoff(result)}:result
  }
  let prior=latest.get(input.knowledgeId)
  if(prior && prior.entry.version===record.version) {
    requireThat(digest(canonicalKnowledge(input,prior.entry.createdAt))===digest(prior.entry),
      'Version conflict. Check latest entry and create the next version.')
    return receipt({revision,status:'unchanged',record:prior.entry,contentId:prior.id})
  }
  if (input.baseEntry!==undefined) {
    const remote=canonicalKnowledge(input.baseEntry,input.baseEntry.createdAt)
    requireThat(input.baseEntry.type==='knowledge' && validKnowledge(remote) &&
      remote.visibility!=='private' && remote.validation!=='obsolete' &&
      remote.knowledgeId===record.knowledgeId && remote.version>=(prior?.entry.version??0),
      'Expected a reviewed newer or conflicting remote predecessor')
    prior={id:contentId(projectId,remote),entry:remote}
  }
  requireThat(record.version===(prior?.entry.version??0)+1 && record.supersedes===(prior?.id??''),
    'Use the next version with the latest content ID as supersedes')
  const id=contentId(projectId,record)
  const previewId=digest([target,project,projectId,revision,id,expiresAt,metadata])
  if(!apply)return receipt({contentId:id,revision,status:'preview',previewId,expiresAt})
  requireThat(input.confirm===true && input.previewId===previewId,'Missing, stale or changed knowledge approval')
  const next=save({...state,revision:revision+1,knowledge:[...records,record]})
  return receipt({contentId:id,status:'saved',revision:next.revision})
}
