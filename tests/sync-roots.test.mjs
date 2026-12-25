import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import {spawnSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
const cli=fileURLToPath(new URL('../plugins/turing-sync/sync.mjs',import.meta.url))
function machine(t) {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'sync-machine-'))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  const [home,root,tmp,dev,tools,other]=['home','workspace','tmp','dev','tools','other'].map(name=>{
    const p=path.join(dir,name)
    fs.mkdirSync(p)
    return p
  })
  const env={...process.env,HOME:home,USERPROFILE:home,TEMP:tmp,TMP:tmp,TMPDIR:tmp,TURING_SYNC_HOME:path.join(dir,'index')}
  for(const k of Object.keys(env))if(/^(DEV|TOOLS|TURING_TEMP)_ROOT$/i.test(k))delete env[k]
  function exec(args,input) {
    return spawnSync(process.execPath,args,{cwd:root,encoding:'utf8',env,input})
  }
  assert.equal(exec(['-p',"require('os').homedir()"],'').stdout.trim(),home)
  function call(op,args={},error) {
    const {status,stdout,stderr}=exec([cli,op],JSON.stringify(args))
    if(error) {
      assert.equal(status,1,stdout)
      assert.match(stderr,error)
    } else {
      assert.equal(status,0,stderr)
      return JSON.parse(stdout)
    }
  }
  function approve(patch) {
    return {...patch,previewId:call('roots_preview',patch).previewId,confirm:true}
  }
  return {env,root,home,tmp,dev,tools,other,file:path.join(home,'.turing/bindings.json'),call,approve,exec}
}

test('machine bindings are local, explicit, atomic and preserve unrelated settings',t=>{
  const {call,approve,exec,env,file,dev,tools,other}=machine(t)
  const patch={DEV_ROOT:dev,TOOLS_ROOT:tools}
  assert.equal(call('roots_status').DEV_ROOT.source,'unbound')
  const plan=call('roots_preview',patch)
  assert.deepEqual(plan.before,call('roots_status'))
  assert.equal(plan.before.valid,false)
  assert.equal(plan.after.valid,true)
  const args=approve(patch)
  assert.ok(!fs.existsSync(path.dirname(file)))
  call('roots_apply',{...args,confirm:false},/confirmation/)
  call('roots_apply',{...args,DEV_ROOT:other},/changed/)
  call('roots_apply',{...args,previewId:'1.x'},/Expired/)
  const saved=call('roots_apply',args)
  assert.equal(saved.result,'saved')
  assert.deepEqual(saved.after,plan.after)
  assert.deepEqual(saved.after,call('roots_status'))
  const stored=JSON.parse(fs.readFileSync(file))
  assert.equal(call('roots_status').TOOLS_ROOT.source,'file')
  const update=approve({DEV_ROOT:other})
  fs.writeFileSync(file,'\uFEFF'+JSON.stringify({...stored,SCRATCH_ROOT:'PRIVATE_TEXT'}))
  call('roots_apply',update,/changed/)
  const next=approve({DEV_ROOT:other})
  fs.writeFileSync(file+'.lock','')
  call('roots_apply',next,/EEXIST/)
  fs.unlinkSync(file+'.lock')
  env.DEV_ROOT=dev
  call('roots_apply',next,/changed/)
  const out=call('roots_apply',approve({DEV_ROOT:other}))
  assert.equal(out.after.DEV_ROOT.overridden,true)
  assert.equal(out.after.DEV_ROOT.effective,dev)
  assert.equal(JSON.parse(fs.readFileSync(file)).SCRATCH_ROOT,'PRIVATE_TEXT')
  assert.equal(out.after.TOOLS_ROOT.stored,stored.TOOLS_ROOT)
  const mcp=exec([cli,'mcp'],JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'sync_roots_status'}})+'\n')
  assert.deepEqual(JSON.parse(JSON.parse(mcp.stdout).result.content[0].text),out.after)
  assert.ok(!mcp.stdout.includes('PRIVATE_TEXT'))
})

test('invalid roots and unsafe binding targets fail closed',t=>{
  const {call,home,root,tmp,dev,file,other}=machine(t)
  const cloud=path.join(home,'BaiduSyncdisk')
  fs.mkdirSync(cloud)
  for(const p of [root,tmp,home,cloud,path.parse(dev).root,'relative'])call('roots_preview',{DEV_ROOT:p},/Disallowed|Absolute|project directory/)
  call('roots_preview',{DEV_ROOT:dev,TOOLS_ROOT:dev},/separate/)
  call('roots_preview',{DEV_ROOT:dev,file:'elsewhere'},/Unexpected/)
  fs.symlinkSync(other,path.dirname(file),process.platform==='win32'?'junction':'dir')
  call('roots_preview',{DEV_ROOT:dev},/Unsafe/)
  fs.unlinkSync(path.dirname(file))
  fs.mkdirSync(path.dirname(file))
  fs.writeFileSync(file,'{')
  call('roots_preview',{DEV_ROOT:dev},/Invalid JSON/)
  fs.linkSync(file,path.join(other,'copy'))
  call('roots_preview',{DEV_ROOT:dev},/Unsafe/)
})

