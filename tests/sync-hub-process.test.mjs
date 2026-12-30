import {test} from 'node:test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import {execFileSync} from 'node:child_process'
import {preflight} from '../plugins/turing-sync/requirements.mjs'
import assert from 'node:assert/strict'
import {supervised} from '../plugins/turing-sync/hub-transport.mjs'
import {setTimeout as pause} from 'node:timers/promises'

test('packaged transport runs real ls-remote offline against only an isolated bare repository',t=>{
  const temp=fs.mkdtempSync(path.join(os.tmpdir(),'sync transport-'))
  t.after(()=>fs.rmSync(temp,{recursive:true,force:true,maxRetries:3}))
  const version=JSON.parse(fs.readFileSync(new URL('../plugins/turing-sync/requirements.json',import.meta.url))).version
  const file=preflight('turing-sync',version,'git_probe')
  const options={cwd:temp,encoding:'utf8',windowsHide:true,
    env:{...Object.fromEntries(Object.entries(process.env).filter(([key])=>!/^GIT_/i.test(key))),
      HOME:temp,USERPROFILE:temp,GIT_ALLOW_PROTOCOL:'file',GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:path.join(temp,'blank')}}
  const repo=path.join(temp,'local.git')
  const wrapper=fileURLToPath(new URL('../plugins/turing-sync/hub-transport.mjs',import.meta.url))
  execFileSync(file,['init','--bare','-q','--template=',repo],options)
  const args=[wrapper,file,'ls-remote','--symref']
  assert.equal(execFileSync(process.execPath,[...args,repo],options),'')
  assert.throws(()=>execFileSync(process.execPath,[...args,path.join(temp,'missing')],{...options,stdio:'pipe'}))
})

test('transport timeout reaps the isolated child and grandchild and leaves the test runner alive',async()=>{
  const program=`
    const child=require('node:child_process').spawn(process.execPath,
      ['-e','console.log(process.pid); setTimeout(()=>{},15000)'],{stdio:['ignore','inherit','inherit']})
    console.log(process.pid)
    setTimeout(()=>{},15000)
  `
  const result=await supervised(process.execPath,['-e',program],1700)
  assert.equal(result.status,124)
  const ids=result.stdout.toString().trim().split(/\s+/).map(Number)
  assert.equal(new Set(ids).size,2)
  for(const pid of ids){
    assert.ok(Number.isSafeInteger(pid)&&pid>1&&pid!==process.pid)
    for(let i=0;i<25;i++){
      try{process.kill(pid,0)}catch(error){assert.equal(error.code,'ESRCH');break}
      await pause(80)
    }
    assert.throws(()=>process.kill(pid,0),{code:'ESRCH'})
  }
})
