// Offline. Keep directory metadata outside the canonical content ID.
import {createHash} from 'node:crypto'
// BEGIN HUB WORKFLOW CONTRACT
function parseWorkflow(text) {
  if(typeof text!=='string'||text.length>5985||/\\|:\/\/|www\.|[<>\u202a-\u202e\u2066-\u2069]/i.test(text))return null
  let flow
  try{flow=JSON.parse(text)}catch{return null}
  const exact=(obj,keys)=>obj&&typeof obj==='object'&&!Array.isArray(obj)&&
    Object.keys(obj).length===keys.length&&keys.every(k=>Object.hasOwn(obj,k))
  const plain=s=>typeof s==='string'&&s.length>0&&s.trim()===s&&!/[\x00-\x1f\x7f]/.test(s)
  const id=s=>plain(s)&&/^[A-Za-z][A-Za-z0-9_-]{0,63}$/.test(s)
  const unique=a=>Array.isArray(a)&&a.every(plain)&&new Set(a).size===a.length
  const fields=['title','version','status','trigger','input','output','source']
  if(!exact(flow,['schema','id',...fields,'dependencies','steps'])||![1,2].includes(flow.schema)||
    !id(flow.id)||!fields.every(k=>plain(flow[k]))||!/^\d+\.\d+\.\d+$/.test(flow.version)||
    !['reference','checked','verified'].includes(flow.status)||!unique(flow.dependencies)||
    !Array.isArray(flow.steps)||!flow.steps.length||flow.steps.length>32)return null
  // Escapes are outside the portable body grammar. Count keys before JSON.parse hides duplicates.
  if((text.match(/"[^"]*"\s*:?/g)||[]).filter(s=>s.endsWith(':')).length!==11+(flow.schema===2?8:5)*flow.steps.length)return null
  const seen=new Set(),decisions=new Set()
  const kinds=['agent','skill','solution','tool','mcp','knowledge']
  const keys=['id','name','detail','after','failure']
  if(flow.schema===2)keys.push('kind','ref','when')
  for(const step of flow.steps){
    if(!exact(step,keys)||!id(step.id)||seen.has(step.id)||
      ![step.name,step.detail,step.failure].every(plain)||!unique(step.after)||!step.after.every(k=>seen.has(k)))return null
    if(flow.schema===2){
      if(![...kinds,'step','decision','parallel','review','approval','output'].includes(step.kind)||
         step.ref!==''&&(!kinds.includes(step.kind)||!plain(step.ref)||!/^[A-Za-z][A-Za-z0-9._:-]{0,127}$/.test(step.ref)))return null
      if(step.when!==''){
        if(!plain(step.when)||!/^([A-Za-z][A-Za-z0-9_-]{0,63}):(yes|no)$/.test(step.when))return null
        const source=step.when.split(':')[0]
        if(!step.after.includes(source)||!decisions.has(source))return null
      }
      if(step.kind==='decision')decisions.add(step.id)
    }
    seen.add(step.id)
  }
  return flow
}
// END HUB WORKFLOW CONTRACT
function workflow(body){
  return typeof body==='string'&&/^\[hub:workflow\]\r?\n/.test(body)?parseWorkflow(body.slice(body.indexOf('\n')+1)):null
}
const lengths={format:16,author:80,project:80,sourceVersion:64,evidence:200}
const markers={solution:'方案',article:'文章',prompt:'提示词','render:eye':'交互演示'}
const forms=['方案','提示词','交互演示','记录','资产','文章','项目','专题','阅读页','引用','技能','插件','工具','工作流','组件','知识条目']
const safe=(v,n)=>typeof v==='string'&&v.length>0&&v.length<=n&&v.trim()===v&&
  !/[<>\\/@\x00-\x1f\x7f-\x9f\u200b-\u200f\u2028-\u202e\u2066-\u2069]|(?:password|passwd|api[-_ ]?key|authorization|secret|token|cookie|密码|密钥|令牌|口令|凭据)\s*[:=：]|\bbearer\s+\S+|-----BEGIN |1[3-9]\d{9}|(?:sk-|gh[pousr]_|github_pat_|AKIA)[\w-]{8,}|www\./i.test(v)
const missing=v=>v===undefined||typeof v==='string'&&!v.trim()
export const metadataSchema={type:'object',additionalProperties:false,required:[],
  properties:Object.fromEntries(Object.entries(lengths).map(([k,maxLength])=>[k,{type:'string',maxLength,...(k==='format'?{enum:forms}:{})}]))}
function prose(body){
  let fence
  return (typeof body==='string'?body:'').split(/\r?\n/).map(s=>s.trim()).filter(line=>{
    const mark=line.match(/^(?:\x60{3,}|~{3,})/)?.[0]
    if(mark){if(!fence)fence=mark;else if(mark===fence)fence=null;return false}
    return line&&!fence&&!/^\[hub:[^\]]+\]$/.test(line)
  })
}
export function describe(input,page={}){
  const lines=prose(input.body)
  const field=label=>lines.map(s=>s.match(new RegExp('^(?:'+label+')(?:\\s*[:：]\\s*|　+)(.+)$','i'))?.[1]?.trim()).find(Boolean)
  const metadata=input.metadata??{}
  if(typeof metadata!=='object'||Array.isArray(metadata)||Object.keys(metadata).some(k=>!Object.hasOwn(lengths,k)))throw Error('INVALID_METADATA')
  const result={}
  const flow=workflow(input.body)
  const candidates={
    format:flow?'工作流':field('形式|format')??markers[input.body?.match?.(/^\[hub:(prompt|article|solution|render:eye)\](?:\r?\n|$)/)?.[1]]??({'工具库':'工具','工作流库':'工作流','项目库':'项目'})[input.section]??(lines.some(s=>/^#+\s/.test(s))?'文章':!input.body&&input.source?'引用':'知识条目'),
    author:field('原作者|来源作者|作者|author')??page.author,
    project:field('归属项目|所属项目|project')??input.projectId,
    sourceVersion:flow?.version??field('来源版本|使用版本|版本|version')??page.version,
    evidence:field('验证依据|验证结果|实测结果|案例与验证结果|evidence')
  }
  for(const [k,n] of Object.entries(lengths)){
    const explicit=!missing(metadata[k])
    const value=explicit?metadata[k]:candidates[k]
    if(safe(value,n)&&(k!=='format'||forms.includes(value)))result[k]=value
    else if(explicit)throw Error('INVALID_METADATA')
  }
  return result
}
export function complete(input,page={},previous){
  const draft={...input},lines=prose(input.body)
  const flow=workflow(input.body)
  if(typeof input.body==='string'&&/^\[hub:workflow\](?:\r?\n|$)/.test(input.body)&&!flow)throw Error('INVALID_WORKFLOW')
  const heading=lines.find(s=>/^#{1,6}\s+/.test(s))?.replace(/^#+\s+/,'')
  const paragraph=lines.find(s=>!/^#|^(?:形式|格式|来源|来源版本|使用版本|作者|来源作者|原作者|版本|归属项目|所属项目|验证依据|验证结果|实测结果|引用|关联|author|version|project|evidence|format|related)\s*[:：　]/i.test(s))
  let site
  if(typeof input.source==='string'&&input.source.startsWith('https://')){
    try{site=new URL(input.source).hostname}catch{}
  }
  const fill=(key,value)=>{if(missing(draft[key])&&value!==undefined)draft[key]=value}
  if(previous&&input.supersedes&&(!input.knowledgeId||input.knowledgeId===previous.knowledgeId)){
    fill('knowledgeId',previous.knowledgeId)
    fill('version',previous.version+1)
    if(previous.visibility===(input.visibility??'private')){
      for(const k of ['title','summary','section','scenario','assetType','related','capabilities'])fill(k,previous[k])
    }
  }
  const excerpt=(n,...values)=>values.filter(v=>typeof v==='string').map(v=>v.slice(0,n).trim()).find(v=>safe(v,n))
  if(flow){
    fill('title',flow.title.slice(0,120).trim())
    fill('summary',[flow.trigger.slice(0,230),flow.output.slice(0,250)].join(' → ').trim())
    fill('section','工作流库')
  }
  fill('title',excerpt(120,heading,paragraph,page.title,site,input.source))
  fill('summary',excerpt(500,paragraph,page.description,heading,draft.title))
  if(input.body||input.source)fill('knowledgeId','item-'+createHash('sha256').update(JSON.stringify([input.source||'',input.body||''])).digest('hex').slice(0,20))
  fill('version',1)
  fill('section',input.body?'知识库':'参考资源库')
  fill('scenario',/工程|代码|开发|编译|调试/.test(draft.title)?'工程与开发':/设计|创作/.test(draft.title)?'设计与创作':'基础能力')
  fill('assetType',({'工具库':'工具与模型','项目库':'项目与组合','AI 能力库':'AI 能力','工作流库':'工程实现','参考资源库':'来源与参考'})[draft.section]??'知识与规范')
  const ids=lines.flatMap(s=>s.match(/^(?:引用|关联|related)\s*[:：]\s*([A-Za-z0-9][A-Za-z0-9._-]{0,79})$/i)?.[1]??[])
  if(ids.length&&draft.related===undefined)draft.related=[...new Set(ids)].filter(id=>id!==draft.knowledgeId).slice(0,16)
  return draft
}
