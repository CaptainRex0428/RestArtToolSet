// Authorize the installed release, then materialize only named, indexed text.
// Project overrides, role shims, local drafts and sibling templates never enter the copy.
import fs from 'node:fs'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import {createHash} from 'node:crypto'
import {text,fold} from './installed.mjs'
import {approvedItems,featureInventory} from './pack-state.mjs'
import {projectScope,readRegistry,projectEnabled,featurePackages,packSelection} from './project-policy.mjs'
import {dependencyIds,needsProject} from './portable.mjs'
import {checkContent} from './archive.mjs'

export const hash=value=>createHash('sha256').update(value).digest('hex')
export function check(ok,reason='EXPORT_INPUT'){if(!ok)throw Error(reason)}
export const stat=p=>fs.lstatSync(p,{throwIfNoEntry:false})
export const exact=p=>fold(fs.realpathSync.native(p))===fold(p)

export function context(input,op){
  const {root,projectId}=input
  check(typeof root==='string'&&path.isAbsolute(root)&&!/^[/\\]{2}/.test(root)&&
    fold(path.resolve(root))===fold(root)&&root!==path.parse(root).root&&
    typeof projectId==='string'&&/^[\w.-]{1,128}$/.test(projectId),'PROJECT_NOT_AUTHORIZED')
  let current=path.parse(root).root
  for(const part of root.slice(current.length).split(path.sep)){
    current=path.join(current,part)
    check(stat(current)?.isDirectory(),'PROJECT_NOT_AUTHORIZED')
  }
  check(exact(root),'PROJECT_NOT_AUTHORIZED')
  const dir=fold(root)
  const state=readRegistry()
  const scope=projectScope(dir,projectId,'export',undefined,op)
  const project=state.projects.find(p=>p.projectId===projectId&&p.linked&&p.roots.includes(dir))
  check(scope.managed&&project?.grants.includes('packs'),'PROJECT_NOT_AUTHORIZED')
  const {rows}=featureInventory()
  function allowed(row){
    if(!projectEnabled(row,dir,projectId,state))return false
    const pin=[...state.preferences.items,...project.items].filter(x=>x.startsWith('version:'+row.id+'@')).at(-1)?.split('@')[1]
    return !pin||pin==='market'||pin===row.version
  }
  const self=rows.find(row=>row.id==='turing-export')
  check(allowed(self)&&fold(self.file)===fold(fileURLToPath(new URL('./export.mjs',import.meta.url))),'EXPORT_UNAVAILABLE')
  const packs=[],omissions=[]
  for(const id of featurePackages){
    const row=rows.find(r=>r.id===id)
    const selected=packSelection(project,id,row?.features?.active).items
    if(!selected.length)continue
    if(!allowed(row)){omissions.push({pluginId:id,reason:'PACK_UNAVAILABLE'});continue}
    const items=approvedItems(project,id).filter(k=>row.features?.active.includes(k))
    if(items.length!==selected.length)omissions.push({pluginId:id,reason:'PENDING_OR_UNAPPROVED'})
    if(items.length)packs.push({row,items})
  }
  const identity=hash(JSON.stringify([dir,projectId,scope.epoch,state.revision,self.hash,
    packs.map(({row,items})=>[row.id,row.hash,items])]))
  return {root:dir,projectId,state,packs,omissions,identity}
}

