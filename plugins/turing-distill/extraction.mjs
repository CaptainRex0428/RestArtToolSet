import path from 'node:path'
import {spawnSync} from 'node:child_process'
import {inventory} from './installed.mjs'
import {projectEnabled,projectScope,readRegistry} from './project-policy.mjs'
import {base,check,hash,json,slug} from './scope.mjs'
import {classifySubject} from './direction-state.mjs'

// Only invoke byte-verified installed companions, with the original local
// project and each companion's own operation grant. Never execute user files.
function companion(ctx,name,operation){
  const id='turing-'+name
  const registry=readRegistry()
  const p=registry.projects.find(p=>p.projectId===ctx.projectId)
  const row=inventory().rows.find(r=>r.id===id)
  const pin=[...registry.preferences.items,...p.items].filter(v=>v.startsWith('version:'+id+'@')).at(-1)?.split('@')[1]
  check(projectEnabled(row,ctx.root,ctx.projectId,registry)&&(!pin||pin==='market'||pin===row.version),'COMPANION_UNAVAILABLE')
  const scope=projectScope(ctx.root,ctx.projectId,name,undefined,operation)
  check(scope.managed&&scope.epoch===ctx.epoch,'COMPANION_DENIED')
  if(name==='sync')check(p.grants.includes('assets'),'COMPANION_DENIED')
  return row
}
function invoke(ctx,name,operation,fields={},expected){
  const row=companion(ctx,name,operation)
  check(!expected||row.hash===expected,'COMPANION_CHANGED')
  const env={}
  for(const k of ['HOME','USERPROFILE','SYSTEMROOT','SystemDrive','TMP','TEMP','TMPDIR','CODEX_HOME','DEV_ROOT','TOOLS_ROOT',
    'TURING_SYNC_HOME','TURING_KEEPER_HOME','TURING_CATALOG_HOME','TURING_TEMP_ROOT','TURING_DISTILL_HOME']){
    if(process.env[k])env[k]=process.env[k]
  }
  const proc=spawnSync(process.execPath,[row.file,operation],{cwd:path.dirname(row.file),windowsHide:true,
    timeout:10000,maxBuffer:5*1024*1024,env,encoding:'utf8',
    input:JSON.stringify({projectId:ctx.projectId,...(name==='catalog'?{root:ctx.root}:{}),...fields})})
  check(proc.status===0,'COMPANION_FAILED')
  return {data:JSON.parse(proc.stdout),fingerprint:row.hash}
}
function catalogs(ctx){
  let assets=[],catalog=[],revision,install
  let assetStatus='unavailable',catalogStatus='unavailable'
  try{
    const {data}=invoke(ctx,'sync','asset_status')
    check(Array.isArray(data.assets))
    assets=data.assets
    assetStatus='checked'
  }catch{}
  try{
    let offset=0
    const found=[]
    do{
      const {data,fingerprint}=invoke(ctx,'catalog','status',{offset,limit:64},install)
      check(data.projectId===ctx.projectId&&(revision===undefined||revision===data.revision)&&
        Array.isArray(data.items)&&Array.isArray(data.builtins)&&data.total<=256)
      install=fingerprint
      revision=data.revision
      if(!offset)found.push(...data.builtins)
      found.push(...data.items.map(r=>r.record))
      check(data.next===null||data.next===offset+64)
      offset=data.next
    }while(offset!==null)
    catalog=found
    catalogStatus='checked'
  }catch{}
  return {assets,catalog,revision,install,assetStatus,catalogStatus}
}
const urlKey=s=>typeof s==='string'?s.replace(/\/$/,'').replace(/\.git$/i,'').replace(/^https:\/\/github\.com\/.+$/i,x=>x.toLowerCase()):''
const web=/^https:\/\/[a-z0-9.-]+\.[a-z]{2,}(?:\/[a-z0-9_.-]+)*\/?$/i
const externalKinds=['tool','plugin','mcp','skill','model','service','workflow']
const projectKinds=['skill','agent','script','mcp','hook','plugin']
const sourceList=raw=>[...new Set((raw.match(/https:\/\/[^\s<>()\[\]"'\x60]+/g)??[]).filter(s=>web.test(s)).map(urlKey))]
function descriptor(file){
  if(!file.path.endsWith('.json'))return
  try{
    const obj=JSON.parse(file.raw.replace(/^\uFEFF/,''))
    const r=obj.record??obj
    if(!r||!externalKinds.includes(r.kind)||!web.test(r.source)||!slug(r.id)||r.id.length>48)return
    const {id,name,kind,author,license,version,purpose,source,features}=r
    const record={id,name,kind,author,license,version,purpose,source,features}
    const complete=[name,author,license,version,purpose].every(s=>typeof s==='string'&&s.trim()&&!/^(?:unknown|n\/a|unverified|未知|待核验)$/i.test(s))&&
      Array.isArray(features)&&features.length>0&&features.every(s=>typeof s==='string'&&s.trim())
    return {record,complete}
  }catch{}
}
function evaluate(file,lookup,conflicts){
  const result={path:file.path,kind:file.kind,sha256:file.sha256}
  const urls=sourceList(file.raw)
  const meta=descriptor(file),record=meta?.record
  const sameSource=r=>urls.includes(urlKey(r.source))
  const matches=lookup.catalog.filter(sameSource)
  const registered=lookup.assets.filter(sameSource)
  const linked=lookup.assets.filter(r=>r.path==='${PROJECT_ROOT}/'+file.path)
  const label=(category,extra={})=>({...result,category,...extra})
  if(file.risks.includes('sensitive')||file.path.startsWith(base)||file.path==='.restart/toolset.json')return label('protected')
  if(conflicts.has(file.path)||linked.length>1)return label('conflict')
  if(record||urls.length||matches.length||registered.length){
    if(urls.length!==1)return label('unknown')
    const all=[...matches,...registered]
    if(linked.length||new Set(all.map(r=>r.version)).size>1||new Set(all.map(r=>r.kind)).size>1||
      record&&(all.some(r=>r.version!==record.version||r.kind!==record.kind)||
        lookup.catalog.some(r=>r.id===record.id&&!sameSource(r))||
        lookup.assets.some(r=>r.id===record.id&&!sameSource(r))||
        matches.some(r=>r.author!==record.author||r.license!==record.license)))return label('conflict')
    const ids=registered.map(r=>r.id)
    if(matches.length)return label('catalog-reuse',{catalogId:matches[0].id,assetIds:ids})
    if(meta?.complete&&lookup.catalogStatus==='checked'&&(registered.length||urls.some(s=>lookup.references.has(s)))){
      return label('catalog-pending',{assetIds:ids,record})
    }
    return label(registered.length?'registered-external':record?'external-incomplete':'external-reference',{assetIds:ids})
  }
  if(/(?:^|\/)(?:vendor|third[-_]party|external|evidence|fixtures?|proof|证据|外部工具)(?:\/|$)/i.test(file.path)||
    ['config','reference'].includes(file.kind))return label('evidence')
  if(file.risks.length&&file.risks.some(r=>r!=='project')||!projectKinds.includes(file.kind))return label('unknown')
  if(linked.length&&linked[0].kind!==file.kind)return label('conflict')
  if(file.kind==='mcp'&&!file.links.some(l=>l.via==='args'||l.via==='command'))return label('unknown')
  if(file.kind==='script'&&!linked.length&&!/(?:^|\/)(?:scripts?|tools?|src|lib|bin|hooks?)\//i.test(file.path))return label('unknown')
  if(['skill','agent'].includes(file.kind)&&!file.trigger)return label('unknown')
  return label('project',{assetIds:linked.map(r=>r.id),trigger:file.trigger||undefined,
    kind:file.kind==='script'&&/(?:^|\/)tools\//i.test(file.path)?'tool':file.kind})
}
export function classify(ctx,scan,custom){
  const lookup=catalogs(ctx)
  lookup.references=new Set([...scan.files.values()].filter(n=>!n.risks.includes('sensitive')&&!descriptor(n)&&
    !n.path.startsWith(base)).flatMap(n=>sourceList(n.raw)))
  const conflicts=new Set(scan.report.groups.filter(g=>g.verdict==='name-conflict').flatMap(g=>g.paths))
  const rows=[...scan.files.values()].map(file=>evaluate(file,lookup,conflicts))
  const pending=rows.filter(r=>r.record)
  for(const r of pending){
    if(pending.some(other=>(other.record.id===r.record.id||urlKey(other.record.source)===urlKey(r.record.source))&&
      json(other.record)!==json(r.record)))r.category='conflict'
  }
  for(const r of rows)if(r.category==='conflict')delete r.record
  for(const row of rows){
    if(!['project','catalog-pending','catalog-reuse','registered-external'].includes(row.category))continue
    const record=row.record??lookup.catalog.find(r=>r.id===row.catalogId)??lookup.assets.find(r=>row.assetIds?.includes(r.id))
    const node=scan.files.get(row.path)
    const name=record?.name||node.trigger||path.posix.basename(row.path)
    row.direction=classifySubject(custom,{id:record?.id||node.trigger||'local',name,kind:record?.kind||row.kind,
      description:record?.purpose||node.description||name,features:record?.features||[]})
  }
  const byPath=new Map(rows.map(r=>[r.path,r]))
  for(const row of rows){
    if(row.category!=='project')continue
    const source=scan.files.get(row.path)
    if(source.closure.some(n=>['protected','unknown','conflict'].includes(byPath.get(n.path)?.category)))row.category='unknown'
  }
  const records=[...new Map(rows.filter(r=>r.record).map(r=>[r.record.id,r.record])).values()]
  const report={assets:lookup.assetStatus,catalog:lookup.catalogStatus,
    files:rows.map(({record,...r})=>({...r,...(record?{catalogId:record.id}:{})}))}
  return {report,records,revision:lookup.revision,install:lookup.install}
}
export function prepareCatalog(ctx,extraction,undo){
  if(!undo&&!extraction?.records.length)return
  const fields=undo?{action:'rollback',expectedRevision:undo.revision}:
    {action:'collect_many',expectedRevision:extraction.revision,records:extraction.records}
  const {data,fingerprint}=invoke(ctx,'catalog','preview',fields,undo?.install??extraction.install)
  check(data.status==='preview'&&data.localOnly&&data.installs===false&&data.changes.length>0,'CATALOG_STALE')
  check(companion(ctx,'catalog','apply').hash===fingerprint,'COMPANION_CHANGED')
  const {previewId,expiresAt,...summary}=data
  return {summary:{...summary,revision:fields.expectedRevision,install:fingerprint},
    input:{...fields,previewId,expiresAt,confirm:true}}
}
export function applyCatalog(ctx,plan){
  const {summary,input}=plan
  const {data}=invoke(ctx,'catalog','apply',input,summary.install)
  check(data.status==='saved'&&data.revision===summary.revision+1,'CATALOG_STALE')
  return {revision:data.revision,install:summary.install}
}
export function arrangement(ctx,scan,report,id,put,index){
  const groups=new Map()
  const safe=report.files.filter(r=>r.category==='project'&&/^[\p{L}\p{N} ._/-]+$/u.test(r.path))
  for(const row of safe){
    const file=scan.files.get(row.path)
    // Alias only declarative, static entries. Never infer that two scripts,
    // different task descriptions or differently scoped tools are equivalent.
    const share=['skill','agent'].includes(row.kind)&&!file.risks.length&&
      file.closure.every(c=>c.kind==='reference')&&file.description
    const key=share?json([row.kind,file.signature,file.description,file.closure.map(d=>d.path)]):row.path
    if(!groups.has(key))groups.set(key,[])
    groups.get(key).push(row)
  }
  if(!groups.size)return null
  const name=base+'groups/'+hash(id).slice(0,24)+'.md'
  const directory=path.posix.dirname(name)
  const lines=['# Project entry points','', 'Use the original entry and its own dependencies. Inspect before use.','']
  const sorted=[...groups.values()].sort((a,b)=>a[0].kind.localeCompare(b[0].kind)||a[0].path.localeCompare(b[0].path))
  const aliases=[]
  const link=r=>'['+(r.trigger||path.posix.basename(r.path))+']('+path.posix.relative(directory,r.path)+')'
  for(const rows of sorted){
    rows.sort((a,b)=>a.path<b.path?-1:a.path>b.path?1:0)
    lines.push('## '+rows[0].kind,'')
    lines.push('- Original '+link(rows[0]))
    for(const r of rows.slice(1)){
      aliases.push({entry:r.path,original:rows[0].path})
      lines.push('- Alias '+link(r)+' → '+link(rows[0]))
    }
    lines.push('')
  }
  const content=lines.join('\n')
  const prior=ctx.read(name,true)
  const stored=index.groups.find(g=>g.id===id)
  if(prior!==content)put(name,content,stored?.sha256??null)
  const result={path:name,sha256:hash(content),groups:groups.size,entries:safe.length,aliases}
  const members=[...new Map(safe.flatMap(r=>{
    const n=scan.files.get(r.path)
    return [n,...n.closure].map(({path,sha256})=>[path,{path,sha256}])
  })).values()]
  if(stored)Object.assign(stored,result,{members})
  else index.groups.push({id,...result,members})
  return result
}
export function resolveGroup(ctx,index,id){
  check(slug(id),'INVALID_GROUP')
  const group=index.groups.find(g=>g.id===id)
  check(group&&hash(ctx.read(group.path))===group.sha256,'STALE_GROUP')
  for(const member of group.members)check(hash(ctx.read(member.path))===member.sha256,'STALE_GROUP')
  return group
}
