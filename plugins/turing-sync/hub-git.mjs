import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import {branch,checkKey} from './hub-profile.mjs'
import child from 'node:child_process'
import {check} from './scan.mjs'
import {safe,identifier,projectEntry,envelope,digest} from './exchange.mjs'

const ref = 'refs/heads/'+branch
const limit = 4*1024*1024
const invalid = 'Unexpected public Hub index'
export const oid = /^[a-f0-9]{40}$/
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
function runner(cwd,config) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([k])=>!/^GIT_/i.test(k)))
  Object.assign(env,{
    GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:path.join(cwd,'empty.gitconfig'),GIT_TERMINAL_PROMPT:'0',
    GIT_ALLOW_PROTOCOL:config.url.startsWith('https:')?'https':'ssh',GIT_SSH_VARIANT:'ssh',
    GIT_AUTHOR_NAME:'RestArtToolSet',GIT_COMMITTER_NAME:'RestArtToolSet',
    GIT_AUTHOR_EMAIL:'CaptainRex0428@users.noreply.github.com',GIT_COMMITTER_EMAIL:'CaptainRex0428@users.noreply.github.com'
  })
  let ssh='ssh'
  if (process.platform==='win32' && process.env.ProgramFiles) {
    const bin = path.join(process.env.ProgramFiles,'Git/usr/bin').replaceAll('\\','/')
    if (fs.existsSync(bin+'/ssh.exe') && fs.existsSync(bin+'/bash.exe')) {
      env.SHELL=bin+'/bash.exe'
      ssh='"'+bin+'/ssh.exe"'
    }
  }
  env.GIT_SSH_COMMAND=ssh+' -o BatchMode=yes -o ConnectTimeout=10 -o StrictHostKeyChecking=yes'
  if (config.keyPath) {
    checkKey(config.keyPath)
    env.HUB_SSH_KEY=config.keyPath.replaceAll('\\','/')
    env.GIT_SSH_COMMAND+=' -o IdentitiesOnly=yes -i "$HUB_SSH_KEY"'
  }
  if (config.url.startsWith('https:')) {
    Object.assign(env,{GCM_INTERACTIVE:'never',GCM_PROVIDER:'generic'})
    if (process.platform==='win32') env.GCM_CREDENTIAL_STORE='wincredman'
    const settings={'credential.helper':'manager','credential.username':'x-access-token','credential.useHttpPath':'true','http.followRedirects':'false'}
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
      const stderr=String(result.stderr||'')
      const issue=/authentication failed|permission denied \(publickey|could not read username|access denied|HTTP (?:401|403)|returned error: (?:401|403)/i.test(stderr)
        ? 'GIT_AUTH: 请检查仓库权限和本机凭据。'
        : result.error?.code==='ETIMEDOUT'||/could not resolve|network is unreachable|connection timed out|failed to connect/i.test(stderr)
          ? 'GIT_NETWORK: 请检查网络和主机连接。'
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
    check(/^[a-f0-9]{40}([a-f0-9]{40})?$/.test(commit) && commit.slice(0,40)===expected,'Non-linear Hub history')
    if (expected===prior) found=true
    expected=commit.slice(40)
    const line=log[i+1]
    check(expected ? /^:100644 100644 [a-f0-9]{40} [a-f0-9]{40} M\thub\/index\.json$/.test(line)
      : /^:000000 100644 0{40} [a-f0-9]{40} A\thub\/index\.json$/.test(line),'Unexpected Hub tree or links')
  }
  check(!expected && found,'Hub history changed. Review manually.')
}
function bare(config,task) {
  const temp=fs.mkdtempSync(path.join(os.tmpdir(),'restart-hub-'))
  const git=runner(temp,config)
  try {
    git(['init','--bare','--template=','--object-format=sha1','.'])
    return task(git)
  } finally {
    fs.rmSync(temp,{recursive:true,force:true,maxRetries:3})
  }
}
export function withHub(config,prior,task) {
  const target=config.url
  return bare(config,git=>{
    git(['fetch','--no-tags','--no-recurse-submodules',target,ref])
    const head=gitId(git(['rev-parse','--verify','FETCH_HEAD^{commit}']))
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
      git(['push','--porcelain',target,commit+':'+ref])
      return commit
    }
    return task(head,items,push)
  })
}

function refs(git,config) {
  const output=git(['ls-remote',config.url])
  const lines=output.split(/\r?\n/)
  return {profile:config.profile,branches:lines.filter(line=>line.includes('\trefs/heads/')).length,tags:lines.filter(line=>line.includes('\trefs/tags/')&&!line.endsWith('^{}')).length,empty:output.trim()==='',hub:output.split(/\r?\n/).some(line=>line.endsWith('\t'+ref))}
}
export function probe(config) {
  return bare(config,git=>refs(git,config))
}
export function bootstrap(config,guard) {
  return bare(config,git=>{
    check(refs(git,config).empty,'Not an empty GitHub repository')
    const template=new URL('./template/index.html',import.meta.url)
    check(fs.lstatSync(new URL('./template/',import.meta.url)).isDirectory() && fs.lstatSync(template).isFile(),'Invalid Hub template')
    const html=fs.readFileSync(template,'utf8')
    check(html.includes('__HUB_OWNER__') && html.includes('__HUB_REPO__') && Buffer.byteLength(html)<=limit,'Missing Hub template fields')
    const [owner,repo]=config.url.replace(/^.*github\.com[:/]/,'').slice(0,-4).split('/')
    const page=html.replaceAll('__HUB_OWNER__',owner).replaceAll('__HUB_REPO__',repo)
    const blob=content=>gitId(git(['hash-object','-w','--stdin'],content))
    const tree=lines=>gitId(git(['mktree'],lines))
    const index=tree('100644 blob '+blob('{"schema":1,"items":[]}')+'\tindex.json\n')
    const root=tree('040000 tree '+index+'\thub\n')
    const site=tree('100644 blob '+blob('')+'\t.nojekyll\n100644 blob '+blob(page)+'\tindex.html\n')
    const head=gitId(git(['commit-tree',root,'-m','Initialize public Hub index']))
    const pagesHead=gitId(git(['commit-tree',site,'-m','Initialize Hub GitHub Pages template']))
    guard()
    check(refs(git,config).empty,'Target changed during initialization')
    git(['push','--atomic','--porcelain',config.url,head+':'+ref,pagesHead+':refs/heads/gh-pages'])
    return {profile:config.profile,branch,head,pagesHead}
  })
}
