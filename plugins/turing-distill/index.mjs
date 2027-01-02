import {base,manifest,check,hash,parse,digest,slug,safePath,local,vault,outputRead} from './scope.mjs'
import {readSolution,solutionDir} from './solution.mjs'
import {checkPack} from './adapt.mjs'

const kinds=['method','architecture','standard','experience','skill','agent','extraction','direction','solution']
const validEntry=p=>/(?:^|\/)(?:skills\/[a-z][a-z0-9-]*\/SKILL\.md|agents\/[a-z][a-z0-9-]*\.toml)$/.test(p)&&!p.startsWith(base)
const bounded=rows=>Array.isArray(rows)&&rows.length<=512
const ref=s=>s&&digest(s.sha256)&&safePath(s.path)
const valid=(ok)=>check(ok,'INVALID_INDEX')
const portableFields=['id','kind','source','master','fingerprint','entries','dependencies','overlay','overlaySha256','pluginId','skillId','version','packageFingerprint']
const exactFields=(row,names)=>valid(row&&Object.keys(row).every(k=>names.includes(k)))
export function portable(index){
  const capabilities=index.capabilities.map(row=>{
    const c=Object.fromEntries(portableFields.filter(k=>Object.hasOwn(row,k)).map(k=>[k,row[k]]))
    c.entries=row.entries.map(({path,trigger,sha256})=>({path,trigger,sha256}))
    return c
  })
  return {schema:1,projectId:index.projectId,capabilities}
}
// A logical locator, never a path to execute. Original records stay unchanged.
export function locator(row){
  const parent=row.type==='solution'?['solutions',row.domain,row.object,row.number]:
    [row.document?'document':row.type,row.id]
  return [...parent,'v'+row.version].join('/')
}
export function privateState(ctx,index){
  const {projectId,revision,records,groups}=index
  const details=index.capabilities.map(({id,history,provenance,designRef})=>({id,history,provenance,designRef}))
  return {schema:2,projectId,key:ctx.indexKey,revision,records:records.map(r=>({...r,locator:locator(r)})),details,groups}
}
export function loadIndex(ctx){
  const raw=ctx.read(manifest,true),personal=outputRead(ctx,vault,true)
  const doc=raw===null?{schema:1,projectId:ctx.projectId,capabilities:[]}:parse(raw)
  // Never adopt legacy indexes which mix records or unknown fields into Git.
  exactFields(doc,['schema','projectId','capabilities'])
  valid(doc.schema===1&&doc.projectId===ctx.projectId&&bounded(doc.capabilities))
  const state=personal===null?{schema:1,projectId:ctx.projectId,key:ctx.indexKey,records:[],revision:0,details:[]}:parse(personal)
  exactFields(state,['schema','key','projectId','records','details','revision','groups'])
  valid([1,2].includes(state.schema)&&state.projectId===ctx.projectId&&state.key===ctx.indexKey&&
    Number.isSafeInteger(state.revision)&&state.revision>=0&&bounded(state.records)&&bounded(state.details))
  const value={...doc,records:state.records,revision:state.revision,groups:state.groups??[]}
  valid(bounded(value.groups))
  for(const g of value.groups)valid(slug(g.id)&&ref(g)&&g.path===base+'groups/'+hash(g.id).slice(0,24)+'.md'&&
    bounded(g.members)&&g.members.every(ref)&&bounded(g.aliases)&&g.aliases.every(pair=>
      g.members.some(m=>m.path===pair.entry)&&g.members.some(m=>m.path===pair.original)))
  const ids=new Set(),files=new Set()
  for(const row of value.capabilities){
    exactFields(row,portableFields)
    const extra=state.details.find(d=>d.id===row.id)
    row.provenance=extra?.provenance??[]
    row.history=extra?.history??[]
    if(extra?.designRef)row.designRef=extra.designRef
    valid(slug(row.id)&&!ids.has(row.id)&&['skill','agent'].includes(row.kind)&&digest(row.fingerprint)&&
      bounded(row.entries)&&bounded(row.history)&&bounded(row.dependencies)&&row.dependencies.every(ref)&&
      bounded(row.provenance)&&row.provenance.every(ref))
    for(const d of row.dependencies)exactFields(d,['path','sha256'])
    ids.add(row.id)
    if(row.source==='project'){
      valid(row.entries.length>1&&row.master===base+'masters/'+row.id+'/'+(row.kind==='agent'?'instructions.md':'SKILL.md'))
      for(const [i,e] of row.entries.entries()){
        exactFields(e,['path','trigger','sha256'])
        const adapter=base+'masters/'+row.id+'/adapters/'+i+'/'+(row.kind==='skill'?'skills/'+e.trigger+'/SKILL.md':'agents/'+e.trigger+'.toml')
        valid(ref(e)&&(e.path===adapter||validEntry(e.path))&&slug(e.trigger)&&!files.has(e.path))
        files.add(e.path)
      }
    }else valid(row.source==='pack'&&slug(row.pluginId)&&slug(row.skillId)&&row.master==='skills/'+row.skillId+'/SKILL.md'&&
      /^\d+\.\d+\.\d+$/.test(row.version)&&!row.entries.length&&digest(row.packageFingerprint))
    if(row.overlay!==undefined)valid(row.overlay===base+'overlays/'+row.id+'.json'&&digest(row.overlaySha256))
    for(const h of row.history)valid(digest(h.fingerprint)&&(!h.overlaySha256||digest(h.overlaySha256)))
  }
  const priorSolutions=new Map()
  for(const row of value.records){
    valid(slug(row.id)&&!ids.has(row.id)&&kinds.includes(row.type)&&digest(row.sha256)&&!files.has(row.path)&&
      Number.isSafeInteger(row.version)&&row.version>0&&bounded(row.provenance)&&row.provenance.every(ref))
    if(row.workflow!==undefined){
      const w=row.workflow
      valid(w?.schema===1&&Object.keys(w).length===2&&(digest(w.sha256)||w.excluded===true))
    }
    if(row.visibility!==undefined)valid(['public','private'].includes(row.visibility))
    if(row.document!==undefined)valid(row.type==='method'&&row.document===true)
    if(state.schema===2)valid(row.locator===locator(row))
    else valid(row.type!=='solution'&&row.locator===undefined)
    if(row.type==='solution'){
      const old=priorSolutions.get(row.id)
      valid(row.provenance.length>0&&row.version===(old?.version??0)+1&&row.supersedes===old?.sha256&&
        (!old||old.domain===row.domain&&old.object===row.object&&old.number===row.number))
      valid(row.path===solutionDir(row)+'SOLUTION.md')
      priorSolutions.set(row.id,row)
      files.add(row.path)
      continue
    }
    const candidate=['skill','agent'].includes(row.type)
    valid(row.path===(candidate?local+'candidates/'+row.id+'/'+(row.version>1?'v'+row.version+'/':'')+(row.type==='skill'?'SKILL.md':'agent.toml'):
      local+'records/'+row.id+'/v'+row.version+'.md'))
    files.add(row.path)
  }
  return {raw,personal,value}
}

