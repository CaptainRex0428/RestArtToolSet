import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import {fileURLToPath} from 'node:url'
import {spawnSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {fold,text,inventory as inspectPackages} from './installed.mjs'
import {featureInventory as inventory} from './pack-state.mjs'
import {featurePackages,readRegistry,projectScope,assigned,uniqueReadOwner} from './project-policy.mjs'

const win=process.platform==='win32'
const self=fold(fileURLToPath(new URL('./mcp.mjs',import.meta.url)))
const codexHome=()=>process.env.CODEX_HOME||path.join(os.homedir(),'.codex')
const marketplace='restart-toolset'
const origins=/^(?:(?:https:\/\/github\.com\/|git@github\.com:)?CaptainRex0428\/RestArtToolSet)(?:\.git)?$/i
const local=p=>typeof p==='string' && path.isAbsolute(p) && !/^[\\/]{2}|[\x00-\x1f]/.test(p) &&
  (!win || /^[a-z]:[\\/]/i.test(p) && !/[:"<>|?*]/.test(p.slice(2)))
const under=(base,p)=>{
  const rel=path.relative(base,p)
  return !path.isAbsolute(rel) && rel!=='..' && !rel.startsWith('..'+path.sep)
}
export function check(ok,code='INVALID_INPUT'){if(!ok)throw Error(code)}

// Resolve an explicit executable. Never let Windows search the current
// workspace, run a shell shim or accept a tool path in request data.
function codex(blocked){
  const dirs=(process.env.PATH||'').split(path.delimiter)
  if(win&&process.env.LOCALAPPDATA)dirs.unshift(path.join(process.env.LOCALAPPDATA,'Programs/OpenAI/Codex/bin'))
  for(const dir of dirs){
    if(!local(dir))continue
    try{
      const file=path.join(dir,win?'codex.exe':'codex')
      if(blocked.some(b=>under(b,file)))continue
      const actual=fs.realpathSync.native(file)
      if(!local(actual)||blocked.some(b=>under(b,actual))||!fs.statSync(actual).isFile())continue
      return actual
    }catch{}
  }
  throw Error('CODEX_CLI_REQUIRED')
}

const errors=new Set([
  'WORKFLOW_INDEX_INVALID','WORKFLOW_UNAVAILABLE','WORKFLOW_STALE','WORKFLOW_REFERENCE_ONLY','STALE_RECORD','STALE_EVIDENCE',
  'GIT_SITE_CONTENT','GIT_HUB_MISSING','GIT_SITE_READ_ONLY','STALE_AGENT','PRIVATE_SOURCE','PUBLICATION_CONFLICT','PUBLICATION_UNCERTAIN','HUB_NOT_CONFIGURED','HUB_CONFLICT','KNOWLEDGE_NOT_AUTHORIZED','INDEX_EMPTY','SOLUTION_INDEX_INVALID','SOLUTION_INDEX_MISSING',
  'INSTALL_BLOCKED','INSTALL_BUSY','INSTALL_ROOT','INSTALL_INPUT','INSTALL_SOURCE','CATALOG_INPUT','CATALOG_NOT_FOUND','CATALOG_REVIEW','CATALOG_DUPLICATE','CATALOG_MANUAL',
  'INVALID_INPUT','SOURCE','CODEX_CLI_REQUIRED','CODEX_STATE_UNKNOWN','PROJECT_NOT_AUTHORIZED','PACK_UNAVAILABLE','PACK_CONFLICT','PACK_STALE','PACK_INVALID','PACK_VERSION_MISMATCH','STALE_DESIGN',
  'MCP_DISABLED','MCP_NOT_INSTALLED','STALE_AUTHORIZATION','PACKAGE_NOT_ASSIGNED','TIMEOUT',
  'ASSET_DUPLICATE_ID','ASSET_DUPLICATE_LOCATION','ASSET_DUPLICATE_SOURCE','ASSET_INVALID_PATH','ASSET_UNSAFE','ASSET_ALREADY_ATTACHED','ASSET_UNAVAILABLE','ASSET_INVALID_INPUT',
  'PRIVATE_STALE_PREVIEW','PRIVATE_INVALID_INPUT','PROJECT_ID_REQUIRED','BIND_REQUIRED','PAUSED',
  'MISSING','DISABLED','UNVERIFIED','VERSION_MISMATCH','ALL_ROOTS_REQUIRED','GRANT_REQUIRED'
])
export const reason=err=>errors.has(err?.message)?err.message:'UNAVAILABLE'

function invoke(file,args,cwd,payload,deadline,cli=false,publication=false,routingPreview=false){
  const timeout=Math.min(publication?180000:payload?.action==='preview'&&args[1]==='knowledge_publish'?30000:6000,deadline-Date.now())
  check(timeout>0,'TIMEOUT')
  const env={}
  for(const name of ['HOME','USERPROFILE','LOCALAPPDATA','APPDATA','PATH','SYSTEMROOT','SystemDrive',
    'TEMP','TMP','TMPDIR','CODEX_HOME','TURING_SYNC_HOME','TURING_KEEPER_HOME','TURING_DISTILL_HOME','TURING_TEMP_ROOT','TURING_CATALOG_HOME','DEV_ROOT','TOOLS_ROOT']){
    if(process.env[name])env[name]=process.env[name]
  }
  if(routingPreview)env.TURING_TOOL_LOOKUP_ONLY='1'
  if(publication){
    Object.assign(env,{GIT_ALLOW_PROTOCOL:'ssh:https',GIT_TERMINAL_PROMPT:'0'})
    if(args[1]==='plugin_publish'&&process.env.SSH_AUTH_SOCK)env.SSH_AUTH_SOCK=process.env.SSH_AUTH_SOCK
    for(const key of ['ProgramFiles','WINDIR','COMSPEC'])if(process.env[key])env[key]=process.env[key]
  }
  else Object.assign(env,{GIT_ALLOW_PROTOCOL:'file',GIT_TERMINAL_PROMPT:'0',
    HTTP_PROXY:'http://127.0.0.1:1',HTTPS_PROXY:'http://127.0.0.1:1'})
  const result=spawnSync(file,args,{cwd,timeout,env,maxBuffer:2_000_000,encoding:'utf8',
    input:payload===undefined?'':JSON.stringify(payload),windowsHide:true,shell:false})
  check(result.error?.code!=='ETIMEDOUT','TIMEOUT')
  if(result.error||result.status!==0){
    if(cli)throw Error('CODEX_STATE_UNKNOWN')
    let error
    try{error=JSON.parse(result.stderr).error}catch{}
    if(error==='Need a matching, active Keeper binding')error='BIND_REQUIRED'
    if(error==='Keeper is paused for this project.')error='PAUSED'
    if(error==='Bind the exact project directory first.')error='BIND_REQUIRED'
    throw Error(errors.has(error)?error:'UNAVAILABLE')
  }
  try{return JSON.parse(result.stdout)}catch{throw Error(cli?'CODEX_STATE_UNKNOWN':'UNAVAILABLE')}
}

function nativeList(root,state,deadline){
  const exe=codex([...state.protectedRoots,process.cwd()])
  const list=invoke(exe,['plugin','list','--marketplace',marketplace,'--json'],root,undefined,deadline,true)
  check(Array.isArray(list?.installed),'CODEX_STATE_UNKNOWN')
  return list.installed
}

function installed(rows,plugin,project,settings,native){
  const id='turing-'+plugin
  const row=rows.find(x=>x.id===id)
  check(row&&row.status!=='missing','MISSING')
  check(['ready','disabled'].includes(row.status)&&row.file,'UNVERIFIED')
  const versions=[...settings.preferences.items,...project.items].filter(x=>x.startsWith('version:'+id+'@'))
  const pin=versions.at(-1)?.split('@')[1]
  check(!pin||pin==='market'||pin===row.version,'VERSION_MISMATCH')
  const matches=native.filter(x=>x.pluginId===id+'@'+marketplace)
  const x=matches[0]
  const source=path.join(codexHome(),'.tmp/marketplaces',marketplace,'plugins',id)
  check(matches.length===1&&x.installed===true&&x.name===id&&x.marketplaceName===marketplace&&
    x.version===row.version&&x.source?.source==='local'&&local(x.source.path)&&
    fold(path.resolve(x.source.path))===fold(path.resolve(source))&&x.marketplaceSource?.sourceType==='git'&&
    origins.test(x.marketplaceSource.source),'CODEX_STATE_UNKNOWN')
  check(x.enabled===true,'DISABLED')
  return row
}

function directory(root){
  check(local(root)&&fold(path.resolve(root))===fold(root)&&path.parse(root).root!==root,'PROJECT_NOT_AUTHORIZED')
  let current=path.parse(root).root
  for(const part of root.slice(current.length).split(path.sep)){
    current=path.join(current,part)
    check(fs.lstatSync(current).isDirectory(),'PROJECT_NOT_AUTHORIZED')
  }
  check(fold(fs.realpathSync.native(root))===fold(root),'PROJECT_NOT_AUTHORIZED')
}

function projectFor(root,projectId,action){
  const scope=projectScope(root,projectId,'mcp',undefined,action)
  check(scope.managed&&scope.projectId===projectId,'PROJECT_NOT_AUTHORIZED')
  const state=readRegistry()
  const project=state?.projects.find(p=>p.projectId===projectId&&p.linked&&p.roots.includes(root))
  check(project?.grants.includes('mcp')&&assigned(project,'mcp',action),'PROJECT_NOT_AUTHORIZED')
  return {state,project,scope}
}

// The host supplies the working directory, never a project ID or a path
// from message text. Ambiguous, nested or retired roots require manual scope.
export function mappedProject(cwd,operation){
  directory(cwd)
  const dir=fold(cwd),state=readRegistry()
  const matches=state?.projects.flatMap(p=>p.roots.filter(r=>under(r,dir)).map(root=>({p,root})))??[]
  check(matches.length===1&&matches[0].p.linked,'PROJECT_ID_REQUIRED')
  const {root,p:{projectId}}=matches[0]
  check(uniqueReadOwner(state,root)===matches[0].p&&
    (operation==='search'||operation==='agent_resolve'||!state.ambiguousRoots.includes(root)),'PROJECT_ID_REQUIRED')
  // Only inherit across ordinary folders, never across a child checkout
  // or a second native scope, even if it has not been linked yet.
  for(let current=dir;current!==root;current=path.dirname(current)){
    check(current!==path.dirname(current)&&!['.git','.codex','.agents','.restart'].includes(path.basename(current))&&
      ['.git','.codex','.restart'].every(name=>!fs.lstatSync(path.join(current,name),{throwIfNoEntry:false})),
      'PROJECT_ID_REQUIRED')
  }
  return {root,projectId}
}
export function automaticProject(cwd){
  const scope=mappedProject(cwd,'search')
  projectFor(scope.root,scope.projectId,'search')
  return scope
}

export function overview(){
  const {market,rows}=inventory()
  return {market,packages:rows.map(({id,version,status,features})=>({
    ...(features?{features}:{}),
    id,version:version??null,userStatus:market==='absent'?'missing':status,
    next:features?.status==='pending'?(status==='missing'?'可先安装并选择方向，技能待蒸馏。':'已安装，可先选择方向，技能待蒸馏。'):market==='absent'?'请添加 CaptainRex0428/RestArtToolSet 市场，选择 main 分支。':
      status==='missing'?'请在 RestArtToolSet 市场安装这个插件。':
      status==='unverified'?'请核对市场来源、版本和缓存。':
      '请在 Manager 中核对所选项目。'
  })),scope:'Installation only. A project needs separate access checks.',writes:false}
}

// Every request starts with a fresh snapshot. Separate the local configuration
// inventory from the effective project state resolved by the Codex host.
const routes={
  knowledge_publish:{plugin:'sync',command:'knowledge_publish',task:'knowledge_publish',knowledge:true,publication:true},
  plugin_publish:{plugin:'sync',command:'plugin_publish',task:'plugin_publish',extra:'contribution',publication:true},
  solutions:{plugin:'sync',command:'skill_find',task:'search',requiresTask:'skill_find',extra:'packs'},
  skills:{plugin:'sync',command:'skill_find',task:'search',requiresTask:'skill_find'},
  assets:{plugin:'sync',command:'asset_status',task:'search',extra:'assets',requiresTask:'asset_check',projectWide:true},
  hub:{plugin:'sync',command:'git_query',task:'search',knowledge:true},
  delivery:{plugin:'sync',command:'git_status',task:'search',knowledge:true},
  exchange:{plugin:'sync',command:'exchange_query',task:'search',knowledge:true},
  experience:{plugin:'distill',command:'search',task:'search'},
  tools_install_preview:{plugin:'manager',command:'install_preview',task:'search',extra:'install',requiresTask:'install_preview'},
  tools:{plugin:'catalog',command:'status',task:'search'},
  distill_preview:{plugin:'distill',command:'preview',task:'distill_preview'},
  catalog_preview:{plugin:'catalog',command:'preview',task:'catalog_preview'},
  install_preview:{plugin:'manager',command:'install_preview',task:'install_preview',extra:'install'},
  registry_sources:{plugin:'sync',command:'registry_sources',task:'search',requiresTask:'skill_find',permission:'skill_find'},
  motion_pack:{plugin:'sync',command:'pack_resolve',task:'search',requiresTask:'skill_find',permission:'pack_resolve',extra:'packs'},
  workflows:{plugin:'sync',command:'routing_candidates',task:'search',requiresTask:'skill_find',permission:'skill_find',extra:'packs'},
  routing_candidates:{plugin:'sync',command:'routing_candidates',task:'search',requiresTask:'skill_find',permission:'skill_find'},
  agent_resolve:{plugin:'sync',command:'agent_resolve',task:'skill_find',permission:'skill_find',extra:'packs'},
  skill_find:{plugin:'sync',command:'skill_find',task:'skill_find'},
  pack_resolve:{plugin:'sync',command:'pack_resolve',task:'pack_resolve',extra:'packs'},
  keeper_status:{plugin:'keeper',command:'status',task:'search'},
  notes:{plugin:'keeper',command:'query',task:'search'},
  knowledge:{plugin:'keeper',command:'knowledge_query',task:'search'},
  knowledge_reference:{plugin:'distill',command:'search',task:'knowledge_preview'},
  contribution_reference:{plugin:'distill',command:'search',task:'contribution_preview'},
  design_reference:{plugin:'keeper',command:'design_context',task:'distill_preview',requiresSearch:true},
  design:{plugin:'keeper',command:'design_context',task:'search'},
  index:{plugin:'sync',command:'status',task:'search'},
  knowledge_preview:{plugin:'keeper',command:'knowledge_preview',task:'knowledge_preview'},
  contribution_preview:{plugin:'sync',command:'contribution_preview',task:'contribution_preview',extra:'contribution',projectWide:true},
  asset_check:{plugin:'sync',command:'asset_status',task:'asset_check',extra:'assets',projectWide:true},
  duplicate:{plugin:'sync',command:'asset_preview',task:'asset_check',extra:'assets',projectWide:true},
  asset_preview:{plugin:'sync',command:'asset_preview',task:'asset_preview',extra:'assets',projectWide:true}
}

// Verify configuration again before and after every read. Keep only a
// digest for this request. Include the host's per-project override.
function configDigest(root){
  const home=codexHome()
  const config=path.join(home,'config.toml')
  const source=path.join(home,'.tmp/marketplaces',marketplace,'.agents/plugins/marketplace.json')
  const local=path.join(root,'.codex/config.toml')
  const values=[text(config),text(source),fs.lstatSync(local,{throwIfNoEntry:false})?text(local,1048576):null]
  return createHash('sha256').update(JSON.stringify(values)).digest('hex')
}

// Snapshots at both ends always include every package. Between them, read
// fresh source and cache bytes for the executable and its data providers.
// Skill search can consult any assigned package, so recheck all of them.
function revalidate(key,route,row,first){
  const ids=[row.id]
  if(route.knowledge)ids.push('turing-keeper')
  if(key==='tools')ids.push('turing-distill')
  const scoped=route.task==='search'&&!['skills','solutions','routing_candidates','motion_pack','registry_sources'].includes(key)
  const fresh=scoped?inspectPackages(ids):inventory()
  const before=scoped?first.rows.filter(r=>ids.includes(r.id)):first.rows
  check(fresh.market==='verified'&&fresh.rows.length===before.length,'STALE_AUTHORIZATION')
  for(const expected of before){
    const next=fresh.rows.find(x=>x.id===expected.id)
    check(next&&next.hash===expected.hash&&next.version===expected.version&&
      next.status===expected.status&&next.file===expected.file,'STALE_AUTHORIZATION')
  }
}

export function session(action,{root,projectId},budget=15000){
  const deadline=Date.now()+budget
  check(local(root)&&typeof projectId==='string'&&/^[a-z0-9][a-z0-9._-]{0,79}$/i.test(projectId))
  const canonical=fold(path.resolve(root))
  const {state,project,scope}=projectFor(canonical,projectId,action)
  check(project.roots.length>=1&&project.roots.length<=32,'PROJECT_NOT_AUTHORIZED')
  let originalConfig
  function guard(){
    if(originalConfig){
      let digest
      try{digest=configDigest(canonical)}catch{throw Error('STALE_AUTHORIZATION')}
      check(digest===originalConfig,'STALE_AUTHORIZATION')
    }
    const fresh=projectFor(canonical,projectId,action)
    check(fresh.scope.epoch===scope.epoch&&fresh.state.revision===state.revision,'STALE_AUTHORIZATION')
  }
  function snapshot(dir){
    directory(dir)
    guard()
    const {rows}=inventory()
    const native=nativeList(dir,state,deadline)
    let own
    try{own=installed(rows,'mcp',project,state,native)}
    catch(err){throw Error(reason(err)==='DISABLED'?'MCP_DISABLED':'MCP_NOT_INSTALLED')}
    check(fold(own.file)===self,'MCP_NOT_INSTALLED')
    return {rows,native}
  }
  directory(root)
  originalConfig=configDigest(canonical)
  const first=snapshot(canonical)
  guard()
  let candidates
  function target(key,snap=first){
    check(Object.hasOwn(routes,key))
    const {task,plugin,command,extra,requiresSearch}=routes[key]
    const {requiresTask,knowledge}=routes[key]
    if(routes[key].publication){
      if(key==='plugin_publish'){
        check(assigned(project,'sync','contribution_status')&&assigned(project,'distill','search')&&project.grants.includes('distill'),'PACKAGE_NOT_ASSIGNED')
        installed(snap.rows,'distill',project,state,snap.native)
      }else check(assigned(project,'sync','git_status'),'PACKAGE_NOT_ASSIGNED')
    }
    if(requiresTask)check(assigned(project,'mcp',requiresTask),'PACKAGE_NOT_ASSIGNED')
    if(knowledge){
      check(state.switches.knowledge&&project.grants.includes('knowledge')&&project.grants.includes('keeper'),'KNOWLEDGE_NOT_AUTHORIZED')
      check(assigned(project,'keeper','knowledge_query')&&assigned(project,'keeper','query'),'PACKAGE_NOT_ASSIGNED')
      installed(snap.rows,'keeper',project,state,snap.native)
    }
    if(requiresSearch)check(assigned(project,'mcp','search'),'PACKAGE_NOT_ASSIGNED')
    check(assigned(project,'mcp',task),'PACKAGE_NOT_ASSIGNED')
    const row=installed(snap.rows,plugin,project,state,snap.native)
    if(extra)check(project.grants.includes(extra),'GRANT_REQUIRED')
    if(plugin!=='manager'){
      check(project.grants.includes(plugin),'GRANT_REQUIRED')
      check(assigned(project,plugin,routes[key].permission??command),'PACKAGE_NOT_ASSIGNED')
    }
    if(command==='design_context')check(assigned(project,'keeper','knowledge_query'),'PACKAGE_NOT_ASSIGNED')
    return row
  }
  return {
    automatic(){
      if(process.env.TURING_MCP_CONTEXT==='0')return 'opted_out'
      try{return automaticProject(root).projectId===projectId?'eligible':'PROJECT_ID_REQUIRED'}catch(err){return reason(err)}
    },
    count:project.roots.length,index:project.roots.indexOf(canonical),
    // Internal continuity marker only. Never accept it as an authorization.
    workflowRevision:()=>createHash('sha256').update(JSON.stringify([state.revision,scope.epoch,originalConfig,
      first.rows.map(row=>[row.id,row.hash,row.status,row.version])])).digest('hex'),
    enabled(pluginId){
      if(typeof pluginId!=='string'||!pluginId.startsWith('turing-'))return false
      try{return !!installed(first.rows,pluginId.slice(7),project,state,first.native)}
      catch{return false}
    },
    workflowPackage(pluginId){
      guard()
      target('workflows')
      target('motion_pack')
      check(action==='search'&&featurePackages.includes(pluginId))
      const row=installed(first.rows,pluginId.slice(7),project,state,first.native)
      return {dir:path.dirname(row.file),pluginId,version:row.version,skills:row.features.active,hash:row.hash}
    },
    animationPackage(paths=[]){
      guard()
      const row=installed(first.rows,'three-d',project,state,first.native)
      check(project.grants.includes('packs'),'PROJECT_NOT_AUTHORIZED')
      for(const name of paths){
        check(typeof name==='string'&&name.length>0&&!path.isAbsolute(name)&&!name.split(/[/\\]/).some(k=>!k||k.startsWith('.')||k.includes(':')))
        const file=fold(path.resolve(canonical,name))
        check(under(canonical,file)&&!state.protectedRoots.some(r=>r!==canonical&&under(canonical,r)&&(under(r,file)||under(file,r))),'PROJECT_NOT_AUTHORIZED')
      }
      return {dir:path.dirname(row.file),version:row.version,hash:row.hash,epoch:scope.epoch,revision:state.revision}
    },
    experienceVersion(){
      return target('experience').version
    },
    eligibility(key){
      try{target(key);if(key==='workflows')target('motion_pack');return 'permitted'}
      catch(err){return reason(err)}
    },
    call(key,data,allRoots=false){
      guard()
      const row=target(key)
      const route=routes[key]
      check(route.task===action && data.projectId===projectId && data.management===undefined &&
        (route.projectWide?data.root===undefined:data.root===root) && data.allRoots===undefined && (route.publication||data.confirm===undefined))
      if(route.publication&&key==='knowledge_publish'){
        if(data.action!=='verify')check(['git_preview','git_queue','git_run'].every(op=>assigned(project,'sync',op)),'PACKAGE_NOT_ASSIGNED')
        if(data.input)check(['knowledge_preview','knowledge_apply'].every(op=>assigned(project,'keeper',op)),'PACKAGE_NOT_ASSIGNED')
        if(data.input?.recordRef||project.grants.includes('distill')){
          check(project.grants.includes('distill')&&assigned(project,'distill','search'),'PACKAGE_NOT_ASSIGNED')
          installed(first.rows,'distill',project,state,first.native)
        }
      }
      // Workflow lookup and dispatch share one read-only snapshot per search.
      if(key==='routing_candidates'&&Object.keys(data).length===2&&candidates)return candidates
      const others=[]
      if(route.projectWide&&project.roots.length>1){
        check(allRoots,'ALL_ROOTS_REQUIRED')
        for(const dir of project.roots){
          if(dir!==canonical){
            target(key,snapshot(dir))
            others.push(dir)
          }
        }
      }
      guard()
      revalidate(key,route,row,first)
      guard()
      const output=invoke(process.execPath,[row.file,route.command],path.dirname(row.file),data,deadline,false,route.publication&&(key==='plugin_publish'||data.action!=='preview'),key==='tools_install_preview')
      try{guard()}catch(error){
        if(!route.publication||!output?.pushedThisCall||output.onlineSynced!==true)throw error
        output.warning='LOCAL_AUTHORIZATION_CHANGED'
      }
      for(const dir of others)target(key,snapshot(dir))
      check(output&&typeof output==='object'&&(!output.projectId||output.projectId===projectId),'SOURCE')
      if(key==='routing_candidates')candidates=output
      return output
    },
    finish(){
      guard()
      const last=snapshot(canonical)
      for(const row of first.rows){
        const current=last.rows.find(x=>x.id===row.id)
        check(row.hash===current?.hash&&row.status===current.status,'STALE_AUTHORIZATION')
      }
      const flags=items=>items.map(x=>[x.pluginId,x.enabled,x.version]).sort()
      check(JSON.stringify(flags(first.native))===JSON.stringify(flags(last.native)),'STALE_AUTHORIZATION')
      guard()
    }
  }
}
