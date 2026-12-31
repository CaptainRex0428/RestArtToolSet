import {composeCatalog,latestRows,validateCatalog} from './hub-taxonomy.mjs'
import {hash} from './scan.mjs'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import {branch,checkKey} from './hub-profile.mjs'
import {hubAddress} from './hub-address.mjs'
import child from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {check} from './scan.mjs'
import {safe,identifier,projectEntry,envelope,digest,read,stat,directory} from './exchange.mjs'

import {validBranch,siteFor} from './hub-branch.mjs'
const limit = 4*1024*1024
const invalid = 'Unexpected public Hub index'
export const oid = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/
export function encodeHub(items,previous,approved){
  const digest=hash(JSON.stringify({schema:1,items}))
  const catalog=composeCatalog(items,digest,previous,approved)
  return JSON.stringify({schema:2,items,catalog})
}
export function decode(raw) {
  check(Buffer.byteLength(raw)<=limit,invalid)
  const data = JSON.parse(raw)
  check([1,2].includes(data?.schema) && Array.isArray(data.items) && data.items.length<=5000,invalid)
  const events = new Set()
  let previous = ''
  const items = data.items.map(row=>{
    const {id,projectId,entry} = row
    check(identifier(projectId) && safe(entry) && id===digest(envelope(projectId,entry)) && id>previous,invalid)
    if (entry.type==='knowledge') {
      check(entry.visibility==='public',invalid)
      const key='knowledge/'+projectId+'/'+entry.knowledgeId+'/'+entry.version
      check(!events.has(key),'Conflicting public knowledge versions')
      events.add(key)
    }
    if (entry.type==='note') {
      const event = projectId+'/'+entry.eventId
      check(!events.has(event),'Conflicting public Hub events')
      events.add(event)
    }
    previous=id
    return {id,projectId,entry:projectEntry(entry)}
  })
  const legacy=JSON.stringify({schema:1,items})
  if(data.schema===2){
    check(JSON.stringify({schema:2,items,catalog:data.catalog})===raw,invalid)
    const catalog=validateCatalog(data.catalog,hash(legacy),latestRows(items))
    Object.defineProperty(items,'catalog',{value:catalog})
  }else check(legacy===raw,invalid)
  return items
}

