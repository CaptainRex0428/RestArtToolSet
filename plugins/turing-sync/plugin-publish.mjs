// A fixed upstream. No URL, command, credentials or local path from an MCP request.
import fs from 'node:fs'
import {join,basename,isAbsolute,dirname} from 'node:path'
import {fileURLToPath} from 'node:url'
import {spawnSync} from 'node:child_process'
import {canonical,hash,check} from './scan.mjs'
import {githubHosts,oid} from './hub-git.mjs'
import {featurePackages,skillIds,privateHome,projectScope,readRegistry} from './project-policy.mjs'
import {recoveryRequest} from './private-settings.mjs'
import {validateReview,readDistill} from './contribution-review.mjs'
import {tempRoot,assertProposalHome} from './temp-root.mjs'
import {versionOk,packageMeta} from './installed.mjs'
import {checkedIndex,buildIndex,agentTemplate} from './skill-index.mjs'
import {toolMetadata} from './registry-metadata.mjs'
import {solutionIndex} from './solutions-index.mjs'

const target='CaptainRex0428/RestArtToolSet@main'
const remote='git@github.com:CaptainRex0428/RestArtToolSet.git'
const branch='refs/heads/main'
const ttl=900000
const json=v=>JSON.stringify(v,null,2)+'\n'
const digest=v=>hash(JSON.stringify(v))
const hex=v=>typeof v==='string'&&/^[0-9a-f]{64}$/.test(v)
const read=(dir,name)=>fs.readFileSync(join(dir,name),'utf8')
const parse=(dir,name)=>JSON.parse(read(dir,name))
const courier=fileURLToPath(new URL('./hub-transport.mjs',import.meta.url))
function runner(cwd,gitPath){
  check(isAbsolute(gitPath)&&/^git(?:\.exe)?$/i.test(basename(gitPath)),'GIT_REQUIRED')
  const env={}
  for(const key of ['PATH','ProgramFiles','SystemRoot','SystemDrive','TEMP','TMP','SSH_AUTH_SOCK'])
    if(process.env[key])env[key]=process.env[key]
  Object.assign(env,{HOME:process.env.HOME||process.env.USERPROFILE,USERPROFILE:process.env.USERPROFILE,GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:join(cwd,'blank'),
    GIT_CEILING_DIRECTORIES:dirname(cwd),GIT_ALLOW_PROTOCOL:'ssh',GIT_TERMINAL_PROMPT:'0',GIT_SSH_VARIANT:'ssh',
    GIT_AUTHOR_NAME:'RestArtToolSet',GIT_COMMITTER_NAME:'RestArtToolSet',
    GIT_AUTHOR_EMAIL:'toolset@restart.invalid',GIT_COMMITTER_EMAIL:'toolset@restart.invalid',
    PLUGIN_HOSTS:githubHosts(cwd),
    GIT_SSH_COMMAND:'ssh -F none -o BatchMode=yes -o ConnectTimeout=10 -o StrictHostKeyChecking=yes'+
      ' -o PreferredAuthentications=publickey -o UpdateHostKeys=no'+
      ' -o GlobalKnownHostsFile=none -o "UserKnownHostsFile=\\"$PLUGIN_HOSTS\\""'
  })
  const git=(args,input,binary=false)=>{
    const network=['ls-remote','fetch','push'].includes(args[0])
    const r=spawnSync(network?process.execPath:gitPath,network?[courier,gitPath,...args]:args,
      {env,cwd,input,windowsHide:true,shell:false,maxBuffer:16777216,timeout:network?40000:20000})
    if(r.status!==0&&/Permission denied \(publickey\)/i.test(r.stderr?.toString()))throw Error('PLUGIN_SSH_IDENTITY_REQUIRED')
    check(!r.error&&r.status===0,network?'PLUGIN_TRANSPORT_FAILED':'PLUGIN_GIT_FAILED')
    return binary?r.stdout:r.stdout.toString('utf8').trimEnd()
  }
  const ref=git(['ls-remote','--exit-code',remote,branch]).split('\t')
  check(ref.length===2&&oid.test(ref[0])&&ref[1]===branch,'INVALID_HEAD')
  git(['init','--bare','--template=','--object-format='+(ref[0].length===64?'sha256':'sha1'),'.'])
  return git
}
function fetchHead(git){
  git(['fetch','--no-tags','--no-recurse-submodules','--depth=1',remote,branch])
  const head=git(['rev-parse','--verify','FETCH_HEAD^{commit}'])
  check(oid.test(head),'INVALID_HEAD')
  return head
}
const marketplace='.agents/plugins/marketplace.json'
function unpack(git,head,base,pluginId){
  const prefix='plugins/'+pluginId+'/'
  const listing=git(['ls-tree','-rz','-l',head,'--',marketplace,prefix]).split('\0').filter(Boolean)
  const names=new Set(),blobs=[]
  let total=0
  for(const line of listing){
    const info=/^100644 blob ([a-f0-9]{40,64}) +(\d+)\t(.+)$/.exec(line)
    check(info&&oid.test(info[1]),'INVALID_PACKAGE_TREE')
    const [,id,size,file]=info
    check(file===marketplace||file.startsWith(prefix),'INVALID_PACKAGE_TREE')
    const parts=file.split('/')
    check(parts.length<=12&&parts.every(s=>/^[\p{L}\p{N}_.-]{1,100}$/u.test(s)&&!s.endsWith('.')&&
      !/^(?:con|prn|aux|nul|com\d|lpt\d|\.git)(?:\.|$)/i.test(s))&&!names.has(file.toLowerCase()),'INVALID_PACKAGE_TREE')
    names.add(file.toLowerCase())
    check(names.size<=1024&&Number(size)<=4194304&&(total+=Number(size))<=15000000,'PLUGIN_SIZE')
    blobs.push({file,id,size:Number(size)})
  }
  check(names.has(marketplace),'INVALID_MARKETPLACE')
  const raw=git(['cat-file','--batch'],blobs.map(b=>b.id).join('\n')+'\n',true)
  let offset=0
  for(const {file,id,size} of blobs){
    const start=raw.indexOf(10,offset)+1
    check(start&&raw.toString('ascii',offset,start-1)===id+' blob '+size&&raw[start+size]===10,'INVALID_BLOB')
    const dest=join(base,file)
    fs.mkdirSync(dirname(dest),{recursive:true})
    fs.writeFileSync(dest,raw.subarray(start,start+size),{flag:'wx'})
    offset=start+size+1
  }
  const market=parse(base,marketplace)
  const rows=market.plugins.filter(p=>p.name===pluginId)
  check(market.name==='restart-toolset'&&rows.length===1&&rows[0].source?.source==='local'&&
    rows[0].source.path==='./plugins/'+pluginId,'INVALID_MARKETPLACE')
  const dir=join(base,prefix)
  const meta=packageMeta(dir,pluginId)
  const pack=parse(dir,'pack.json')
  check(!meta.mcpServers&&!fs.existsSync(join(dir,'.mcp.json'))&&Array.isArray(pack.tools)&&
    pack.tools.length<=64&&new Set(pack.tools).size===pack.tools.length,'INVALID_PACKAGE_TREE')
  if(pack.tools.length){
    const catalog=JSON.parse(git(['show',head+':plugins/turing-catalog/skill-index.json']))
    check(catalog.pluginId==='turing-catalog'&&Array.isArray(catalog.tools)&&
      JSON.stringify(catalog.tools)===JSON.stringify(toolMetadata(catalog.tools))&&
      pack.tools.every(id=>catalog.tools.filter(t=>t.id===id&&hex(t.fingerprint)).length===1),'UNREGISTERED_TOOL')
  }
  checkedIndex(dir)
  const solutions=solutionIndex(dir)
  return {dir,meta,solutions}
}
function scope({root,projectId}){
  for(const [service,op] of [['mcp','plugin_publish'],['sync','plugin_publish'],['sync','contribution_status'],['distill','search']])
    check(projectScope(root,projectId,service,undefined,op).managed,'PROJECT_NOT_AUTHORIZED')
  const state=readRegistry()
  const project=state.projects.find(p=>p.projectId===projectId)
  check(project.grants.includes('contribution'),'PROJECT_NOT_AUTHORIZED')
  return {project,revision:state.revision,rootIndex:project.roots.indexOf(root)}
}
async function source(o){
  const {project,revision,rootIndex}=scope(o)
  if(o.select){
    const data=readDistill(project,{...o.select,rootIndex},'solution')
    check(data.current===true&&data.visibility==='public','PRIVATE_SOURCE')
    check(data.manifest.skillId===o.skillId&&data.manifest.resources.length===0&&
      hash(data.content)===o.select.sha256,'INVALID_SOLUTION')
    return {revision,kind:'solution',id:data.id,sha256:data.sha256,manifest:data.manifest,content:data.content}
  }
  const {proposal:p,localOnly}=await recoveryRequest('contribution_status',{projectId:o.projectId,proposalId:o.proposalId})
  check(localOnly&&p.id===o.proposalId&&p.destination==='generic'&&p.candidate?.rootIndex===rootIndex&&
    p.items.length===1&&p.review?.verification==='user-supplied'&&p.review.files.length===1,'REVIEW_REQUIRED')
  const {scope:summary,tests,files:[file]}=p.review
  validateReview({scope:summary,tests,candidate:p.candidate})
  const row=p.items[0],{id,sha256}=p.candidate
  check(['skill','agent'].includes(row.kind),'INVALID_CANDIDATE')
  check(row.origin?.visibility==='public'&&row.origin.projectId===o.projectId&&row.after===sha256&&
    hash(file.content)===sha256,'PRIVATE_SOURCE')
  if(row.kind==='agent'){
    const description=agentTemplate(file.content,id)
    return {revision,kind:'agent',id,sha256,previous:row.before,description,content:file.content,
      sourceVersion:p.candidate.version,summary,tests}
  }
  const parsed=/^---\nname: ([a-z0-9-]+)\ndescription: (.+)\n---\n\n([\s\S]+)\n$/.exec(file.content)
  check(parsed&&parsed[1]===id,'INVALID_CANDIDATE')
  const description=JSON.parse(parsed[2]),content=parsed[3]+'\n'
  check(typeof description==='string'&&description.trim()&&description.length<=300&&
    !/[\x00-\x1f\u2028\u2029]/.test(description)&&content.trim()&&
    !/(?:https?:\/\/|file:|!\[|\]\(|^## 证据\s*$)/im.test(description+'\n'+content),'UNSAFE_REFERENCE')
  return {revision,kind:'skill',id,sha256,previous:row.before,description,content,summary,tests}
}

function prepare({dir,meta,solutions},o,item){
  const {skillId,pluginId,version}=o
  const fromVersion=meta.version
  const pack=parse(dir,'pack.json'),requirements=parse(dir,'requirements.json')
  const files=[]
  const put=(name,body)=>{
    fs.mkdirSync(dirname(join(dir,name)),{recursive:true})
    fs.writeFileSync(join(dir,name),body)
    files.push(name)
  }
  if(item.kind==='agent'){
    check(pack.skills.includes(skillId),'SKILL_NOT_ACTIVE')
    const prefix='skills/'+skillId+'/'
    const skill=checkedIndex(dir).skills.find(s=>s.skillId===skillId)
    const versions=skill.files.filter(f=>f.template?.name===item.id)
    const prior=versions.find(f=>f.template.current)
    check(!prior||prior.sha256===item.previous&&prior.template.version+1===item.sourceVersion,'TEMPLATE_CONFLICT')
    check(!versions.some(f=>f.sha256===item.sha256),'CONTENT_ALREADY_PRESENT')
    const name=prefix+'references/agent-templates/'+item.id+'/v'+item.sourceVersion+'.toml.txt'
    fs.mkdirSync(dirname(join(dir,name)),{recursive:true})
    fs.writeFileSync(join(dir,name),item.content,{flag:'wx'})
    files.push(name)
  }else if(item.kind==='solution'){
    const m=item.manifest
    check(pack.skills.includes(skillId),'SKILL_NOT_ACTIVE')
    const previous=solutions?.solutions.find(s=>s.id.toLowerCase()===m.id.toLowerCase())
    check(!previous||previous.domain===m.domain&&previous.object===m.object&&previous.id===m.id&&
      previous.skillId===skillId&&!previous.resources.length,'SOLUTION_CONFLICT')
    const base='solutions/'+m.domain+'/'+m.object+'/'+m.id+'/'
    if(previous)check(read(dir,base+'SOLUTION.md')!==item.content,'CONTENT_ALREADY_PRESENT')
    check(m.version===(previous?.version??0)+1,'SOLUTION_VERSION_CONFLICT')
    put(base+'solution.json',json(m))
    put(base+'SOLUTION.md',item.content)
  }else{
    const slot=pack.slots?.find(s=>s.skillId===skillId)
    check(slot,'INVALID_SLOT')
    const base='skills/'+skillId+'/'
    const entry=(description,body)=>'---\nname: '+skillId+'\ndescription: '+JSON.stringify(description)+'\n---\n\n'+
      '先用 turing_pack_resolve 或 sync_pack_resolve 核对 projectId、root 和 pluginId='+pluginId+'。'+
      '仅当 status=ready 且 items 包含 '+skillId+' 时，按项目规则阅读[方法与步骤](references/method.md)。\n\n'+
      '<!-- source '+hash(item.id)+' '+hash(body)+' -->\n'
    if(slot.status==='active'){
      const before=read(dir,base+'SKILL.md')
      const old=read(dir,base+'references/method.md')
      const description=/^description: (".*")$/m.exec(before)
      check(description&&item.previous===hash('---\nname: '+item.id+'\ndescription: '+description[1]+'\n---\n\n'+old)&&
        entry(JSON.parse(description[1]),old)===before&&
        fs.readdirSync(join(dir,base)).length===2&&fs.readdirSync(join(dir,base,'references')).every(n=>['method.md','agent-templates'].includes(n)),'SLOT_OCCUPIED')
      check(old!==item.content||before!==entry(item.description,item.content),'CONTENT_ALREADY_PRESENT')
    }else{
      check(slot.status==='pending'&&!fs.existsSync(join(dir,base)),'SLOT_OCCUPIED')
      slot.status='active'
      pack.skills=skillIds(pluginId).filter(id=>id===skillId||pack.skills.includes(id))
      meta.skills='./skills/'
      const subject=meta.interface.shortDescription.split(' · ')[0]
      const count=pack.slots.filter(s=>s.status==='active').length+'/'+pack.slots.length
      meta.interface.shortDescription=subject+' · 已收录 '+count
      meta.description=subject+'。已收录 '+count+' 项技能，请在 Manager 中按项目分配和授权。'
    }
    put(base+'SKILL.md',entry(item.description,item.content))
    put(base+'references/method.md',item.content)
  }
  check(version===fromVersion.replace(/\d+$/,n=>String(Number(n)+1)),'PLUGIN_VERSION_CONFLICT')
  meta.version=requirements.version=pack.version=version
  put('.codex-plugin/plugin.json',json(meta))
  put('requirements.json',json(requirements))
  put('pack.json',json(pack))
  put('skill-index.json',json(buildIndex(dir)))
  checkedIndex(dir)
  if(solutionIndex(dir,{write:true}))files.push('solutions-index.json')
  return {fromVersion,files:files.sort().map(path=>({path,sha256:hash(read(dir,path))}))}
}
function stage(git,head,dir,pluginId,files){
  git(['read-tree',head])
  const prefix='plugins/'+pluginId+'/'
  const changes=files.map(({path,sha256})=>{
    const raw=read(dir,path)
    check(hash(raw)===sha256,'STALE_PREVIEW')
    const id=git(['hash-object','-w','--stdin'],raw)
    check(oid.test(id),'INVALID_BLOB')
    return '100644 '+id+'\t'+prefix+path+'\n'
  })
  git(['update-index','--index-info'],changes.join(''))
  const paths=git(['diff-index','--cached','--name-only','-z',head]).split('\0').filter(Boolean)
  check(paths.length&&paths.every(name=>files.some(f=>name===prefix+f.path)),'UNEXPECTED_DIFF')
  const tree=git(['write-tree'])
  const commit=git(['commit-tree',tree,'-p',head,'-m','release '+pluginId+' '+packageMeta(dir,pluginId).version])
  check(oid.test(commit)&&oid.test(tree),'INVALID_HEAD')
  return {commit,tree}
}
function validate(o){
  const mode=o.action
  const keys=['root','projectId','action','pluginId','skillId','target','version',o.select?'select':'proposalId']
  if(mode!=='preview')keys.push('previewId')
  if(mode==='apply')keys.push('expiresAt','confirm')
  check(['preview','apply','verify'].includes(mode)&&keys.length===Object.keys(o).length&&keys.every(k=>Object.hasOwn(o,k))&&
    o.target===target&&versionOk(o.version)&&featurePackages.includes(o.pluginId)&&skillIds(o.pluginId).includes(o.skillId)&&
    (mode==='preview'||hex(o.previewId)),'INVALID_PUBLICATION')
  if(o.select){
    const {id,version,sha256}=o.select
    check(Object.keys(o.select).length===3&&typeof id==='string'&&/^[a-z][a-z0-9-]{0,62}$/.test(id)&&
      Number.isSafeInteger(version)&&version>0&&hex(sha256),'INVALID_SELECTION')
  }else check(hex(o.proposalId),'INVALID_SELECTION')
  if(mode==='apply')check(o.confirm===true&&Number.isSafeInteger(o.expiresAt),'CONFIRM_REQUIRED')
}
function receipt(record,request,proof){
  const {previewId,files,commit,tree}=record
  check(record.key===digest(request)&&oid.test(tree)&&oid.test(commit)&&hex(previewId)&&Array.isArray(files)&&
    files.every(f=>hex(f.sha256)&&typeof f.path==='string'&&f.path.split('/').every(s=>/^(?:\.codex-plugin|[a-zA-Z0-9_][\w.-]*)$/.test(s))),'INVALID_RECEIPT')
  const info=fs.lstatSync(proof,{throwIfNoEntry:false})
  if(!info)return {...request,previewId,status:'unknown',onlineSynced:false,pushedThisCall:false,reason:'PLUGIN_PUSH_UNCERTAIN'}
  check(info.isFile()&&info.nlink===1&&info.size<=2048,'INVALID_RECEIPT')
  const {binding,pushedAt}=JSON.parse(fs.readFileSync(proof,'utf8'))
  check(Number.isSafeInteger(pushedAt)&&binding===digest([record,pushedAt]),'INVALID_RECEIPT')
  return {...request,previewId,head:commit,commit,files,onlineSynced:true,status:'pushed',pushedAt,pushedThisCall:false}
}
export async function pluginPublish(o,gitPath){
  validate(o)
  o={...o,root:canonical(o.root)}
  const {root,projectId,pluginId,skillId,version,action}=o
  const item=await source(o)
  const request={target,projectId,pluginId,skillId,version,kind:item.kind,id:item.id,sourceSha256:item.sha256,
    ...(item.kind==='agent'?{templateOnly:true,installed:false,sourceVersion:item.sourceVersion}:{}),
    ...(o.select?{sourceVersion:o.select.version}:{proposalId:o.proposalId})}
  const scratch=fs.mkdtempSync(join(tempRoot(root,projectId),'publish-'))
  const marker=join(privateHome(),'plugin-'+digest([root,request])+'.json')
  const proof=marker+'.pushed'
  let recorded,pushedAt,outcome
  try{
    assertProposalHome(privateHome())
    const prior=fs.lstatSync(marker,{throwIfNoEntry:false})
    if(prior){
      check(prior.isFile()&&prior.nlink===1&&prior.size<=16384,'INVALID_RECEIPT')
      const record=JSON.parse(fs.readFileSync(marker,'utf8'))
      check(action==='preview'||record.previewId===o.previewId,'STALE_PREVIEW')
      return receipt(record,request,proof)
    }else check(action!=='verify','NO_PUBLICATION')
    const git=runner(scratch,gitPath)
    const now=Date.now(),expiresAt=action==='preview'?now+ttl:o.expiresAt
    check(expiresAt>now&&expiresAt<=now+ttl,'STALE_PREVIEW')
    const head=fetchHead(git)
    const pack=unpack(git,head,join(scratch,'before'),pluginId)
    const {files,fromVersion}=prepare(pack,o,item)
    const previewId=digest([request,root,head,item,files,expiresAt])
    if(action==='preview')return {...request,status:'review',onlineSynced:false,head,fromVersion,previewId,expiresAt,files,
      content:item.content,description:item.description,manifest:item.manifest,scope:item.summary,tests:item.tests}
    check(previewId===o.previewId,'STALE_PREVIEW')
    const {tree,commit}=stage(git,head,pack.dir,pluginId,files)
    const packageTree=git(['rev-parse',commit+':plugins/'+pluginId])
    check(digest(await source(o))===digest(item)&&Date.now()<expiresAt,'STALE_PREVIEW')
    // Bind receive-pack's own advertised ref. Never create or restore a deleted branch.
    fs.mkdirSync(join(scratch,'hooks'),{recursive:true})
    fs.writeFileSync(join(scratch,'hooks','pre-push'),
      '#!/bin/sh\nread -r local_ref local_oid remote_ref remote_oid || exit 1\n'+
      'test "$remote_ref" = "refs/heads/main" && test "$remote_oid" = "'+head+'" && test "$local_oid" = "'+commit+'"\n',
      {flag:'wx',mode:0o700})
    const record={key:digest(request),previewId,tree,commit,packageTree,files}
    fs.writeFileSync(marker,json(record),{flag:'wx',flush:true,mode:0o600})
    recorded=record
    git(['push','--porcelain',remote,commit+':'+branch])
    pushedAt=Date.now()
    fs.writeFileSync(proof,json({pushedAt,binding:digest([record,pushedAt])}),{flag:'wx',flush:true,mode:0o600})
    return outcome={...request,previewId,head:commit,commit,files,onlineSynced:true,status:'pushed',pushedAt,pushedThisCall:true}
  }catch(error){
    if(!recorded)throw error
    if(pushedAt)return outcome={...request,files:recorded.files,previewId:recorded.previewId,head:recorded.commit,commit:recorded.commit,
      onlineSynced:true,status:'pushed',pushedAt,pushedThisCall:true,warning:'LOCAL_RECEIPT_FAILED'}
    return {...request,previewId:recorded.previewId,status:'unknown',onlineSynced:false,reason:'PLUGIN_PUSH_UNCERTAIN'}
  }finally{
    try{fs.rmSync(scratch,{recursive:true,force:true,maxRetries:3})}
    catch{if(outcome)outcome.cleanupWarning='GIT_CLEANUP'}
  }
}
