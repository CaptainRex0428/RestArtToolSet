import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {spawnSync,execFile} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {readUsage} from '../plugins/turing-mcp/usage-reader.mjs'

const {join}=path
const repo=fileURLToPath(new URL('../',import.meta.url))
const write=(file,value)=>{
 fs.mkdirSync(path.dirname(file),{recursive:true})
 fs.writeFileSync(file,typeof value==='string'?value:JSON.stringify(value))
 return file
}
const read=file=>JSON.parse(fs.readFileSync(file,'utf8'))
const fold=s=>process.platform==='win32'?s.toLowerCase():s
function fixture(t){
 const temp=fs.realpathSync.native(os.tmpdir())
 const base=fs.mkdtempSync(join(temp,'usage-'))
 const root=join(base,'Project One'),other=join(base,'second'),peer=join(base,'peer')
 for(const r of [root,other,peer])fs.mkdirSync(r)
 const home=join(base,'codex'),sync=join(base,'sync'),dir=join(sync,'private'),db=join(dir,'usage.sqlite')
 const vars={TURING_SYNC_HOME:sync,CODEX_HOME:home,HOME:base,USERPROFILE:base}
 for(const [key,value] of Object.entries(vars)){
  const old=process.env[key]
  process.env[key]=value
  t.after(()=>{if(old===undefined)delete process.env[key];else process.env[key]=old})
 }
 t.after(()=>{
  assert.equal(path.dirname(base),temp)
  fs.rmSync(base,{recursive:true,force:true,maxRetries:3})
 })
 const market=join(home,'.tmp/marketplaces/restart-toolset'),cache=join(home,'plugins/cache/restart-toolset')
 fs.cpSync(join(repo,'.agents/plugins'),join(market,'.agents/plugins'),{recursive:true})
 const installed={}
 let config='[marketplaces.restart-toolset]\nsource_type = "git"\nsource = "CaptainRex0428/RestArtToolSet"\nref = "main"\n'
 const packages=['turing-mcp','turing-sync','turing-three-d']
 for(const id of packages){
  const source=join(repo,'plugins',id),version=read(join(source,'.codex-plugin/plugin.json')).version
  const dest=installed[id]=join(cache,id,version)
  fs.cpSync(source,dest,{recursive:true})
  fs.cpSync(source,join(market,'plugins',id),{recursive:true})
  config+='[plugins."'+id+'@restart-toolset"]\nenabled = true\n'
 }
 write(join(home,'config.toml'),config)
 const projectId='private-id',scope={projectId,root},epoch='local-epoch'
 const p={projectId,epoch,roots:[root,other].map(fold),linked:true,grants:['mcp','packs','sync'],items:[],packages}
 const state={schema:1,revision:1,projects:[p,{...p,projectId:'peer',roots:[fold(peer)]}],protectedRoots:[...p.roots,fold(peer)],
  ambiguousRoots:[],retired:[],preferences:{items:[]}}
 const save=()=>write(join(dir,'state.json'),state)
 save()
 const enable=(enabled=true)=>write(join(dir,'usage-optin.json'),{schema:1,enabled:enabled?[{projectId,epoch}]:[]})
 const plugin=installed['turing-mcp']
 const spec=read(join(plugin,'hooks/hooks.json')).hooks.PostToolUse[0]
 const hook=spec.hooks[0]
 const args=process.platform==='win32'?['--disable-warning=ExperimentalWarning','-e',hook.commandWindows.match(/ -e "(.+)"$/)[1]]:
  ['--disable-warning=ExperimentalWarning',join(plugin,'observe.mjs')]
 assert.equal(hook.command,'node --disable-warning=ExperimentalWarning "$PLUGIN_ROOT/observe.mjs"')
 const pack=join(installed['turing-three-d'],'skills/three-d-export-check')
 const entry=join(pack,'SKILL.md'),script=join(pack,'scripts/check-glb.mjs')
 const invoke=(id,cmd='cat "'+entry+'"',changes={},parallel=false)=>{
  const event={cwd:root,turn_id:'private-turn',tool_use_id:id,tool_name:'Bash',hook_event_name:'PostToolUse',
   tool_input:{command:cmd},tool_response:{exit_code:0,output:'PRIVATE_PAYLOAD'},...changes}
  assert.match(event.tool_name,new RegExp(spec.matcher))
  const opts={cwd:root,encoding:'utf8',windowsHide:true,timeout:hook.timeout*1000,env:{...process.env,PLUGIN_ROOT:plugin}}
  if(parallel)return new Promise((resolve,reject)=>{
   const child=execFile(process.execPath,args,opts,(error,out,err)=>error||out||err?reject(error||Error(out+err)):resolve())
   child.stdin.end(JSON.stringify(event))
  })
  const result=spawnSync(process.execPath,args,{...opts,input:JSON.stringify(event)})
  assert.equal(result.status,0,String(result.error))
  assert.equal(result.stderr,'')
  assert.equal(result.stdout,'')
 }
 return {root,other,scope,p,state,enable,save,invoke,entry,script,dir,db,installed}
}

