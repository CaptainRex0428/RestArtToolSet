import {collectInput} from './intake.mjs'
import path from 'node:path'
import {structurePolicy} from './project-structure.mjs'
import {directionLookup,extract} from './direction-lookup.mjs'
import {prepareHandoff} from './handoff.mjs'
import {projectScope,privateHome} from './project-policy.mjs'
import {tools,builtins,artifactUrl,referenceOnly} from './tool-recipes.mjs'
import {check,fields,digest,folder,ticket,lock,save,validateRecord,verifiedRow,validateBinding,catalogFile,catalogData} from './tool-store.mjs'

const who=['projectId','root']
const changeFields={
  collect:['record','id'],review:['id','verified'],replace:['record','previous'],
  attach:['id','pluginId','required'],detach:['id','pluginId'],
  retire:['id'],rollback:['expectedRevision'],adopt:['bundle','verified'],
  collect_many:['records','expectedRevision'],extract:['id','paths']
}
const approval=['previewId','expiresAt','confirm']
const portable=row=>({record:row.record,bindings:row.bindings})
function verify(record,verified){
  check(verified===true&&![record.license,record.author,record.version].some(s=>
    /^(?:unknown|unverified|n\/a|tbd|none|待核验|待确认|未知|不详|未确认)$/i.test(s)),'CATALOG_REVIEW')
}
// Compare sources without rewriting a saved record, its review digest or rollback data.
function sourceKey(value){
  const key=value.toLowerCase().replace(/\/$/,'')
  return /^https:\/\/github\.com\/[^/]+\/[^/]+$/.test(key)?key.replace(/\.git$/,''):key
}
function set(rows,row){
  const r=row.record
  check(!rows.some(x=>x.record.id===r.id||
    sourceKey(x.record.source)===sourceKey(r.source)),'CATALOG_DUPLICATE')
  check(rows.length<256,'CATALOG_SIZE')
  rows.push(row)
}
function mutate(data,o){
  const items=structuredClone(data.items)
  const current=items.find(r=>r.record.id===(o.id??o.record?.id))
  if(o.expectedRevision!==undefined)check(o.expectedRevision===data.revision,'CATALOG_STALE')
  if(o.action==='collect_many'){
    check(Array.isArray(o.records)&&o.records.length>=1&&o.records.length<=32&&o.expectedRevision===data.revision)
    for(const value of o.records){
      const record=validateRecord(value)
      if(items.some(x=>digest(x.record)===digest(record)))continue
      set(items,{record,reviewed:null,bindings:[]})
    }
  }else if(o.action==='collect'){
    check(Object.hasOwn(o,'id')!==Object.hasOwn(o,'record'))
    const record=validateRecord(o.record??builtins.get(o.id))
    if(current&&digest(current.record)===digest(record))return items
    set(items,{record,reviewed:null,bindings:[]})
  }else if(o.action==='adopt'){
    check(fields(o.bundle,['schema','entries','fingerprint'])&&o.bundle.schema===1&&
      Array.isArray(o.bundle.entries)&&o.bundle.entries.length>0&&o.bundle.entries.length<=64&&
      o.bundle.fingerprint===digest(o.bundle.entries),'CATALOG_IMPORT')
    for(const entry of o.bundle.entries){
      check(fields(entry,['record','bindings']))
      const row=verifiedRow({...entry,reviewed:digest(entry.record)})
      verify(row.record,o.verified)
      set(items,row)
    }
  }else if(o.action==='rollback'){
    check(!!data.previous,'CATALOG_NO_HISTORY')
    return data.previous
  }else{
    check(current,'CATALOG_NOT_FOUND')
    if(o.action==='review'){
      verify(current.record,o.verified)
      current.reviewed=digest(current.record)
    }else if(o.action==='replace'){
      const record=validateRecord(o.record)
      check(!builtins.has(record.id)&&o.previous===digest(current.record),'CATALOG_STALE')
      if(digest(record)===digest(current.record))return items
      items.splice(items.indexOf(current),1)
      set(items,{record,reviewed:null,bindings:[]})
    }else if(o.action==='attach'){
      check(current.reviewed,'CATALOG_REVIEW')
      const binding={pluginId:o.pluginId,required:o.required??false}
      validateBinding(binding)
      check(!binding.required||current.record.releases?.length,'CATALOG_MANUAL')
      const at=current.bindings.findIndex(b=>b.pluginId===binding.pluginId)
      if(at<0)current.bindings.push(binding)
      else current.bindings[at]=binding
    }else if(o.action==='detach'){
      check(typeof o.pluginId==='string')
      current.bindings=current.bindings.filter(b=>b.pluginId!==o.pluginId)
    }else if(o.action==='retire'){
      check(!current.bindings.length,'CATALOG_REFERENCED')
      items.splice(items.indexOf(current),1)
    }
  }
  return items
}
function differences(before,after){
  const byId=items=>new Map(items.map(x=>[x.record.id,x]))
  const a=byId(before),b=byId(after)
  return [...new Set([...a.keys(),...b.keys()])].flatMap(id=>{
    const prior=a.get(id)??null,next=b.get(id)??null
    if(digest(prior)===digest(next))return []
    return [{id,before:prior,after:next,downloads:next?.record.releases?.map(r=>artifactUrl(next.record,r))??[]}]
  })
}
function read(data,o){
  const query=(o.query??'').trim().toLowerCase()
  const filter=record=>!query||sourceKey(record.source)===sourceKey(query)||JSON.stringify(record).toLowerCase().includes(query)
  const references=tools.filter(r=>referenceOnly(r)&&filter(r))
  const hits=data.items.filter(x=>filter(x.record)||references.some(r=>sourceKey(r.source)===sourceKey(x.record.source)))
  const existing=new Set(hits.map(x=>sourceKey(x.record.source)))
  const offset=o.offset??0,limit=o.limit??12
  check(Number.isSafeInteger(offset)&&offset>=0&&Number.isSafeInteger(limit)&&limit>=1&&limit<=64)
  const items=hits.slice(offset,offset+limit)
  const result={projectId:o.projectId,revision:data.revision,canRollback:!!data.previous,items:items.map(x=>({
    ...x,fingerprint:digest(x.record),state:x.bindings.length?'associated':x.reviewed?'reviewed':'collected'
  })),total:hits.length,next:offset+limit<hits.length?offset+limit:null,builtins:tools.filter(r=>filter(r)&&(!referenceOnly(r)||!existing.has(sourceKey(r.source))))}
  if(o.exportIds){
    check(Array.isArray(o.exportIds)&&o.exportIds.length>0&&o.exportIds.length<=64&&
      new Set(o.exportIds).size===o.exportIds.length)
    const entries=o.exportIds.map(id=>{
      const row=data.items.find(x=>x.record.id===id)
      check(row?.reviewed,'CATALOG_REVIEW')
      return portable(row)
    })
    result.bundle={schema:1,entries,fingerprint:digest(entries)}
  }
  return result
}
export function catalog(op,o){
  check(op==='status'||typeof o?.action==='string'&&Object.hasOwn(changeFields,o.action))
  check(fields(o,[...who,...(op==='status'?['query','offset','limit','exportIds','handoff']:
    ['action',...(changeFields[o?.action]??[]),...(op==='apply'?approval:[])])])&&
    ['status','preview','apply'].includes(op)&&typeof o.projectId==='string')
  if(op==='status')check(o.query===undefined||typeof o.query==='string'&&o.query.length<=200)
  const root=folder(o.root)
  const scope=operation=>projectScope(root,o.projectId,'catalog',undefined,operation)
  const active=scope(op)
  const file=catalogFile(root,o.projectId)
  if(op==='status'&&Object.hasOwn(o,'handoff')){
    check(fields(o,[...who,'handoff']))
    const keeper=()=>projectScope(root,o.projectId,'keeper',undefined,'knowledge_preview')
    check(keeper().epoch===active.epoch,'CATALOG_STALE')
    const data=catalogData(file)
    const result=prepareHandoff(data,o)
    check(digest(data)===digest(catalogData(file))&&scope('status').epoch===active.epoch&&
      keeper().epoch===active.epoch,'CATALOG_STALE')
    return result
  }
  const structure=structurePolicy(root,o.projectId)
  if(op==='status'){
    const result=read(catalogData(file),o)
    const lookup=directionLookup(root,o.projectId)
    const directions=[...result.items.map(r=>r.record),...result.builtins].map(r=>({id:r.id,classification:lookup.classify(r)}))
    check(scope('status').epoch===active.epoch,'CATALOG_STALE')
    return {...result,structure,directions,projectDirections:lookup.status}
  }
  const apply=op==='apply'
  if(!apply&&o.action==='collect'&&o.record)o=collectInput(o)
  if(o.action==='extract'){
    check(scope('preview').epoch===active.epoch,'CATALOG_STALE')
    return extract(root,o,apply,structure,active.epoch)
  }
  const release=apply?lock(path.join(privateHome(),'state.lock')):null
  try{
    const actor=scope('preview')
    if(apply)check(scope('apply').epoch===active.epoch,'CATALOG_STALE')
    const data=catalogData(file)
    const items=mutate(data,o)
    const input=Object.fromEntries(Object.entries(o).filter(([k])=>!approval.includes(k)))
    const changes=differences(data.items,items)
    if(!changes.length){
      check(!apply,'CATALOG_STALE')
      return {status:'unchanged',projectId:o.projectId,revision:data.revision}
    }
    const lookup=directionLookup(root,o.projectId)
    const directions=changes.map(c=>({id:c.id,classification:lookup.classify((c.after||c.before).record)}))
    const token=ticket('CATALOG',[input,actor.epoch,structure.stamp,data,items,directions,lookup.status],o,apply)
    if(!apply)return {status:'preview',...(o.action==='collect'&&o.record?{input}:{}),projectId:o.projectId,action:o.action,changes,...token,structure,
      directions,projectDirections:lookup.status,
      localOnly:true,installs:false,reviewRequired:['review','adopt'].includes(o.action)}
    check(digest(data)===digest(catalogData(file))&&scope('apply').epoch===actor.epoch,'CATALOG_STALE')
    check(structurePolicy(root,o.projectId).stamp===structure.stamp,'CATALOG_STALE')
    const next={schema:1,revision:data.revision+1,items,previous:data.items}
    save(file,next)
    check(digest(catalogData(file))===digest(next),'CATALOG_STATE')
    return {status:'saved',projectId:o.projectId,revision:next.revision,changed:changes.map(x=>x.id),installs:false}
  }finally{release?.()}
}
