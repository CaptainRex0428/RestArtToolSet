// Source: turing-keeper/knowledge-contract.mjs. The two standalone packages ship identical copies.
import {createHash} from 'node:crypto'

export const catalog={
  sections:['灵感库','项目库','知识库','经验库','工作流库','AI 能力库','工具库','参考资源库','作品与案例库','管理方法库'],
  scenarios:['基础能力','设计与创作','数字艺术与技术','工程与开发','影音与自媒体','教学与研究','机构与管理','简历与求职'],
  assetTypes:['项目与组合','知识与规范','AI 能力','工程实现','工具与模型','来源与参考','待核实来源'],
  levels:['draft','reviewed','reusable'],
  validations:['inspiration','unverified','verified','adopted','obsolete','disputed'],
  visibilities:['private','shared','public']
}
export const filters={section:catalog.sections,scenario:catalog.scenarios,assetType:catalog.assetTypes,
  validation:catalog.validations,visibility:catalog.visibilities,level:catalog.levels}
export const idPattern=/^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/
export const identifier=s=>typeof s==='string' && idPattern.test(s) && !sensitive.test(s)
export const contentId=(projectId,entry)=>createHash('sha256').update(JSON.stringify({schema:1,projectId,entry})).digest('hex')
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
export function canonicalKnowledge(r,createdAt) {
  return {type:'knowledge',knowledgeId:r.knowledgeId,version:r.version,supersedes:r.supersedes??'',
    title:r.title,summary:r.summary,section:r.section,scenario:r.scenario,assetType:r.assetType,
    body:r.body??'',source:r.source??'',related:r.related??[],capabilities:r.capabilities??[],
    validation:r.validation??'unverified',visibility:r.visibility??'private',level:r.level??'draft',createdAt}
}
export function validKnowledge(r) {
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
export function latestKnowledge(rows) {
  const latest=new Map()
  for (const row of rows) {
    const e=row.entry
    if (e.type!=='knowledge') continue
    const prior=latest.get(e.knowledgeId)
    if (!prior || prior.entry.version<e.version) latest.set(e.knowledgeId,row)
  }
  return latest
}
