import {reconcileAgents} from './agent-projection.mjs'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {randomUUID} from 'node:crypto'
import {child,executable} from './market.mjs'
import {featureInventory as inventory,approvedItems} from './pack-state.mjs'
import {fold,text} from './installed.mjs'
import {privateHome,installAccess,readRegistry,featurePackages,packSelection} from './project-policy.mjs'
import {folder,stat,lock,digest,fields,ticket,check,authorizedBindings} from './tool-store.mjs'
import {artifactUrl,builtins} from './tool-recipes.mjs'
import {fetchAsset,materialize,treeHash} from './portable.mjs'
import {crayonPin,stageCrayon} from './crayon-install.mjs'
import {crayon} from './crayon-source.mjs'
import {toolRoot,receipts,toolKey,relativeTool,owners,target,inspectTool,verifyTool,
  quarantine,restoreChanges,updateReceipts} from './installation-state.mjs'

const {join}=path
const keys=['projectId','root','pluginId','mode','action']
const proof=['confirm','previewId','expiresAt']
const checked=(ok,code='INSTALL_INPUT')=>check(ok,code)
function pack(input,grant,blockers,info=inventory(),includeTools=true){
  const id=input.pluginId
  const row=info.rows.find(x=>x.id===id)
  checked(info.market==='verified'&&row?.hash&&['ready','missing'].includes(row.status),'INSTALL_SOURCE')
  if(grant.version!=='market'&&grant.version!==row.version)blockers.push('已指定其他插件版本，请先核对项目版本偏好。')
  const home=process.env.CODEX_HOME||join(os.homedir(),'.codex')
  const file=join(home,'.tmp/marketplaces/restart-toolset/plugins',id,'pack.json')
  const doc=JSON.parse(text(file,65536))
  checked(doc.schema===1&&doc.id===id&&doc.version===row.version&&Array.isArray(doc.tools)&&
    doc.tools.length<=64&&new Set(doc.tools).size===doc.tools.length,'INSTALL_SOURCE')
  const exe=row.status==='missing'?executable():null
  if(row.status==='missing'){
    if(info.rows.some(x=>x.marked))blockers.push('设备已启用插件默认关闭策略。请先核对原生范围。')
    if(!exe)blockers.push('未找到 Codex CLI，无法安装新的功能包。')
    const pins=readRegistry().projects.filter(p=>p.linked).flatMap(p=>p.items)
      .filter(x=>x.startsWith('version:'+id+'@')).map(x=>x.split('@')[1])
    if(pins.some(v=>v!=='market'&&v!==row.version))blockers.push('这台设备上另一个项目指定了不同的插件版本。')
  }
  checked(row.features&&Array.isArray(doc.skills)&&digest([...doc.skills].sort())===digest([...row.features.active].sort()),'INSTALL_SOURCE')
  // Even a full request with catalog bindings must not install tools for an empty package.
  const project=readRegistry()?.projects.find(p=>p.linked&&p.projectId===input.projectId)
  const animation=id==='turing-three-d'&&project?.grants.includes('packs')&&
    approvedItems(project,id).includes('turing-animation-rigging')&&row.features.active.includes('turing-animation-rigging')
  if(animation&&includeTools){
    const selection=packSelection(project,id,row.features.active)
    if(selection.items.length===1&&selection.items[0]==='turing-animation-rigging')includeTools=false
  }
  if(!includeTools&&!animation||!row.features.active.length)return {row,deps:[],exe,home:fold(home)}
  const deps=new Map()
  for(const k of doc.tools){
    if(k===crayon.id?!animation:!includeTools)continue
    const record=builtins.get(k)
    checked(record,'INSTALL_SOURCE')
    deps.set(k,{record,required:k==='f3d'})
  }
  if(includeTools&&input.mode!=='light'){
    for(const extra of authorizedBindings(input.root,input.projectId,id)){
      if(extra.record.id===crayon.id&&!animation)continue
      const old=deps.get(extra.record.id)
      deps.set(extra.record.id,{record:extra.record,required:!!old?.required||extra.required})
    }
  }
  return {row,deps:[...deps.values()],exe,home:fold(home)}
}

function manual(base,rec){
  const paths={blender:['blender.exe','blender'],ffmpeg:['bin/ffmpeg.exe','bin/ffmpeg'],gimp:['bin/gimp-3.0.exe','bin/gimp']}
  if(base&&Object.hasOwn(paths,rec.id))try{
    const dir=folder(join(base,rec.id))
    for(const sub of ['',...fs.readdirSync(dir).filter(s=>/^\d+(?:\.\d+){1,3}$/.test(s)).slice(0,16)]){
      for(const name of paths[rec.id]){
        const file=join(dir,sub,name)
        if(stat(path.dirname(file))?.isDirectory()&&folder(path.dirname(file))&&stat(file)?.isFile()&&stat(file).nlink===1)return true
      }
    }
  }catch{}
  return false
}