// A fresh bare repository has no local worktree, inherited Git config, remotes or hooks.
// Only the checked data path is written. All object names supplied to Git are locally generated or validated.
const ed25519={
  'github.com':'AAAAC3NzaC1lZDI1NTE5AAAAIOMqqnkVzrm0SdG6UOoqKLsabgH5C9okWi0dh2l9GKJl',
  'gitlab.com':'AAAAC3NzaC1lZDI1NTE5AAAAIAfuCHKVTjquxvt6CM6tdG4SLp1Btn/nOeHHE5UOzRdf'
}
export function knownHosts(config,cwd){
  const {host,port}=hubAddress(config.url,config.provider)
  const name=port===22?host:'['+host+']:'+port
  let entries=[]
  if(port===22&&Object.hasOwn(ed25519,host))entries=[name+' ssh-ed25519 '+ed25519[host]]
  else{
    const file=config.knownHostsPath
    directory(path.dirname(file))
    const info=stat(file)
    check(info?.isFile()&&info.nlink===1,'GIT_HOST_KEY')
    entries=read(file,65536).split(/\r?\n/).map(s=>s.trim().split(/\s+/)).filter(([target,type,key])=>
      target===name&&/^(?:ssh-ed25519|ssh-rsa|ecdsa-sha2-nistp(?:256|384|521))$/.test(type)&&/^[A-Za-z0-9+/]{40,2048}={0,2}$/.test(key))
      .map(row=>row.slice(0,3).join(' '))
    check(entries.length,'GIT_HOST_KEY')
  }
  return writeHosts(cwd,entries)
}
export function githubHosts(cwd){
  return writeHosts(cwd,['github.com ssh-ed25519 '+ed25519['github.com']])
}
function writeHosts(cwd,entries){
  const file=path.join(cwd,'known_hosts')
  fs.writeFileSync(file,entries.join('\n')+'\n',{mode:0o600,flag:'wx'})
  return file.replaceAll('\\','/')
}
function runner(cwd,config) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([k])=>!/^(?:GIT_|GCM_|SSH_|RTA_|BASH_ENV$|ENV$)/i.test(k)))
  Object.assign(env,{
    GIT_CONFIG_NOSYSTEM:'1',GIT_NO_LAZY_FETCH:'1',GIT_CONFIG_GLOBAL:path.join(cwd,'empty.gitconfig'),GIT_TERMINAL_PROMPT:'0',
    GIT_CEILING_DIRECTORIES:path.dirname(cwd),
    // A legacy SSH profile remains readable, but Git cannot start any
    // transport until a dedicated key has been explicitly selected.
    GIT_ALLOW_PROTOCOL:config.url.startsWith('https:')?'https':config.keyPath?'ssh':'none',GIT_SSH_VARIANT:'ssh',
    GIT_AUTHOR_NAME:'RestArtToolSet',GIT_COMMITTER_NAME:'RestArtToolSet',
    GIT_AUTHOR_EMAIL:'toolset@restart.invalid',GIT_COMMITTER_EMAIL:'toolset@restart.invalid'
  })
  let ssh='ssh'
  if (process.platform==='win32' && process.env.ProgramFiles) {
    const bin = path.join(process.env.ProgramFiles,'Git/usr/bin').replaceAll('\\','/')
    if (fs.existsSync(bin+'/ssh.exe') && fs.existsSync(bin+'/bash.exe')) {
      env.SHELL=bin+'/bash.exe'
      ssh='"'+bin+'/ssh.exe"'
    }
  }
  env.GIT_SSH_COMMAND=ssh+' -F none -o BatchMode=yes -o ConnectTimeout=10 -o StrictHostKeyChecking=yes'+
    ' -o IdentityAgent=none -o IdentitiesOnly=yes -o PreferredAuthentications=publickey'+
    ' -o UpdateHostKeys=no -o GlobalKnownHostsFile=none'
  if(!config.url.startsWith('https:')){
    env.HUB_KNOWN_HOSTS=knownHosts(config,cwd)
    env.GIT_SSH_COMMAND+=' -o "UserKnownHostsFile=\\"$HUB_KNOWN_HOSTS\\""'
  }
  if (config.keyPath) {
    checkKey(config.keyPath)
    env.HUB_SSH_KEY=config.keyPath.replaceAll('\\','/')
    env.GIT_SSH_COMMAND+=' -i "$HUB_SSH_KEY"'
  }else env.GIT_SSH_COMMAND+=' -o IdentityFile=none'
  if (config.url.startsWith('https:')) {
    Object.assign(env,{GCM_INTERACTIVE:'never',GCM_PROVIDER:'generic'})
    if (process.platform==='win32') env.GCM_CREDENTIAL_STORE='wincredman'
    const settings={'credential.helper':'manager','credential.username':config.provider==='gitlab'?'oauth2':'x-access-token','credential.useHttpPath':'true','http.followRedirects':'false'}
    env.GIT_CONFIG_COUNT=String(Object.keys(settings).length)
    Object.entries(settings).forEach(([key,value],i)=>{
      env['GIT_CONFIG_KEY_'+i]=key
      env['GIT_CONFIG_VALUE_'+i]=value
    })
  }
  return (args,input)=>{
    const network=['ls-remote','fetch','push'].includes(args[0])
    const options={cwd,env,input,encoding:'utf8',windowsHide:true,shell:false,maxBuffer:limit+65536}
    const result=network?child.spawnSync(process.execPath,
      [fileURLToPath(new URL('./hub-transport.mjs',import.meta.url)),config.gitPath,...args],options)
      :child.spawnSync(config.gitPath,args,{...options,timeout:30000})
    if(network&&result.status===125)throw Error(args[0]==='push'?'GIT_RECEIPT_UNKNOWN':'GIT_CLEANUP')
    if(result.error?.code==='ETIMEDOUT'||network&&result.status===124){
      const code=({'ls-remote':'GIT_PROBE_TIMEOUT',fetch:'GIT_FETCH_TIMEOUT',push:'GIT_RECEIPT_UNKNOWN'})[args[0]]||'GIT_TIMEOUT'
      throw Error(code+': Git '+args[0]+' timed out')
    }
    if (result.status!==0 || result.error) {
      check(env.GIT_ALLOW_PROTOCOL!=='none'||!['fetch','push','ls-remote'].includes(args[0]),
        'GIT_KEY_REQUIRED: Git '+args[0]+' failed. 请先在管理器中配置知识库专用 SSH 密钥。')
      const stderr=String(result.stderr||'')
      const issue=/authentication failed|permission denied \(publickey|could not read username|access denied|HTTP (?:401|403)|returned error: (?:401|403)/i.test(stderr)
        ? 'GIT_AUTH: 请检查仓库权限和本机凭据。'
        : result.error?.code==='ETIMEDOUT'||/could not resolve|network is unreachable|connection timed out|failed to connect/i.test(stderr)
          ? 'GIT_NETWORK: 请检查网络和主机连接。'
          : /host key verification failed|remote host identification has changed/i.test(stderr)?'GIT_HOST_KEY'
          : /hash algorithm|object format|mismatched algorithms/i.test(stderr)?'GIT_FORMAT'
          : 'GIT_FAILED: 请检查仓库、主机信任和分支状态。'
      throw Error(issue+' Git '+args[0]+' failed. 重试写入前先核对远端结果。')
    }
    return result.stdout
  }
}
function gitId(text) {
  const id=text.trim()
  check(oid.test(id),'Invalid Git object ID')
  return id
}
function refs(git,config) {
  const output=git(['ls-remote','--symref',config.url])
  const lines=output.split(/\r?\n/).filter(Boolean)
  const entries=lines.filter(s=>!s.startsWith('ref: ')).map(s=>s.split('\t'))
  check(entries.every(([id])=>oid.test(id)&&id.length===entries[0][0].length),'GIT_FORMAT')
  const names=new Map(entries.map(([id,name])=>[name,id]))
  const empty=!lines.length
  const prefix='refs/heads/'
  const heads=[...names.keys()].filter(name=>name.startsWith(prefix)).map(name=>name.slice(prefix.length))
  const def=empty?'main':lines.find(s=>s.startsWith('ref: '+prefix)&&s.endsWith('\tHEAD'))?.slice(5+prefix.length,-5)
  check(validBranch(def)&&(empty||names.has(prefix+def)&&names.get(prefix+def)===names.get('HEAD')),'GIT_DEFAULT_BRANCH')
  const selected=config.branch===branch?def:config.branch
  check(validBranch(selected)&&(selected!=='gh-pages'||selected===def)&&(empty?config.branch===branch:heads.includes(selected)),'GIT_BRANCH')
  return {profile:config.profile,objectFormat:empty?null:entries[0][0].length===64?'sha256':'sha1',
    branches:heads.length,branchNames:heads.filter(n=>validBranch(n)&&(n!=='gh-pages'||n===def)).sort(),branch:selected,defaultBranch:def,
    tags:entries.filter(([,name])=>name.startsWith('refs/tags/')&&!name.endsWith('^{}')).length,
    empty,head:names.get(prefix+selected)||null}
}
function bare(config,task,refsOnly=false) {
  const temp=fs.mkdtempSync(path.join(os.tmpdir(),'restart-hub-'))
  let failed=false,completed
  try {
    const git=runner(temp,config)
    const metadata=refs(git,config)
    if(refsOnly)return task(git,metadata)
    git(['init','--bare','--template=','--object-format='+(metadata.objectFormat||'sha1'),'.'])
    // Standalone bare repo; no hooks are inherited. Git exposes the exact
    // receive-pack advertisement to pre-push, including intervening deletions.
    // Only a validated hexadecimal constant is interpolated.
    const old=metadata.head||'0'.repeat(40)
    fs.mkdirSync(path.join(temp,'hooks'),{recursive:true})
    fs.writeFileSync(path.join(temp,'hooks','pre-push'),
      '#!/bin/sh\nwhile read -r local_ref local_oid remote_ref remote_oid; do\n  test "$remote_oid" = "'+old+'" || exit 1\ndone\n',
      {flag:'wx',mode:0o700})
    completed=task(git,metadata)
    return completed
  } catch(error){
    failed=true
    throw error
  } finally {
    try{fs.rmSync(temp,{recursive:true,force:true,maxRetries:3})}
    catch{
      if(completed?.pushed>0||completed?.head&&completed?.profile)completed.warning=completed.warning||'GIT_CLEANUP'
      else if(!failed)throw Error('GIT_CLEANUP')
    }
  }
}
export function branches(config){return bare(config,(_,metadata)=>metadata,true)}
function fetchHead(git,config,name,site){
  // Keep all commits and trees for ancestry checks, without downloading
  // the entire media history of a Pages repository.
  git(['fetch','--no-tags','--no-recurse-submodules',...(site?['--filter=blob:none']:[]),config.url,'refs/heads/'+name])
  return gitId(git(['rev-parse','--verify','FETCH_HEAD^{commit}']))
}
function readIndex(git,config,metadata) {
  const {head,branch:name}=metadata
  if(!head)return null
  const site=!!siteFor(config.url,config.provider)
  check(fetchHead(git,config,name,site)===head,'GIT_BRANCH_CHANGED')
  let file=site?'public/hub/entries.json':'hub/index.json'
  let row=git(['ls-tree','-z',head,'--',file])
  if(!row&&site&&name!==metadata.defaultBranch){
    file='hub/index.json'
    row=git(['ls-tree','-z',head,'--',file])
  }
  if(!row)return null
  const id=row.split('\t')[0].split(' ')[2]
  check(oid.test(id)&&row==='100644 blob '+id+'\t'+file+'\0','GIT_INDEX_INVALID: Unexpected Hub tree or links')
  // Request only the validated blob advertised by the selected tree. Fetch
  // explicitly so the same timeout, host verification and credentials apply.
  if(site)git(['fetch','--no-tags','--no-recurse-submodules',config.url,id])
  const raw=git(['cat-file','blob',id])
  let items
  try{
    items=decode(raw)
    if(site&&file==='public/hub/entries.json')siteEntries(items)
  }catch{throw Error('GIT_INDEX_INVALID: Unexpected Hub index')}
  return {file,items,site}
}
export function probe(config,connectionOnly=false) {
  if(connectionOnly){
    const metadata=branches(config)
    return metadata.empty?{...metadata,indexStatus:'absent',hub:false}:{...metadata,indexStatus:'unchecked'}
  }
  return bare(config,(git,metadata)=>({...metadata,hub:!!readIndex(git,config,metadata)}))
}
export function withHub(config,prior,task) {
  return bare(config,(git,metadata)=>{
    const {head,branch:name,defaultBranch}=metadata
    const index=readIndex(git,config,metadata)
    check(index,'GIT_HUB_MISSING')
    const {file,items,site}=index
    if(prior&&head!==prior)git(['merge-base','--is-ancestor',prior,head])
    const push=(next,guard,unused,approved)=>{
      check(!site||name===defaultBranch,'GIT_SITE_READ_ONLY')
      if(site)siteEntries(next)
      const raw=encodeHub(next,items.catalog,approved)
      decode(raw)
      const blob=gitId(git(['hash-object','-w','--stdin'],raw))
      git(['read-tree',head])
      git(['update-index','--cacheinfo','100644,'+blob+','+file])
      // The certified parent tree supplies all unchanged IDs. Asking Git to
      // open those blobs here would start a second, implicit media download.
      const tree=gitId(git(site?['write-tree','--missing-ok']:['write-tree']))
      check(git(['diff-tree','--no-commit-id','--name-only','-r','-z',head,tree])===file+'\0','Unexpected Hub tree change')
      const commit=gitId(git(['commit-tree',tree,'-p',head,'-m','Append approved Hub records']))
      const checkRemote=refs(git,config)
      check(checkRemote.defaultBranch===defaultBranch&&checkRemote.head===head,'GIT_BRANCH_CHANGED')
      guard()
      const spec=commit+':refs/heads/'+name
      const response=git(['push','--porcelain',config.url,spec])
      const updates=response.split(/\r?\n/).map(line=>line.split('\t')).filter(row=>row[1]===spec)
      const [flag,,summary]=updates[0]??[]
      const range=/^([a-f0-9]{4,64})\.\.([a-f0-9]{4,64})$/.exec(summary)
      check(updates.length===1&&((flag===' '&&range&&head.startsWith(range[1])&&commit.startsWith(range[2]))||
        (flag==='='&&summary==='[up to date]')),
        'GIT_RECEIPT_UNKNOWN: 请核对知识库中的实际版本，勿直接重发。')
      return {head:commit,written:updates[0][0]===' '}
    }
    return task(head,items,push,metadata)
  })
}
export function bootstrap(config,guard) {
  return bare(config,(git,metadata)=>{
    check(metadata.empty,'Not an empty Git repository')
    check(!siteFor(config.url,config.provider),'GIT_HUB_MISSING')
    const blob=content=>gitId(git(['hash-object','-w','--stdin'],content))
    const tree=lines=>gitId(git(['mktree'],lines))
    let files='100644 blob '+blob(encodeHub([]))+'\tindex.json\n'
    if(config.provider==='github'){
      const template=new URL('./template/index.html',import.meta.url)
      check(fs.lstatSync(new URL('./template/',import.meta.url)).isDirectory() && fs.lstatSync(template).isFile(),'Invalid Hub template')
      const html=fs.readFileSync(template,'utf8')
      check(html.includes('__HUB_OWNER__')&&html.includes('__HUB_REPO__')&&Buffer.byteLength(html)<=limit,'Missing Hub template fields')
      const [owner,repo]=config.url.replace(/^.*github\.com[:/]/,'').slice(0,-4).split('/')
      const page=html.replaceAll('__HUB_OWNER__',owner).replaceAll('__HUB_REPO__',repo)
      files+='100644 blob '+blob(page)+'\tindex.html\n'
    }
    const root=tree('040000 tree '+tree(files)+'\thub\n')
    const head=gitId(git(['commit-tree',root,'-m','Initialize public Hub index']))
    check(refs(git,config).empty,'Target changed during initialization')
    guard()
    const spec=head+':refs/heads/main'
    const response=git(['push','--porcelain',config.url,spec])
    check(response.split(/\r?\n/).some(line=>line==='*\t'+spec+'\t[new branch]'),'GIT_RECEIPT_UNKNOWN')
    return {profile:config.profile,branch:config.branch,resolvedBranch:'main',head}
  })
}

