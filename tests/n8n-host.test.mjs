import {test} from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {spawnSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'

test('installed host requires unambiguous project, enabled Development, assigned automation and packs grant, even offline',t=>{
 const repo=fileURLToPath(new URL('../',import.meta.url))
 const temp=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'n8n-scope-')))
 t.after(()=>fs.rmSync(temp,{recursive:true,force:true,maxRetries:4}))
 const make=(...parts)=>{const p=path.join(temp,...parts);fs.mkdirSync(p,{recursive:true});return p}
 const home=make('home'),root=make('project'),codex=make('codex')
 const env={...process.env,HOME:home,USERPROFILE:home,CODEX_HOME:codex,TURING_SYNC_HOME:make('sync'),
  TURING_KEEPER_HOME:make('keeper'),TURING_CATALOG_HOME:make('catalog'),TURING_DISTILL_HOME:make('distill'),
  TURING_TEMP_ROOT:make('work'),DEV_ROOT:make('dev'),TOOLS_ROOT:make('tools'),GIT_ALLOW_PROTOCOL:'file',
  HTTP_PROXY:'http://127.0.0.1:1',HTTPS_PROXY:'http://127.0.0.1:1',GIT_TERMINAL_PROMPT:'0'}
 delete env.TURING_N8N_TOKEN
 const catalog=make('codex','.tmp','marketplaces','restart-toolset')
 const packages=['turing-sync','turing-mcp','turing-development'],cache={}
 fs.cpSync(path.join(repo,'.agents/plugins'),path.join(catalog,'.agents/plugins'),{recursive:true})
 for(const {name} of JSON.parse(fs.readFileSync(path.join(catalog,'.agents/plugins/marketplace.json'),'utf8')).plugins){
  const source=path.join(repo,'plugins',name)
  fs.cpSync(source,path.join(catalog,'plugins',name),{recursive:true})
  if(!packages.includes(name))continue
  const {version}=JSON.parse(fs.readFileSync(path.join(source,'.codex-plugin/plugin.json'),'utf8'))
  cache[name]=make('codex','plugins/cache/restart-toolset',name,version)
  fs.cpSync(source,cache[name],{recursive:true})
 }
 function config(disable){
  const marketplace='[marketplaces.restart-toolset]\nsource_type = "git"\nsource = "https://github.com/CaptainRex0428/RestArtToolSet.git"\nref = "main"\nlast_updated = "2026-12-24T01:00:00Z"\n'
  fs.writeFileSync(path.join(codex,'config.toml'),marketplace+packages.map(name=>'[plugins."'+name+'@restart-toolset"]\nenabled = '+(name!==disable)+'\n').join('')+
    "[projects.'"+root+"']\ntrust_level = \"trusted\"\n")
 }
 config()
 function run(args,data){
  const result=spawnSync(process.execPath,args,{env,cwd:home,input:JSON.stringify(data),encoding:'utf8',windowsHide:true,timeout:45000})
  assert.ifError(result.error)
  return JSON.parse(result.status===0?result.stdout:result.stderr)
 }
 const projectId='alpha',scope={projectId,root}
 const host=()=>run([path.join(cache['turing-mcp'],'n8n-run.mjs')],{...scope,query:'n8n instance',request:{action:'plan'}})
 function change(action,values){
  const args={action,projectId,...values},file=path.join(cache['turing-sync'],'sync.mjs')
  const preview=run([file,'private_preview'],args)
  assert.ok(preview.previewId,JSON.stringify(preview))
  const saved=run([file,'private_apply'],{...args,previewId:preview.previewId,confirm:true})
  assert.ok(!saved.error,JSON.stringify(saved))
 }
 assert.ok(host().error)
 change('link',{sidebarId:'side-alpha',name:projectId,roots:[root],packages:['turing-sync','turing-mcp'],items:[]})
 change('assign',{packages,items:['skill:turing-automation']})
 change('authorize',{grants:['mcp','sync','packs']})
 const response=host()
 assert.equal(response.result?.status,'offline',JSON.stringify(response))
 config('turing-development')
 assert.ok(host().error)
 config()
 change('assign',{packages,items:['exclude:turing-automation']})
 assert.ok(host().error)
 change('assign',{packages,items:[]})
 change('authorize',{grants:['mcp','sync']})
 assert.ok(host().error)
 assert.ok(!fs.existsSync(path.join(home,'.turing/toolset/n8n-receipts')))
})