function describe(record,required){
  const {id,name,author,source,license,features,purpose,version}=record
  return {id,name,version,author,source,license,features,purpose,required}
}
function planTools(env,deps){
  const {view,store,host}=env
  for(const {record,required} of deps){
    const row={...describe(record,required),projectLinked:env.links.includes(toolKey(record)),owners:owners(store,toolKey(record)),state:'unchecked',action:'skip',detail:''}
    view.tools.push(row)
    if(view.mode==='light'||view.mode==='standard'&&!required||record.id===crayon.id&&process.env.TURING_TOOL_LOOKUP_ONLY==='1'){
      row.detail='此模式不安装该工具。'
      continue
    }
    const pinned=record.id===crayon.id
    if(pinned)checked(digest(record)===digest(builtins.get(crayon.id)),'INSTALL_SOURCE')
    if(!pinned&&!record.releases){
      row.state=manual(env.base,record)?'detected':'manual'
      row.action='manual'
      row.detail=(row.state==='detected'?'检测到现有文件，版本尚未核实。':'')+(record.manual||'请按原作者说明核对版本、许可和安装方法。')
      continue
    }
    const pin=pinned?crayonPin:record.releases.find(r=>r.platform===host.platform)
    const issue=(state,detail)=>{
      Object.assign(row,{state,action:'skip',detail})
      const notices=required?view.blockers:view.warnings
      notices.push(record.name+' · '+detail)
    }
    if(!pin){issue('unsupported','没有适用的便携版本。请改选轻量模式或自行核对发行版。');continue}
    Object.assign(row,{sha256:pin.sha256,download:pinned?crayon.source+'/tree/'+crayon.commit:artifactUrl(record,pin),bytes:pin.bytes,
      entry:pin.entry,destination:'$'+'{TOOLS_ROOT}/'+relativeTool(record.id,record.version).join('/')})
    if(!env.base){issue('unbound','请先在目录设置中核对 TOOLS_ROOT 和 DEV_ROOT，或改选轻量模式。');continue}
    const key=toolKey(record)
    try{
      const observed=inspectTool(env.base,record,pin,store.tools[key])
      Object.assign(row,observed)
      if(pinned)Object.assign(row,{commit:crayon.commit,gitTree:crayon.tree,detail:observed.action==='download'?'仅获取已核对提交的普通文件。核对版本、文件数量和完整目录树，不运行上游脚本。':observed.detail})
      env.pending.push({record,pin,key,observed,required})
    }catch{issue('conflict','现有文件或版本与清单不一致。请核对工具目录，原文件将保留。')}
  }
}
function reversal(env){
  const {view,store,owner,links}=env
  const last=store.history[owner]
  if(view.action==='detach'){
    env.next=[]
    if(!links.length)view.blockers.push('本项目没有这组工具引用。')
  }else if(!last)view.blockers.push('没有可回退的工具变更。')
  else env.next=last.before
  const restore=env.next??[]
  for(const key of new Set([...links,...restore])){
    const record=store.tools[key]
    const remove=links.includes(key)&&!restore.includes(key)
    const incoming=!links.includes(key)&&restore.includes(key)
    if(!remove&&!incoming)continue
    const count=owners(store,key)
    const reserved=Object.entries(store.history).some(([who,h])=>who!==owner&&(h.before.includes(key)||h.added.includes(key)))
    const archive=view.action==='rollback'&&remove&&last.added.includes(key)&&count===1&&record.owned&&!reserved
    if(archive||incoming)try{
      checked(env.base,'INSTALL_ROOT')
      verifyTool(env.base,record)
      if(archive)env.archive.push(record)
    }catch{view.blockers.push('无法核实 '+record.id+' 的文件和归属，请核对工具目录。')}
    view.tools.push({id:record.id,name:record.id,version:record.version,owners:count,sha256:record.sha256,
      state:record.owned?'managed':'external',action:archive?'archive':incoming?'restore':'detach',
      detail:archive?'撤销本次新增的独占工具，移入工具目录下的隔离文件夹。':
        incoming?'恢复之前的工具引用。':'解除本项目引用，保留软件。'})
  }
  view.warnings.push('不会卸载 Codex 插件、移除其他项目的引用或删除自有工具。')
}