test('saved roots require opt-in and revalidation at index apply',t=>{
  const {call,approve,root,dev,tools,other,env}=machine(t)
  call('preview',{root,useDevRoot:true},/Missing DEV_ROOT/)
  fs.mkdirSync(path.join(root,'.codex/tools'),{recursive:true})
  fs.mkdirSync(path.join(root,'.codex/registries'))
  fs.writeFileSync(path.join(root,'.codex/tools/tools.manifest.json'),'{"tools":[{"id":"node","dir":"node"}]}')
  fs.writeFileSync(path.join(root,'.codex/registries/DEV_PROJECTS_MANIFEST.md'),'| APP-001 | git | ${DEV_ROOT}/demo | x | x | x | x | x | x |')
  fs.mkdirSync(path.join(dev,'demo'))
  fs.mkdirSync(path.join(tools,'node'))
  call('roots_apply',approve({DEV_ROOT:dev,TOOLS_ROOT:tools}))
  assert.deepEqual(call('preview',{root}).items.map(i=>i.after.status),['declared','declared'])
  const scope={root,useDevRoot:true,useToolsRoot:true}
  call('preview',{...scope,devRoot:dev},/Choose either/)
  const p=call('preview',scope)
  assert.deepEqual(p.items.map(i=>i.after.status),['directory','directory'])
  env.DEV_ROOT=other
  call('apply',{...scope,previewId:p.previewId,confirm:true},/mismatch/)
  assert.equal(call('status',{root}).revision,0)
})

test('plugin temporary workspace is local, optional, separate and protected from Git and synced projects',t=>{
  const {call,approve,file,env,dev,tools,other,root,home}=machine(t)
  const defaults=call('temp_status')
  assert.equal(defaults.TURING_TEMP_ROOT.source,'default')
  assert.equal(defaults.valid,true)
  assert.equal(defaults.exists,false)
  const pair={DEV_ROOT:dev,TOOLS_ROOT:tools}
  call('roots_apply',approve(pair))
  const original=JSON.parse(fs.readFileSync(file))
  const make=value=>({TURING_TEMP_ROOT:value})
  const plan=value=>call('temp_preview',make(value))
  const args=value=>({...make(value),previewId:plan(value).previewId,confirm:true})
  const dir=path.join(other,'working')
  const first=args(dir)
  assert.equal(fs.existsSync(dir),false)
  call('temp_apply',{...first,confirm:false},/TEMP_INPUT/)
  call('temp_apply',{...first,TURING_TEMP_ROOT:other},/TEMP_STALE/)
  assert.equal(call('temp_apply',first).result,'saved')
  assert.equal(fs.existsSync(dir),false)
  assert.deepEqual(JSON.parse(fs.readFileSync(file,'utf8')),{...original,...make(dir)})
  assert.equal(call('roots_status').valid,true)
  call('roots_preview',{DEV_ROOT:other},/TEMP_UNSAFE/)
  call('roots_move_preview',{DEV_ROOT:other},/TEMP_UNSAFE|MOVE_/)
  for(const bad of [dev,tools,path.join(dev,'cache'),path.join(other,'OneDrive'),home,'relative']){
    call('temp_preview',make(bad),/TEMP_UNSAFE/)
  }
  for(const kind of ['file','dir']){
    const nested=path.join(root,kind)
    fs.mkdirSync(nested)
    if(kind==='file')fs.writeFileSync(path.join(nested,'.git'),'gitdir: external')
    else fs.mkdirSync(path.join(nested,'.git'))
    call('temp_preview',make(path.join(nested,'work')),/TEMP_UNSAFE/)
  }
  const link=path.join(other,'linked')
  fs.symlinkSync(root,link,process.platform==='win32'?'junction':'dir')
  call('temp_preview',make(link),/TEMP_UNSAFE/)
  env.TURING_TEMP_ROOT=path.join(other,'override')
  assert.equal(call('temp_status').TURING_TEMP_ROOT.overridden,true)
  assert.equal(call('temp_apply',args(null)).after.TURING_TEMP_ROOT.source,'environment')
  delete env.TURING_TEMP_ROOT
  assert.deepEqual(call('temp_status'),defaults)
  assert.deepEqual(JSON.parse(fs.readFileSync(file,'utf8')),original)
})