// Additional site build invariants, after decode() has checked the common contract.
export function siteEntries(rows){
  const versions=new Map()
  const clean=value=>value.trim()===value&&!/(?:www\.|\/(?:Users|home|etc|root|var|tmp|private|mnt)\/|[\u202a-\u202e\u2066-\u2069]|<\/?(?:script|iframe|img|svg|style|form|object|embed|meta|html|link|a)\b)/i.test(value)
  for(const {projectId,entry:e,id} of rows){
    check(projectId!=='captainrex-hub','GIT_RESERVED_PROJECT')
    if(e.type==='knowledge'){
      check([e.title,e.summary,e.body].every(clean)&&
        (e.source.startsWith('https://')?!/[<>"']/.test(e.source):
          !/^[a-z][a-z0-9+.-]*:|(?:^|\/)\.env(?:\.|$)|\.(pem|key|pfx)$/i.test(e.source)),'GIT_SITE_CONTENT')
      versions.set(projectId+'/'+e.knowledgeId+'/'+e.version,id)
    }else check((e.type==='note'?[e.summary,...e.evidence]:[e.id]).every(clean),'GIT_SITE_CONTENT')
  }
  for(const {projectId,entry:e} of rows)if(e.type==='knowledge'){
    const prev=versions.get(projectId+'/'+e.knowledgeId+'/'+(e.version-1))
    check(!prev||e.supersedes===prev,'GIT_SITE_CONTENT')
  }
}
