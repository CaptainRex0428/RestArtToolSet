// Standalone projection of knowledge-contract.mjs, exchange.mjs and hub-git.mjs.
// Keep the marked block byte-identical in index.html, including for local file: use.
// BEGIN HUB VALIDATOR
async function validateHubIndex(raw) {
  const check = value => { if (!value) throw new Error('HUB_INVALID') }
  const bytes = new TextEncoder()
  check(typeof raw === 'string' && raw.length <= 4194304 && bytes.encode(raw).length <= 4194304)
  const data = JSON.parse(raw)
  check(data?.schema === 1 && Array.isArray(data.items) && data.items.length <= 5000)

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
  check(JSON.stringify({schema:1, items}) === raw)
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
