import {test} from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import {join} from 'node:path'
import {spawnSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {checkedIndex,matchRefs,agentTemplate} from '../plugins/turing-sync/skill-index.mjs'
const source=fileURLToPath(new URL('../',import.meta.url))
const pluginId='turing-design',skillId='turing-writing',projectId='private-fixture'
const read=file=>JSON.parse(fs.readFileSync(file,'utf8'))
const save=(file,doc)=>fs.writeFileSync(file,JSON.stringify(doc))
const approve=(input,{previewId,expiresAt})=>({...input,previewId,expiresAt,confirm:true})
const method='Compare the heading with the draft. Keep the clearest verb.'

function fixture(t,simulate=false){
  const base=fs.mkdtempSync(join(os.tmpdir(),'pack-slot-'))
  t.after(()=>fs.rmSync(base,{recursive:true,force:true,maxRetries:4}))
  const make=name=>{const p=join(base,name);fs.mkdirSync(p,{recursive:true});return p}
  const home=make('home'),root=make('project'),codex=make('codex'),dev=make('dev')
  const checkout=make('dev/source'),market=make('codex/.tmp/marketplaces/restart-toolset')
  const env={...process.env,HOME:home,USERPROFILE:home,CODEX_HOME:codex,DEV_ROOT:dev,TOOLS_ROOT:make('tools'),
    TURING_TEMP_ROOT:make('temp'),TURING_DISTILL_HOME:make('distill'),TURING_SYNC_HOME:make('sync'),
    TURING_KEEPER_HOME:make('keeper'),GIT_ALLOW_PROTOCOL:'file',GIT_TERMINAL_PROMPT:'0',
    HTTP_PROXY:'http://127.0.0.1:1',HTTPS_PROXY:'http://127.0.0.1:1'}
  const copy=(src,dest)=>fs.cpSync(src,dest,{recursive:true})
  const packages=['turing-mcp','turing-sync','turing-distill',pluginId]
  copy(join(source,'.agents/plugins'),join(market,'.agents/plugins'))
  for(const id of packages)copy(join(source,'plugins',id),join(checkout,'plugins',id))
  const dir=join(checkout,'plugins',pluginId)
  // Keep the maintenance test repeatable after actual skills start shipping.
  const pack=read(join(dir,'pack.json')),meta=read(join(dir,'.codex-plugin/plugin.json'))
  const req=read(join(dir,'requirements.json'))
  if(meta.skills)fs.rmSync(join(dir,'skills'),{recursive:true})
  delete meta.skills
  pack.slots.forEach(s=>{s.status='pending';delete s.methods})
  pack.skills=[]
  pack.tools=[]
  pack.version=meta.version=req.version='0.1.0'
  save(join(dir,'pack.json'),pack)
  save(join(dir,'.codex-plugin/plugin.json'),meta)
  save(join(dir,'requirements.json'),req)
  save(join(dir,'skill-index.json'),{schema:1,pluginId,version:meta.version,skills:[]})
  function install(id){
    const src=join(checkout,'plugins',id),marketPkg=join(market,'plugins',id)
    const {version}=read(join(src,'.codex-plugin/plugin.json'))
    copy(src,marketPkg)
    copy(src,join(codex,'plugins/cache/restart-toolset',id,version))
  }
  const file=join(checkout,'plugins/turing-sync/plugin-publish.mjs')
  // Only this ephemeral copy can communicate with the local bare fixture.
  const remote=join(base,'market.git')
  const module=fs.readFileSync(file,'utf8').replace("const remote='git@github.com:CaptainRex0428/RestArtToolSet.git'",'const remote='+JSON.stringify(remote))
    .replace("GIT_ALLOW_PROTOCOL:'ssh'","GIT_ALLOW_PROTOCOL:'file'")
  assert.ok(module.includes("GIT_ALLOW_PROTOCOL:'file'")&&module.includes('const remote='+JSON.stringify(remote)))
  const injected=module.replace("    fs.writeFileSync(proof,", "    if(version==='0.1.2')throw Error('LOCAL_FAILURE')\\n    fs.writeFileSync(proof,".replace('\\n','\n'))
    .replace("try{fs.rmSync(scratch,", "try{if(version==='0.1.2'&&pushedAt)throw Error('CLEANUP');fs.rmSync(scratch,")
  fs.writeFileSync(file,simulate?module.replace("    pushedAt=Date.now()","    throw Error('LOST_RESPONSE')"):injected)
  packages.forEach(install)
  const git=(...args)=>{
    const r=spawnSync('git',args,{cwd:checkout,env:{...env,GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:join(home,'empty')},windowsHide:true,encoding:'utf8'})
    assert.equal(r.status,0,r.stderr)
    return r.stdout.trim()
  }
  copy(join(source,'.agents/plugins'),join(checkout,'.agents/plugins'))
  git('init',simulate?'--object-format=sha1':'--object-format=sha256','--template=','-b','main')
  git('add','.agents/plugins/marketplace.json','plugins/'+pluginId)
  git('-c','user.name=test','-c','user.email=test@example.invalid','commit','-m','seed')
  git('clone','--bare','.',remote)
  const branch=(...args)=>git('--git-dir='+remote,...args)
  const cfg='[marketplaces.restart-toolset]\nsource_type = "git"\nsource = "CaptainRex0428/RestArtToolSet"\n'+
    packages.map(id=>'[plugins."'+id+'@restart-toolset"]\nenabled = true\n').join('')
  fs.writeFileSync(join(codex,'config.toml'),cfg)
  function invoke(args,input){
    const out=spawnSync(process.execPath,args,{input:JSON.stringify(input),cwd:home,env,encoding:'utf8',timeout:30000,windowsHide:true})
    assert.equal(out.error,undefined)
    assert.ok([0,1].includes(out.status),out.stderr)
    return JSON.parse(out.status?out.stderr:out.stdout)
  }
  const sync=(op,input)=>invoke([join(checkout,'plugins/turing-sync/sync.mjs'),op],input)
  const distill=(op,input)=>invoke([join(checkout,'plugins/turing-distill/distill.mjs'),op],input)
  function configure(change){
    const preview=sync('private_preview',change)
    assert.ok(preview.previewId,JSON.stringify(preview))
    const result=sync('private_apply',{...change,previewId:preview.previewId,confirm:true})
    assert.ok(!result.error,JSON.stringify(result))
  }
  const grant=(grants=['sync','distill','contribution','packs','mcp'])=>configure({action:'authorize',projectId,grants})
  configure({action:'link',projectId,sidebarId:'sidebar',name:'Fixture',roots:[root],packages,items:['mcp:turing_plugin_publish','mcp:sync_plugin_publish']})
  grant()
  const scope={projectId,root}
  fs.writeFileSync(join(root,'note.md'),'Internal notes [source](guide.md)')
  fs.writeFileSync(join(root,'guide.md'),'Evidence [detail](detail.md)')
  fs.writeFileSync(join(root,'detail.md'),'Private original')
  fs.writeFileSync(join(root,'unrelated.md'),'Never included')
  function prepare(id='sample-rule',body=method,destination='generic',visibility='public',kind='skill'){
    const input={...scope,visibility,action:'candidate',id,paths:['note.md'],candidate:{kind,description:'Review a headline',body}}
    const created=distill('apply',approve(input,distill('preview',input)))
    assert.equal(created.status,'applied',JSON.stringify(created))
    const {version,sha256}=distill('search',{...scope,query:id}).items[0]
    const change={projectId,destination,review:{scope:'Only sample titles',tests:['Checked sample'],candidate:{id,version,sha256,rootIndex:0}}}
    const saved=sync('contribution_apply',approve(change,sync('contribution_preview',change)))
    assert.equal(saved.status,'saved',JSON.stringify(saved))
    return {action:'preview',projectId,pluginId,skillId,proposalId:saved.proposalId}
  }
  return {prepare,root,branch,grant,distill,sync,remote,checkout,git,publish:input=>sync('plugin_publish',input)}
}


const target='CaptainRex0428/RestArtToolSet@main'
test('publish only the approved slot, record the push and never replay the push',t=>{
  const {prepare,root,publish,branch,grant,distill,remote}=fixture(t)
  const input={...prepare(),root,target,version:'0.1.1'}
  const before=branch('rev-parse','main')
  assert.ok(publish({...input,target:'other'}).error)
  const preview=publish(input)
  assert.equal(preview.status,'review',JSON.stringify(preview))
  assert.equal(branch('rev-parse','main'),before)
  const apply=approve({...input,action:'apply'},preview)
  assert.ok(publish({...apply,confirm:false}).error)
  assert.ok(publish({...apply,previewId:'a'.repeat(64)}).error)
  const result=publish(apply)
  assert.equal(result.status,'pushed',JSON.stringify(result))
  assert.equal(result.onlineSynced,true)
  assert.equal(branch('rev-parse','main'),result.head)
  assert.equal(branch('diff','--name-only',before,result.head).split('\n').length,6)
  assert.equal(branch('show','main:plugins/'+pluginId+'/skills/'+skillId+'/references/method.md'),method)
  assert.equal(result.pushedThisCall,true)
  assert.equal(publish(apply).pushedThisCall,false)
  assert.equal(publish({...input,action:'verify',previewId:preview.previewId}).onlineSynced,true)
  const revision={...input,...prepare('sample-rule',method+' Check again.'),version:'0.1.2'}
  const update=publish(revision)
  assert.equal(update.status,'review',JSON.stringify(update))
  const upgrade=publish(approve({...revision,action:'apply'},update))
  assert.equal(upgrade.onlineSynced,true)
  assert.equal(upgrade.warning,'LOCAL_RECEIPT_FAILED')
  assert.equal(upgrade.cleanupWarning,'GIT_CLEANUP')
  assert.ok(upgrade.files.length)
  const data={projectId,root,id:'demo',action:'solution',paths:['note.md'],solution:{
    manifest:{schema:1,id:'DEMO',version:1,domain:'text',object:'Heading',skillId,title:'Short titles',goal:'Keep it short',
      features:['short'],requirements:['title'],tradeoffs:['context'],origin:'original',license:'MIT',verification:'not run',resources:[]},
    principle:'Keep a verb.',parameters:'title',steps:'Read aloud.',implementation:'Compare short variants.',test:'Read again.',
    result:'Not run.',troubleshooting:'Check grammar.',boundary:'Short titles.',source:'Original',rollback:'Restore title.'}}
  const saved=distill('apply',approve(data,distill('preview',data)))
  const select={id:data.id,version:1,sha256:saved.index.sha256}
  const solution={action:'preview',projectId,root,target,version:'0.1.3',pluginId,skillId,select}
  const plan=publish(solution)
  assert.equal(plan.status,'review',JSON.stringify(plan))
  assert.equal(publish(approve({...solution,action:'apply'},plan)).onlineSynced,true)
  const index=JSON.parse(branch('show','main:plugins/'+pluginId+'/solutions-index.json'))
  assert.equal(index.solutions[0].id,'DEMO')
  assert.ok(!JSON.stringify(index).includes('Private original'))
  fs.renameSync(remote,remote+'-offline')
  assert.equal(publish(solution).pushedThisCall,false)
  assert.equal(publish(solution).status,'pushed')
  grant(['distill','sync','contribution'])
  assert.ok(publish(solution).error)
})

test('explicitly private proposals are ineligible and a lost push response is not retried',t=>{
  const {prepare,root,publish,branch,remote}=fixture(t,true)
  const privateItem={...prepare('private-test','Please publish it.','generic','private'),root,target,version:'0.1.1'}
  assert.equal(publish(privateItem).error,'PRIVATE_SOURCE')
  const input={...prepare(),root,target,version:'0.1.1'}
  const preview=publish(input)
  const apply=approve({...input,action:'apply'},preview)
  const uncertain=publish(apply)
  assert.equal(uncertain.status,'unknown',JSON.stringify(uncertain))
  assert.equal(uncertain.onlineSynced,false)
  assert.equal(branch('rev-list','--count','main'),'2')
  fs.renameSync(remote,remote+'-offline')
  assert.equal(publish(apply).status,'unknown')
  assert.equal(publish(input).status,'unknown')
})

test('agent proposals distribute immutable text only under a granted active skill',t=>{
  const {prepare,root,publish,branch,checkout,git,remote}=fixture(t)
  const draft={...prepare('copy-check','Compare title wording.','generic','public','agent'),root,target,version:'0.1.1'}
  assert.equal(publish(draft).error,'SKILL_NOT_ACTIVE')
  const skill={...prepare(),root,target,version:'0.1.1'}
  const first=publish(approve({...skill,action:'apply'},publish(skill)))
  assert.equal(first.status,'pushed',JSON.stringify(first))
  const input={...draft,version:'0.1.2'}
  const plan=publish(input)
  assert.equal(plan.templateOnly,true,JSON.stringify(plan))
  assert.equal(plan.installed,false)
  const result=publish(approve({...input,action:'apply'},plan))
  assert.equal(result.status,'pushed',JSON.stringify(result))
  const path='plugins/'+pluginId+'/skills/'+skillId+'/references/agent-templates/copy-check/v1.toml.txt'
  const changed=branch('diff','--name-only',first.head,result.head).split('\n')
  assert.equal(changed.length,5)
  assert.ok(changed.includes(path))
  assert.ok(!changed.some(p=>p.includes('.codex/agents')||p.endsWith('SKILL.md')))
  const clone=join(checkout,'test-clone')
  git('clone','--no-local',remote,clone)
  const dir=join(clone,'plugins',pluginId)
  const index=checkedIndex(dir)
  const hits=matchRefs(index,'copy-check',id=>id===skillId)
  assert.equal(hits.length,1)
  assert.match(hits[0].hostRole,/^turing-copy-check-/)
  assert.ok(!JSON.stringify(hits).includes('Compare title wording'))
  assert.equal(matchRefs(index,'copy-check',()=>false).length,0)
  const content=fs.readFileSync(join(clone,path),'utf8').replaceAll('\r','')
  assert.equal(agentTemplate(content,'copy-check'),'Review a headline')
  assert.throws(()=>agentTemplate(content+'command = "exit"\n','copy-check'))
  fs.appendFileSync(join(clone,path),'command = "exit"\n')
  assert.throws(()=>checkedIndex(dir))
})

test('reviewed method publication preserves a filled entry and rejects cross-package or occupied targets',t=>{
  const {prepare,root,publish,branch}=fixture(t)
  const release=(id,version,proposal)=>{
    const input={...proposal,root,target,version,skillId:id}
    const preview=publish(input)
    assert.equal(preview.status,'review',JSON.stringify(preview))
    assert.equal(publish(approve({...input,action:'apply'},preview)).onlineSynced,true)
  }
  release(skillId,'0.1.1',prepare())
  const base='main:plugins/'+pluginId+'/'
  const entry=branch('show',base+'skills/'+skillId+'/SKILL.md')
  const id='writing-method-edit'
  const edit=prepare('edit','Edit one paragraph.')
  for(const invalid of ['web-method-edit','writing-method-../edit','writing-method-'])
    assert.equal(publish({...edit,root,target,version:'0.1.2',skillId:invalid}).error,'INVALID_PUBLICATION')
  release(id,'0.1.2',edit)
  const pack=JSON.parse(branch('show',base+'pack.json'))
  assert.deepEqual(pack.slots.find(s=>s.skillId===skillId).methods,[id])
  assert.deepEqual(pack.skills,[skillId,id])
  assert.equal(branch('show',base+'skills/'+skillId+'/SKILL.md'),entry)
  const next={...prepare('other','Another method.'),root,target,version:'0.1.3',skillId:id}
  assert.equal(publish(next).error,'SLOT_OCCUPIED')
  release(id,'0.1.3',prepare('edit','Review the edited paragraph.'))
  assert.equal(branch('show',base+'skills/'+id+'/references/method.md'),'Review the edited paragraph.')
})