function build(o,host,apply=false){
  checked(fields(o,apply?[...keys,...proof]:keys))
  const input={projectId:o.projectId,root:o.root,pluginId:o.pluginId,mode:o.mode??'standard',action:o.action??'install'}
  const {projectId,root,pluginId,action,mode}=input
  checked(['light','standard','full'].includes(mode)&&['install','detach','rollback'].includes(action))
  const grant=installAccess(root,projectId,pluginId)
  const owner=digest([projectId,fold(root),pluginId])
  const store=receipts()
  const links=store.links[owner]??[]
  const view={status:'preview',projectId,pluginId,mode,action,version:null,pluginAction:'preserve',tools:[],blockers:[],warnings:[]}
  const env={store,owner,links,view,host,input,grant,pending:[],archive:[]}
  if(action==='rollback'||action==='install'&&mode!=='light'){
    try{env.base=toolRoot()}catch(e){if(e.message==='INSTALL_BUSY')throw e}
  }
  if(action==='install'){
    const p=pack(input,grant,view.blockers)
    env.pack=p
    view.version=p.row.version
    view.pluginAction=p.row.status==='missing'?'install':'reuse'
    if(view.pluginAction==='install')view.warnings.push('将调用 Codex 安装插件，可能在本机全局可见。请另行确认项目分配与权限。')
    view.features=p.row.features
    if(!view.features.active.length){
      view.mode='light'
      view.warnings.push('包内技能待蒸馏。所有模式都只处理插件，不下载工具。预选不会授予权限。')
    }
    planTools(env,p.deps)
    // A mode never silently removes a previous opt-in. Replace a selected
    // dependency's version only in this project's references.
    env.next=nextLinks(env)
    for(const key of links.filter(key=>!env.next.includes(key)))view.warnings.push('切换 '+store.tools[key].id+' 的项目引用，保留原版本。')
  }else reversal(env)
  view.canApply=view.blockers.length===0
  const original=Object.fromEntries(Object.entries(o).filter(([key])=>keys.includes(key)))
  const stamp=[original,grant,view,store,env.base,host.platform,env.pack?.row.hash,env.pack?.exe,env.pack?.home]
  Object.assign(view,ticket('INSTALL',stamp,o,apply))
  return env
}

function buildBundle(o,host,apply=false){
  const allowed=['projectId','root','mode','revision']
  checked(fields(o,apply?[...allowed,...proof]:allowed))
  const {projectId,root,mode,revision}=o
  checked(['light','standard','full'].includes(mode))
  const state=readRegistry()
  checked(state&&state.revision===revision,'INSTALL_STALE')
  const project=state.projects.find(p=>p.linked&&p.projectId===projectId)
  checked(project,'PROJECT_NOT_AUTHORIZED')
  installAccess(root,projectId,featurePackages[0])
  const store=receipts(),info=inventory()
  const view={projectId,root,mode,status:'preview',packages:[],tools:[],blockers:[],warnings:[]}
  const env={store,view,host,members:[],archive:[],pending:[],input:{projectId,root,mode,revision}}
  if(mode!=='light')try{env.base=toolRoot()}catch(e){if(e.message==='INSTALL_BUSY')throw e}
  const combined=new Map(),downloads=new Map()
  for(const pluginId of featurePackages){
    const row=info.rows.find(x=>x.id===pluginId)
    const active=row?.features?.active??[]
    const {items:assigned,excluded,mode:packageMode}=packSelection(project,pluginId,active)
    const selected=assigned.filter(id=>active.includes(id))
    const approved=project.grants.includes('packs')?approvedItems(project,pluginId).filter(id=>selected.includes(id)):[]
    const part={pluginId,version:row?.version??null,packageMode,status:'unassigned',assigned,approved,active,selected,excluded,
      mode,action:'install',pluginAction:'preserve',blockers:[],warnings:[],tools:[]}
    view.packages.push(part)
    if(!assigned.length)continue
    const grant=installAccess(root,projectId,pluginId)
    const owner=digest([projectId,fold(root),pluginId])
    const input={projectId,root,mode,pluginId}
    const member={grant,owner,input,view:part,store,host,base:env.base,links:store.links[owner]??[],pending:[]}
    const full=packageMode==='package'&&!excluded.length
    if(!row?.features||!['missing','ready'].includes(row.status)||info.market!=='verified'){
      part.blockers.push('请先核对插件开关、市场来源和版本。')
    }else if(!selected.length){
      part.status='pending'
      part.warnings.push('所选技能待蒸馏，跳过这个包和配套工具。')
    }else{
      part.status='ready'
      const p=pack(input,grant,part.blockers,info,full)
      member.pack=p
      env.members.push(member)
      part.pluginAction=row.status==='missing'?'install':'reuse'
      if(part.pluginAction==='install')part.warnings.push('Codex 安装的插件可能对本机其他项目可见。')
      if(!full)part.warnings.push(p.deps.length?'只处理所选技能和对应工具，跳过其余整包工具。':'仅处理承载所选技能的插件，跳过整包工具。')
      if(selected.length<assigned.length)part.warnings.push('待蒸馏的技能暂时无法调用。')
      if(approved.length<selected.length)part.warnings.push('安装不会授予技能调用权限。请在工程配置中核对授权。')
      planTools(member,p.deps)
      member.next=nextLinks(member)
      for(const key of member.links.filter(key=>!member.next.includes(key)))part.warnings.push('切换 '+store.tools[key].id+' 的项目引用，保留原版本。')
      for(const tool of part.tools){
        const key=toolKey(tool),old=combined.get(key)
        if(!old)combined.set(key,{...tool,pluginIds:[pluginId]})
        else{
          old.pluginIds.push(pluginId)
          if(tool.required&&!old.required)Object.assign(old,tool)
        }
      }
      for(const item of member.pending){
        const old=downloads.get(item.key)
        if(!old)downloads.set(item.key,{...item})
        else if(digest(old.record)!==digest(item.record))part.blockers.push('同一工具的来源或版本信息不一致，请核对工具目录。')
        else old.required||=item.required
      }
    }
    if(part.blockers.length)part.status='blocked'
    for(const key of ['blockers','warnings'])view[key].push(...part[key].map(s=>pluginId+' · '+s))
  }
  view.tools=[...combined.values()]
  env.pending=[...downloads.values()]
  if(!view.packages.some(p=>p.assigned.length))view.blockers.push('请先在工程配置中分配功能包或技能并保存。')
  view.canApply=env.members.length>0&&!view.blockers.length
  const sources=env.members.map(m=>[m.grant,m.pack.row.hash,m.pack.exe,m.pack.home,m.next])
  const stamp=[env.input,view,store,env.base,host.platform,sources]
  Object.assign(view,ticket('INSTALL',['bundle',stamp],o,apply))
  return env
}

