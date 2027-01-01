import {test} from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {agentRole,reviewRole,currentTemplate,reconcileAgents} from '../plugins/turing-sync/agent-projection.mjs'
import {reconcileAgents as manager} from '../plugins/turing-manager/agent-projection.mjs'
import {reconcileAgents as gateway} from '../plugins/turing-mcp/agent-projection.mjs'
import {checkedIndex,findSkills,resolveAgent} from '../plugins/turing-sync/skill-index.mjs'
import {privateSettings} from '../plugins/turing-sync/private-settings.mjs'
import {routingCandidates} from '../plugins/turing-sync/routing.mjs'
import {route,plan} from '../plugins/turing-mcp/routing.mjs'
import {registry} from '../plugins/turing-mcp/registry.mjs'

const repo=fileURLToPath(new URL('../',import.meta.url))
const pluginId='turing-development',skillId='web-method-acceptance',agentId='web-acceptance-reviewer'
const query='请修改 '+agentId
const projectId='alpha'
const packages=[pluginId,'turing-three-d','turing-mcp','turing-sync']

test('only the exact web reviewer is sandboxed, independent of the request to edit',()=>{
  const role={pluginId,skillId,agentId}
  assert.equal(reviewRole(role),true)
  for(const key of Object.keys(role))assert.equal(reviewRole({...role,[key]:role[key]+'-other'}),false)
  assert.equal(reviewRole({pluginId:'turing-three-d',skillId:'turingta-review'}),true)
  assert.throws(()=>currentTemplate(pluginId,skillId,{name:agentId,current:true}))
  assert.throws(()=>currentTemplate(pluginId,skillId,{name:agentId,current:true,readOnlyCurrent:true}))
  assert.throws(()=>currentTemplate(pluginId,skillId+'-other',{name:agentId,readOnlyCurrent:true}))
  const projection=host=>fs.readFileSync(join(repo,'plugins','turing-'+host,'agent-projection.mjs'))
  for(const host of ['mcp','manager'])assert.deepEqual(projection(host),projection('sync'))
})

test('web review uses the installed template, scoped candidates and read-only discovery across hosts',async t=>{
  const tmp=fs.realpathSync.native(fs.mkdtempSync(join(os.tmpdir(),'web-review-')))
  const codex=join(tmp,'codex'),root=join(tmp,'root'),other=join(tmp,'other')
  const scope={projectId,root},previous={...process.env}
  const env={HOME:tmp,USERPROFILE:tmp,CODEX_HOME:codex,TURING_SYNC_HOME:join(tmp,'sync'),
    TURING_TEMP_ROOT:join(tmp,'temp'),TURING_KEEPER_HOME:join(tmp,'keeper')}
  Object.assign(process.env,env)
  t.after(()=>{
    for(const key of Object.keys(env))if(key in previous)process.env[key]=previous[key];else delete process.env[key]
    fs.rmSync(tmp,{recursive:true,force:true,maxRetries:4})
  })
  for(const dir of [root,other])fs.mkdirSync(dir)
  const market=join(codex,'.tmp/marketplaces/restart-toolset')
  fs.cpSync(join(repo,'.agents/plugins'),join(market,'.agents/plugins'),{recursive:true})
  for(const id of packages){
    const source=join(repo,'plugins',id)
    const {version}=JSON.parse(fs.readFileSync(join(source,'.codex-plugin/plugin.json')))
    fs.cpSync(source,join(market,'plugins',id),{recursive:true})
    fs.cpSync(source,join(codex,'plugins/cache/restart-toolset',id,version),{recursive:true})
  }
  fs.writeFileSync(join(codex,'config.toml'),'[marketplaces.restart-toolset]\nsource_type="git"\nsource="CaptainRex0428/RestArtToolSet"\n'+
    packages.map(id=>'[plugins."'+id+'@restart-toolset"]\nenabled = true\n').join(''))
  const index=checkedIndex(join(market,'plugins',pluginId))
  const skill=index.skills.find(s=>s.skillId===skillId)
  const file=skill.files.find(f=>f.template?.name===agentId&&f.template.readOnlyCurrent)
  assert.equal(file.template.current,undefined) // invisible to pre-sandbox hosts and Export
  const ref={pluginId,skillId,agentId,pluginVersion:index.version,version:file.template.version,sha256:file.sha256}
  const role=agentRole(ref),projection=join(codex,'agents',role+'.toml')
  const read=()=>fs.readFileSync(projection,'utf8')
  assert.equal(reconcileAgents().status,'ready')
  const safe=read()
  assert.match(safe,/^sandbox_mode = "read-only"$/m)
  const legacy=safe.replace('\nsandbox_mode = "read-only"','')
  fs.writeFileSync(projection,legacy)
  assert.equal(manager().updated,1)
  assert.equal(read(),safe)
  fs.writeFileSync(projection,legacy+'# manual\n')
  assert.equal(gateway().status,'partial')
  assert.equal(read(),legacy+'# manual\n')
  fs.unlinkSync(projection)
  assert.equal(gateway().created,1)
  assert.equal(read(),safe)
  assert.throws(()=>resolveAgent({...scope,...ref}))
  async function configure(data){
    const {previewId}=await privateSettings('private_preview',data)
    await privateSettings('private_apply',{...data,previewId,confirm:true})
  }
  for(const [id,dir] of [[projectId,root],['beta',other]]){
    await configure({action:'link',projectId:id,name:id,sidebarId:id,roots:[dir],
      packages:id===projectId?packages:packages.slice(1),items:[]})
    await configure({action:'authorize',projectId:id,grants:['mcp','sync','packs']})
  }
  assert.equal(resolveAgent({...scope,...ref}).status,'ready')
  assert.throws(()=>resolveAgent({root:other,projectId:'beta',...ref}))
  assert.throws(()=>resolveAgent({...scope,...ref,sha256:'a'.repeat(64)}))
  assert.equal(findSkills({...scope,pluginId,query:agentId}).items[0].hostRole,role)
  assert.equal(routingCandidates({root:other,projectId:'beta'}).reviewItems,undefined)
  const indexed=routingCandidates(scope)
  assert.equal(indexed.reviewItems.length,1)
  assert.equal(indexed.items.some(i=>i.skillId===skillId),false)
  assert.equal(indexed.items.some(i=>i.pluginId==='turing-three-d'),true)
  assert.equal(plan(query,indexed.items).tasks.some(task=>task.skillId===skillId),false)
  const access={enabled:()=>true,eligibility:op=>op==='routing_candidates'?'permitted':'denied',
    call:op=>{assert.equal(op,'routing_candidates');return indexed}}
  const task=route(access,{...scope,query},{}).tasks[0]
  assert.equal(task.hostRole,role)
  assert.equal(task.readOnly,true)
  assert.equal(task.agent.agentId,agentId)
  assert.equal(plan('请修改 '+skillId,indexed.reviewItems).tasks[0].readOnly,true)
  assert.equal(registry(access,{...scope,query,registry:{kind:'agent',id:agentId}}).items[0].entry,role)
  const similar=agentId+'-other'
  const sibling={...indexed.reviewItems[0],agents:[{...indexed.reviewItems[0].agents[0],agentId:similar}]}
  assert.equal(plan('请修改 '+similar,[sibling]).tasks[0].readOnly,false)
})