test('installed PostToolUse is opt-in, fail-silent, deduplicated and never converts a lookup, mention or tool call into a skill',t=>{
 const {scope,root,other,enable,invoke,entry,script,db}=fixture(t)
 assert.equal(readUsage(scope).status,'disabled')
 invoke('disabled')
 enable()
 assert.equal(readUsage(scope).status,'empty')
 const mcp={tool_name:'mcp__turing_mcp__turing_pack_resolve',tool_input:{...scope,pluginId:'turing-three-d'},tool_response:{content:[]}}
 invoke('search','',{...mcp,tool_name:'mcp__turing_mcp__turing_search'})
 invoke('find','',{...mcp,tool_name:'mcp__turing_mcp__turing_skill_find'})
 invoke('mismatch','',{...mcp,tool_input:{...scope,root:other}})
 invoke('unrelated','echo "'+entry+'"')
 invoke('quoted','cat "'+entry+'" && cat "'+entry+'"')
 invoke('grep','rg usage "'+entry+'"')
 invoke('script-read','cat "'+script+'"')
 invoke('no-id',undefined,{tool_use_id:''})
 assert.equal(fs.existsSync(db),false)
 invoke('private-call')
 invoke('private-call')
 invoke('read-error','',{tool_name:'Read',tool_input:{file_path:entry},tool_response:{isError:true}})
 invoke('script','node "'+script+'" --max-triangles 100',{tool_response:{exit_code:1}})
 invoke('unknown','node "'+script+'"',{tool_response:'Exit code: 0\nWall time: 1 seconds\nOutput:\nPRIVATE_TEXT'})
 invoke('tool','',mcp)
 const report=readUsage(scope)
 assert.equal(report.status,'read')
 assert.equal(report.items.length,3)
 const events=Object.fromEntries(report.items.map(r=>[r.kind,r]))
 assert.equal(events.entry.pluginId,'turing-three-d')
 assert.equal(events.entry.skillId,'three-d-export-check')
 assert.equal(events.entry.count,2)
 assert.equal(events.entry.successCount,1)
 assert.equal(events.entry.failureCount,1)
 assert.equal(events.script.failureCount,1)
 assert.equal(events.script.unknownCount,1)
 assert.equal(events.mcp.skillId,'')
 assert.equal(events.mcp.tool,'turing_pack_resolve')
 assert.equal(events.mcp.unknownCount,1)
 assert.equal(readUsage({...scope,limit:1}).partial,true)
 assert.equal(readUsage({...scope,root:other}).status,'empty')
 assert.equal(readUsage({...scope,projectId:'peer'}).status,'denied')
 const bytes=fs.readFileSync(db)
 for(const term of [root,fold(root),script,'private-turn','private-id','private-call','PRIVATE_PAYLOAD','PRIVATE_TEXT','--max-triangles'])assert.ok(!bytes.includes(term))
 enable(false)
 assert.equal(readUsage(scope).status,'disabled')
})