export function problems(ctx,index,updating=''){
  const issues=[]
  function verify(path,sha256,id){
    try{check(hash(outputRead(ctx,path))===sha256,'STALE_FILE')}
    catch{issues.push({id,reason:'STALE_FILE'})}
  }
  for(const row of index.capabilities){
    if(row.source==='project')verify(row.master,row.fingerprint,row.id)
    else if(row.id!==updating)try{checkPack(ctx,row)}catch{issues.push({id:row.id,reason:'PACK_UNAVAILABLE'})}
    for(const dep of [...row.entries,...row.dependencies])verify(dep.path,dep.sha256,row.id)
    if(row.overlay)verify(row.overlay,row.overlaySha256,row.id)
  }
  for(const row of index.records){
    verify(row.path,row.sha256,row.id)
    if(row.type==='solution'){
      try{readSolution(ctx,row)}catch{issues.push({id:row.id,reason:'STALE_FILE'})}
    }
  }
  return issues
}

// Manager receives short identifiers and typed links, never source paths,
// file contents, credentials, error text or executable configuration.
export function status(ctx,index){
  const nodes=new Map(),edges=[]
  function node(key,kind,label,extra={}){
    const id='distill:'+hash(JSON.stringify([ctx.projectId,key])).slice(0,24)
    if(!nodes.has(id))nodes.set(id,{id,kind,label,identifier:label,source:'Distill',detail:'项目提炼',...extra})
    return id
  }
  function link(from,to,label){edges.push({from,to,label})}
  function evidence(head,row,label){
    for(const ref of row.provenance)link(head,node(ref.path,'asset','来源 '+ref.sha256.slice(0,8)),label)
    if(row.designRef&&digest(row.designRef.contentId))link(head,node(row.designRef.contentId,'data','设计依据'),'提炼自')
  }
  for(const row of index.capabilities){
    const pack=row.source==='pack'?{pluginId:row.pluginId,skillId:row.skillId,version:row.version}:{}
    const head=node('cap:'+row.id,row.kind,row.id,{head:true,...pack})
    evidence(head,row,'提炼自')
    for(const e of row.entries)link(node('entry:'+e.path,row.kind,e.trigger),head,'引用母版')
    for(const dep of row.dependencies)link(head,node(dep.path,'asset','依赖 '+dep.sha256.slice(0,8)),'依赖')
    if(row.overlay)link(head,node('overlay:'+row.id,'data','项目规则'),'项目覆盖')
    for(const [i,h] of row.history.entries())link(head,node('h:'+row.id+':'+i,'data','历史 '+h.fingerprint.slice(0,8)),'历史版本')
  }
  const latest=new Map(index.records.map(r=>[r.id,r]))
  const previous=new Map()
  for(const row of index.records){
    const head=node(row.path,['skill','agent'].includes(row.type)?row.type:'data',row.id+' v'+row.version,
      latest.get(row.id)===row?{head:true}:{})
    if(row.workflow?.sha256){
      const flow=node('workflow:'+row.path,'data','工作流 '+row.id+' v'+row.version)
      link(flow,head,'整理自')
    }
    evidence(head,row,row.type==='experience'?'经验来源':'提炼自')
    const method=row.document?'knowledge-writer':['skill','agent','solution'].includes(row.type)?'capability-builder':['extraction','direction','solution'].includes(row.type)?'project-inspector':row.type+'-distiller'
    if(latest.get(row.id)===row&&index.groups.some(g=>g.id===row.id))link(head,node('group:'+row.id,'asset','分类入口'),'引用')
    link(head,node('method:'+method,'skill',method),'提炼方法')
    if(previous.has(row.id))link(head,previous.get(row.id),'替代')
    previous.set(row.id,head)
  }
  const issues=problems(ctx,index)
  for(const g of index.groups){
    try{check(hash(ctx.read(g.path))===g.sha256&&g.members.every(m=>hash(ctx.read(m.path))===m.sha256))}
    catch{issues.push({id:g.id,reason:'STALE_GROUP'})}
  }
  // Record evidence may evolve. Report stale sources for review, but keep
  // historical records readable and allow a new version with fresh evidence.
  const observed=new Map()
  for(const row of latest.values()){
    for(const ref of row.provenance){
      if(!observed.has(ref.path)){
        try{observed.set(ref.path,hash(ctx.read(ref.path)))}
        catch{observed.set(ref.path,null)}
      }
      if(observed.get(ref.path)!==ref.sha256){
        issues.push({id:row.id,reason:'STALE_EVIDENCE'})
        break
      }
    }
  }
  return {projectId:ctx.projectId,revision:index.revision,capabilities:index.capabilities.length,
    groups:index.groups.map(g=>({id:g.id,entries:g.entries,aliases:g.aliases.length})),
    records:index.records.length,issues,status:issues.length?'stale':'ready',nodes:[...nodes.values()],edges}
}
