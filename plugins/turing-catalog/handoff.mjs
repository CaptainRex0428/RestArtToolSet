import {check,digest,fields,hex} from './tool-store.mjs'
import {catalog,canonicalKnowledge,validKnowledge} from './knowledge-contract.mjs'

// One approved Catalog source can inform several different project decisions.
// Only the caller's selected case is included. Do not read Keeper records here.
const notes={
  reason:'为何选它',environment:'适用环境',usage:'复用步骤',
  example:'案例与验证结果',lesson:'经验与修法',limits:'适用边界'
}
const sha={type:'string',pattern:'^[a-f0-9]{64}$'}
const properties={
  knowledgeRequested:{type:'boolean',const:true,description:'仅在用户明确指定这一条入库后填写。'},
  id:{type:'string',pattern:'^[a-z][a-z0-9-]{0,47}$',description:'已审核条目的目录编号。'},
  fingerprint:{...sha,description:'当前条目的 fingerprint，不能用发布文件摘要替代。'},
  expectedRevision:{type:'integer',minimum:0,description:'本次 catalog_status 查询返回的目录 revision。'},
  knowledgeId:{type:'string',pattern:'^[a-zA-Z0-9][a-zA-Z0-9._-]{0,79}$'},
  version:{type:'integer',minimum:1,description:'知识版本，首版为 1。修订时传上一版的 supersedes。'},
  supersedes:{...sha,description:'上一版知识的 contentId，首版省略。'},
  scenario:{type:'string',enum:catalog.scenarios},
  ...Object.fromEntries(Object.entries(notes).map(([key,description])=>
    [key,{type:'string',minLength:1,maxLength:400,description}]))
}
export const handoffSchema={
  type:'object',additionalProperties:false,properties,
  required:['knowledgeRequested','id','fingerprint','expectedRevision'],
  description:'只为一条已审核来源准备私有知识预览参数。不要与 query、分页或 exportIds 合用。先核对已有知识。'
}

export function prepareHandoff(data,{root,projectId,handoff:h}){
  h={knowledgeId:h?.id,version:1,scenario:'基础能力',...h}
  check(fields(h,Object.keys(properties))&&handoffSchema.required.every(k=>Object.hasOwn(h,k))&&
    h.knowledgeRequested===true&&typeof h.id==='string'&&hex(h.fingerprint)&&
    Number.isSafeInteger(h.version)&&h.version>0&&
    (h.version===1?!Object.hasOwn(h,'supersedes'):hex(h.supersedes)))
  check(data.revision===h.expectedRevision,'CATALOG_STALE')
  const row=data.items.find(item=>item.record.id===h.id)
  check(row,'CATALOG_NOT_FOUND')
  const r=row.record
  check(h.fingerprint===digest(r),'CATALOG_STALE')
  check(row.reviewed===h.fingerprint&&![r.author,r.license,r.version].some(s=>
    /^(?:unknown|unverified|n\/a|tbd|none|manual|latest|待核验|待确认|未知|不详|未确认)$/i.test(s)),'CATALOG_REVIEW')
  const details=Object.entries(notes).filter(([key])=>Object.hasOwn(h,key)).map(([key,label])=>{
    const value=h[key]
    check(typeof value==='string'&&value.trim()===value&&value.length>=1&&value.length<=400&&
      !/[\x00-\x1f\x7f-\x9f\u200b-\u200f\u2028-\u202e\u2066-\u2069]/.test(value),'CATALOG_INPUT')
    return label+'　'+value
  })
  const [section,assetType]=r.kind==='workflow'?['工作流库','工程实现']:
    ['skill','mcp','plugin'].includes(r.kind)?['AI 能力库','AI 能力']:['工具库','工具与模型']
  const body=[
    '来源条目　'+r.id+' · '+r.kind+' · '+r.name,'原作者　'+r.author,
    '使用版本　'+r.version,'许可　'+r.license,'特性　'+r.features.join('、'),...details
  ].join('\n')
  const input={root,projectId,knowledgeRequested:true,knowledgeId:h.knowledgeId,version:h.version,
    ...(h.version>1?{supersedes:h.supersedes}:{}),title:(r.name.length<=110?r.name:r.id)+(details.length?' 的选型与用法':''),
    summary:r.purpose,section,assetType,scenario:h.scenario,body,source:r.source}
  // Keep the source URL separate. Do not copy manual instructions, download
  // metadata, local bindings, or Catalog review status into the destination.
  const draft=canonicalKnowledge(input,new Date().toISOString())
  check(validKnowledge(draft)&&![input.summary,body,input.source].some(s=>
    /(?:AKIA[0-9A-Z]{16}|(?:口令|凭据|access[_-]?key)\s*[:=：]|(?:^|\s)\.\.?\/)/i.test(s)),'CATALOG_UNSAFE_KNOWLEDGE')
  return {projectId,revision:data.revision,status:'prepared',id:r.id,fingerprint:h.fingerprint,
    localOnly:true,saved:false,transfer:false,previewWith:'keeper_knowledge_preview',input,
    nextAction:'仅准备了私有草稿参数。核对来源、实际结果与适用条件后，将 input 交给 Keeper 或 Turing MCP 预览。保存前重新核对目录与授权。目录审核不代表知识已验证或已入库。'}
}
