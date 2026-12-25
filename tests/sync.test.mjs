import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import {spawnSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {run} from '../plugins/turing-sync/sync.mjs'
const cli=fileURLToPath(new URL('../plugins/turing-sync/sync.mjs',import.meta.url))
function fixture(t) {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'turing sync 测试-'))
  const prev=process.env.TURING_SYNC_HOME
  process.env.TURING_SYNC_HOME=path.join(dir,'state')
  t.after(()=>{
    if(prev===undefined)delete process.env.TURING_SYNC_HOME
    else process.env.TURING_SYNC_HOME=prev
    fs.rmSync(dir,{recursive:true,force:true})
  })
  const root=path.join(dir,'source'), other=path.join(dir,'other')
  for(const item of [root,other]) fs.mkdirSync(item)
  function put(rel,contents) {
    const file=path.join(root,rel)
    fs.mkdirSync(path.dirname(file),{recursive:true})
    fs.writeFileSync(file,contents)
    return file
  }
  return {dir,root,other,put}
}
test('preview, explicit approval, isolation, source changes, retries and rollback', t=>{
  const {root,other,put}=fixture(t)
  const file=put('.agents/skills/brush/SKILL.md','version: 1.1\nPRIVATE_TEXT')
  const before=run('preview',{root})
  const args={root,previewId:before.previewId,confirm:true}
  assert.equal(before.diff.added,1)
  assert.ok(!JSON.stringify(before).includes('PRIVATE_TEXT'))
  assert.equal(run('status',{root}).total,0)
  assert.throws(()=>run('apply',{...args,confirm:false}),/confirmation/)
  assert.throws(()=>run('apply',{...args,root:other}),/mismatch/)
  assert.throws(()=>run('apply',{...args,previewId:'1.x'}),/Expired/)
  assert.equal(run('apply',args).result,'saved')
  assert.equal(run('apply',args).result,'already_applied')
  assert.equal(run('status',{root:other}).total,0)
  assert.equal(run('preview',{root}).changed,false)
  fs.writeFileSync(file,'version: 1.2')
  const modified=run('preview',{root})
  assert.equal(modified.diff.changed,1)
  fs.unlinkSync(file)
  assert.throws(()=>run('apply',{...args,previewId:modified.previewId}),/source changed/)
  const missing=run('preview',{root})
  assert.equal(missing.diff.removed,1)
  assert.equal(run('apply',{...args,previewId:missing.previewId}).revision,2)
  const back=run('preview',{root,rollback:true})
  assert.equal(run('apply',{...args,rollback:true,previewId:back.previewId}).result,'rolled_back')
  assert.equal(run('status',{root,query:'brush'}).items[0].version,'1.1')
  assert.equal(fs.existsSync(file),false)
})
test('workspace references, declared tools, registered projects and pagination',t=>{
  const {root,other,put}=fixture(t)
  put('.codex/tools/tools.manifest.json',JSON.stringify({tools:[{id:'node',dir:'node',pinned:{version:'24'},command:'PRIVATE_TEXT'}]}))
  put('.codex/registries/DEV_PROJECTS_MANIFEST.md','| APP-001 | sync_prototype | 开发/demo | x | Active |')
  put('开发/demo/.codex/agents/test.toml','name="test"')
  put('plugins/brush/.codex-plugin/plugin.json','{"name":"brush","version":"1.2"}')
  const skills=path.join(other,'.agents/skills')
  fs.mkdirSync(path.join(skills,'external'),{recursive:true})
  fs.writeFileSync(path.join(skills,'external/SKILL.md'),'PRIVATE_TEXT')
  fs.mkdirSync(path.join(root,'.agents'))
  fs.symlinkSync(skills,path.join(root,'.agents/skills'),process.platform==='win32'?'junction':'dir')
  const skipped=run('preview',{root})
  assert.equal(skipped.target.skill,undefined)
  const options={root,roots:[other],toolsRoot:other,limit:1}
  const p=run('preview',options)
  assert.equal(p.next,1)
  assert.deepEqual(p.target,{project:1,agent:1,tool:1,plugin:1,skill:1})
  const rest=run('preview',{...options,offset:1,limit:99,previewId:p.previewId})
  assert.equal(rest.items.length,4)
  assert.equal(rest.items.find(x=>x.after.kind==='skill').after.refs.length,1)
  assert.equal(rest.items.find(x=>x.after.kind==='tool').after.status,'missing')
  assert.ok(!JSON.stringify(rest).includes('PRIVATE_TEXT'))
  assert.throws(()=>run('apply',{root,previewId:p.previewId,confirm:true}),/mismatch/)
  assert.throws(()=>run('preview',{root:'relative'}),/Absolute/)
})
test('stdio MCP and stdin CLI work from an unrelated cwd',t=>{
  const {root,put}=fixture(t)
  put('.agents/skills/pen/SKILL.md','PRIVATE_TEXT')
  const exec=(op,input)=>spawnSync(process.execPath,[cli,op],{cwd:root,encoding:'utf8',input})
  const result=exec('preview',JSON.stringify({root}))
  assert.equal(JSON.parse(result.stdout).target.skill,1,result.stderr)
  const frames=['initialize','tools/list','tools/call'].map((method,i)=>JSON.stringify({jsonrpc:'2.0',id:i,method,params:{name:'sync_preview',arguments:{root}}}))
  const reply=exec('mcp',frames.join('\n')+'\n')
  const answers=reply.stdout.trim().split('\n').map(line=>JSON.parse(line).result)
  assert.equal(answers[1].tools.length,41)
  assert.deepEqual(answers[1].tools.map(t=>t.name).filter(n=>n.startsWith('sync_asset_')).sort(),
    ['sync_asset_apply','sync_asset_preview','sync_asset_status'])
  assert.deepEqual(answers[1].tools.map(t=>t.name).filter(n=>n.startsWith('sync_scope_')).sort(),
    ['sync_scope_apply','sync_scope_preview','sync_scope_status'])
  assert.equal(JSON.parse(answers[2].content[0].text).target.skill,1)
})

test('a package index detects indirect file changes without following redirected references',t=>{
  const {root,put}=fixture(t)
  put('plugins/demo/.codex-plugin/plugin.json','{"name":"demo","version":"1.0.0"}')
  put('plugins/demo/skills/check/SKILL.md','entry')
  const file=put('plugins/demo/skills/check/references/mesh.md','example')
  const index=ref=>put('plugins/demo/skill-index.json',JSON.stringify({skills:[{skillId:'check',files:[{path:ref}]}]}))
  index('references/mesh.md')
  const first=run('preview',{root})
  run('apply',{root,previewId:first.previewId,confirm:true})
  fs.writeFileSync(file,'second')
  assert.equal(run('preview',{root}).diff.changed,1)
  fs.linkSync(file,path.join(root,'other.md'))
  assert.throws(()=>run('preview',{root}),/Invalid Skill reference/)
  index('../other.md')
  assert.throws(()=>run('preview',{root}),/Invalid Skill reference/)
})