function nextLinks({pending,links,store}){
  const chosen=new Set(pending.map(p=>p.record.id))
  return [...links.filter(key=>!chosen.has(store.tools[key].id)),...pending.map(p=>p.key)].sort()
}
async function prepare(env){
  const {projectId,root}=env.input
  const skipped=new Set()
  for(const item of env.pending){
    const {record,pin,observed}=item
    if(observed.action==='reuse')continue
    for(const m of env.members??[env]){
      checked(digest(installAccess(root,projectId,m.input.pluginId))===digest(m.grant),'INSTALL_STALE')
    }
    checked(toolRoot()===env.base,'INSTALL_STALE')
    let bytes
    try{
      if(record.id===crayon.id){
        const stage=join(env.base,'.restart-stage-'+randomUUID())
        checked(!stat(stage),'INSTALL_BUSY')
        item.stage=stage
        await stageCrayon(stage)
        item.tree=treeHash(stage,pin.entry)
        continue
      }
      bytes=await env.host.fetch(record,pin)
    }catch(error){
      if(record.id===crayon.id)throw error
      if(item.required)throw Error('INSTALL_DOWNLOAD')
      const detail='可选工具下载失败。保留已有引用。'
      skipped.add(item.key)
      Object.assign(env.view.tools.find(row=>toolKey(row)===item.key),{state:'unavailable',action:'skip',detail})
      env.view.warnings=env.view.warnings.filter(s=>!s.startsWith('切换 '+record.id+' '))
      env.view.warnings.push(record.name+' · '+detail)
      continue
    }
    checked(toolRoot()===env.base,'INSTALL_STALE')
    const path=join(env.base,'.restart-stage-'+randomUUID())
    checked(!stat(path),'INSTALL_BUSY')
    try{
      const tree=materialize(path,pin,bytes)
      if(observed.action==='compare')checked(observed.tree===tree,'INSTALL_CONFLICT')
      item.tree=tree
    }catch(e){throw Error(e.message==='INSTALL_CONFLICT'?e.message:'INSTALL_VERIFY')}
    finally{item.stage=path}
  }
  if(skipped.size){
    env.pending=env.pending.filter(item=>!skipped.has(item.key))
    for(const m of env.members??[env]){
      if(m!==env){
        for(const item of m.pending.filter(p=>skipped.has(p.key))){
          const row=m.view.tools.find(t=>toolKey(t)===item.key)
          const {detail}=env.view.tools.find(t=>toolKey(t)===item.key)
          Object.assign(row,{state:'unavailable',action:'skip',detail})
          m.view.warnings=m.view.warnings.filter(s=>!s.startsWith('切换 '+row.id+' '))
          m.view.warnings.push(row.name+' · '+detail)
        }
        m.pending=m.pending.filter(item=>!skipped.has(item.key))
      }
      m.next=nextLinks(m)
    }
    if(env.members)env.view.warnings=env.view.packages.flatMap(p=>p.warnings.map(w=>p.pluginId+' · '+w))
  }
}
function applyTools(env,changes){
  const {store,base}=env
  const after=structuredClone(store)
  const added=[]
  for(const {record,pin,key,observed,tree,stage} of env.pending){
    const create=observed.action==='download'
    const receipt=after.tools[key]??{id:record.id,version:record.version,owned:create,
      entry:pin.entry,tree:tree??observed.tree,sha256:pin.sha256,sourceHash:digest(record.source)}
    if(create){
      const file=target(base,record,true)
      checked(!stat(file),'INSTALL_STALE')
      fs.renameSync(stage,file)
      changes.push({source:file,rec:receipt})
      added.push(key)
    }
    verifyTool(base,receipt)
    after.tools[key]=receipt
  }
  for(const {view,owner,links,next} of env.members??[env]){
    if(view.action==='rollback')delete after.history[owner]
    else if(digest(links)!==digest(next))after.history[owner]={action:view.action,before:links,added:added.filter(k=>next.includes(k))}
    if(next.length)after.links[owner]=next
    else delete after.links[owner]
  }
  for(const rec of env.archive){
    quarantine(base,rec,changes)
    delete after.tools[toolKey(rec)]
  }
  if(digest(store)===digest(after))return store
  after.revision++
  updateReceipts(store,after)
  return after
}
async function installPlugin(env){
  const p=env.pack
  if(!p||env.view.pluginAction!=='install')return
  const id=p.row.id
  try{
    await env.host.add(p.exe,id)
    const current=inventory().rows.find(r=>r.id===id)
    checked(current?.status==='ready'&&current.hash===p.row.hash&&current.version===p.row.version,'INSTALL_PACKAGE')
  }catch{throw Error('INSTALL_PACKAGE')}
}
function cleanup(env){
  for(const item of env.pending){
    const dir=item.stage
    if(dir&&path.dirname(dir)===env.base&&/^\.restart-stage-[a-f0-9-]{36}$/.test(path.basename(dir))&&stat(dir)?.isDirectory()){
      folder(dir)
      fs.rmSync(dir,{recursive:true})
    }
  }
}

