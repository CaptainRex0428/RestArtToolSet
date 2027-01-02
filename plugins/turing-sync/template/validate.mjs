// Standalone projection of knowledge-contract.mjs, exchange.mjs and hub-git.mjs.
// Keep the marked block byte-identical in index.html, including for local file: use.
// BEGIN HUB VALIDATOR
async function validateHubIndex(raw) {
// BEGIN HUB TAXONOMY
const sections=['灵感库','项目库','知识库','经验库','工作流库','AI 能力库','工具库','参考资源库','作品与案例库','管理方法库']
const scenarios=['基础能力','设计与创作','数字艺术与技术','工程与开发','影音与自媒体','教学与研究','机构与管理','简历与求职']
const assetTypes=['项目与组合','知识与规范','AI 能力','工程实现','工具与模型','来源与参考','待核实来源']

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
function catalogPresentation(value) {
  if (typeof value!=='string') return null
  const match = /^\[hub:(prompt|article|solution|workflow|render:eye)\]\r?\n/.exec(value)
  if (!match) return null
  const body = value.slice(match[0].length)
  if (!body.trim() || (match[1]==='workflow'&&!parseWorkflow(body))) return null
  return {kind:match[1].split(':')[0], body}
}


const groups=['主题','技术领域','工具环境','对象','方法','应用','版本']
const forms={solution:'方案',prompt:'提示词',render:'交互演示',note:'记录',asset:'资产',article:'文章',project:'项目',series:'专题',page:'阅读页',reference:'引用',skill:'技能',plugin:'插件',tool:'工具',workflow:'工作流',component:'组件',knowledge:'知识条目'}
// Personal project maps belong to each library. Only general terms are inferred here.
const topics=[
  [/法线烘焙|normal baker/i,'法线烘焙'],[/角色渲染|皮肤着色/,'角色渲染'],[/材质参数|材质翻译/,'材质工具'],
  [/渲染|着色器|shader|ray tracing/i,'图形渲染'],[/C\+\+/,'C++ 基础'],[/网站|网页|前端|HTML/i,'网站开发'],
  [/游戏|Godot/i,'游戏工程'],[/音频|视频|剪辑|Remotion/i,'影音制作'],[/论文|文献/,'研究方法'],
  [/发布流程|发布前|持续集成|GitHub Actions/i,'持续集成'],[/课程|教学/,'课程设计']
]
const lexicon=[
  [2,'n8n',/\bn8n\b/i],[3,'RSS',/\bRSS\b/i],
  [1,'C++',/C\+\+/i],[1,'计算机图形学',/渲染|着色|图形学|光线追踪|shader|ray tracing/i],
  [1,'前端开发',/\b(?:Astro|CSS|HTML|MDX)\b|前端|网页/i],[1,'技术美术',/技术美术/i],
  [2,'Unreal Engine',/\b(?:UE(?:[45](?:\.\d+)*)?|Unreal Engine(?: [45])?)\b|虚幻引擎/i],
  [2,'Blender',/\bBlender\b/i],[2,'Astro',/\bAstro\b/i],[2,'Godot',/Godot/i],
  [2,'GitHub Actions',/GitHub Actions|actions\//i],[2,'Git',/\bGit\b/i],
  [2,'Figma',/Figma/i],[2,'Node.js',/Node\.js/i],[2,'Puppeteer',/puppeteer/i],
  [2,'Playwright',/playwright/i],[2,'KaTeX',/katex/i],[2,'RenderDoc',/renderdoc/i],
  [2,'Remotion',/remotion/i],[2,'Jupyter',/jupyter/i],[2,'Premake',/premake/i],
  [3,'材质参数',/材质参数/],[3,'法线',/法线|Normal Baker/i],[3,'头发',/头发|发丝|毛发/],
  [3,'贴图',/贴图|纹理/],[3,'glTF',/\bgl(?:tf|b)\b/i],[3,'MDX',/\bMDX\b/i],
  [3,'字符串',/字符串|wstring/i],[3,'数组',/数组|array/i],[3,'指针',/指针|pointer/i],
  [3,'函数',/函数|lambda/i],[3,'容器',/std::(?:vector|map|array)/],[3,'类与对象',/继承|构造|析构|类与对象|\bvirtual\b|\bstruct\b/i],
  [4,'参数翻译',/参数翻译|参数显示名/],[4,'烘焙',/烘焙|Baker/i],[4,'次表面散射',/次表面|SSS\b/i],
  [4,'各向异性',/各向异性/],[4,'距离场',/\bSDF\b|距离场/i],[4,'光线追踪',/光线追踪|ray tracing/i],
  [4,'自动化测试',/自动化测试|playwright/i],[4,'版本控制',/版本控制|Git\b/i],
  [5,'角色制作',/角色|面部|皮肤|头发|发丝/],[5,'站点维护',/站点|个人站|旧文/],[5,'编程教学',/编程教学/i],
  [5,'游戏开发',/游戏|Godot/i],[5,'视频制作',/视频|Remotion/i]
]
function normalizeTag(v){
  const tag=v.trim()
  if(/^(?:ue(?:[45](?:\.\d+)*)?|unreal engine(?: [45](?:\.\d+)*)?|虚幻引擎)$/i.test(tag))return 'Unreal Engine'
  return lexicon.find(([,name])=>name.toLowerCase()===tag.toLowerCase())?.[1]??tag
}
function classify(row,meta={}){
  const {entry:e,id,projectId}=row
  const text=[e.title,e.summary,e.type==='asset'?e.id:'',...meta.tags??[]].join(' ')
  const tags=new Map()
  const put=(group,label)=>{if(label&&!tags.has(label))tags.set(label,{id:label,label,group:groups[group]})}
  const topic=catalogPresentation(e.body)?.kind==='workflow'?'工作流设计':topics.find(([re])=>re.test(text))?.[1]??'待归类'
  if(topic!=='待归类')put(0,topic)
  for(const [group,label,re] of lexicon)if(re.test(text))put(group,label)
  for(const v of text.matchAll(/\b(?:UE|Unreal Engine\s*)([45](?:\.\d+)*)\b/gi))put(6,'UE '+v[1])
  const series=meta.series??''
  const project=meta.project||projectId
  const kind=meta.type??catalogPresentation(e.body)?.kind??e.type
  const format=forms[kind]??(meta.page?'阅读页':'知识条目')
  const entry={id,scenario:e.scenario??scenarios[3],section:e.section??sections[e.type==='asset'?5:3],
    assetType:e.assetType??assetTypes[e.type==='asset'?2:1],topic,series,format,tags:[...tags.keys()],project,author:meta.author??''}
  return {entry,tags:[...tags.values()]}
}

function buildCatalog(rows,indexSha256,native=new Map(),pages=new Set()){
  const tags=new Map()
  const entries=rows.map(row=>{
    const meta=native.get(row.id)
    const result=classify(row,meta||{page:pages.has(row.id)||/^\[hub:(?:article|prompt|solution|workflow|render:eye)\]/.test(row.entry.body)})
    for(const tag of result.tags){
      if(tags.has(tag.id)&&tags.get(tag.id).group!==tag.group)throw Error('Ambiguous tag '+tag.id)
      tags.set(tag.id,tag)
    }
    return result.entry
  }).sort((a,b)=>a.id<b.id?-1:1)
  const catalog={schema:1,indexSha256,tags:[...tags.values()].sort((a,b)=>a.id<b.id?-1:1),entries}
  return validateCatalog(catalog,indexSha256,rows)
}
function validateCatalog(c,indexSha256,rows){
  const safe=s=>typeof s==='string'&&s.length<=200&&!/(?:password|token|secret|密钥|密码)\s*[:=：]|\\|[a-z]:\/|(?:^|\s)\/|[\w.+-]+@[\w.-]+\.\w+|1[3-9]\d{9}|[\u202a-\u202e\u2066-\u2069]/i.test(s)&&!/[\x00-\x1f<>]/.test(s)
  const ids=new Set(rows.map(r=>r.id)), tags=new Set()
  if(Object.keys(c).join()!=='schema,indexSha256,tags,entries'||c.schema!==1||c.indexSha256!==indexSha256||!Array.isArray(c.entries)||!Array.isArray(c.tags)||c.entries.length!==rows.length)throw Error('Catalog mismatch')
  for(const t of c.tags){
    if(Object.keys(t).join()!=='id,label,group'||!groups.includes(t.group)||!safe(t.label)||!t.label||t.id!==t.label||tags.has(t.id))throw Error('Invalid tag')
    tags.add(t.id)
  }
  for(const e of c.entries){
    if(![e.sourceVersion??'',e.evidence??''].every(safe)||Object.keys(e).filter(k=>!['sourceVersion','evidence'].includes(k)).join()!=='id,scenario,section,assetType,topic,series,format,tags,project,author'||!ids.delete(e.id)||!scenarios.includes(e.scenario)||!sections.includes(e.section)||!assetTypes.includes(e.assetType)||
      !Object.values(forms).includes(e.format)||![e.topic,e.series,e.project,e.author].every(safe)||!e.topic||
      !Array.isArray(e.tags)||e.tags.some(t=>!tags.has(t))||new Set(e.tags).size!==e.tags.length)throw Error('Invalid catalog row')
  }
  return c
}

function latestRows(items){
  const latest=new Map()
  for(const row of items){
    const e=row.entry,key=e.type==='knowledge'?row.projectId+'/'+e.knowledgeId:row.id
    if(!latest.has(key)||latest.get(key).entry.version<e.version)latest.set(key,row)
  }
  return [...latest.values()]
}
function composeCatalog(items,digest,previous,approved){
  const rows=latestRows(items),prior=new Map(previous?.entries.map(e=>[e.id,e]))
  const tags=new Map(previous?.tags.map(t=>[t.id,t]))
  const fresh=buildCatalog(rows.filter(r=>!prior.has(r.id)),digest)
  for(const t of fresh.tags)if(!tags.has(t.id))tags.set(t.id,t)
  const entries=rows.filter(r=>prior.has(r.id)).map(r=>prior.get(r.id))
  const projects=new Map(rows.map(r=>[r.id,r.projectId]))
  const revisions=new Map(),byId=new Map(items.map(r=>[r.id,r]))
  for(const row of rows){
    const prev=byId.get(row.entry.supersedes)
    if(prev&&prev.projectId===row.projectId&&prev.entry.type==='knowledge'&&prev.entry.knowledgeId===row.entry.knowledgeId&&prev.entry.version+1===row.entry.version)
      revisions.set(row.id,prior.get(prev.id))
  }
  for(const e of fresh.entries){
    const old=revisions.get(e.id)
    if(old){
      for(const k of ['author','project','series','topic'])if(old[k]&&old[k]!=='待归类')e[k]=old[k]
      e.tags=[...new Set([...old.tags,...e.tags])]
    }
    if(approved?.contentId===e.id&&approved.metadata){
      for(const k of ['format','project','author','sourceVersion','evidence']){
        if(old&&k==='project'&&approved.metadata[k]===projects.get(e.id))continue
        if(Object.hasOwn(approved.metadata,k))e[k]=approved.metadata[k]
      }
    }
    entries.push(e)
  }
  const order=(a,b)=>a.id<b.id?-1:1
  return validateCatalog({schema:1,indexSha256:digest,tags:[...tags.values()].sort(order),entries:entries.sort(order)},digest,rows)
}
// END HUB TAXONOMY








  const check = value => { if (!value) throw new Error('HUB_INVALID') }
  const bytes = new TextEncoder()
  check(typeof raw === 'string' && raw.length <= 4194304 && bytes.encode(raw).length <= 4194304)
  const data = JSON.parse(raw)
  check([1,2].includes(data?.schema) && Array.isArray(data.items) && data.items.length <= 5000)

  const catalog={
    sections:['灵感库','项目库','知识库','经验库','工作流库','AI 能力库','工具库','参考资源库','作品与案例库','管理方法库'],
    scenarios:['基础能力','设计与创作','数字艺术与技术','工程与开发','影音与自媒体','教学与研究','机构与管理','简历与求职'],
    assetTypes:['项目与组合','知识与规范','AI 能力','工程实现','工具与模型','来源与参考','待核实来源'],
    levels:['draft','reviewed','reusable'],
    validations:['inspiration','unverified','verified','adopted','obsolete','disputed'],
    visibilities:['private','shared','public']
  }
  const filters={section:catalog.sections,scenario:catalog.scenarios,assetType:catalog.assetTypes,
    validation:catalog.validations,visibility:catalog.visibilities,level:catalog.levels}
  const idPattern=/^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/
  const identifier=s=>typeof s==='string' && idPattern.test(s) && !sensitive.test(s)
  const sensitive=/(?:password|passwd|api[-_ ]?key|authorization|secret|token|cookie|密码|密钥|令牌)\s*[:=：]|\bbearer\s+\S+|-----BEGIN |\\|[a-z]:\/(?!\/)|(?:^|[\s"'(=：，。])\/|\/(?:Users|home|etc|root|var|tmp|private|mnt)\/|[\w.+-]+@[\w.-]+\.\w+|1[3-9]\d{9}|(?:sk-|gh[pousr]_|github_pat_)[\w-]{8,}|[\x00-\x09\x0b-\x1f\x7f\u202a-\u202e\u2066-\u2069]/i
  const clean=(v,n,body=false)=>typeof v==='string' && v.length<=n && v===v.trim() && !sensitive.test(v)
    && (body||!v.includes('\n')) && !/(?:\w+:\/\/|www\.)/i.test(v)
  function sourceOK(source) {
    if (typeof source!=='string' || source.length>1024 || source!==source.trim() || sensitive.test(source)) return false
    if (!source.startsWith('https://')) return clean(source,1024) && !/(?:^|\/)\.\.?(?:$|\/)|^(?:data|javascript|file|mailto):/i.test(source)
    if (/[\s?#@%]/.test(source)) return false
    try {
      const u=new URL(source)
      return !u.username && !u.password && !u.port && /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(u.hostname)
        && !/(^|\.)(localhost|internal|local|lan|invalid)$/.test(u.hostname)
    } catch { return false }
  }
  const listOK=values=>Array.isArray(values) && values.length<=16 && new Set(values).size===values.length && values.every(identifier)
  function canonicalKnowledge(r,createdAt) {
    return {type:'knowledge',knowledgeId:r.knowledgeId,version:r.version,supersedes:r.supersedes??'',
      title:r.title,summary:r.summary,section:r.section,scenario:r.scenario,assetType:r.assetType,
      body:r.body??'',source:r.source??'',related:r.related??[],capabilities:r.capabilities??[],
      validation:r.validation??'unverified',visibility:r.visibility??'private',level:r.level??'draft',createdAt}
  }
  function validKnowledge(r) {
    return r?.type==='knowledge' && identifier(r.knowledgeId)
      && Number.isSafeInteger(r.version) && r.version>=1 && typeof r.supersedes==='string'
      && (r.version===1?r.supersedes==='':/^[a-f0-9]{64}$/.test(r.supersedes))
      && Object.entries(filters).every(([key,values])=>values.includes(r[key]))
      && clean(r.title,120) && !!r.title && clean(r.summary,500) && !!r.summary
      && clean(r.body,6000,true) && sourceOK(r.source) && !!(r.source||r.body)
      && listOK(r.related) && !r.related.includes(r.knowledgeId) && listOK(r.capabilities)
      && (r.level!=='draft'||r.visibility==='private')
      && ((r.visibility!=='public' && r.level!=='reusable')||['verified','adopted'].includes(r.validation))
      && typeof r.createdAt==='string' && Number.isFinite(Date.parse(r.createdAt))
      && new Date(r.createdAt).toISOString()===r.createdAt
      && JSON.stringify(canonicalKnowledge(r,r.createdAt))===JSON.stringify(r)
  }

  const exchange = (() => {
    const hex = /^[a-f0-9]{64}$/
    const sensitive = /(?:password|passwd|api[-_ ]?key|authorization|secret|token|cookie|密码|密钥|令牌)\s*[:=：]|\bbearer\s+\S+|-----BEGIN |[A-Za-z]:|\\|(?:^|[\s"'(=：，。])\/|https?:|[\w.+-]+@[\w.-]+\.\w+|1[3-9]\d{9}|(?:sk-|gh[pousr]_|github_pat_)[\w-]{8,}|[\x00-\x1f\x7f]/i
    const valid = s => typeof s === 'string' && !sensitive.test(s)
    const identifier = s => valid(s) && /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/.test(s)
    const assetId = s => valid(s) && /^[\p{L}\p{N}_][\p{L}\p{N}_.+ -]{0,179}$/u.test(s)
    const kinds = ['skill','agent','plugin']
    function safe(entry) {
      if (entry.type==='knowledge') return validKnowledge(entry) && entry.visibility!=='private' && entry.validation!=='obsolete'
      if (entry.type === 'asset') return kinds.includes(entry.kind) && assetId(entry.id)
        && (entry.version === null || (valid(entry.version) && /^[\w.+-]{1,64}$/.test(entry.version)))
        && typeof entry.digest === 'string' && hex.test(entry.digest)
      return entry.type === 'note' && identifier(entry.eventId)
        && ['decision','progress','fix','test','blocker'].includes(entry.kind)
        && valid(entry.summary) && !entry.summary.includes('/') && entry.summary.trim() && entry.summary.length <= 500
        && Array.isArray(entry.evidence) && entry.evidence.length >= 1 && entry.evidence.length <= 8
        && entry.evidence.every(ref => valid(ref) && ref.length <= 240 && !/[:*?"<>|]/.test(ref)
          && !/\.(pem|key|pfx|env)$/i.test(ref)
          && ref.split('/').every(p => p && !p.startsWith('.') && !/[. ]$/.test(p)))
    }
    function projectEntry(row) {
      if (row.type==='knowledge') return canonicalKnowledge(row,row.createdAt)
      return row.type === 'asset'
        ? {type:'asset',kind:row.kind,id:row.id,version:row.version,digest:row.digest}
        : {type:'note',eventId:row.eventId,kind:row.kind,summary:row.summary,evidence:row.evidence}
    }
    const envelope = (projectId,entry) => ({schema:1,projectId,entry})
    return {safe,identifier,projectEntry,envelope}
  })()
  // Plain-text readers use the exchange contract. Only site builds apply publication rules.
  const items = [], versions = new Map(), events = new Set()
  const versionKey = (projectId, entry, version) => projectId + '/' + entry.knowledgeId + '/' + version
  let previous = ''
  for (const row of data.items) {
    const {id, projectId, entry} = row
    check(typeof id === 'string' && /^[a-f0-9]{64}$/.test(id) && id > previous)
    check(exchange.identifier(projectId) && entry && exchange.safe(entry))
    if (entry.type === 'knowledge') {
      const key = versionKey(projectId, entry, entry.version)
      check(entry.visibility === 'public' && !versions.has(key))
      versions.set(key, id)
    } else if (entry.type === 'note') {
      const key = projectId + '/' + entry.eventId
      check(!events.has(key))
      events.add(key)
    }
    // Asset snapshots with different digests have distinct content IDs, even at one version.
    previous = id
    items.push({id, projectId, entry:exchange.projectEntry(entry)})
  }
  const legacy=JSON.stringify({schema:1,items})
  check((data.schema===1?legacy:JSON.stringify({schema:2,items,catalog:data.catalog}))===raw)
  if(data.schema===2){
    if(!globalThis.crypto?.subtle)throw new Error('HUB_CRYPTO')
    const bytesHash=await globalThis.crypto.subtle.digest('SHA-256',bytes.encode(legacy))
    const digest=Array.from(new Uint8Array(bytesHash),b=>b.toString(16).padStart(2,'0')).join('')
    validateCatalog(data.catalog,digest,latestRows(items))
  }
  Object.defineProperty(items,'catalog',{value:data.catalog??buildCatalog(latestRows(items),'')})
  if (items.length && !globalThis.crypto?.subtle) throw new Error('HUB_CRYPTO')
  const byId = new Map(items.map(row => [row.id, row]))
  for (const {id, projectId, entry} of items) {
    if (entry.type === 'knowledge') {
      const expected = versions.get(versionKey(projectId, entry, entry.version - 1))
      check(!expected || expected === entry.supersedes)
    }
    const prior = entry.type === 'knowledge' && byId.get(entry.supersedes)
    if (prior) check(prior.projectId === projectId && prior.entry.knowledgeId === entry.knowledgeId
      && prior.entry.version + 1 === entry.version)
    const value = bytes.encode(JSON.stringify(exchange.envelope(projectId, entry)))
    const digest = await globalThis.crypto.subtle.digest('SHA-256', value)
    check(Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('') === id)
  }
  return items
}
// END HUB VALIDATOR
export {validateHubIndex}
