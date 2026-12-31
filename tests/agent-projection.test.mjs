import {test} from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import {reconcileAgents,agentRole} from '../plugins/turing-sync/agent-projection.mjs'
import {buildIndex,resolveAgent} from '../plugins/turing-sync/skill-index.mjs'
import {privateSettings} from '../plugins/turing-sync/private-settings.mjs'

const {join}=path,repo=fileURLToPath(new URL('../',import.meta.url))
const pluginId='turing-three-d',skillId='three-d-model-review',agentId='geometry-check'
const cfg='[marketplaces.restart-toolset]\nsource_type="git"\nsource="CaptainRex0428/RestArtToolSet"\n[plugins."turing-three-d@restart-toolset"]\nenabled = '
const instructions='Inspect the fixture mesh without editing.'
export function provision(codex,version=1){
  const source=join(codex,'.tmp/marketplaces/restart-toolset/plugins',pluginId)
  const pack=JSON.parse(fs.readFileSync(join(source,'pack.json')))
  const dest=join(source,'skills',skillId,'references/agent-templates',agentId)
  fs.mkdirSync(dest,{recursive:true})
  const raw='name = "'+agentId+'"\ndescription = "Review the mesh"\ndeveloper_instructions = \'\'\'\n'+instructions+' Revision '+version+'.\n\'\'\'\n'
  fs.writeFileSync(join(dest,'v'+version+'.toml.txt'),raw)
  const index=buildIndex(source)
  fs.writeFileSync(join(source,'skill-index.json'),JSON.stringify(index,null,2)+'\n')
  const cache=join(codex,'plugins/cache/restart-toolset',pluginId,pack.version)
  fs.cpSync(source,cache,{recursive:true})
  const {sha256}=index.skills.find(s=>s.skillId===skillId).files.find(f=>f.template?.current)
  return {pluginId,pluginVersion:pack.version,skillId,agentId,version,sha256}
}
test('global discovery is inert and resolution checks the live project, package, assignment and bytes',async t=>{
  const dir=fs.mkdtempSync(join(os.tmpdir(),'agent-projection-'))
  const prev={...process.env},home=join(dir,'profile'),codex=join(home,'codex'),root=join(dir,'sample')
  const env={HOME:home,USERPROFILE:home,CODEX_HOME:codex,TURING_TEMP_ROOT:join(dir,'tmp'),TURING_SYNC_HOME:join(home,'sync'),TURING_KEEPER_HOME:join(home,'keeper')}
  Object.assign(process.env,env)
  t.after(()=>{
    for(const key of Object.keys(env))if(key in prev)process.env[key]=prev[key];else delete process.env[key]
    fs.rmSync(dir,{recursive:true,force:true,maxRetries:5})
  })
  fs.mkdirSync(root,{recursive:true})
  const market=join(codex,'.tmp/marketplaces/restart-toolset')
  for(const file of ['.agents/plugins','plugins/'+pluginId])fs.cpSync(join(repo,file),join(market,file),{recursive:true})
  const enable=flag=>fs.writeFileSync(join(codex,'config.toml'),cfg+flag+'\n')
  enable(true)
  const ref=provision(codex)
  const file=join(codex,'agents',agentRole(ref)+'.toml')
  const inspect=()=>fs.readFileSync(file,'utf8')
  assert.equal(reconcileAgents().created,5)
  const ta=fs.readdirSync(join(codex,'agents')).filter(n=>n.startsWith('turing-turingta-'))
  assert.equal(ta.length,4)
  for(const name of ta)assert.ok(fs.readFileSync(join(codex,'agents',name),'utf8').includes('sandbox_mode = "read-only"'))
  assert.ok(!inspect().includes('sandbox_mode'))
  assert.ok(inspect().includes('turing_agent_resolve')&&!inspect().includes(instructions))
  assert.throws(()=>resolveAgent({...ref,root}))
  const projectId='alpha'
  async function configure(data){
    const {previewId}=await privateSettings('private_preview',data)
    await privateSettings('private_apply',{...data,previewId,confirm:true})
  }
  const link={action:'link',projectId,sidebarId:'suite',name:'Sample',roots:[root],packages:[pluginId,'turing-mcp','turing-sync'],items:[]}
  await configure(link)
  assert.throws(()=>resolveAgent({...ref,root,projectId}))
  await configure({action:'authorize',projectId,grants:['mcp','sync','packs']})
  assert.ok(resolveAgent({...ref,root}).content.includes(instructions))
  assert.throws(()=>resolveAgent({...ref,root,projectId:'other'}))
  assert.throws(()=>resolveAgent({...ref,root,sha256:'b'.repeat(64)}))
  await configure({...link,projectId:'other',sidebarId:'second'})
  assert.throws(()=>resolveAgent({...ref,root}))
  await configure({action:'remove',projectId:'other',mode:'unmanage'})
  assert.equal(resolveAgent({...ref,root}).projectId,projectId)
  assert.throws(()=>resolveAgent({...ref,root,projectId:'other'}))
  const next=provision(codex,2)
  assert.equal(reconcileAgents().updated,1)
  assert.throws(()=>resolveAgent({...ref,root}))
  assert.ok(resolveAgent({...next,root}).content.includes('Revision 2'))
  enable(false)
  assert.equal(reconcileAgents().removed,5)
  assert.deepEqual(fs.readdirSync(join(codex,'agents')),[])
  assert.throws(()=>resolveAgent({...next,root}))
  enable(true)
  fs.writeFileSync(file,'name = "handmade"\n')
  assert.equal(reconcileAgents().status,'partial')
  assert.equal(inspect(),'name = "handmade"\n')
  fs.unlinkSync(file)
  assert.equal(reconcileAgents().created,1)
  const cache=join(codex,'plugins/cache/restart-toolset',pluginId,ref.pluginVersion)
  fs.appendFileSync(join(cache,'skill-index.json'),' ')
  assert.throws(()=>resolveAgent({...next,root}))
  assert.equal(reconcileAgents().removed,5)
  assert.deepEqual(fs.readdirSync(join(codex,'agents')),[])
  assert.ok(!fs.existsSync(join(root,'.codex')))
})