export function installer({platform=process.platform+'-'+process.arch,fetch=fetchAsset,
  add=(exe,id)=>child(exe,['plugin','add',id+'@restart-toolset'],undefined,90000)}={}){
  const host={platform,fetch,add}
  return {
    async preview(o){return build(o,host).view},
    async bundlePreview(o){return buildBundle(o,host).view},
    async bundleApply(o){return execute(o,buildBundle)},
    async apply(o){return execute(o,build)}
  }
  async function execute(o,make){
      const env=make(o,host,true)
      checked(env.view.canApply,'INSTALL_BLOCKED')
      const release=lock(join(privateHome(),'install.lock'))
      try{
        make(o,host,true)
        await prepare(env)
        const unlock=lock(join(privateHome(),'state.lock'))
        try{
          // Include any concurrent edits, revocations, rebindings or market refreshes.
          make(o,host,true)
          const changes=[]
          let after,installed=0
          try{
            after=applyTools(env,changes)
            for(const m of env.members??[env]){
              await installPlugin(m)
              if(m.view.pluginAction==='install')installed++
            }
          }catch(e){
            try{
              if(after&&after!==env.store)updateReceipts(after,env.store)
              restoreChanges(env.base,changes)
            }catch{throw Error('INSTALL_RECOVERY')}
            if(installed)throw Error('INSTALL_PARTIAL')
            throw e
          }
          if(installed)reconcileAgents()
          const {previewId,expiresAt,canApply,blockers,...summary}=env.view
          return {...summary,status:after===env.store&&!installed?'unchanged':'applied',
            assigned:false,revision:after.revision,quarantined:changes.filter(x=>x.retired).map(x=>path.basename(x.retired))}
        }finally{unlock()}
      }finally{
        try{cleanup(env)}finally{release()}
      }
  }
}
const consumer=installer()
export const bundlePreview=consumer.bundlePreview
export const bundleApply=consumer.bundleApply
export const installPreview=consumer.preview
export const installApply=consumer.apply
