import path from 'node:path'
import {base,check,clean,hash,json,keys,parse,slug} from './scope.mjs'
import {readRegistry,projectEnabled,packAccess} from './project-policy.mjs'
import {text} from './installed.mjs'
import {approvedItems,featureInventory as inventory} from './pack-state.mjs'
import {entry,references,sourceId} from './inspect.mjs'

function rules(doc){
  keys(doc,['schema','organization','project'])
  check(doc.schema===1,'INVALID_OVERLAY')
  const active=new Map()
  for(const layer of ['organization','project']){
    const seen=new Set()
    check(Array.isArray(doc[layer])&&doc[layer].length<=64,'INVALID_OVERLAY')
    for(const rule of doc[layer]){
      keys(rule,layer==='organization'?['id','text','overridable']:['id','text','replaces'])
      clean(rule.text)
      check(slug(rule.id)&&!seen.has(rule.id)&&(!Object.hasOwn(rule,'overridable')||typeof rule.overridable==='boolean'),'INVALID_OVERLAY')
      seen.add(rule.id)
      const prior=active.get(rule.id)
      if(prior)check(prior.overridable===true&&rule.replaces===hash(prior.text),'RULE_CONFLICT')
      else check(!Object.hasOwn(rule,'replaces'),'RULE_CONFLICT')
      active.set(rule.id,rule)
    }
  }
  return doc
}
function ready(ctx,pack){
  keys(pack,['pluginId','skillId'])
  const {pluginId,skillId}=pack
  check(slug(pluginId)&&slug(skillId),'PACK_INVALID')
  const access=packAccess(ctx.root,ctx.projectId,pluginId)
  check(access.items.includes(skillId)&&!access.excluded.includes(skillId),'PACK_NOT_ASSIGNED')
  const installed=inventory().rows.find(r=>r.id===pluginId)
  check(projectEnabled(installed,ctx.root,ctx.projectId),'PACK_NOT_INSTALLED')
  const project=readRegistry().projects.find(p=>p.projectId===ctx.projectId)
  check(installed.features.active.includes(skillId)&&approvedItems(project,pluginId).includes(skillId),'PACK_NOT_ASSIGNED')
  check(access.version==='market'||access.version===installed.version,'PACK_VERSION_MISMATCH')
  const master='skills/'+skillId+'/SKILL.md'
  const dir=path.dirname(installed.file)
  const metadata=JSON.parse(text(path.join(dir,'pack.json'),65536))
  check(metadata.schema===1&&metadata.id===pluginId&&metadata.version===installed.version&&
    Array.isArray(metadata.skills)&&metadata.skills.includes(skillId),'PACK_INVALID')
  return {pluginId,skillId,version:installed.version,master,packageFingerprint:installed.hash,
    fingerprint:hash(text(path.join(dir,master),1048576))}
}
function wrapper(row,source){
  const link=file=>path.posix.relative(path.posix.dirname(source.path),file)
  const body='Read [the shared instructions]('+link(row.master)+') before the task. Follow the reviewed method there. Resolve scripts and configuration from this original entry.'+
    (row.overlay?' Apply [the project rules]('+link(row.overlay)+') in organization then project order. Only matching overridable rules may be replaced.':'')
  // Only the generated adapter changes its declaration. Keep the original
  // wrapper, including its comments and metadata, in the source evidence.
  let prefix=source.prefix
  if(source.originalTrigger){
    const name=source.kind==='skill'?/^(name[ \t]*:[ \t]*["']?)[a-z0-9_-]+/im:
      /^(\uFEFF?[ \t]*name[ \t]*=[ \t]*["'])[a-z0-9_-]+/im
    prefix=prefix.replace(name,(_,start)=>start+source.trigger)
  }
  return prefix+'\n'+body+'\n'+source.suffix
}
function activeEntry(source){
  check(source.trigger&&source.description&&source.body.trim()&&source.classification==='candidate','UNSAFE_ENTRY')
  const file=source.path
  if(source.kind==='skill')check(/(?:^|\/)skills\/[^/]+\/SKILL\.md$/.test(file)&&sourceId(path.posix.basename(path.posix.dirname(file)))===source.trigger,'INVALID_TRIGGER')
  else check(source.kind==='agent'&&/(?:^|\/)agents\/[a-zA-Z][a-zA-Z0-9_-]*\.toml$/.test(file)&&
    !/developer_instructions\s*=/.test(source.suffix)&&!source.body.includes('\\'),'INVALID_TRIGGER')
  check(!file.startsWith(base),'INVALID_TRIGGER')
}
function reviewedMaster(row,body,origin){
  clean(body,24000,true)
  const parsed=references(origin,body,row.kind)
  check(!parsed.flags.size&&parsed.out.every(ref=>row.dependencies.some(d=>d.path===ref.path)),'UNSAFE_REFERENCE')
  // A static Markdown link must be valid from the shared file. Never rewrite
  // script semantics or assume that a same-named file means the same thing.
  const rewritten=body.trim().replace(/(\]\()([^)\r\n]+)(\))/g,(whole,start,file,end)=>{
    if(file.startsWith('#'))return whole
    const [relative,anchor]=file.split('#')
    const target=path.posix.join(path.posix.dirname(origin),relative)
    check(row.dependencies.some(d=>d.path===target),'UNSAFE_REFERENCE')
    return start+path.posix.relative(path.posix.dirname(row.master),target)+(anchor?'#'+anchor:'')+end
  })
  return (row.kind==='skill'?'---\nname: '+row.id+'\ndescription: Shared method for reviewed project entries.\n---\n\n':'')+rewritten+'\n'
}
const stamp=n=>({path:n.path,sha256:n.sha256})
export function adapt(ctx,input,index,scan,put){
  const {action,id,pack,overlay,body}=input
  const previous=index.capabilities.find(row=>row.id===id)
  const updating=action==='update'
  check(updating?previous:!previous,'CAPABILITY_CONFLICT')
  check(!index.records.some(r=>r.id===id),'NAME_CONFLICT')
  const row=previous?structuredClone(previous):{id,kind:'skill',entries:[],provenance:[],dependencies:[],history:[]}
  if(pack||row.source==='pack'){
    check(!body&&!input.paths&&(!previous||(previous.source==='pack'&&!pack)),'PACK_INVALID')
    const baseline=ready(ctx,pack??{pluginId:row.pluginId,skillId:row.skillId})
    check(!index.capabilities.some(other=>other.id!==id&&other.pluginId===baseline.pluginId&&other.skillId===baseline.skillId),'PACK_CONFLICT')
    Object.assign(row,{source:'pack',...baseline})
  }else if(!previous){
    const sources=scan.selected
    check(sources.length>=2&&sources.length<=16&&sources.length===input.paths.length&&
      input.paths.every(file=>sources.some(n=>n.path===file)),'SELECT_EXACT_ENTRIES')
    check(!scan.report.issues.length,'UNRESOLVED_DEPENDENCY')
    for(const source of sources)activeEntry(source)
    const first=sources[0]
    check(sources.every(n=>n.signature===first.signature&&n.kind===first.kind&&
      (n.trigger!==first.trigger||n.description===first.description)),'NOT_IDENTICAL')
    check(!sources.some(n=>n.closure.some(d=>sources.includes(d)||['plugin','mcp','hook','skill','agent'].includes(d.kind))),'UNSAFE_DEPENDENCY')
    check(!index.capabilities.some(c=>c.entries.some(e=>input.paths.includes(e.path))),'ALREADY_ADAPTED')
    const dependencies=new Map(sources.flatMap(n=>[n,...n.closure].map(d=>[d.path,stamp(d)])))
    Object.assign(row,{kind:first.kind,source:'project',master:base+'masters/'+id+'/'+(first.kind==='skill'?'SKILL.md':'instructions.md'),
      provenance:sources.map(stamp),dependencies:[...dependencies.values()]})
    const content=reviewedMaster(row,first.body,first.path)
    row.fingerprint=hash(content)
    put(row.master,content)
  }else{
    check(!input.paths&&previous.source==='project'&&(body||overlay),'INVALID_UPDATE')
    if(body){
      const content=reviewedMaster(row,body,row.provenance[0]?.path??row.dependencies[0]?.path??row.entries[0].path)
      row.fingerprint=hash(content)
      put(row.master,content,previous.fingerprint)
    }
  }
  if(overlay){
    row.overlay=base+'overlays/'+id+'.json'
    const raw=json(rules(overlay))
    if(previous?.overlay){
      const prior=rules(parse(ctx.read(previous.overlay)))
      // A project edit may replace an explicitly open rule. It may not
      // silently remove or rewrite the approved organization layer.
      const layer=doc=>json(doc.organization.map(({id,text,overridable})=>[id,text,!!overridable]))
      check(layer(prior)===layer(overlay),'ORGANIZATION_CHANGED')
    }
    row.overlaySha256=hash(raw)
    put(row.overlay,raw,previous?.overlaySha256)
  }
  if(row.source==='project'&&(!previous||!!previous.overlay!==!!row.overlay)){
    const sources=previous?previous.entries.map(e=>({path:e.path,...entry(e.path,ctx.read(e.path)),sha256:e.sha256})):scan.selected
    row.entries=sources.map((source,i)=>{
      // Originals may be cited by Keeper or by a different project. An
      // adapted entry must never replace the source, even for manual adapt.
      const folder=base+'masters/'+id+'/adapters/'+i+'/'
      const target=folder+(source.kind==='skill'?'skills/'+source.trigger+'/SKILL.md':'agents/'+source.trigger+'.toml')
      check(!previous||source.path===target,'LEGACY_ENTRY_PROTECTED')
      const raw=wrapper(row,{...source,path:target})
      const parsed=entry(target,raw)
      check(parsed.trigger===source.trigger&&!parsed.originalTrigger&&parsed.description===source.description,'TRIGGER_CHANGED')
      put(target,raw,previous?source.sha256:null)
      return {path:target,trigger:source.trigger,sha256:hash(raw)}
    })
  }
  if(input.designRef)row.designRef=input.designRef
  if(previous&&JSON.stringify(previous)===JSON.stringify(row))return false
  if(previous)row.history.push({fingerprint:previous.fingerprint,overlaySha256:previous.overlaySha256??null,
    ...(previous.packageFingerprint?{packageFingerprint:previous.packageFingerprint}:{})})
  if(previous)index.capabilities[index.capabilities.indexOf(previous)]=row
  else index.capabilities.push(row)
  return true
}

export function checkPack(ctx,row){
  const current=ready(ctx,{pluginId:row.pluginId,skillId:row.skillId})
  check(current.fingerprint===row.fingerprint&&current.version===row.version&&
    current.packageFingerprint===row.packageFingerprint,'PACK_VERSION_MISMATCH')
}
