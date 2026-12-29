import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import {branch,checkKey} from './hub-profile.mjs'
import {hubAddress} from './hub-address.mjs'
import child from 'node:child_process'
import {check} from './scan.mjs'
import {safe,identifier,projectEntry,envelope,digest,read,stat,directory} from './exchange.mjs'

const ref = 'refs/heads/'+branch
const limit = 4*1024*1024
const invalid = 'Unexpected public Hub index'
export const oid = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/
export function decode(raw) {
  check(Buffer.byteLength(raw)<=limit,invalid)
  const data = JSON.parse(raw)
  check(data?.schema===1 && Array.isArray(data.items) && data.items.length<=5000,invalid)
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
  check(JSON.stringify({schema:1,items})===raw,invalid)
  return items
}

// A fresh bare repository has no local worktree, inherited Git config, remotes or hooks.
// Only the fixed data ref is read. All object names supplied to Git are locally generated or validated.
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
  const file=path.join(cwd,'known_hosts')
  fs.writeFileSync(file,entries.join('\n')+'\n',{mode:0o600,flag:'wx'})
  return file.replaceAll('\\','/')
}
function runner(cwd,config) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([k])=>!/^(?:GIT_|GCM_|SSH_|RTA_|BASH_ENV$|ENV$)/i.test(k)))
  Object.assign(env,{
    GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:path.join(cwd,'empty.gitconfig'),GIT_TERMINAL_PROMPT:'0',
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
    const result=child.spawnSync(config.gitPath,args,{cwd,env,input,encoding:'utf8',windowsHide:true,
      timeout:30000,maxBuffer:limit+65536})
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
function audit(git,head,prior) {
  const log=git(['log','--format=%H%P','--raw','--root','--no-renames','--no-abbrev',head])
    .split(/\r?\n/).filter(Boolean)
  let expected=head,found=!prior
  for (let i=0;i<log.length;i+=2) {
    const commit=log[i]
    check(expected&&commit.startsWith(expected)&&(commit.length===head.length||
      commit.length===2*head.length&&oid.test(commit.slice(head.length))),'Non-linear Hub history')
    if (expected===prior) found=true
    expected=commit.slice(head.length)
    const line=log[i+1]
    const id='[a-f0-9]{'+head.length+'}'
    const change=expected?':100644 100644 '+id+' '+id+' M':':000000 100644 '+'0'.repeat(head.length)+' '+id+' A'
    check(new RegExp('^'+change+'\\thub/index\\.json$').test(line),'Unexpected Hub tree or links')
  }
  check(!expected && found,'Hub history changed. Review manually.')
}
function bare(config,task,probeOnly=false) {
  const temp=fs.mkdtempSync(path.join(os.tmpdir(),'restart-hub-'))
  try {
    const git=runner(temp,config)
    const metadata=probeOnly?null:refs(git,config)
    git(['init','--bare','--template=','--object-format='+(metadata?.objectFormat||'sha1'),'.'])
    return task(git,metadata)
  } finally {
    fs.rmSync(temp,{recursive:true,force:true,maxRetries:3})
  }
}
export function withHub(config,prior,task) {
  const target=config.url
  return bare(config,git=>{
    function fetchHead(){
      git(['fetch','--no-tags','--no-recurse-submodules',target,ref])
      return gitId(git(['rev-parse','--verify','FETCH_HEAD^{commit}']))
    }
    const head=fetchHead()
    audit(git,head,prior)
    const items=decode(git(['cat-file','blob',head+':hub/index.json']))
    const push = (next,guard)=>{
      const raw=JSON.stringify({schema:1,items:next})
      decode(raw)
      const blob=gitId(git(['hash-object','-w','--stdin'],raw))
      const sub=gitId(git(['mktree'],'100644 blob '+blob+'\tindex.json\n'))
      const tree=gitId(git(['mktree'],'040000 tree '+sub+'\thub\n'))
      const commit=gitId(git(['commit-tree',tree,'-p',head,'-m','Append approved Hub records']))
      guard()
      const spec=commit+':'+ref
      const response=git(['push','--porcelain',target,spec])
      const updates=response.split(/\r?\n/).map(line=>line.split('\t')).filter(row=>row[1]===spec)
      // A successful local command alone cannot confirm a particular remote version.
      // A concurrent writer can even publish the identical commit before this push.
      config.guard()
      check(fetchHead()===commit && git(['cat-file','blob',commit+':hub/index.json'])===raw &&
        updates.length===1 && [' ','='].includes(updates[0][0]),'GIT_RECEIPT_UNKNOWN: 请核对知识库中的实际版本，勿直接重发。')
      return {head:commit,written:updates[0][0]===' '}
    }
    return task(head,items,push)
  })
}

function refs(git,config) {
  const output=git(['ls-remote',config.url])
  const lines=output.split(/\r?\n/)
  const ids=lines.filter(Boolean).map(line=>line.split('\t')[0])
  check(ids.every(id=>oid.test(id)&&id.length===ids[0].length),'GIT_FORMAT')
  const objectFormat=ids.length?(ids[0].length===64?'sha256':'sha1'):null
  return {profile:config.profile,objectFormat,branches:lines.filter(line=>line.includes('\trefs/heads/')).length,tags:lines.filter(line=>line.includes('\trefs/tags/')&&!line.endsWith('^{}')).length,empty:output.trim()==='',hub:lines.some(line=>line.endsWith('\t'+ref))}
}
export function probe(config) {
  return bare(config,git=>refs(git,config),true)
}
export function bootstrap(config,guard) {
  return bare(config,(git,metadata)=>{
    check(metadata.empty,'Not an empty Git repository')
    const blob=content=>gitId(git(['hash-object','-w','--stdin'],content))
    const tree=lines=>gitId(git(['mktree'],lines))
    const index=tree('100644 blob '+blob('{"schema":1,"items":[]}')+'\tindex.json\n')
    const root=tree('040000 tree '+index+'\thub\n')
    const head=gitId(git(['commit-tree',root,'-m','Initialize public Hub index']))
    if(config.provider!=='github'){
      check(refs(git,config).empty,'Target changed during initialization')
      guard()
      git(['push','--porcelain',config.url,head+':'+ref])
      return {profile:config.profile,branch,head}
    }
    const template=new URL('./template/index.html',import.meta.url)
    check(fs.lstatSync(new URL('./template/',import.meta.url)).isDirectory() && fs.lstatSync(template).isFile(),'Invalid Hub template')
    const html=fs.readFileSync(template,'utf8')
    check(html.includes('__HUB_OWNER__') && html.includes('__HUB_REPO__') && Buffer.byteLength(html)<=limit,'Missing Hub template fields')
    const [owner,repo]=config.url.replace(/^.*github\.com[:/]/,'').slice(0,-4).split('/')
    const page=html.replaceAll('__HUB_OWNER__',owner).replaceAll('__HUB_REPO__',repo)
    const site=tree('100644 blob '+blob('')+'\t.nojekyll\n100644 blob '+blob(page)+'\tindex.html\n')
    const pagesHead=gitId(git(['commit-tree',site,'-m','Initialize Hub GitHub Pages template']))
    check(refs(git,config).empty,'Target changed during initialization')
    guard()
    git(['push','--atomic','--porcelain',config.url,head+':'+ref,pagesHead+':refs/heads/gh-pages'])
    return {profile:config.profile,branch,head,pagesHead}
  })
}
