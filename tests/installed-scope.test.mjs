import {test} from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {enabled} from '../plugins/turing-manager/installed.mjs'

test('checking a single companion still compares live files without reading the TA archive',t=>{
  const dir=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'ta-companion-')))
  const home=process.env.CODEX_HOME
  process.env.CODEX_HOME=dir
  t.after(()=>{
    if(home===undefined)delete process.env.CODEX_HOME
    else process.env.CODEX_HOME=home
    fs.rmSync(dir,{recursive:true,force:true})
  })
  const repo=path.join(dir,'.tmp/marketplaces/restart-toolset')
  const ids=['turing-sync','turing-keeper','turing-manager','turing-mcp','turing-three-d']
  const put=(root,rel,body)=>{
    const f=path.join(root,rel)
    fs.mkdirSync(path.dirname(f),{recursive:true})
    fs.writeFileSync(f,typeof body==='string'?body:JSON.stringify(body))
  }
  const plugins=ids.map(name=>({name,source:{source:'local',path:'./plugins/'+name},policy:{installation:'AVAILABLE',authentication:'ON_INSTALL'}}))
  put(repo,'.agents/plugins/marketplace.json',{name:'restart-toolset',plugins})
  const version='1.0.0'
  const installed=name=>path.join(dir,'plugins/cache/restart-toolset',name,version)
  for(const name of ids){
    for(const root of [path.join(repo,'plugins',name),installed(name)]){
      put(root,'.codex-plugin/plugin.json',{name,version})
      put(root,'requirements.json',{schema:1,plugin:name,version})
      put(root,'.mcp.json',{})
      put(root,name.slice(7)+'.mjs','')
    }
  }
  const cfg=['[marketplaces.restart-toolset]','source_type = "git"','source = "https://github.com/CaptainRex0428/RestArtToolSet.git"','ref = "main"',
    ...ids.flatMap(id=>['[plugins."'+id+'@restart-toolset"]','enabled = true'])].join('\n')
  put(dir,'config.toml',cfg)
  const read=t.mock.method(fs,'readFileSync')
  assert.equal(enabled('sync').version,version)
  assert.equal(enabled('keeper').version,version)
  assert.equal(enabled('three-d'),undefined)
  assert.ok(!read.mock.calls.some(c=>String(c.arguments[0]).includes('turing-three-d')))
  put(installed('turing-sync'),'sync.mjs','changed')
  assert.equal(enabled('sync'),undefined)
  assert.equal(enabled('keeper').version,version)
  put(dir,'config.toml',cfg.replaceAll('enabled = true','enabled = false'))
  assert.equal(enabled('keeper'),undefined)
})
