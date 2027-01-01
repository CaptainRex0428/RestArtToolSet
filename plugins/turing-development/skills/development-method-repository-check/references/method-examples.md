# 仓库完整性检查的正反例

将整段代码保存为独立的 .mjs 文件，用 Node.js 22.13 或更高版本运行。示例使用合成数据，断言通过后仍须用[实际输入](./method.md)复核。

```js
import assert from 'node:assert/strict'

import {devNull} from 'node:os'
import {posix} from 'node:path'
export function auditRepository({tracked,present,release,sources}){
  const valid=s=>typeof s==='string'&&s.trim()&&!s.startsWith('/')&&!/[:\\\0]/.test(s)&&
    s.split('/').every(p=>p&&p!=='.'&&p!=='..')
  const index=new Set(tracked),files=new Set(present),findings=[]
  const issue=(kind,file,target)=>findings.push({kind,file,target})
  for(const name of [...tracked,...present,...release,...Object.keys(sources)])if(!valid(name))throw Error('path')
  for(const name of index)if(!files.has(name))issue('missing',name)
  for(const name of files)if(!index.has(name)&&/\.(?:[cm]?[jt]sx?|py|gd|h|cpp|cs|rs|go)$/i.test(name))issue('untracked',name)
  for(const name of release)if(!index.has(name)||!files.has(name))issue('release-gap',name)
  for(const name of files){
    if(!/\.[cm]?[jt]sx?$/i.test(name))continue
    const body=sources[name]
    if(typeof body!=='string'){issue('unread',name);continue}
    for(const line of body.split(/\r?\n/)){
      if(/^\s*\/\//.test(line))continue
      const declaration=/(?:^\s*(?:import|export)\s+(?:[^'"]*?\bfrom\s*)?|\b(?:import|require)\s*\(\s*)['"]([^'"]+)['"]/g
      const refs=[...line.matchAll(declaration)]
      if(!refs.length&&/\b(?:import|require)\b|\bexport\b.*\bfrom\b/.test(line))issue('review',name)
      for(const [,ref] of refs){
        if(ref.startsWith('node:'))continue
        if(!/^\.{1,2}\//.test(ref)){issue('review',name,ref);continue}
        const path=posix.join(posix.dirname(name),ref)
        if(!valid(path))issue('outside',name,ref)
        else if(!files.has(path))issue('dangling',name,path)
        else if(!index.has(path))issue('local-only',name,path)
      }
    }
  }
  return findings
}

import fs from 'node:fs'
import path from 'node:path'
import {execFileSync} from 'node:child_process'
import {pathToFileURL} from 'node:url'

export function inspectCheckout(root,manifest,folder){
  const check=(ok,issue)=>{if(!ok)throw Error(issue)}
  const native=p=>fs.realpathSync.native(p)
  check(typeof root==='string'&&path.isAbsolute(root)&&native(root)===path.resolve(root)&&
    !/^[\\/]{2}/.test(root)&&path.parse(root).root!==path.resolve(root),'invalid root')
  root=path.resolve(root)
  const safe=name=>typeof name==='string'&&name.length<400&&!/[:\x00-\x1f\x5c]/.test(name)&&
    name.split('/').every(p=>p&&p!=='.'&&p!=='..'&&!/[ .]$/.test(p)&&!/^\.git$/i.test(p))
  const privateName=/(?:^|[._/-])(?:env|passw(?:or)?d|tokens?|keys?|secrets?|credentials?|private|auth|id_rsa|node_modules|vendor)(?:$|[._/-])/i
  check(/^release(?:-[a-z0-9_-]+)?\.json$/i.test(manifest)&&!privateName.test(manifest)&&
    /^[a-z][\w-]*$/i.test(folder)&&!privateName.test(folder),'select a source directory and release manifest')
  function local(name){
    check(safe(name),'invalid relative name')
    let p=root,st
    for(const part of name.split('/')){
      p=path.join(p,part)
      st=fs.lstatSync(p,{throwIfNoEntry:false})
      if(!st)return null
      check(!st.isSymbolicLink()&&native(p)===p,'link')
    }
    check(st.isFile()&&st.nlink===1,'not a regular file')
    return {p,st}
  }
  let budget=8000000
  function read(item){
    const {p,st}=item
    check(st.size<=512000&&(budget-=st.size)>=0,'scan limit')
    const fd=fs.openSync(p,fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW||0))
    try{
      const now=fs.fstatSync(fd)
      check(now.isFile()&&now.nlink===1&&now.dev===st.dev&&now.ino===st.ino&&now.size===st.size&&native(p)===p,'changed')
      return fs.readFileSync(fd,'utf8')
    }finally{fs.closeSync(fd)}
  }
  const metadata=path.join(root,'.git')
  check(fs.lstatSync(metadata).isDirectory()&&native(metadata)===metadata,'ordinary checkout only')
  for(const key of ['config','index','HEAD']){
    const p=path.join(metadata,key)
    check(fs.lstatSync(p).isFile()&&native(p)===p,'metadata')
  }
  const env=Object.fromEntries(['SystemRoot','PATH','Path','TEMP','TMP'].filter(k=>process.env[k]).map(k=>[k,process.env[k]]))
  Object.assign(env,{GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:process.platform==='win32'?'NUL':devNull,
    GIT_TERMINAL_PROMPT:'0',GIT_OPTIONAL_LOCKS:'0',GIT_ALLOW_PROTOCOL:''})
  const list=(...args)=>execFileSync('git',['-C',root,'-c','core.fsmonitor=false','-c','core.untrackedCache=false',
    'ls-files','-z',...args,'--',folder+'/',manifest],{encoding:'utf8',env,windowsHide:true,
    timeout:10000,maxBuffer:2000000,stdio:['ignore','pipe','pipe']}).split('\0').filter(Boolean)
  const tracked=list(),other=list('--others','--exclude-standard')
  const file=local(manifest)
  check(file,'missing manifest')
  const release=JSON.parse(read(file))
  check(Array.isArray(release)&&release.length&&release.every(p=>safe(p)&&p.startsWith(folder+'/')&&!privateName.test(p)),'release list')
  for(const name of new Set(release))local(name)
  const present=[],sources=Object.create(null)
  for(const name of new Set([...tracked,...other])){
    if(!safe(name)||privateName.test(name))throw Error('restricted source selection')
    const entry=local(name)
    if(!entry)continue
    present.push(name)
    if(/\.[cm]?[jt]sx?$/i.test(name))sources[name]=read(entry)
  }
  return auditRepository({tracked,present,release:[manifest,...release],sources})
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const [mode,root,manifest,folder]=process.argv.slice(2)
  if(mode==='--inspect'){
    try{
      const issues=inspectCheckout(root,manifest,folder)
      console.log(JSON.stringify(issues))
      if(issues.length)process.exitCode=1
    }catch{console.error('Check authorization, ordinary Git checkout and safe input paths.');process.exitCode=2}
  }
}

const files=['src/app.mjs','lib.mjs']
const input={tracked:files,present:files,release:files,sources:{'src/app.mjs':"import {x} from '../lib.mjs'",'lib.mjs':'export const x=1'}}
assert.deepEqual(auditRepository(input),[])
const kinds=patch=>auditRepository({...input,...patch}).map(f=>f.kind)
assert.deepEqual(kinds({present:[files[0]]}),['missing','release-gap','dangling'])
assert.deepEqual(kinds({tracked:[files[0]]}),['untracked','release-gap','local-only'])
assert.ok(kinds({sources:{'src/app.mjs':"require('../../other.js')"}}).includes('outside'))
assert.ok(kinds({sources:{'src/app.mjs':'import(name)'}}).includes('review'))
assert.throws(()=>auditRepository({...input,release:['../other']}))
```