function release(ok){check(ok,'EXPORT_INDEX_INVALID')}
export function catalog({packs,omissions}){
  const entries=new Map()
  function add(info,load){
    release(!entries.has(info.key)&&typeof info.description==='string'&&info.description.length<=600)
    try{checkContent(new Map([['description.txt',info.description]]))}
    catch{
      omissions.push({pluginId:info.pluginId,reason:'UNSAFE_DESCRIPTION'})
      return
    }
    entries.set(info.key,{info,load})
  }
  for(const {row,items} of packs){
    const pluginId=row.id,version=row.version,base=path.dirname(row.file)
    const index=JSON.parse(text(path.join(base,'skill-index.json'),1048576))
    release(index.schema===1&&index.pluginId===pluginId&&index.version===version)
    for(const skillId of items){
      const skill=index.skills.find(s=>s.skillId===skillId)
      release(skill?.entry==='SKILL.md'&&Array.isArray(skill.files)&&skill.files.length<=128&&
        skill.fingerprint===hash(JSON.stringify(skill.files))&&new Set(skill.files.map(f=>f.path)).size===skill.files.length)
      if(needsProject(pluginId,skillId)){
        omissions.push({pluginId,skillId,reason:'PROJECT_BOUND'})
        continue
      }
      const key=pluginId+'/'+skillId
      const members=skill.files.filter(f=>!f.template)
      const paths=new Set(members.map(f=>f.path)),linked=new Set(['SKILL.md'])
      for(const f of members){
        release(typeof f.path==='string'&&f.path.length<=320&&f.path.split('/').every(s=>/^[\p{L}\p{N}_][\p{L}\p{N}._-]*$/u.test(s)&&!s.endsWith('.'))&&
          !/^references\/agent-templates\//i.test(f.path)&&Array.isArray(f.links)&&/^[a-f0-9]{64}$/.test(f.sha256))
      }
      // Even an extra indexed member is ineligible unless reachable from the entry.
      for(const name of linked){
        release(paths.has(name))
        for(const link of members.find(f=>f.path===name).links)linked.add(link.path)
      }
      release(linked.size===members.length)
      function body(f){
        const value=text(path.join(base,'skills',skillId,f.path),1048576).replaceAll('\r\n','\n')
        release(!value.includes('\ufffd')&&Buffer.byteLength(value)===f.bytes&&hash(value)===f.sha256)
        return value
      }
      const info={key,kind:'skill',pluginId,skillId,version,description:skill.description,
        fingerprint:hash(JSON.stringify(members))}
      add(info,()=>({...info,files:members.map(f=>({path:f.path,body:body(f)}))}))
      for(const f of skill.files.filter(f=>f.template?.current===true)){
        const {name:agentId,version:revision,description}=f.template
        release(/^[a-z][a-z0-9-]{0,62}$/.test(agentId)&&!['default','worker','explorer'].includes(agentId)&&
          Number.isInteger(revision)&&revision>0&&revision<=999&&f.bytes<=32768&&
          f.path==='references/agent-templates/'+agentId+'/v'+revision+'.toml.txt'&&/^[a-f0-9]{64}$/.test(f.sha256)&&
          !skill.files.some(other=>other.template?.name===agentId&&other.template.version>revision))
        const agent={key:key+'/'+agentId,kind:'agent',pluginId,skillId,agentId,version:revision,
          pluginVersion:version,description,fingerprint:f.sha256}
        add(agent,()=>({...agent,body:body(f)}))
      }
    }
  }
  return entries
}

export function resolveSelection(entries,select){
  const skills=[],agents=[],included=[],visited=new Set(),dependencies=[]
  function missing(from){
    // Only name an authorized, visible dependent. Never echo the untrusted reference.
    const error=Error('EXPORT_DEPENDENCY_UNAVAILABLE')
    error.affected=from
    throw error
  }
  function visit(key,from){
    const record=entries.get(key)
    if(!record&&from)missing(from)
    check(record,'EXPORT_SELECTION_UNAVAILABLE')
    if(from)dependencies.push({from,to:key})
    if(visited.has(key))return
    visited.add(key)
    check(visited.size<=128,'EXPORT_LIMIT')
    const item=record.load()
    included.push(record.info)
    if(item.kind==='agent'){
      agents.push(item)
      visit(item.pluginId+'/'+item.skillId,key)
    }else skills.push(item)
    for(const ref of dependencyIds(item)){
      const matches=ref.includes('/')?[ref]:[...entries.values()].filter(e=>e.info.kind==='skill'&&e.info.skillId===ref).map(e=>e.info.key)
      if(matches.length!==1)missing(key)
      visit(matches[0],key)
    }
  }
  for(const key of select)visit(key)
  return {skills,agents,included,dependencies}
}