test('project skills match exact authorized directories and live digests, incomplete evidence is not transferred to a namesake',t=>{
 const {scope,root,other,enable,invoke,p,state,save,db}=fixture(t)
 enable()
 const local=write(join(root,'.agents/skills/three-d-export-check/SKILL.md'),'secret body')
 const otherSkill=write(join(root,'.codex/skills/three-d-export-check/SKILL.md'),'another secret body')
 const script=write(join(path.dirname(local),'scripts/a.py'),'secret script')
 write(join(other,'.agents/skills/three-d-export-check/SKILL.md'),'secret body')
 invoke('local','Get-Content -LiteralPath "'+local+'" -Raw')
 invoke('second','cat .codex/skills/three-d-export-check/SKILL.md')
 invoke('third','python "'+script+'"')
 invoke('different-root','cat "'+join(other,'.agents/skills/three-d-export-check/SKILL.md')+'"')
 const result=readUsage(scope)
 assert.equal(result.items.length,3)
 assert.ok(result.items.every(r=>r.pluginId===''&&r.version.length===64&&r.count===1))
 assert.deepEqual(result.items.map(r=>r.source).sort(),['.agents/skills','.agents/skills','.codex/skills'])
 assert.equal(readUsage({...scope,root:other}).items.length,0)
 assert.ok(!fs.readFileSync(db).includes('secret'))
 write(local,'changed')
 assert.equal(readUsage(scope).partial,true)
 assert.equal(readUsage(scope).items.length,1)
 write(otherSkill,'changed')
 assert.equal(readUsage(scope).items.length,0)
 p.items.push('exclude:sync_preview')
 save()
 invoke('revoked','cat "'+local+'"')
 p.items=[]
 state.ambiguousRoots.push(fold(root))
 save()
 assert.equal(readUsage(scope).status,'denied')
 invoke('shared','cat "'+local+'"')
 state.ambiguousRoots=[]
 save()
 assert.equal(readUsage(scope).items.length,0)
 p.grants=[]
 save()
 assert.equal(readUsage(scope).status,'denied')
})

test('concurrent cold and warm writes preserve distinct events and canonical on-disk names',async t=>{
 const {root,scope,enable,invoke}=fixture(t)
 enable()
 const skill='Three-D-Export-Check'
 const script=write(join(root,'.agents/skills',skill,'scripts/demo.py'),'pass')
 write(join(root,'.agents/skills',skill,'SKILL.md'),'local')
 for(const start of [0,6]){
  await Promise.all(Array.from({length:6},(_,i)=>{
   const file=process.platform==='win32'&&i%2===0?script.toUpperCase():script
   return invoke('parallel-'+(start+i),'python "'+file+'"',{},true)
  }))
  const {items}=readUsage(scope)
  assert.equal(items.length,1)
  assert.equal(items[0].count,start+6)
  assert.equal(items[0].skillId,skill)
  assert.equal(items[0].source,'.agents/skills')
 }
})

test('time windows use local event time and reject links, stale installations and reauthorization',t=>{
 const {scope,root,enable,invoke,save,p,db,installed}=fixture(t)
 enable()
 const alias=join(root,'.agents/skills/demo/SKILL.md')
 fs.mkdirSync(path.dirname(alias),{recursive:true})
 fs.linkSync(write(join(root,'not-a-skill'),'private-note'),alias)
 invoke('alias','cat "'+alias+'"')
 assert.ok(!fs.existsSync(db))
 invoke('age')
 const sql=new (process.getBuiltinModule('node:sqlite').DatabaseSync)(db)
 try{sql.exec('UPDATE usage_events SET at=at-8*86400000')}finally{sql.close()}
 for(const days of [0,30,90])assert.equal(readUsage({...scope,days}).items.length,1)
 assert.equal(readUsage({...scope,days:7}).items.length,0)
 fs.appendFileSync(join(installed['turing-three-d'],'README.md'),'drift')
 assert.equal(readUsage(scope).items.length,0)
 assert.equal(readUsage(scope).partial,true)
 p.epoch='reassigned'
 save()
 assert.equal(readUsage(scope).status,'disabled')
})

test('a foreign sidecar, native disable or excluded skill prevents recording without collateral writes',t=>{
 const {scope,root,enable,invoke,p,db,save}=fixture(t)
 enable()
 const journal=write(db+'-journal','not our journal')
 invoke('foreign')
 assert.equal(fs.readFileSync(journal,'utf8'),'not our journal')
 assert.equal(fs.existsSync(db),false)
 fs.unlinkSync(journal)
 const file=write(join(root,'.codex/config.toml'),'[plugins."turing-three-d@restart-toolset"]\nenabled = false\n')
 invoke('disabled')
 assert.equal(fs.existsSync(db),false)
 write(file,'')
 p.items=['exclude:three-d-export-check']
 save()
 invoke('excluded')
 assert.equal(fs.existsSync(db),false)
 p.items=[]
 save()
 invoke('allowed')
 assert.equal(readUsage(scope).items[0].count,1)
 const backup=join(path.dirname(db),'alias.sqlite')
 fs.linkSync(db,backup)
 invoke('hard-link')
 assert.equal(readUsage(scope).status,'denied')
 fs.unlinkSync(backup)
 assert.equal(readUsage(scope).items[0].count,1)
})
