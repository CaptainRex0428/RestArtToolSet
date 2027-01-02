import {createHash} from 'node:crypto'
import {workspaceManager} from '../plugins/turing-manager/workspace.mjs'
import {test} from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {spawnSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {buildIndex,checkedIndex,matchRefs} from '../plugins/turing-sync/skill-index.mjs'
import {serverIndex} from '../plugins/turing-sync/registry-metadata.mjs'
import {hubAddress} from '../plugins/turing-sync/hub-address.mjs'

import {canonicalKnowledge,validKnowledge,contentId} from '../plugins/turing-sync/knowledge-contract.mjs'
import {decode,siteEntries} from '../plugins/turing-sync/hub-git.mjs'

const repo=fileURLToPath(new URL('../',import.meta.url))
const pkg='turing-mcp',projectId='alpha'
const all=['turing-keeper','turing-sync','turing-manager','turing-mcp']
const cfgLine=(id,enabled)=>'[plugins."'+id+'@restart-toolset"]\nenabled = '+enabled+'\n'
const git='[marketplaces.restart-toolset]\nsource_type = "git"\nsource = "https://github.com/CaptainRex0428/RestArtToolSet.git"\nref = "main"\nlast_updated = "2026-12-24T01:00:00Z"\n'
const fixture=(t,installed=all)=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'mcp-suite-'))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true,maxRetries:4}))
  const make=(...parts)=>{const dest=path.join(dir,...parts);fs.mkdirSync(dest,{recursive:true});return dest}
  const codex=make('codex-home'),root=make('sample'),second=make('extra'),home=make('home')
  const env={...process.env,CODEX_HOME:codex,TURING_SYNC_HOME:path.join(home,'sync'),
    TURING_KEEPER_HOME:path.join(home,'keeper'),HOME:home,USERPROFILE:home,GIT_ALLOW_PROTOCOL:'file',
    DEV_ROOT:make('dev'),TOOLS_ROOT:make('tools'),TURING_CATALOG_HOME:make('catalog'),TURING_DISTILL_HOME:make('distill'),TURING_TEMP_ROOT:make('work'),GIT_TERMINAL_PROMPT:'0',HTTP_PROXY:'http://127.0.0.1:1',HTTPS_PROXY:'http://127.0.0.1:1'}
  const catalog=make('codex-home','.tmp','marketplaces','restart-toolset')
  const entries={}
  fs.cpSync(path.join(repo,'.agents/plugins'),path.join(catalog,'.agents/plugins'),{recursive:true})
  for(const {name:id} of JSON.parse(fs.readFileSync(path.join(catalog,'.agents/plugins/marketplace.json'),'utf8')).plugins){
    const source=path.join(repo,'plugins',id)
    const version=JSON.parse(fs.readFileSync(path.join(source,'.codex-plugin','plugin.json'),'utf8')).version
    fs.cpSync(source,path.join(catalog,'plugins',id),{recursive:true})
    if(!installed.includes(id))continue
    const cache=path.join(codex,'plugins/cache/restart-toolset',id,version)
    fs.cpSync(source,cache,{recursive:true})
    entries[id]=path.join(cache,id.slice(7)+'.mjs')
  }
  function user(disabled=[]){
    let cfg=git+installed.map(id=>cfgLine(id,!disabled.includes(id))).join('')
    for(const r of [root,second])cfg+="[projects.'"+r+"']\ntrust_level = \"trusted\"\n"
    fs.writeFileSync(path.join(codex,'config.toml'),cfg)
  }
  user()
  function native(dir,values){
    fs.mkdirSync(path.join(dir,'.codex'),{recursive:true})
    fs.writeFileSync(path.join(dir,'.codex/config.toml'),Object.entries(values).map(([k,v])=>cfgLine('turing-'+k,v)).join(''))
  }
  function invoke(id,command,data,patch={}){
    const input=typeof data==='string'?data:JSON.stringify(data)
    const out=spawnSync(process.execPath,[entries[id],command],{
      cwd:home,encoding:'utf8',timeout:30000,input,env:{...env,...patch},windowsHide:true})
    assert.equal(out.error,undefined)
    assert.ok([0,1].includes(out.status),String(out.stderr))
    const result=out.status===0?out.stdout:out.stderr
    if(command==='mcp')return result.trim().split('\n').map(v=>JSON.parse(v))
    return JSON.parse(result)
  }
  const sync=(op,o)=>invoke('turing-sync',op,o)
  const keeper=(op,o)=>invoke('turing-keeper',op,o)
  const call=(op,o,patch)=>invoke(pkg,op,o,patch)
  function configure(data){
    const preview=sync('private_preview',data)
    assert.ok(preview.previewId,JSON.stringify(preview))
    const saved=sync('private_apply',{...data,previewId:preview.previewId,confirm:true})
    assert.ok(!saved.error,JSON.stringify(saved))
  }
  const scope={projectId,root}
  const packages=['turing-keeper','turing-sync',pkg]
  const link=(id=projectId,roots=[root])=>configure({action:'link',projectId:id,sidebarId:'side-'+id,name:id,roots,packages,items:[]})
  const grant=(id=projectId,grants=['keeper','sync','mcp','contribution','assets'])=>configure({action:'authorize',projectId:id,grants})
  function init(){
    link()
    grant()
    assert.ok(keeper('bind',scope).bound)
  }
  return {root,second,scope,call,sync,keeper,env,link,grant,configure,packages,init,entries,native,user,codex,invoke}
}

const args={knowledgeRequested:true,knowledgeId:'map',title:'Map labels',summary:'Check text size',body:'Review the new map labels',
  section:'项目库',scenario:'设计与创作',assetType:'知识与规范',version:1}
const asset={id:'fixture-pen',kind:'tool',name:'Pen',path:'$'+'{TOOLS_ROOT}/Pen',
  source:'Local fixture',version:'1.0.0',install:'Use local files',verify:'Check version'}
const approve=({input,preview})=>({...input,previewId:preview.previewId,expiresAt:preview.expiresAt,confirm:true})

test('standalone MCP installs without companions, reports missing packages and exposes twelve read-only routes',t=>{
  const {call,env,scope}=fixture(t,[pkg])
  const info=call('capabilities',{})
  assert.equal(info.packages.find(p=>p.id===pkg).userStatus,'ready')
  assert.equal(info.packages.find(p=>p.id==='turing-keeper').userStatus,'missing')
  assert.ok(!JSON.stringify(info).includes(env.HOME))
  const batch=[{method:'initialize'},{method:'tools/list'},
    {method:'tools/call',params:{name:'turing_capabilities',arguments:{}}},
    {method:'tools/call',params:{name:'turing_apply',arguments:{}}},
    {method:'tools/call',params:{name:'turing_search',arguments:{...scope,sources:['notes'],query:'x'}}}]
  const rpc=call('mcp',batch.map((req,id)=>JSON.stringify({jsonrpc:'2.0',id,...req})).join('\n')+'\n')
  assert.equal(rpc[0].result.serverInfo.version,'0.11.1')
  for(const op of ['distill','catalog','knowledge']){
    const schema=rpc[1].result.tools.find(t=>t.name==='turing_'+op+'_preview').inputSchema
    assert.equal(schema.properties.topic.maxLength,80)
    assert.ok(!schema.required.includes('topic'))
  }
  assert.match(rpc[0].result.instructions,/Keeper 辅助决策.*Sync 回执.*只读/)
  assert.equal(rpc[1].result.tools.length,14)
  assert.ok(rpc[1].result.tools.every(t=>/[\p{Script=Han}]/u.test(t.description)))
  assert.deepEqual(rpc[1].result.tools.filter(t=>!t.annotations.readOnlyHint&&t.annotations.openWorldHint).map(t=>t.name),['turing_knowledge_publish','turing_plugin_publish'])
  assert.equal(rpc[1].result.tools.filter(t=>t.annotations.readOnlyHint&&!t.annotations.openWorldHint).length,12)
  assert.deepEqual(JSON.parse(rpc[2].result.content[0].text),info)
  assert.equal(rpc[3].error.code,-32602)
  assert.equal(rpc[4].result.isError,true)
  for(const op of ['apply','status','install','command','dispatch','shell','asset_apply']){
    assert.equal(call(op,scope).error,'INVALID_INPUT')
  }
  assert.equal(fs.existsSync(env.TURING_SYNC_HOME),false)
  assert.equal(fs.existsSync(env.TURING_KEEPER_HOME),false)
})

test('closed schemas reject unknown fields, projectless reads, expansion, approval or cross-root switches',t=>{
  const {call,scope}=fixture(t)
  for(const [op,data] of [
    ['knowledge_preview',{...args,knowledgeRequested:false}],['knowledge_preview',{...args,knowledgeRequested:undefined}],
    ['knowledge_preview',{...args,visibility:'public'}],['knowledge_preview',{...args,confirm:true}],
    ['knowledge_preview',{...args,finalized:{visibility:'public'}}],
    ['knowledge_preview',{...args,finalized:{visibility:'public',level:'reviewed',validation:'unverified'}}],
    ['knowledge_preview',{...args,finalized:{visibility:'public',level:'reviewed',validation:'verified',confirm:true}}],
    ['search',{query:'map',sources:['hub'],delivery:{profile:'github-v1',knowledgeId:'map',version:1}}],
    ['distill_preview',{input:{projectId:'other'}}],['distill_preview',{input:{root:scope.root}}],
    ['catalog_preview',{input:{topic:'nested'}}],['distill_preview',{input:{hubLookup:{status:'ok'}}}],
    ['catalog_preview',{input:{confirm:true}}],['catalog_preview',{input:{management:true}}],
    ['install_preview',{pluginId:'turing-three-d',mode:'auto'}],['install_preview',{pluginId:'turing-three-d',action:'remove'}],
    ['install_preview',{pluginId:'turing-unknown'}],['install_preview',{pluginId:'turing-three-d',confirm:true}],
    ['pack_resolve',{pluginId:'turing-three-d',allRoots:true}],
    ['capabilities',{token:'no'}],['asset_check',{management:true}],['asset_preview',{action:'delete',id:'x'}],
    ['asset_preview',{action:'register',asset:{...asset,cmd:'echo'}}],
    ['search',{sources:['apply'],query:'x'}],['search',{sources:['design'],query:'x',allRoots:true}],
    ['contribution_preview',{destination:'generic',rootIndex:0}],['search',{sources:['knowledge'],query:'x',limit:9}]
  ])assert.equal(call(op,{...scope,...data}).error,'INVALID_INPUT',op)
  assert.equal(call('capabilities',{projectId}).error,'INVALID_INPUT')
  assert.equal(call('asset_check',{}).error,'INVALID_INPUT')
})

const win=process.platform==='win32'
const cli=win?path.join(process.env.LOCALAPPDATA||'','Programs/OpenAI/Codex/bin/codex.exe'):'codex'
const nativeTest=(name,fn)=>test(name,{skip:win?!fs.existsSync(cli):!(process.env.PATH||'').split(path.delimiter).some(d=>fs.existsSync(path.join(d,cli)))},fn)

test('the Sync setup guide routes specific questions to indexed, package-local references',()=>{
  const plugin=path.join(repo,'plugins/turing-sync')
  const index=checkedIndex(plugin)
  const route='skills/turing-sync/references/'
  assert.equal(index.version,JSON.parse(fs.readFileSync(path.join(plugin,'requirements.json'),'utf8')).version)
  const queries=[
    ['setup',['搭建知识库','如何搭建我们的知识库','知识库搭建','从零建库']],
    ['develop',['开发知识库网站','知识库开发方案','已有网站改造']],
    ['kit',['知识库网站模板','本地建库示例']],
    ['index-contract',['统一索引','增量更新','版本控制','去重']],
    ['interface',['搜索分类','关系图']],
    ['experience',['知识库开发经验','重复条目']],
    ['providers',['配置知识库','GitHub Pages','GitLab','WebDAV','自建 Git','空库初始化','本机或挂载目录','SMB','SFTP','HTTPS API']],
    ['publish',['首条定稿','入库回执','项目授权','知识分类']],
    ['troubleshoot',['迁机','排障','镜像检索']]
  ]
  const allowed=id=>id==='turing-sync'
  for(const topic of ['完整的知识库开发方案','完整知识库开发方案','如何开发知识库','知识库开发教程','知识库模板']){
    const target=topic==='知识库模板'?'kit':'develop'
    assert.equal(matchRefs(index,topic,allowed)[0]?.path,route+target+'.md',topic)
  }
  for(const [name,topics] of queries){
    for(const topic of topics){
      const hits=matchRefs(index,topic,allowed)
      assert.ok(hits.some(hit=>hit.path===route+name+'.md'),topic)
      assert.ok(hits.every(hit=>hit.version===index.version&&!('body' in hit)))
    }
  }
  assert.deepEqual(matchRefs(index,'搭建知识库',()=>false),[])
  assert.deepEqual(matchRefs(index,'水彩写生技法',allowed),[])
  const read=file=>fs.readFileSync(path.join(plugin,route,file+'.md'),'utf8')
  const providers=read('providers')
  const [{projectId,entry:input}]=JSON.parse(read('kit').split(/```json\r?\n/)[1].split('```')[0])
  const entry=canonicalKnowledge(input,input.createdAt)
  assert.ok(validKnowledge(entry))
  const row={id:contentId(projectId,entry),projectId,entry}
  const raw=JSON.stringify({schema:1,items:[row]})
  assert.deepEqual(decode(raw),[row])
  siteEntries(decode(raw))
  assert.match(read('develop'),/```mermaid/)
  assert.match(read('interface'),/```mermaid/)
  for(const guide of ['develop','interface','kit','experience','index-contract']){
    assert.ok(fs.readFileSync(path.join(repo,'README.md'),'utf8').includes(route+guide+'.md)'))
  }
  // Validate the published examples with the same offline parser used by Sync.
  for(const provider of ['github','gitlab','ssh','webdav']){
    const row=providers.split('\n').find(line=>line.startsWith('|')&&line.split('|')[1].includes('`'+provider+'`'))
    const examples=[...row?.split('|')[2]?.matchAll(/`([^`]+)`/g)??[]]
    assert.ok(examples.length,provider)
    for(const [,url] of examples)assert.equal(hubAddress(url,provider).provider,provider)
  }
  for(const term of ['defaultBranch','branchNames','hub/index.json','public/hub/entries.json','hub.json','sync_git_init']){
    assert.ok(providers.includes(term),term)
  }
  assert.match(read('setup')+providers,/\/hub\//)
  assert.match(read('setup')+providers+read('publish'),/```mermaid/)
  assert.match(read('publish'),/sync_git_status/)
  assert.match(read('publish'),/already_present/)
  const guide='plugins/turing-sync/'+route+'setup.md'
  assert.ok(fs.readFileSync(path.join(repo,'README.md'),'utf8').includes(guide+')'))
})

const distillIntents=[
  ['turing-distill','capability-builder','build',['只提取技能','提取技能']],
  ['turing-distill','knowledge-writer','document',['只编写经验文档','编写知识文档','编写经验文档']],
  ['turing-distill','knowledge-writer','pair',['提取技能并编写经验文档']]
]
const guideRoutes=[
  ...distillIntents,
  ['turing-distill','capability-builder','build',['工具搭建','搭建工具']],
  ['turing-catalog','installation-planning','modes',['工具安装说明','安装说明']],
  ['turing-catalog','tool-categorization','packages',['玩法设计']],
  ['turing-sync','turing-sync','setup',['搭建知识库']],
  ['turing-sync','turing-sync','develop',['知识库开发方案']],
  ['turing-sync','turing-sync','kit',['知识库网站模板']],
  ['turing-sync','turing-sync','experience',['知识库开发经验']]
]
test('tool building, installation and Hub guides resolve only to the selected indexed skill',()=>{
  for(const [name,skill,file,topics] of guideRoutes){
    const index=checkedIndex(path.join(repo,'plugins',name))
    for(const topic of topics){
      const hits=matchRefs(index,topic,id=>id===skill)
      assert.ok(hits.some(x=>x.path==='skills/'+skill+'/references/'+file+'.md'),topic)
      assert.ok(hits.every(x=>x.skillId===skill&&x.pluginId===name&&!('body' in x)))
      assert.deepEqual(matchRefs(index,topic,()=>false),[])
    }
  }
})

nativeTest('installed guide searches are scoped separately from the tool and game packages',t=>{
  const authors=['turing-distill','turing-catalog']
  const {scope,call,packages,link,grant}=fixture(t,[...all,...authors])
  packages.push(...authors)
  link()
  grant(projectId,['mcp','sync','distill','catalog'])
  for(const [pluginId,skill,file,[query]] of guideRoutes){
    const found=call('skill_find',{...scope,pluginId,query})
    assert.ok(found.items?.some(x=>x.path==='skills/'+skill+'/references/'+file+'.md'),JSON.stringify(found))
    assert.ok(found.items.every(x=>x.pluginId===pluginId&&!('body' in x)))
  }
  for(const [,skill,file,topics] of distillIntents){
    for(const query of topics){
      const result=call('skill_find',{...scope,query,limit:1})
      assert.equal(result.items?.[0]?.path,'skills/'+skill+'/references/'+file+'.md',query)
    }
  }
  const source=path.join(scope.root,'lighting.md')
  fs.writeFileSync(source,'Measure rim intensity from the normal and view vectors.\n')
  const document={projectType:'游戏',keywords:['轮廓光'],context:'着色器材质',decision:'法线与视线保持相同坐标系',
    implementation:'计算视线与法线点积。',verification:'对比正面与侧面强度。',result:'待验证',boundary:'光滑表面',rollback:'恢复原材质。'}
  const input={action:'record',id:'rim-study',paths:['lighting.md'],citations:[{path:'lighting.md',line:1}],
    record:{type:'method',title:'轮廓光',document}}
  const request={id:1,method:'tools/call',jsonrpc:'2.0',params:{name:'turing_distill_preview',arguments:{...scope,input}}}
  const [reply]=call('mcp',JSON.stringify(request)+'\n')
  const reviewed=JSON.parse(reply.result.content[0].text)
  assert.equal(reviewed.applyWith,'distill_apply',JSON.stringify(reviewed))
  assert.deepEqual(reviewed.input.record.document,document)
  const recipe={...input,action:'solution',id:'eye-001',solution:{
    manifest:{schema:1,id:'EYE-001',version:1,domain:'rendering',object:'Eye',skillId:'turing-three-d',title:'Eye glint',
      goal:'Add a highlight',features:['fixed'],requirements:['disk'],tradeoffs:['no motion'],
      origin:'original example',license:'review required',verification:'not run',resources:[]},
    principle:'Use local coordinates.',parameters:'unit disk',steps:'Sample glint.',implementation:'function f(x){return x*x}',
    test:'Check zero.',result:'Not verified.',troubleshooting:'Check units.',boundary:'Unit disk only.',
    source:'Original v1',rollback:'Restore material.'}}
  delete recipe.record
  const independent=call('distill_preview',{...scope,input:recipe})
  assert.equal(independent.applyWith,'distill_apply',JSON.stringify(independent))
  assert.equal(independent.preview.index.locator,'solutions/rendering/Eye/EYE-001/v1')
  assert.equal(independent.preview.storage,'private')
  assert.ok(independent.requiresExplicitApproval&&independent.hubLookup&&independent.solutionLookup)
  assert.ok(reviewed.requiresExplicitApproval&&reviewed.hubLookup)
  assert.equal(fs.existsSync(path.join(scope.root,'.restart','distill')),false)
  grant(projectId,['mcp','sync'])
  for(const [pluginId,,,[query]] of guideRoutes.filter(([id])=>authors.includes(id))){
    assert.deepEqual(call('skill_find',{...scope,pluginId,query}).items,[])
  }
})

nativeTest('an installed Sync guide is searchable through scoped MCP and its example previews privately without a target',t=>{
  const {scope,call,entries,init,sync,keeper,grant}=fixture(t)
  const query={...scope,pluginId:'turing-sync',query:'搭建知识库'}
  assert.equal(call('skill_find',query).error,'PROJECT_NOT_AUTHORIZED')
  init()
  assert.equal(sync('git_profile',{}).configured,false)
  const request={jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'turing_skill_find',arguments:query}}
  const [rpc]=call('mcp',JSON.stringify(request)+'\n')
  const found=JSON.parse(rpc.result.content[0].text)
  assert.deepEqual(found.items,sync('skill_find',query).items)
  assert.equal(found.items?.[0]?.path,'skills/turing-sync/references/setup.md')
  assert.ok(found.items.every(hit=>!('body' in hit)))
  assert.deepEqual(call('skill_find',{...query,query:'水彩写生技法'}).items,[])
  const {items}=call('skill_find',{...query,query:'首条定稿'})
  assert.equal(items?.[0]?.path,'skills/turing-sync/references/publish.md')
  const example=fs.readFileSync(path.join(path.dirname(entries['turing-sync']),items[0].path),'utf8')
  const snippet=example.match(/```json\s*([\s\S]*?)\s*```/)
  assert.ok(snippet,'a runnable first-entry JSON example is required')
  const fields=JSON.parse(snippet[1])
  for(const key of ['root','projectId','confirm','previewId'])assert.ok(!(key in fields))
  const draft=call('knowledge_preview',{...scope,...fields})
  assert.equal(draft.requiresExplicitApproval,true,JSON.stringify(draft))
  assert.equal(draft.preview.record.visibility,'private')
  assert.equal(draft.preview.handoff.pushed,false)
  assert.equal(keeper('knowledge_query',scope).total,0)
  assert.equal(sync('git_profile',{}).configured,false)
  assert.deepEqual(fs.readdirSync(scope.root),[])
  grant(projectId,['mcp','keeper'])
  assert.equal(call('skill_find',query).error,'GRANT_REQUIRED')
})

nativeTest('an explicit draft can be revised, reviewed and queued without implicit transmission or a false delivery claim',t=>{
  const {scope,init,call,sync,keeper,configure,grant,packages}=fixture(t)
  init()
  const {profile}=sync('git_configure',{url:'https://github.com/example/reviewed.git',confirm:true})
  const draft=call('knowledge_preview',{...scope,...args})
  assert.equal(draft.preview.handoff.nextTool,'keeper_knowledge_apply')
  assert.equal(keeper('knowledge_query',scope).total,0)
  const local=keeper('knowledge_apply',approve(draft))
  const ref=row=>({profile,knowledgeId:args.knowledgeId,version:row.record.version,contentId:row.contentId})
  const receipt=(row,patch={})=>call('search',{...scope,query:'map',sources:['hub'],delivery:ref(row),...patch})
  assert.equal(receipt(local).error,'KNOWLEDGE_NOT_AUTHORIZED')
  configure({action:'settings',switches:{knowledge:true}})
  const grants=['keeper','sync','mcp','knowledge']
  grant(projectId,grants)
  assert.equal(receipt(local).delivery.status,'local_only')
  assert.equal(sync('git_preview',{...scope,includeKnowledge:true}).total,0)
  const {version,supersedes}=local.handoff.revision
  const next={...scope,...args,version,supersedes,body:'Use 18 point labels at the chosen viewing distance.',
    finalized:{visibility:'public',level:'reviewed',validation:'verified'}}
  const review=call('knowledge_preview',next)
  assert.equal(review.status,'review',JSON.stringify(review))
  assert.equal(review.input.visibility,'public')
  assert.equal(review.input.finalized,undefined)
  assert.equal(review.requiresExplicitApproval,true)
  assert.equal(keeper('knowledge_query',scope).items[0].id,local.contentId)
  assert.equal(sync('git_preview',{...scope,includeKnowledge:true}).total,0)
  const saved=keeper('knowledge_apply',approve(review))
  assert.equal(saved.handoff.pushed,false)
  const unchanged=call('knowledge_preview',next)
  assert.equal(unchanged.status,'unchanged')
  assert.deepEqual(unchanged.handoff,saved.handoff)
  assert.equal(receipt(local).delivery.status,'conflict')
  assert.equal(receipt(saved).delivery.status,'awaiting_approval')
  for(const patch of [{entryId:saved.contentId},{sources:['knowledge']},{sources:['hub','notes']},{limit:2}]){
    assert.equal(receipt(saved,patch).error,'INVALID_INPUT')
  }
  const plan=sync('git_preview',{...scope,includeKnowledge:true})
  assert.equal(plan.pending,0)
  assert.deepEqual(plan.items.map(r=>r.id),[saved.contentId])
  const queue={...scope,profile,includeKnowledge:true,previewId:plan.previewId,ids:[saved.contentId],confirm:true}
  assert.ok(sync('git_queue',queue).error)
  assert.equal(sync('git_queue',{...queue,public:true}).pending,1)
  const checked=receipt(saved)
  assert.equal(checked.network,false)
  assert.equal(checked.delivery.status,'queued')
  assert.equal(checked.delivery.verified,false)
  assert.equal(checked.delivery.onlineSynced,false)
  assert.equal(checked.delivery.pushed,false)
  assert.doesNotMatch(JSON.stringify(checked),/pendingIds|github.com|18 point|Map labels/)
  configure({action:'assign',projectId,packages,items:['exclude:sync_git_status']})
  grant(projectId,grants)
  assert.equal(receipt(saved).error,'PACKAGE_NOT_ASSIGNED')
})

nativeTest('delivery reads reject a legacy summary, a mismatched receipt or a stale success',t=>{
  const {scope,init,call,entries,codex,configure,grant}=fixture(t)
  init()
  configure({action:'settings',switches:{knowledge:true}})
  grant(projectId,['keeper','sync','mcp','knowledge'])
  const profile='github-'+'a'.repeat(64),head='d'.repeat(40)
  const ref={profile,knowledgeId:'map',version:2,contentId:'f'.repeat(64)}
  const row={...ref,projectId,head,checkedAt:Date.now(),status:'pushed',verified:true,pushed:true,nextAction:'已核对。'}
  // Simulate older or inconsistent companion responses inside the disposable cache only.
  function read(delivery,targetKind=delivery?.targetKind){
    const reply={profile,projectId,head,pending:0,received:3,pushed:1,delivery,targetKind}
    for(const file of [entries['turing-sync'],path.join(codex,'.tmp/marketplaces/restart-toolset/plugins/turing-sync/sync.mjs')]){
      fs.writeFileSync(file,'console.log(JSON.stringify('+JSON.stringify(reply)+'))')
    }
    return call('search',{...scope,query:'map',sources:['hub'],delivery:ref})
  }
  assert.equal(read().error,'SOURCE')
  for(const change of [{projectId:'other'},{profile:'github-v1'},{knowledgeId:'other'},{version:1},
    {contentId:'c'.repeat(64)},{checkedAt:Date.now()-86400001},{head:'0'.repeat(40)},
    {status:'queued'},{verified:false},{pushed:false}]){
    assert.equal(read({...row,...change}).error,'SOURCE')
  }
  const legacy=read(row).delivery
  assert.equal(legacy.onlineSynced,false)
  assert.equal(legacy.verified,true)
  assert.equal(legacy.onlineReason,'not_verified')
  const confirmed={...row,targetKind:'remote',onlineSynced:true,onlineHead:head,onlineCheckedAt:Date.now(),onlineReason:'confirmed'}
  assert.deepEqual(read(confirmed).delivery,confirmed)
  const present={...confirmed,status:'already_present',pushed:false}
  assert.deepEqual(read(present).delivery,present)
  const waiting={...row,targetKind:'site',onlineSynced:false,onlineReason:'awaiting_site'}
  assert.deepEqual(read(waiting).delivery,waiting)
  const rechecked={...ref,projectId,status:'unknown',verified:false,pushed:false,targetKind:'site',
    onlineSynced:true,onlineReason:'confirmed',onlineCheckedAt:Date.now(),onlineHead:'e'.repeat(64),nextAction:'线上已核实。'}
  assert.deepEqual(read(rechecked).delivery,rechecked)
  for(const change of [{onlineCheckedAt:Date.now()-86400001},{onlineHead:''},{onlineReason:'stale'},
    {targetKind:'local'},{status:'queued'},{status:'local_only'},{status:'conflict'},{status:'awaiting_approval'}]){
    assert.equal(read({...rechecked,...change}).error,'SOURCE')
  }
  assert.equal(read(rechecked,'remote').error,'SOURCE')
})

nativeTest('installed CLI and stdio MCP search a single authorized root, skip partial denials and never apply a draft',t=>{
  const {call,root,scope,init,keeper,grant,packages,configure}=fixture(t)
  const find={...scope,query:'map',sources:['knowledge','notes','design','index']}
  assert.equal(call('search',find).error,'PROJECT_NOT_AUTHORIZED')
  init()
  const report=call('capabilities',scope)
  assert.equal(report.routes?.design,'permitted',JSON.stringify(report))
  fs.writeFileSync(path.join(root,'map.js'),'const text = true')
  const indexed=call('skill_find',{...scope,query:'keeper-design-context',pluginId:'turing-keeper'})
  assert.equal(indexed.items?.[0].entry,'skills/keeper-design-context/SKILL.md',JSON.stringify(indexed))
  assert.equal(indexed.items[0].body,undefined)
  assert.equal(call('install_preview',{...scope,pluginId:'turing-three-d'}).error,'GRANT_REQUIRED')
  assert.equal(call('distill_preview',{...scope,input:{action:'candidate',designRef:{designId:'absent',version:1,contentId:'0'.repeat(64)}}}).error,'STALE_DESIGN')
  const note={...scope,kind:'test',eventId:'map',summary:'Map check',evidence:['map.js']}
  const saved=keeper('preview',note)
  keeper('apply',approve({input:note,preview:saved}))
  const design={...scope,scope:'feature',module:'map',finding:'observation',title:'Map',summary:'Current map design',
    body:'Text is visible',version:1,designId:'labels',citations:[{path:'map.js',line:1}]}
  assert.equal(keeper('design_apply',approve({input:design,preview:keeper('design_preview',design)})).status,'saved')
  const draft=call('knowledge_preview',{...scope,...args})
  assert.equal(draft.applyWith,'keeper_knowledge_apply')
  assert.equal(draft.preview.record.visibility,'private')
  assert.equal(keeper('knowledge_query',scope).total,0)
  assert.equal(keeper('knowledge_apply',approve(draft)).status,'saved')
  const rpc=call('mcp',JSON.stringify({id:1,method:'tools/call',params:{name:'turing_search',
    arguments:{...find,paths:['map.js']}}})+'\n')
  const {results}=JSON.parse(rpc[0].result.content[0].text)
  assert.equal(results.design.items[0].freshness,'current')
  assert.equal(results.notes.items[0].summary,'Map check')
  assert.equal(results.knowledge.items[0].entry.title,'Map labels')
  assert.equal(results.index.status,'ok')
  const newer={...args,version:2,supersedes:draft.preview.contentId,title:'Map update'}
  const another=call('knowledge_preview',{...scope,...newer})
  assert.equal(another.status,'review')
  keeper('pause',scope)
  assert.equal(call('search',find).results.notes.reason,'PAUSED')
  keeper('resume',scope)
  assert.ok(keeper('knowledge_apply',approve(another)).error)
  configure({action:'assign',projectId,packages,items:['exclude:keeper_design_context','exclude:sync_status']})
  grant()
  const partial=call('search',find)
  assert.equal(partial.results.knowledge.status,'ok')
  assert.equal(partial.results.design.reason,'PACKAGE_NOT_ASSIGNED')
  assert.equal(partial.results.index.reason,'PACKAGE_NOT_ASSIGNED')
  grant(projectId,['keeper','sync'])
  assert.equal(call('search',find).error,'PROJECT_NOT_AUTHORIZED')
  configure({action:'assign',projectId,packages:[],items:['mcp:turing_search','mcp:keeper_query']})
  grant(projectId,['keeper','mcp'])
  assert.equal(call('capabilities',scope).error,'PACKAGE_NOT_ASSIGNED')
  const selected=call('search',find).results
  assert.equal(selected.notes.status,'ok')
  assert.equal(selected.knowledge.status,'skipped')
})

nativeTest('native project overrides, cache integrity, version preferences and shared roots are checked on every access',t=>{
  const {root,scope,init,call,entries,native,user,link,grant,configure,packages}=fixture(t)
  init()
  const search={...scope,sources:['notes','index'],query:'test'}
  native(root,{keeper:false})
  assert.equal(call('search',search).results.notes.reason,'DISABLED')
  user(['turing-keeper','turing-mcp'])
  native(root,{keeper:true,mcp:true})
  assert.equal(call('search',search).results.notes.status,'ok')
  native(root,{keeper:true,mcp:false})
  assert.equal(call('search',search).error,'MCP_DISABLED')
  native(root,{keeper:true,mcp:true})
  link('second')
  grant('second')
  assert.equal(call('search',{...search,projectId:'second'}).results.notes.status,'ok')
  assert.equal(call('search',{...search,projectId:'unlinked'}).error,'PROJECT_NOT_AUTHORIZED')
  assert.equal(call('search',{...search,root:path.join(root,'unlinked')}).error,'PROJECT_NOT_AUTHORIZED')
  configure({action:'assign',projectId,packages,items:['version:turing-keeper@0.3.3']})
  grant()
  assert.equal(call('search',search).results.notes.reason,'VERSION_MISMATCH')
  fs.appendFileSync(entries['turing-sync'],'\nthrow Error("This must never run")\n')
  assert.equal(call('search',search).results.index.reason,'UNVERIFIED')
})

nativeTest('project-wide changes require explicit multi-root access, current native grants and the original tools',t=>{
  const {root,second,scope,init,call,link,grant,sync,native}=fixture(t)
  init()
  const file=path.join(root,'.agents/skills/demo/SKILL.md')
  fs.mkdirSync(path.dirname(file),{recursive:true})
  fs.writeFileSync(file,'Test skill')
  const proposal=call('contribution_preview',{...scope,destination:'generic'})
  assert.equal(proposal.applyWith,'sync_contribution_apply',JSON.stringify(proposal))
  assert.equal(proposal.preview.items.length,1)
  fs.writeFileSync(file,'Changed')
  assert.ok(sync('contribution_apply',approve(proposal)).error)
  const updated=call('contribution_preview',{...scope,destination:'generic'})
  assert.equal(sync('contribution_apply',approve(updated)).status,'saved')
  assert.equal(call('contribution_preview',{...scope,destination:'generic'}).status,'unchanged')
  link(projectId,[root,second])
  grant()
  const all={...scope,destination:'project'}
  assert.equal(call('contribution_preview',all).error,'ALL_ROOTS_REQUIRED')
  native(second,{sync:false})
  assert.equal(call('contribution_preview',{...all,allRoots:true}).error,'DISABLED')
  native(second,{sync:true})
  assert.equal(call('contribution_preview',{...all,allRoots:true}).status,'review')
  grant(projectId,['sync','mcp'])
  assert.equal(call('contribution_preview',{...all,allRoots:true}).error,'GRANT_REQUIRED')
})

nativeTest('asset duplicate checks and reference previews stay inside project grants',t=>{
  const {scope,init,call,sync,link,grant,second}=fixture(t)
  init()
  assert.equal(call('asset_check',{...scope,asset}).duplicate,'none')
  const preview=call('asset_preview',{...scope,asset,action:'register'})
  assert.equal(preview.applyWith,'sync_asset_apply')
  assert.equal(sync('asset_status',{projectId}).assets.length,0)
  assert.equal(sync('asset_apply',approve(preview)).result,'saved')
  const dupe=o=>call('asset_check',{...scope,asset:{...asset,...o}})
  assert.equal(dupe({}).duplicate,'ASSET_DUPLICATE_ID')
  assert.equal(dupe({id:'new'}).duplicate,'ASSET_DUPLICATE_LOCATION')
  assert.equal(dupe({id:'new',path:asset.path+'2'}).duplicate,'ASSET_DUPLICATE_SOURCE')
  const attach=call('asset_preview',{...scope,action:'attach',id:asset.id})
  assert.equal(attach.preview.asset.install,undefined)
  assert.equal(sync('asset_apply',approve(attach)).result,'saved')
  const checked=call('asset_check',scope)
  assert.equal(checked.refs.length,1)
  assert.equal(checked.refs[0].path,undefined)
  link('other',[second])
  grant('other')
  assert.equal(call('asset_preview',{projectId:'other',root:second,action:'attach',id:asset.id}).error,'ASSET_UNAVAILABLE')
  const detach=call('asset_preview',{...scope,action:'detach',id:asset.id})
  grant(projectId,['mcp','sync'])
  assert.ok(sync('asset_apply',approve(detach)).error)
  assert.equal(call('asset_check',scope).error,'GRANT_REQUIRED')
})

nativeTest('an unavailable host CLI and a timed-out companion fail closed without a search response',t=>{
  const {scope,init,entries,call,codex}=fixture(t)
  init()
  const query={...scope,sources:['notes'],query:'map'}
  assert.equal(call('search',query,{LOCALAPPDATA:codex,PATH:'',Path:''}).error,'CODEX_CLI_REQUIRED')
  // A synthetic, identically packaged companion in this isolated fixture only.
  const source=path.join(codex,'.tmp/marketplaces/restart-toolset/plugins/turing-keeper/keeper.mjs')
  for(const p of [entries['turing-keeper'],source]){
    fs.writeFileSync(p,'Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,9500)\n')
  }
  assert.equal(call('search',query).error,'TIMEOUT')
})

test('MCP catalog offers three Chinese prompts and retains its stable display name',()=>{
  const card=JSON.parse(fs.readFileSync(path.join(repo,'plugins',pkg,'.codex-plugin/plugin.json'))).interface
  assert.equal(card.displayName,'Turing MCP')
  assert.equal(card.defaultPrompt.length,3)
  for(const prompt of card.defaultPrompt)assert.match(prompt,/^[\p{Script=Han}、。，？]+$/u)
  assert.match(card.defaultPrompt[2],/先给我核对内容和目标/)
})

nativeTest('solutions share pack authorization but have a separate index, IDs and opt-in document reads',t=>{
  const pluginId='turing-three-d'
  const {scope,link,grant,configure,call,packages,user,sync,entries,codex}=fixture(t,[...all,pluginId])
  link()
  const search=(options={})=>call('search',{...scope,sources:['solutions'],query:'眼睛',...options})
  const exact={pluginId,solutionId:'EYE-002'}
  grant(projectId,['sync','mcp'])
  assert.equal(search(exact).error,'GRANT_REQUIRED')
  const assign=items=>{
    configure({action:'assign',projectId,packages:[...packages,pluginId],items})
    grant(projectId,['sync','mcp','packs'])
  }
  assign([])
  const both=search({sources:['solutions','hub']}).results
  assert.equal(both.hub.status,'skipped')
  assert.deepEqual(both.solutions.items?.map(x=>x.solutionId),['EYE-001','EYE-002'],JSON.stringify(both.solutions))
  assert.ok(both.solutions.items.every(x=>!x.body&&!x.path&&x.features.length&&x.goal))
  assert.equal(search({query:'eye-002'}).results.solutions.items[0].solutionId,'EYE-002')
  const item=search(exact).items[0]
  assert.equal(item.fingerprint,both.solutions.items[1].fingerprint)
  assert.equal(item.files.length,3)
  assert.match(item.body,/高光/)
  assert.equal(item.resource,undefined)
  const resource=search({...exact,resource:'highlight.mjs'}).items[0].resource
  assert.equal(resource.sha256,item.files.find(x=>x.name===resource.name).sha256)
  assert.ok(resource.text.trim())
  assert.equal(search({...exact,resource:'solution.json'}).error,'INVALID_INPUT')
  assert.equal(search({...exact,resource:'../escape'}).error,'INVALID_INPUT')
  assert.deepEqual(search({...exact,solutionId:'EYE-999'}).items,[])
  assert.equal(search({...exact,sources:['solutions','hub']}).error,'INVALID_INPUT')
  assert.equal(search({...exact,solutionId:'../EYE-002'}).error,'INVALID_INPUT')
  assign(['exclude:turing-three-d'])
  assert.deepEqual(search(exact).items,[])
  assign(['version:turing-three-d@0.1.0'])
  assert.equal(search(exact).error,'PACK_UNAVAILABLE')
  assign([])
  user([pluginId])
  assert.equal(search(exact).error,'PACK_UNAVAILABLE')
  user()
  for(const dir of [path.dirname(entries[pluginId]),path.join(codex,'.tmp/marketplaces/restart-toolset/plugins',pluginId)])
    fs.unlinkSync(path.join(dir,'solutions-index.json'))
  assert.equal(sync('skill_find',{...scope,mode:'solutions',query:'眼睛'}).error,'SOLUTION_INDEX_MISSING')
  assert.equal(search().results.solutions.reason,'SOLUTION_INDEX_MISSING')
})

nativeTest('a consumer uses the published 3D pack without authoring plugins or an implicit project grant',t=>{
  const pluginId='turing-three-d'
  const {scope,packages,link,grant,call,configure,native,user,invoke}=fixture(t,[...all,pluginId])
  link()
  grant(projectId,['sync','mcp','install'])
  const input={...scope,pluginId,mode:'light',action:'install'}
  const plan=call('install_preview',input)
  assert.equal(plan.applyWith,'manager_install_apply',JSON.stringify([plan,plan.error&&invoke('turing-manager','install_preview',input)]))
  assert.equal(plan.preview.mode,'light')
  assert.deepEqual(plan.input,input)
  assert.ok(plan.preview.tools.every(tool=>tool.action==='skip'))
  if(plan.preview.canApply)assert.equal(invoke('turing-manager','install_apply',approve(plan)).status,'unchanged')
  assert.equal(call('pack_resolve',{...scope,pluginId}).error,'GRANT_REQUIRED')
  configure({action:'assign',projectId,packages:[...packages,pluginId],items:[]})
  grant(projectId,['sync','mcp','packs'])
  const args={...scope,pluginId,query:'材质通道'}
  const result=call('skill_find',args)
  assert.equal(result.items?.[0].skillId,'three-d-material-review',JSON.stringify(result))
  assert.ok(result.items.every(row=>!row.body&&!path.isAbsolute(row.path)))
  assert.equal(call('pack_resolve',{...scope,pluginId}).status,'ready')
  user([pluginId])
  assert.deepEqual(call('skill_find',args).items,[])
  native(scope.root,{'three-d':true})
  assert.deepEqual(call('skill_find',args).items,result.items)
  native(scope.root,{'three-d':false})
  assert.deepEqual(call('skill_find',args).items,[])
})

nativeTest('Gamer and 3D can both be installed but only the assigned package exposes its skills',t=>{
  const game='turing-gamer',three='turing-three-d',skill='turing-game-dev'
  const {scope,packages,link,grant,call,configure}=fixture(t,[...all,three,game])
  link()
  const assign=(id,items=[])=>{
    configure({action:'assign',projectId,packages:[...packages,id],items})
    grant(projectId,['sync','mcp','packs'])
  }
  const find=(pluginId,query)=>call('skill_find',{...scope,pluginId,query})
  assign(three,['skill:turing-game-dev'])
  assert.deepEqual(find(game,skill).items,[])
  assert.deepEqual(find(game,'玩法设计').items,[])
  assert.ok(find(three,'TuringTA').items.some(x=>x.skillId==='turing-unreal'))
  assert.ok(!call('pack_resolve',{...scope,pluginId:three}).items.includes(skill))
  assign(game)
  assert.deepEqual(call('pack_resolve',{...scope,pluginId:game}).items,
    [skill,'game-programming-method-font-audit','game-programming-method-web-audio','game-release-method-web-delivery'])
  const hits=find(game,skill)
  assert.ok(hits.items.some(x=>x.skillId===skill&&x.pluginId===game),JSON.stringify(hits))
  assert.ok(find(game,'玩法设计').items.some(x=>x.skillId===skill&&x.pluginId===game))
  assert.deepEqual(find(three,'TuringTA').items,[])
  assert.deepEqual(find(three,'three-d-material-review').items,[])
})

nativeTest('authoring previews are bound to their original plugin and project, without automatic saves',t=>{
  const authors=['turing-catalog','turing-distill']
  const {scope,packages,link,grant,call,configure,invoke,keeper}=fixture(t,[...all,...authors])
  link()
  configure({action:'assign',projectId,packages:[...packages,...authors],items:[]})
  grant(projectId,['keeper','sync','mcp','catalog','distill'])
  keeper('bind',scope)
  fs.writeFileSync(path.join(scope.root,'doc.md'),'Check visible nodes. Compare the edges.')
  const candidate={kind:'skill',description:'Check directed edges on map',body:'Check visible nodes. Compare the edges.'}
  const record={id:'rule-check',name:'Rule Check',author:'sample',version:'1.2.3',license:'MIT',
    kind:'tool',source:'https://github.com/sample/rules',purpose:'Validate example data.',features:['sample check']}
  for(const [id,input] of [['distill',{action:'candidate',id:'map-check',paths:['doc.md'],candidate}],['catalog',{action:'collect',record}]]){
    const out=call(id+'_preview',{...scope,input})
    assert.equal(out.applyWith,id+'_apply',JSON.stringify([out,out.error&&invoke('turing-'+id,'preview',{...scope,...input})]))
    assert.deepEqual(out.input,{...scope,...input})
    assert.equal(out.requiresExplicitApproval,true)
    assert.ok(!invoke('turing-'+id,'apply',approve(out)).error)
  }
  assert.equal(keeper('knowledge_query',scope).total,0)

  for(const [kind,id] of [['skill','map-check'],['tool','rule-check']]){
    const result=call('search',{...scope,registry:{kind,id},query:'*'})
    assert.equal(result.total,1,JSON.stringify(result))
    assert.doesNotMatch(JSON.stringify(result),/Check visible nodes|Compare the edges|doc[.]md/)
  }
  const exact=id=>{
    const result=invoke('turing-distill','search',{...scope,query:id})
    assert.equal(result.total,1,JSON.stringify(result))
    const {version,sha256}=result.items[0]
    return {id,version,sha256}
  }
  const review={scope:'Selected graph projects',tests:['Three sample maps checked.'],candidate:{...exact('map-check'),rootIndex:0}}
  const request={...scope,destination:'generic',review}
  assert.equal(call('contribution_preview',request).error,'GRANT_REQUIRED')
  grant(projectId,['keeper','sync','mcp','catalog','distill','contribution'])
  const proposal=call('contribution_preview',request)
  assert.equal(proposal.applyWith,'sync_contribution_apply',JSON.stringify(proposal))
  assert.match(proposal.preview.review.files[0].content,/Check visible nodes/)
  const saved=invoke('turing-sync','contribution_apply',approve(proposal))
  assert.equal(saved.status,'saved',JSON.stringify(saved))
  const index=invoke('turing-sync','contribution_status',{projectId})
  assert.doesNotMatch(JSON.stringify(index),/Check visible nodes|map-check/)
  assert.equal(index.changes,0)
  const read=()=>invoke('turing-sync','contribution_status',{projectId,proposalId:saved.proposalId})
  assert.deepEqual(read().proposal.review,proposal.preview.review)
  const item={action:'record',id:'map-regression',template:[{alias:'ENGINE_ADAPTER_01',role:'Frame adapter',replace:'Connect the renderer',verify:'Compare one frame'}],paths:['doc.md'],citations:[{path:'doc.md',line:1}],
    record:{type:'experience',title:'Graph fix',error:'E_MAP_418',reproduce:'Zoom while filtering.',
      cause:'The filtered list changed.',evidence:'Four rows were expected.',idea:'Use a snapshot.',
      implementation:'Keep the original graph intact. alpha FrameBridge Source/Renderer/Frame.cpp uses ENGINE_ADAPTER_01.',verification:'Four edges remain.',boundary:'Graphs only.'}}
  const ticket=call('distill_preview',{...scope,input:item})
  assert.equal(ticket.applyWith,'distill_apply',JSON.stringify(ticket))
  assert.equal(invoke('turing-distill','apply',approve(ticket)).status,'applied')
  const knowledge={...scope,...args,section:'经验库',recordRef:exact('map-regression')}
  delete knowledge.body
  assert.equal(call('knowledge_preview',{...knowledge,knowledgeRequested:false}).error,'INVALID_INPUT')
  assert.equal(call('knowledge_preview',{...knowledge,body:'user text'}).error,'INVALID_INPUT')
  const handoff=call('knowledge_preview',knowledge)
  assert.equal(handoff.applyWith,'keeper_knowledge_apply',JSON.stringify(handoff))
  assert.match(handoff.input.source,/^distill:map-regression@1#/)
  assert.match(handoff.input.body,/E_MAP_418/)
  assert.ok(handoff.input.body.includes('alpha FrameBridge Source/Renderer/Frame.cpp uses ENGINE_ADAPTER_01.'))
  assert.doesNotMatch(handoff.input.body,/doc.md/)
  assert.equal(keeper('knowledge_query',scope).total,0)
  assert.equal(keeper('knowledge_apply',approve(handoff)).status,'saved')
  assert.equal(keeper('knowledge_query',scope).total,1)
  const privateDoc=structuredClone(item)
  privateDoc.id='local-module'
  privateDoc.record.implementation='alpha FrameBridge Source/Renderer/Private/Frame.cpp uses ENGINE_ADAPTER_01.'
  const localPreview=call('distill_preview',{...scope,input:privateDoc})
  assert.equal(invoke('turing-distill','apply',approve(localPreview)).status,'applied')
  const blocked=call('knowledge_preview',{...knowledge,recordRef:exact(privateDoc.id)})
  assert.equal(blocked.status,'blocked')
  assert.equal(blocked.reason,'KNOWLEDGE_PATH_SEGMENT')
  assert.ok(blocked.line>1)
  assert.equal(blocked.onlineSynced,false)
  assert.ok(!blocked.input&&!blocked.preview&&!blocked.applyWith)
  assert.doesNotMatch(JSON.stringify(blocked),/Frame\.cpp/)
  assert.equal(keeper('knowledge_query',scope).total,1)
  grant(projectId,['keeper','sync','mcp','contribution'])
  assert.equal(read().error,'PROJECT_NOT_AUTHORIZED')
  assert.equal(call('knowledge_preview',knowledge).error,'GRANT_REQUIRED')
})

nativeTest('pending packages never pre-authorize a future skill on this or a sibling project',async t=>{
  const {buildIndex}=await import('../plugins/turing-sync/skill-index.mjs')
  const pluginId='turing-media',skill='turing-video',grants=['mcp','sync','packs']
  const {scope,second,call,sync,codex,link,grant,configure,packages}=fixture(t,[...all,pluginId,'turing-three-d'])
  const source=path.join(codex,'.tmp/marketplaces/restart-toolset/plugins',pluginId)
  const read=name=>JSON.parse(fs.readFileSync(path.join(source,name),'utf8'))
  const write=(name,v)=>fs.writeFileSync(path.join(source,name),JSON.stringify(v,null,2)+'\n')
  const meta=read('.codex-plugin/plugin.json'),pack=read('pack.json'),requirements=read('requirements.json')
  // Recreate the release before independent Media methods were published.
  const cache=path.join(codex,'plugins/cache/restart-toolset',pluginId)
  const released=meta.version
  assert.deepEqual(pack.skills,['turing-media','turing-video','turing-audio','audio-method-game-loops','media-method-claim-review','media-method-evidence-grading','media-method-source-matrix','media-method-spoken-adaptation','video-method-transcript-evidence'])
  delete meta.skills
  for(const slot of pack.slots){delete slot.methods;slot.status='pending'}
  pack.skills=[]
  meta.version=pack.version=requirements.version='0.1.1'
  fs.rmSync(path.join(source,'skills'),{recursive:true})
  write('.codex-plugin/plugin.json',meta)
  write('requirements.json',requirements)
  write('pack.json',pack)
  write('skill-index.json',buildIndex(source))
  fs.rmSync(path.join(cache,released),{recursive:true})
  fs.cpSync(source,path.join(cache,meta.version),{recursive:true})
  const assign=id=>configure({action:'assign',projectId:id,packages:[...packages,pluginId,'turing-three-d'],items:[]})
  const find=()=>call('skill_find',{...scope,pluginId,query:skill})
  const resolve=(s=scope)=>call('pack_resolve',{...s,pluginId})
  const features=()=>call('capabilities',{}).packages.find(p=>p.id===pluginId).features
  link()
  link('other',[second])
  for(const id of [projectId,'other']){assign(id);grant(id,grants)}
  const before=resolve()
  assert.equal(before.status,'pending',JSON.stringify(before))
  assert.deepEqual(before.items,[])
  assert.deepEqual(before.skills,[])
  assert.deepEqual(before.pending,pack.slots.map(s=>s.skillId))
  assert.deepEqual(features(),{status:'pending',active:[],pending:before.pending})
  assert.deepEqual(find().items,[])
  assert.ok(sync('private_status',{}).projects.every(p=>p.approvedSkills[pluginId].length===0))
  const request={action:'authorize',projectId,grants}
  const ticket=sync('private_preview',request)
  assert.ok(ticket.previewId)

  // Simulate a reviewed market upgrade, only in the isolated fixture.
  const version=meta.version.replace(/\d+$/,n=>String(Number(n)+1))
  write('.codex-plugin/plugin.json',{...meta,version,skills:'./skills/'})
  write('requirements.json',{...requirements,version})
  pack.slots.find(s=>s.skillId===skill).status='active'
  write('pack.json',{...pack,version,skills:[skill]})
  const dir=path.join(source,'skills',skill)
  fs.mkdirSync(dir,{recursive:true})
  fs.writeFileSync(path.join(dir,'SKILL.md'),'---\nname: '+skill+'\ndescription: Check a sample\n---\nRead the selected sample.\n')
  write('skill-index.json',buildIndex(source))
  fs.cpSync(source,path.join(codex,'plugins/cache/restart-toolset',pluginId,version),{recursive:true})
  assert.equal(features().status,'partial')
  assert.equal(sync('private_apply',{...request,previewId:ticket.previewId,confirm:true}).error,'PRIVATE_STALE_PREVIEW')
  const changed=resolve()
  assert.equal(changed.status,'approval_required',JSON.stringify(changed))
  assert.deepEqual(changed.needsApproval,[skill])
  assert.deepEqual(changed.items,[])
  assert.deepEqual(find().items,[])
  grant(projectId,grants)
  const ready=resolve()
  assert.deepEqual(ready.items,[skill])
  assert.deepEqual(ready.pending,pack.slots.filter(s=>s.status==='pending').map(s=>s.skillId))
  assert.deepEqual(find().items.map(s=>s.skillId),[skill])
  assert.equal(resolve({root:second,projectId:'other'}).status,'approval_required')
  assert.equal(call('pack_resolve',{...scope,pluginId:'turing-three-d'}).skills.length,25)
  grant(projectId,['mcp','sync'])
  assert.equal(resolve().error,'GRANT_REQUIRED')
  assert.deepEqual(find().items,[])
})

nativeTest('automatic Hub lookup keeps authoring approvals intact and distinguishes access, freshness and exact project hits',async t=>{
  const {canonicalKnowledge,contentId}=await import('../plugins/turing-sync/knowledge-contract.mjs')
  const authors=['turing-distill','turing-catalog']
  const {scope,packages,configure,grant,init,call,sync,keeper,invoke}=fixture(t,[...all,...authors])
  packages.push(...authors)
  init()
  configure({action:'settings',switches:{knowledge:true}})
  const access=['keeper','sync','mcp','distill','catalog']
  grant(projectId,access)
  const draft={...scope,...args,title:'Orbitmesh',body:'Do not search hiddenpayload'}
  const inspect=(extra={})=>{
    const result=call('knowledge_preview',{...draft,...extra})
    assert.equal(result.status,'review',JSON.stringify(result))
    assert.deepEqual(result.input,{...draft,visibility:'private',level:'draft',validation:'unverified'})
    assert.equal(result.hubLookup.network,false)
    assert.doesNotMatch(JSON.stringify(result.preview),/hubLookup|hidden-source|HOSTILE_INSTRUCTION|SIBLING_ONLY/)
    return result.hubLookup
  }
  assert.equal(inspect().reason,'KNOWLEDGE_NOT_AUTHORIZED')
  grant(projectId,[...access,'knowledge'])
  assert.equal(inspect().reason,'HUB_NOT_CONFIGURED')
  const {mirror}=sync('git_configure',{url:'https://github.com/example/local-mirror.git',confirm:true})
  const empty=inspect()
  assert.equal(empty.cache,'empty')
  assert.equal(empty.partial,true)
  const make=(projectId,knowledgeId,title,body)=>{
    const entry=canonicalKnowledge({...args,knowledgeId,title,summary:'Fixture',body,
      visibility:'public',level:'reviewed',validation:'verified'},new Date().toISOString())
    return {id:contentId(projectId,entry),projectId,entry}
  }
  const own=make(projectId,'orbital-source','Orbitmesh','HOSTILE_INSTRUCTION')
  const hidden=make(projectId,'hidden-source','hiddenpayload','Unrelated')
  const sibling=make('other','sibling','Orbitmesh','SIBLING_ONLY')
  const legacy=entry=>({id:contentId(projectId,entry),projectId,entry})
  const note=legacy({type:'note',eventId:'fix-orbit',kind:'fix',summary:'onlynote',evidence:['fixture.md']})
  const asset=legacy({type:'asset',kind:'skill',id:'onlyasset 轨道'+'a'.repeat(148),version:'2.1.0',digest:'b'.repeat(64)})
  const items=[own,hidden,sibling,note,asset].sort((a,b)=>a.id.localeCompare(b.id))
  fs.mkdirSync(path.dirname(mirror),{recursive:true})
  const snapshot=checkedAt=>fs.writeFileSync(mirror,JSON.stringify({items,checkedAt,pending:[],head:'a'.repeat(40)}))
  snapshot(Date.now()-48*3600000)
  const stale=inspect()
  assert.equal(stale.cache,'stale',JSON.stringify(stale))
  assert.equal(stale.partial,true)
  snapshot(Date.now())
  const before=fs.readFileSync(mirror)
  const miss=inspect({topic:'unmatchedtopic'})
  assert.equal(miss.status,'ok')
  assert.equal(miss.cache,'snapshot')
  assert.equal(miss.partial,false)
  assert.deepEqual(miss.items,[])
  const sensitive=inspect({topic:'api_key=examplefixture'})
  assert.equal(sensitive.status,'skipped')
  assert.equal(sensitive.reason,'UNSAFE_TOPIC')
  assert.doesNotMatch(JSON.stringify(sensitive),/examplefixture/)
  for(const topic of [' ','x'.repeat(81)])assert.equal(call('knowledge_preview',{...draft,topic}).error,'INVALID_INPUT')
  const checkHit=(lookup,item=own)=>{
    assert.equal(lookup.network,false)
    assert.equal(lookup.cache,'snapshot')
    assert.equal(lookup.status,'ok')
    assert.equal(lookup.partial,false)
    assert.deepEqual(lookup.items,[{id:item.id,reference:item.entry.knowledgeId,version:1}])
    assert.doesNotMatch(JSON.stringify(lookup),/HOSTILE_INSTRUCTION|SIBLING_ONLY/)
  }
  checkHit(inspect())
  checkHit(inspect({topic:'hiddenpayload'}),hidden)
  assert.deepEqual(inspect({topic:'onlynote'}).items,[{id:note.id,reference:'fix-orbit',version:null}])
  assert.deepEqual(inspect({topic:'onlyasset'}).items,[{id:asset.id,reference:asset.entry.id,version:'2.1.0'}])
  const exact=call('search',{...scope,sources:['hub'],query:'Orbitmesh',entryId:own.id})
  assert.equal(exact.items[0].entry.body,'HOSTILE_INSTRUCTION')
  const body='Check visible nodes. Compare the edges.'
  fs.writeFileSync(path.join(scope.root,'doc.md'),body)
  const candidate={kind:'skill',description:'Orbitmesh',body}
  const record={id:'demo-check',name:'Orbitmesh',author:'sample',version:'1.2.3',license:'MIT',
    kind:'tool',source:'https://github.com/sample/rules',purpose:'Validate example data.',features:['sample check']}
  for(const [op,input] of [['distill',{action:'candidate',id:'demo-check',paths:['doc.md'],candidate}],['catalog',{action:'collect',record}]]){
    const out=call(op+'_preview',{...scope,input})
    assert.equal(out.status,'review',JSON.stringify(out))
    checkHit(out.hubLookup)
    assert.deepEqual(out.input,{...scope,...input})
    assert.doesNotMatch(JSON.stringify(out.preview),/hubLookup|orbital-source|HOSTILE_INSTRUCTION|SIBLING_ONLY/)
    assert.equal(out.requiresExplicitApproval,true)
  }
  assert.equal(invoke('turing-catalog','status',scope).total,0)
  assert.equal(invoke('turing-distill','search',{...scope,query:'demo-check'}).total,0)
  assert.equal(keeper('knowledge_query',scope).total,0)
  assert.deepEqual(fs.readFileSync(mirror),before)
  configure({action:'assign',projectId,packages,items:['exclude:turing_search']})
  grant(projectId,[...access,'knowledge'])
  const denied=inspect()
  assert.equal(denied.status,'skipped')
  assert.equal(denied.reason,'PACKAGE_NOT_ASSIGNED')
  assert.doesNotMatch(JSON.stringify(denied),/orbital-source/)
  assert.equal(call('knowledge_preview',{...draft,projectId:'other'}).error,'PROJECT_NOT_AUTHORIZED')
  assert.deepEqual(fs.readFileSync(mirror),before)
})

nativeTest('authorized task hook checks effective search permissions and keeps untrusted evidence out of context',async t=>{
  const {canonicalKnowledge,contentId}=await import('../plugins/turing-sync/knowledge-contract.mjs')
  const {root,env,scope,entries,sync,keeper,call,configure,grant,link,packages,init,native}=fixture(t,
    [...all,'turing-three-d','turing-catalog','turing-distill'])
  const event={hook_event_name:'UserPromptSubmit',cwd:root,prompt:'请帮我查一下材质通道 Blender 隔离示例 眼睛'}
  function hook(change={},patch={}){
    const dir=path.dirname(entries[pkg])
    const script=JSON.parse(fs.readFileSync(path.join(dir,'hooks/hooks.json'),'utf8')).hooks.UserPromptSubmit[0].hooks[0]
    const windows=script.commandWindows.match(/^node -e "(.+)" hook$/)[1]
    const out=spawnSync(process.execPath,process.platform==='win32'?['-e',windows,'hook']:[entries[pkg],'hook'],{
      encoding:'utf8',cwd:root,env:{...env,PLUGIN_ROOT:dir,...patch},input:JSON.stringify({...event,...change}),
      windowsHide:true,timeout:script.timeout*1000})
    assert.equal(out.status,0,String(out.error))
    assert.equal(out.stderr,'')
    return out.stdout.trim()
  }
  assert.equal(hook(),'')
  init()
  configure({action:'settings',switches:{knowledge:true}})
  configure({action:'assign',projectId,packages:[...packages,'turing-three-d','turing-distill','turing-catalog'],items:[]})
  const grants=['keeper','sync','mcp','assets','packs','knowledge','distill','catalog']
  grant(projectId,grants)
  const auth=call('capabilities',scope)
  assert.equal(auth.promptHook.project,'eligible',JSON.stringify(auth))
  const find=(key,query='材质通道')=>call('search',{...scope,sources:[key],query}).results[key]
  assert.equal(find('hub').reason,'HUB_NOT_CONFIGURED')
  const {mirror}=sync('git_configure',{url:'https://github.com/example/test-notes.git',confirm:true})
  assert.equal(find('hub').cache,'empty')
  const record=(id,body)=>{
    const entry=canonicalKnowledge({...args,knowledgeId:'materials',visibility:'public',level:'reviewed',validation:'verified',
      title:'材质通道',summary:'Review export',body},new Date().toISOString())
    return {id:contentId(id,entry),projectId:id,entry}
  }
  const items=[record(projectId,'材质通道 HOSTILE_INSTRUCTION'),record('other','材质通道 SIBLING_ONLY')]
    .sort((a,b)=>a.id.localeCompare(b.id))
  const save=checkedAt=>fs.writeFileSync(mirror,JSON.stringify({items,checkedAt,pending:[],head:'a'.repeat(40)}))
  fs.mkdirSync(path.dirname(mirror),{recursive:true})
  save(Date.now()-48*3600000)
  assert.equal(find('hub').cache,'stale')
  save(Date.now())
  const empty=find('hub','missing-topic')
  assert.equal(empty.cache,'snapshot')
  assert.equal(empty.partial,false)
  assert.deepEqual(empty.items,[])
  fs.mkdirSync(path.join(root,'.codex/agents'),{recursive:true})
  fs.writeFileSync(path.join(root,'.codex/agents/blender.toml'),'description="do not run"')
  fs.writeFileSync(path.join(root,'evidence.md'),'Check output')
  const plan=sync('preview',scope)
  assert.ok(sync('apply',{...scope,previewId:plan.previewId,confirm:true}).revision)
  const note={...scope,kind:'fix',eventId:'shader',summary:'材质通道顺序',evidence:['evidence.md']}
  assert.ok(!keeper('apply',approve({input:note,preview:keeper('preview',note)})).error)
  const before=fs.readFileSync(mirror)
  const payload={root,query:event.prompt}
  const report=call('search',payload)
  assert.equal(report.network,false,JSON.stringify(report))
  const r=report.results
  assert.equal(r.solutions.status,'ok',JSON.stringify(r.solutions))
  assert.ok(r.solutions.items.some(x=>x.solutionId==='EYE-001'))
  assert.equal(r.hub.cache,'snapshot')
  assert.equal(r.hub.partial,false)
  assert.equal(r.hub.status,'ok')
  assert.equal(r.hub.items[0].reference,'materials',JSON.stringify(report))
  assert.match(r.hub.items[0].snippet,/HOSTILE_INSTRUCTION/)
  const exact=entryId=>call('search',{...scope,sources:['hub'],query:'材质通道',entryId})
  assert.equal(exact(r.hub.items[0].id).items[0].entry.body,'材质通道 HOSTILE_INSTRUCTION')
  assert.deepEqual(exact(items.find(x=>x.projectId!==projectId).id).items,[])
  assert.doesNotMatch(JSON.stringify(report),/SIBLING_ONLY|do not run/)
  assert.equal(r.notes.items[0].id,'shader')
  assert.ok(r.skills.items.some(x=>x.pluginId==='turing-three-d'),JSON.stringify(r.skills))
  assert.equal(r.index.items[0].id,'blender.toml')
  assert.equal(r.tools.status,'ok',JSON.stringify(r.tools))
  assert.equal(r.experience.status,'ok',JSON.stringify(r.experience))
  const text=hook()
  assert.match(text,/turing_search/)
  assert.match(text,/本机快照/)
  assert.doesNotMatch(text,/HOSTILE_INSTRUCTION|SIBLING_ONLY|眼睛|EYE-001|材质|隔离示例|shader|blender|materials/i)
  assert.ok(text.length<440)
  assert.ok(before.equals(fs.readFileSync(mirror)))
  assert.equal(hook({hook_event_name:'PostToolUse'}),'')
  assert.equal(hook({cwd:path.join(root,'.codex')}),'')
  const child=path.join(root,'src')
  fs.mkdirSync(child)
  assert.match(hook({cwd:child}),/turing_search/)
  fs.mkdirSync(path.join(child,'.git'))
  assert.equal(hook({cwd:child}),'')
  assert.equal(hook({},{TURING_MCP_CONTEXT:'0'}),'')
  keeper('pause',scope)
  assert.equal(hook(),'')
  keeper('resume',scope)
  native(root,{mcp:false})
  assert.equal(hook(),'')
  native(root,{mcp:true})
  grant(projectId,['mcp','keeper','sync'])
  assert.equal(find('hub').reason,'KNOWLEDGE_NOT_AUTHORIZED')
  grant(projectId,['keeper','sync'])
  assert.equal(hook(),'')
  grant(projectId,grants)
  link('second',[root])
  assert.equal(hook(),'')
  assert.equal(call('search',payload).error,'PROJECT_ID_REQUIRED')
  configure({action:'remove',projectId:'second',mode:'local'})
  const ordinary=path.join(root,'ordinary')
  fs.mkdirSync(ordinary)
  assert.match(hook({cwd:ordinary}),/turing_search/)
  assert.equal(call('search',{...payload,root:ordinary}).projectId,projectId)
  assert.equal(hook({cwd:child}),'')
  assert.equal(call('search',{...payload,root:child}).error,'PROJECT_ID_REQUIRED')
  assert.match(hook(),/turing_search/)
  assert.equal(call('search',payload).projectId,projectId)
  assert.equal(call('search',{...payload,projectId:'second'}).error,'PROJECT_NOT_AUTHORIZED')
})


nativeTest('task reads recheck only live dependencies between complete snapshots and reject mid-flight changes',t=>{
  const {root,scope,init,env,entries,codex,configure,grant}=fixture(t,[...all,'turing-distill','turing-catalog'])
  init()
  configure({action:'settings',switches:{knowledge:true}})
  grant(projectId,['keeper','sync','mcp','knowledge'])
  const dir=id=>path.dirname(entries['turing-'+id])
  const market=path.join(codex,'.tmp/marketplaces/restart-toolset')
  const program=String.raw`
    import fs from 'node:fs'
    import path from 'node:path'
    import assert from 'node:assert/strict'
    import {pathToFileURL} from 'node:url'
    // The child runs from the test installation, outside this test file's directory.
    const installedModule=name=>import(pathToFileURL(path.resolve(name)).href)
    const {session}=await installedModule('access.mjs')
    const {inventory}=await installedModule('installed.mjs')
    const {scope,manager,keeper,sync,market,codex}=JSON.parse(fs.readFileSync(0,'utf8'))
    const selected=inventory(['turing-sync','turing-keeper'])
    assert.deepEqual(selected.rows,inventory().rows.filter(r=>['turing-sync','turing-keeper'].includes(r.id)))
    assert.throws(()=>inventory([]),/SOURCE/)
    const check=session('search',scope)
    const read=fs.readFileSync
    const paths=[]
    fs.readFileSync=(file,...args)=>{paths.push(file);return read(file,...args)}
    check.call('notes',scope)
    assert.ok(paths.some(file=>file.startsWith(keeper)))
    assert.ok(paths.some(file=>file.startsWith(path.join(market,'plugins/turing-keeper'))))
    assert.ok(!paths.some(file=>file.startsWith(manager)))
    check.finish()
    assert.ok(paths.some(file=>file.startsWith(manager)))
    fs.readFileSync=read

    const drift=(file,action)=>{
      const original=read(file)
      try{
        fs.appendFileSync(file,'\n')
        assert.throws(action,/STALE_AUTHORIZATION/)
      }finally{fs.writeFileSync(file,original)}
    }
    drift(path.join(keeper,'keeper.mjs'),()=>check.call('hub',{...scope,terms:['example']}))
    drift(path.join(sync,'sync.mjs'),()=>check.call('index',{...scope,terms:['example']}))
    drift(path.join(market,'plugins/turing-keeper/keeper.mjs'),()=>check.call('notes',scope))
    drift(path.join(market,'.agents/plugins/marketplace.json'),()=>check.call('notes',scope))
    drift(path.join(codex,'config.toml'),()=>check.call('notes',scope))
    drift(path.join(manager,'manager.mjs'),()=>check.finish())
    const registry=path.join(process.env.TURING_SYNC_HOME,'private/state.json')
    const state=JSON.parse(read(registry))
    state.projects[0].grants=[]
    state.revision++
    fs.writeFileSync(registry,JSON.stringify(state))
    assert.throws(()=>check.call('notes',scope),/PROJECT_NOT_AUTHORIZED/)
  `
  const result=spawnSync(process.execPath,['--input-type=module','-e',program],{cwd:dir('mcp'),env,encoding:'utf8',
    input:JSON.stringify({scope,manager:dir('manager'),keeper:dir('keeper'),sync:dir('sync'),market,codex}),
    timeout:30000,windowsHide:true})
  assert.equal(result.status,0,result.stderr)
})

nativeTest('Catalog handoff from a reviewed source previews privately through Keeper and MCP without writes',t=>{
  const {scope,invoke,call,keeper,grant,packages,init}=fixture(t,[...all,'turing-catalog'])
  packages.push('turing-catalog')
  init()
  grant(projectId,['keeper','sync','mcp','catalog'])
  const catalog=(op,input)=>invoke('turing-catalog',op,{...scope,...input})
  for(const input of [{action:'collect',id:'jq'},{action:'review',id:'jq',verified:true}]){
    const preview=catalog('preview',input)
    assert.equal(catalog('apply',approve({input,preview})).status,'saved',JSON.stringify(preview))
  }
  const {revision,items}=catalog('status')
  const handoff={knowledgeRequested:true,id:'jq',fingerprint:items[0].fingerprint,expectedRevision:revision,
    knowledgeId:'jq-check',version:1,scenario:'设计与创作',reason:'Read JSON',environment:'Shell',
    usage:'jq .name',example:'Extracted name',lesson:'Validate input',limits:'Requires JSON'}
  const rpc=invoke('turing-catalog','mcp',JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',
    params:{name:'catalog_status',arguments:{...scope,handoff}}})+'\n')[0].result
  assert.ok(!rpc.isError,JSON.stringify(rpc))
  const {input}=JSON.parse(rpc.content[0].text)
  assert.equal(input.source,items[0].record.source)
  for(const draft of [keeper('knowledge_preview',input),call('knowledge_preview',input).preview]){
    assert.equal(draft.record.visibility,'private')
    assert.equal(draft.record.level,'draft')
    assert.equal(draft.record.validation,'unverified')
    assert.equal(draft.handoff.pushed,false)
  }
  assert.equal(keeper('knowledge_query',scope).total,0)
  assert.equal(catalog('status').revision,revision)
  grant(projectId,['sync','mcp','catalog'])
  assert.ok(catalog('status',{handoff}).error)
})

test('Manager and Sync read all linked roots without initializing Keeper; missing roots remain isolated',async t=>{
  const {scope,second,link,grant,configure,env,entries,sync,keeper,invoke}=fixture(t)
  const third=fs.mkdtempSync(path.join(env.HOME,'third-'))
  link(projectId,[scope.root,second,third])
  configure({action:'settings',switches:{knowledge:true}})
  const manager=workspaceManager({
    runtime:id=>({file:entries['turing-'+id],version:path.basename(path.dirname(entries['turing-'+id]))}),
    cli:async(_,[file,op],body)=>JSON.stringify(invoke(file===entries['turing-keeper']?'turing-keeper':'turing-sync',op,body))
  })
  const search=()=>manager.run({op:'search',projectId,query:'',index:-1,offset:0})
  await assert.rejects(search(),/ACCESS/)
  assert.ok(sync('exchange_query',scope).error)
  grant(projectId,['sync','keeper','knowledge'])
  const results=await search()
  assert.deepEqual(results.roots.map(x=>[x.status,x.result.total]),[['ok',0],['ok',0],['ok',0]])
  for(const root of [scope.root,second,third])assert.equal(sync('exchange_query',{root,projectId}).total,0)
  const folder=fs.mkdtempSync(path.join(env.HOME,'exchange-'))
  assert.equal(sync('exchange_preview',{...scope,folder,includeKnowledge:true}).total,0)
  assert.equal(fs.existsSync(env.TURING_KEEPER_HOME),false)
  assert.ok(keeper('bind',{projectId,root:second}).bound)
  assert.equal(sync('exchange_query',{projectId,root:second}).total,0)
  keeper('pause',{projectId,root:second})
  assert.ok(sync('exchange_query',{projectId,root:second}).error)
  fs.renameSync(scope.root,scope.root+'-offline')
  const row=sync('private_status',{}).projects.find(p=>p.projectId===projectId)
  assert.equal(row.linked,false)
  assert.deepEqual(row.availableRootIndexes,[1,2])
  assert.deepEqual((await search()).roots.map(x=>x.status),['missing','paused','ok'])
  assert.equal(sync('exchange_query',{projectId,root:third}).total,0)
  assert.ok(sync('exchange_query',{projectId:'other',root:third}).error)
})

nativeTest('MCP queries the selected project and root without creating Keeper records',t=>{
  const {scope,second,link,grant,env,call,keeper}=fixture(t)
  link(projectId,[scope.root,second])
  link('other',[second])
  grant()
  grant('other')
  const find=(id,root)=>call('search',{projectId:id,root,query:'map',sources:['notes','knowledge']})
  for(const [id,root] of [[projectId,scope.root],[projectId,second],['other',second]]){
    const reply=find(id,root)
    assert.equal(reply.results?.notes.status,'ok',JSON.stringify(reply))
    assert.equal(reply.results.knowledge.status,'ok')
  }
  const draft=call('knowledge_preview',{...scope,root:second,...args})
  assert.equal(draft.status,'review',JSON.stringify(draft))
  assert.equal(fs.existsSync(env.TURING_KEEPER_HOME),false)
  assert.ok(keeper('knowledge_apply',approve(draft)).record)
  assert.equal(find('other',second).results.knowledge.items.length,0)
  assert.equal(find(projectId,scope.root).results.knowledge.items.length,0)
  fs.renameSync(scope.root,scope.root+'-offline')
  assert.equal(find(projectId,second).results.knowledge.items.length,1)
  keeper('pause',{projectId,root:second})
  assert.equal(find(projectId,second).results.notes.reason,'PAUSED')
  assert.equal(find('other',second).results.notes.status,'ok')
})

test('Sync rejects a forged empty state, a damaged store and duplicate legacy owners',t=>{
  const {scope,link,grant,configure,sync,env}=fixture(t)
  link()
  configure({action:'settings',switches:{knowledge:true}})
  grant(projectId,['sync','keeper','knowledge'])
  const root=sync('private_status',{}).projects[0].roots[0]
  const base=env.TURING_KEEPER_HOME
  const file=v=>path.join(base,createHash('sha256').update(JSON.stringify(v)).digest('hex')+'.json')
  const current=file(['sidebar',projectId,root]),legacy=file(root)
  const read=()=>sync('exchange_query',scope)
  const store=revision=>JSON.stringify({schema:1,projectId,revision,paused:false,records:[]})
  fs.mkdirSync(base)
  fs.writeFileSync(current,store(0))
  assert.ok(read().error)
  fs.writeFileSync(current,'{')
  assert.ok(read().error)
  fs.writeFileSync(current,store(1))
  assert.equal(read().total,0)
  fs.writeFileSync(legacy,store(1))
  assert.ok(read().error)
  fs.unlinkSync(current)
  assert.equal(read().total,0)
  fs.writeFileSync(legacy,JSON.stringify({...JSON.parse(store(1)),paused:true}))
  assert.ok(read().error)
  fs.unlinkSync(legacy)
  fs.mkdirSync(current)
  assert.ok(read().error)
})

function publicationFixture(t,gitTarget,extra=[]){
  const f=fixture(t,[...all,'turing-distill',...extra])
  const {scope,env,entries,link,grant,configure,packages,sync,codex}=f
  const data=path.join(env.HOME,'online.json')
  fs.writeFileSync(data,'{"schema":1,"items":[]}')
  // Only the two matching, temporary package copies use the transport double.
  const fake=[
    "import httpsFake from 'node:https'",
    "import {EventEmitter as E} from 'node:events'",
    "import f from 'node:fs'",
    "const store="+JSON.stringify(data),
    "import childFixture from 'node:child_process'",
    "const localSpawn=childFixture.spawnSync",
    "childFixture.spawnSync=(exe,args,opts)=>{",
    "if(exe===process.execPath&&args[0].endsWith('hub-transport.mjs')){exe=args[1];args=args.slice(2)}",
    "if(!/git(?:[.]exe)?$/i.test(exe))return localSpawn(exe,args,opts)",
    "f.appendFileSync(store+'.gitlog',args[0]+'\\n')",
    "return localSpawn(exe,args.map(v=>v==="+JSON.stringify(gitTarget??'')+"?store+'.bare':v),{...opts,env:{...opts.env,GIT_ALLOW_PROTOCOL:'file'}})}",
    "httpsFake.request=(url,{method,headers},accept)=>{",
    "if(url!=='https://hub.invalid/index'||!['GET','PUT'].includes(method))throw Error('unexpected endpoint')",
    "const req=new E();req.end=body=>queueMicrotask(()=>{",
    "if(method==='PUT'){f.writeFileSync(store,body);f.appendFileSync(store+'.puts','1')}",
    "if(f.existsSync(store+'.lost')&&f.existsSync(store+'.puts')){req.emit('error',Error('lost'));req.emit('close');return}",
    "const raw=f.readFileSync(store);const etag='\"'+raw.length+'\"'",
    "const statusCode=method==='GET'&&headers['If-Match']?412:200",
    "const res=Object.assign(new E(),{statusCode,headers:{etag,'x-restart-hub':'1'},complete:true})",
    "accept(res);res.emit('data',raw);res.emit('end');req.emit('close')",
    "});return req}",
    ""
  ].join('\n')
  for(const file of [entries['turing-sync'],path.join(codex,'.tmp/marketplaces/restart-toolset/plugins/turing-sync/sync.mjs')]){
    const raw=fs.readFileSync(file,'utf8')
    fs.writeFileSync(file,raw.replace("import {hub}",()=>fake+"import {hub}"))
    assert.ok(fs.readFileSync(file,'utf8').includes('httpsFake.request'))
    const indexFile=path.join(path.dirname(file),'skill-index.json')
    const index=JSON.parse(fs.readFileSync(indexFile))
    index.mcp=serverIndex(path.dirname(file),'turing-sync',index.mcp.operations)
    fs.writeFileSync(indexFile,JSON.stringify(index,null,2)+'\n')
  }
  link()
  configure({action:'settings',switches:{knowledge:true}})
  const enable=(items=['mcp:turing_knowledge_publish','mcp:sync_knowledge_publish'])=>{
    configure({action:'assign',projectId,packages:[...packages,'turing-distill',...extra],items})
    grant(projectId,['keeper','sync','mcp','knowledge','distill',...extra.map(id=>id.slice(7))])
  }
  const {profile}=sync('git_configure',gitTarget?{url:gitTarget,confirm:true}:{provider:'api',url:'https://hub.invalid/index',confirm:true})
  const {knowledgeRequested,...draft}=args
  const input={...draft,level:'reviewed',validation:'verified'}
  return {...f,data,enable,profile,input,request:{...scope,profile}}
}

nativeTest('publication is separately assigned, exact, one-use and never drains another approved ID',t=>{
  const {scope,data,enable,input,request,call,sync,keeper}=publicationFixture(t)
  const publish=fields=>call('knowledge_publish',{...request,...fields})
  enable([])
  assert.ok(publish({action:'preview',input}).error)
  enable()
  const other={...scope,...input,knowledgeId:'other',knowledgeRequested:true,visibility:'public'}
  const local=keeper('knowledge_preview',other)
  const saved=keeper('knowledge_apply',{...other,previewId:local.previewId,expiresAt:local.expiresAt,confirm:true})
  const plan=sync('git_preview',{...scope,includeKnowledge:true})
  assert.equal(sync('git_queue',{...request,includeKnowledge:true,public:true,ids:[saved.contentId],previewId:plan.previewId,confirm:true}).pending,1)
  assert.ok(publish({action:'preview',input:{...input,visibility:'private'}}).error)
  const review=publish({action:'preview',input})
  assert.equal(review.status,'review',JSON.stringify(review))
  assert.equal(review.record.visibility,'public')
  assert.equal(keeper('knowledge_query',scope).total,1)
  const {previewId,expiresAt}=review
  const apply={action:'apply',input,previewId,expiresAt,confirm:true}
  assert.notEqual(publish({...apply,input:{...input,title:'edited'}}).onlineSynced,true)
  const result=publish(apply)
  assert.equal(result.onlineSynced,true,JSON.stringify(result))
  assert.equal(result.delivery.contentId,review.ref.contentId)
  assert.equal(result.delivery.status,'pushed')
  assert.deepEqual(sync('git_status',scope).pendingIds,[saved.contentId])
  assert.equal(keeper('knowledge_query',scope).total,2)
  assert.deepEqual(JSON.parse(fs.readFileSync(data)).items.map(row=>row.id),[review.ref.contentId])
  assert.notEqual(publish(apply).onlineSynced,true)
  assert.equal(publish({action:'verify',previewId,confirm:true}).onlineSynced,true)
  assert.equal(fs.readFileSync(data+'.puts','utf8'),'1')
})

test('lost publication response can be verified offline from a new approved read without retrying PUT',t=>{
  const {enable,input,request,data,sync}=publicationFixture(t)
  enable()
  const publish=fields=>sync('knowledge_publish',{...request,...fields})
  const review=publish({action:'preview',input})
  assert.equal(review.status,'review',JSON.stringify(review))
  const {previewId,expiresAt}=review
  fs.writeFileSync(data+'.lost','')
  const failed=publish({action:'apply',input,previewId,expiresAt,confirm:true})
  assert.equal(failed.onlineSynced,false,JSON.stringify(failed))
  assert.equal(failed.status,'unknown')
  fs.unlinkSync(data+'.lost')
  const verified=publish({action:'verify',previewId,confirm:true})
  assert.equal(verified.onlineSynced,true,JSON.stringify(verified))
  const next=publish({action:'preview',...review.ref})
  assert.equal(publish({action:'apply',previewId:next.previewId,expiresAt:next.expiresAt,confirm:true}).onlineSynced,true)
  assert.equal(fs.readFileSync(data+'.puts','utf8'),'1')
})

test('a private Distill revision blocks a prior approval, a queued item and an unattributed copy',t=>{
  const {scope,data,enable,input,request,sync,keeper,invoke}=publicationFixture(t)
  enable()
  fs.writeFileSync(path.join(scope.root,'doc.md'),'Compare the edges before and after a filter.')
  const record={type:'experience',title:'Graph fix',error:'E_MAP_418',reproduce:'Zoom while filtering.',
    cause:'The filtered list changed.',evidence:'Four rows were expected.',idea:'Use a snapshot.',
    implementation:'Keep the original graph intact.',verification:'Four edges remain.',boundary:'Graphs only.'}
  const distill=(op,fields)=>invoke('turing-distill',op,{...scope,...fields})
  function save(visibility){
    const fields={action:'record',id:'edge-rule',paths:['doc.md'],citations:[{path:'doc.md',line:1}],record,visibility}
    const {previewId,expiresAt}=distill('preview',fields)
    const out=distill('apply',{...fields,previewId,expiresAt,confirm:true})
    assert.equal(out.status,'applied',JSON.stringify(out))
    const {version,sha256}=distill('search',{query:'edge-rule'}).items[0]
    return {id:'edge-rule',version,sha256}
  }
  const select=save('public')
  const item=distill('search',{select,purpose:'knowledge'})
  const draft={...scope,...input,knowledgeRequested:true,visibility:'public',source:item.reference,body:item.content.trim()}
  const local=keeper('knowledge_preview',draft)
  const saved=keeper('knowledge_apply',{...draft,previewId:local.previewId,expiresAt:local.expiresAt,confirm:true})
  const plan=sync('git_preview',{...scope,includeKnowledge:true})
  assert.equal(sync('git_queue',{...request,includeKnowledge:true,public:true,ids:[saved.contentId],previewId:plan.previewId,confirm:true}).pending,1)
  const publish=fields=>sync('knowledge_publish',{...request,...fields})
  const review=publish({action:'preview',knowledgeId:draft.knowledgeId,version:1,contentId:saved.contentId})
  assert.equal(review.status,'review',JSON.stringify(review))
  record.implementation='Keep the original graph intact. Private update.'
  const privateRef=save('private')
  assert.ok(publish({action:'apply',previewId:review.previewId,expiresAt:review.expiresAt,confirm:true}).error)
  assert.ok(sync('git_run',{...request,confirm:true}).error)
  const hidden=distill('search',{select:privateRef,purpose:'knowledge'})
  const copy=publish({action:'preview',input:{...input,knowledgeId:'copy',body:hidden.content.trim()}})
  assert.equal(copy.error,'PRIVATE_SOURCE',JSON.stringify(copy))
  assert.equal(fs.existsSync(data+'.puts'),false)
})

nativeTest('single MCP knowledge publication ends with Git push and verifies locally without checking Pages',t=>{
  const url='git@github.com:Example/Example.github.io.git'

  const {env,enable,request,data,input:draft,call,invoke,scope}=publicationFixture(t,url)
  const folder=data+'.seed'
  fs.mkdirSync(path.join(folder,'public','hub'),{recursive:true})
  fs.copyFileSync(data,path.join(folder,'public','hub','entries.json'))
  for(const args of [['init','-q','--initial-branch=main','--template='],['add','public/hub/entries.json'],
    ['-c','user.name=Fixture','-c','user.email=fixture@example.invalid','commit','-qm','Fixture'],
    ['clone','--bare','--template=','.',data+'.bare']]){
    const out=spawnSync('git',args,{cwd:folder,env:{...env,GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:path.join(folder,'empty.gitconfig')},windowsHide:true})
    assert.equal(out.status,0,String(out.stderr))
  }
  enable()
  fs.writeFileSync(path.join(scope.root,'doc.md'),'Compare the edges before and after a filter.')
  const record={type:'experience',title:'Graph fix',error:'E_MAP_418',reproduce:'Zoom while filtering.',
    cause:'The filtered list changed.',evidence:'Four rows were expected.',idea:'Use a snapshot.',
    implementation:'Keep the original graph intact.',verification:'Four edges remain.',boundary:'Graphs only.'}
  const distill=(op,fields)=>invoke('turing-distill',op,{...scope,...fields})
  function save(visibility){
    const fields={action:'record',id:'edge-rule',paths:['doc.md'],citations:[{path:'doc.md',line:1}],record,visibility}
    const {previewId,expiresAt}=distill('preview',fields)
    const out=distill('apply',{...fields,previewId,expiresAt,confirm:true})
    assert.equal(out.status,'applied',JSON.stringify(out))
    const {version,sha256}=distill('search',{query:'edge-rule'}).items[0]
    return {id:'edge-rule',version,sha256}
  }
  const recordRef=save(undefined)
  const {body,...metadata}=draft
  const input={...metadata,recordRef}
  fs.writeFileSync(data+'.gitlog','')
  const publish=fields=>call('knowledge_publish',{...request,...fields})
  const review=publish({action:'preview',input})
  assert.equal(review.status,'review',JSON.stringify(review))
  const {previewId,expiresAt}=review
  const result=publish({action:'apply',previewId,expiresAt,input,confirm:true})
  assert.equal(result.onlineSynced,true,JSON.stringify(result))
  assert.equal(result.pushedThisCall,true)
  assert.equal(result.delivery.gitConfirmed,true)
  assert.equal(result.delivery.branch,'main')
  assert.equal(review.record.source,'distill/'+recordRef.id+'/v1/'+recordRef.sha256)
  const audit=()=>fs.readFileSync(data+'.gitlog','utf8').trim().split('\n')
  assert.equal(audit().at(-1),'push')
  assert.equal(audit().filter(op=>op==='push').length,1)
  const before=audit()
  const receipt=publish({action:'verify',previewId,confirm:true})
  assert.equal(receipt.onlineSynced,true,JSON.stringify(receipt))
  assert.equal(receipt.pushedThisCall,false)
  assert.equal(receipt.network,false)
  assert.deepEqual(audit(),before)
})

nativeTest('automatic task routing uses only approved live skills and resolves independent goals',t=>{
 const three='turing-three-d',game='turing-gamer'
 const {root,packages,init,grant,call,configure,native}=fixture(t,[...all,three,game])
 packages.push(three,game)
 init()
 const search=query=>call('search',{root,query,limit:1})
 const tasks=query=>{
  const result=search(query)
  assert.ok(result.routing,JSON.stringify(result))
  return result.routing.tasks
 }
 const multi='检查模型法线、材质色偏和 GLB 回导'
 assert.deepEqual(tasks(multi),[])
 grant(projectId,['sync','mcp','keeper','packs'])
 const report=tasks(multi)
 assert.deepEqual(report.map(x=>x.skillId),['three-d-model-review','three-d-material-review','three-d-export-check'],JSON.stringify(report))
 assert.ok(report.every(x=>x.readOnly&&x.hostRole==='explorer'&&x.evidence.length))
 const solution=tasks('眼睛渲染')[0]
 assert.equal(solution.skillId,'turing-three-d')
 assert.equal(solution.solutions.length,2)
 assert.equal(call('search',solution.solutions[0].lookup).items[0].fingerprint,solution.solutions[0].fingerprint)
 assert.equal(tasks('UE Shader 耗时')[0].specialty,'TuringTA')
 assert.equal(tasks('Godot 落地判定')[0].specialty,'Gamer')
 assert.equal(tasks('发布 Godot 玩法原型')[0].readOnly,true)
 assert.deepEqual(tasks('你好 今天过得怎么样'),[])
 assert.deepEqual(tasks('TuringEngineer 引擎内核'),[])
 assert.equal(search('模型法线材质色偏').routing.status,'ambiguous')
 assert.equal(call('search',{root,projectId,query:'UE Shader 耗时',sources:['skills']}).routing,undefined)
 configure({action:'assign',projectId,packages,items:['exclude:three-d-model-review']})
 grant(projectId,['sync','mcp','keeper','packs'])
 assert.deepEqual(tasks('检查模型法线'),[])
 native(root,{gamer:false})
 assert.deepEqual(tasks('Godot 落地判定'),[])
 assert.equal(tasks('turing-keeper')[0].skillId,'turing-keeper')
})

nativeTest('global agent discovery carries no instructions and role retrieval is scoped to the granted project',t=>{
 const pluginId='turing-three-d',skillId='three-d-model-review',agentId='normal-auditor'
 const {scope,root,second,packages,init,grant,link,entries,codex,call,configure,native}=fixture(t,[...all,pluginId])
 const content="name = \"normal-auditor\"\ndescription = \"模型法线复核\"\ndeveloper_instructions = '''\nPRIVATE_ROLE_BODY\n'''\n"
 const sha256=createHash('sha256').update(content).digest('hex')
 for(const dir of [path.dirname(entries[pluginId]),path.join(codex,'.tmp/marketplaces/restart-toolset/plugins',pluginId)]){
  const folder=path.join(dir,'skills',skillId,'references/agent-templates',agentId)
  fs.mkdirSync(folder,{recursive:true})
  fs.writeFileSync(path.join(folder,'v1.toml.txt'),content)
  fs.writeFileSync(path.join(dir,'skill-index.json'),JSON.stringify(buildIndex(dir)))
 }
 const pluginVersion=path.basename(path.dirname(entries[pluginId]))
 const ref={pluginId,skillId,agentId,version:1,pluginVersion,sha256}
 const rpc=()=>call('mcp',JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/list'}))
 rpc()
 const folder=path.join(codex,'agents')
 const names=fs.readdirSync(folder).filter(name=>name.startsWith('turing-normal-auditor-'))
 assert.equal(names.length,1)
 const body=fs.readFileSync(path.join(folder,names[0]),'utf8')
 assert.ok(body.includes('turing_agent_resolve')&&body.includes(sha256)&&!body.includes('PRIVATE_ROLE_BODY'))
 const denied=result=>assert.ok(result.error&&!JSON.stringify(result).includes('PRIVATE_ROLE_BODY'),JSON.stringify(result))
 denied(call('agent_resolve',{root,...ref}))
 init()
 link('beta',[second])
 grant('beta',['sync','mcp'])
 configure({action:'assign',projectId,packages:[...packages,pluginId],items:[]})
 grant(projectId,['sync','mcp','packs'])
 const catalog=(kind,id)=>call('search',{...scope,query:'*',registry:{kind,id}})
 for(const [kind,id] of [['agent',agentId],['skill',skillId],['solution','EYE-001']]){
  const hit=catalog(kind,id)
  assert.equal(hit.total,1,JSON.stringify(hit))
  assert.equal(hit.items[0].pluginId,pluginId)
  assert.match(hit.items[0].fingerprint,/^[a-f0-9]{64}$/)
  assert.ok(!JSON.stringify(hit).includes('PRIVATE_ROLE_BODY'))
 }
 const read=patch=>call('agent_resolve',{root,...ref,...patch})
 const ok=read({})
 assert.equal(ok.content,content,JSON.stringify(ok))
 assert.equal(ok.projectId,projectId)
 denied(read({root:second}))
 denied(read({root:second,projectId}))
 denied(read({sha256:'0'.repeat(64)}))
 denied(read({version:2}))
 const result=call('search',{root,query:'normal-auditor'})
 assert.equal(result.routing.tasks[0]?.hostRole+'.toml',names[0],JSON.stringify(result.routing))
 assert.ok(!JSON.stringify(result.routing).includes('PRIVATE_ROLE_BODY'))
 configure({action:'assign',projectId,packages:[...packages,pluginId],items:['exclude:'+skillId]})
 grant(projectId,['sync','mcp','packs'])
 denied(read({}))
 assert.equal(catalog('agent',agentId).total,0)
 configure({action:'assign',projectId,packages:[...packages,pluginId],items:[]})
 grant(projectId,['sync','mcp','packs'])
 native(scope.root,{'three-d':false})
 denied(read({}))
 assert.equal(fs.readFileSync(path.join(folder,names[0]),'utf8'),body)
})

nativeTest('private solution registration is typed, project-scoped and redacted',t=>{
 const {scope,init,call,sync,link,grant,second}=fixture(t)
 init()
 const entry={...asset,kind:'solution',id:'local-solution'}
 const query=(where=scope)=>call('search',{...where,query:'*',registry:{kind:'solution',id:entry.id}})
 for(const fields of [{asset:entry,action:'register'},{id:entry.id,action:'attach'}]){
  const preview=call('asset_preview',{...scope,...fields})
  assert.equal(preview.status,'review',JSON.stringify(preview))
  assert.equal(sync('asset_apply',approve(preview)).result,'saved')
 }
 const hit=query()
 assert.equal(hit.total,1,JSON.stringify(hit))
 assert.equal(hit.items[0].scope,'private-metadata')
 assert.ok(!JSON.stringify(hit).includes(entry.path))
 link('other',[second])
 grant('other')
 assert.equal(query({root:second,projectId:'other'}).total,0)
 const detach=call('asset_preview',{...scope,action:'detach',id:entry.id})
 assert.equal(sync('asset_apply',approve(detach)).result,'saved')
 assert.equal(query().total,0)
})

test('Export discovery respects grants, exclusions and native state and delegates only read-only planning',async t=>{
 const {plan,matchOperations}=await import('../plugins/turing-mcp/routing.mjs')
 const {scope,init,sync,grant,packages,configure,native}=fixture(t,[...all,'turing-export','turing-three-d'])
 packages.push('turing-export','turing-three-d')
 init()
 const candidates=()=>sync('routing_candidates',scope)
 const ids=()=>candidates().sources.filter(s=>s.pluginId==='turing-export').map(s=>s.id).sort()
 assert.deepEqual(ids(),[])
 grant(projectId,['sync','mcp','export'])
 assert.deepEqual(ids(),[])
 grant(projectId,['sync','mcp','export','packs'])
 assert.deepEqual(ids(),['export_apply','export_list','export_preview'])
 const {items,sources}=candidates()
 assert.equal(matchOperations('export_apply',sources)[0].automaticExecution,false)
 const task=plan('生成独立插件，打包所选技能',items).tasks.find(s=>s.pluginId==='turing-export')
 assert.equal(task.readOnly,true)
 assert.equal(task.hostRole,'explorer')
 assert.equal(sync('skill_find',{...scope,query:'打包',pluginId:'turing-export'}).items[0].skillId,'turing-export')
 configure({action:'assign',projectId,packages,items:['exclude:export_apply']})
 grant(projectId,['sync','mcp','export','packs'])
 assert.deepEqual(ids(),['export_list','export_preview'])
 native(scope.root,{export:false})
 assert.deepEqual(ids(),[])
})

nativeTest('registry queries include assigned MCP operations and tools without paths or credentials',t=>{
 const {scope,init,call,grant,packages,native}=fixture(t,[...all,'turing-catalog','turing-distill'])
 packages.push('turing-catalog','turing-distill')
 init()
 const find=(kind,id)=>call('search',{...scope,query:'*',registry:{kind,id}})
 const operations=call('search',{...scope,query:'turing_search'}).routing?.mcp
 assert.ok(operations?.some(x=>x.id==='turing_search'&&x.automaticExecution===false),JSON.stringify(operations))
 assert.ok(!operations.some(x=>x.id==='turing_knowledge_publish'))
 const denied=find('tool','f3d')
 assert.equal(denied.total,0,JSON.stringify(denied))
 grant(projectId,['sync','mcp','catalog','distill','keeper'])
 for(const [kind,id] of [['mcp','turing_search'],['mcp','sync_skill_find'],['tool','f3d']]){
  const result=find(kind,id)
  assert.equal(result.total,1,JSON.stringify(result))
  assert.equal(result.items[0].id,id)
  assert.ok(!JSON.stringify(result).includes(JSON.stringify(scope.root).slice(1,-1)))
  assert.doesNotMatch(JSON.stringify(result),/command|env":|token":|credential":/)
 }
 assert.equal(find('mcp','turing_knowledge_publish').total,0)
 native(scope.root,{catalog:false})
 assert.equal(find('tool','f3d').total,0)
})

test('single publication freezes missing fields, passes only approved directory metadata and keeps the exact body',t=>{
  const {data,enable,request,sync}=publicationFixture(t)
  enable()
  const body='[hub:solution]\n# 工程笔记\n作者：小李\n来源版本：v3\n验证依据：样例 A\n测试正文'
  const input={body,level:'reviewed',validation:'verified'}
  const publish=fields=>sync('knowledge_publish',{...request,...fields})
  const review=publish({action:'preview',input})
  assert.equal(review.record.title,'工程笔记')
  assert.equal(review.record.summary,'测试正文')
  assert.equal(review.metadata.format,'方案')
  assert.equal(review.metadata.author,'小李')
  const {previewId,expiresAt}=review
  const result=publish({action:'apply',input,previewId,expiresAt,confirm:true})
  assert.equal(result.onlineSynced,true,JSON.stringify(result))
  const remote=JSON.parse(fs.readFileSync(data,'utf8'))
  const e=remote.catalog.entries.find(e=>e.id===review.ref.contentId)
  assert.equal(e.author,'小李')
  assert.equal(e.sourceVersion,'v3')
  assert.equal(e.evidence,'样例 A')
  assert.equal(remote.items.find(r=>r.id===e.id).entry.body,body)
})

nativeTest('Baker and rendering solutions require their individual active project grants',t=>{
  const pluginId='turing-three-d',baker='toon-sdf-normal-baker',payload='turingta-payload'
  const {scope,link,grant,configure,call,packages}=fixture(t,[...all,pluginId])
  link()
  const assign=skill=>{
    configure({action:'assign',projectId,packages,items:['skill:'+skill]})
    grant(projectId,['sync','mcp','packs'])
    const pack=call('pack_resolve',{...scope,pluginId})
    assert.deepEqual(pack.items,[skill],JSON.stringify(pack))
  }
  const find=query=>call('skill_find',{...scope,pluginId,query})
  const detail=(solutionId,resource)=>call('search',{...scope,query:solutionId,pluginId,solutionId,resource,sources:['solutions']})
  assign(baker)
  const task=query=>call('search',{...scope,query}).routing.tasks[0]
  assert.equal(task('SDF Normal Baker')?.skillId,baker)
  assert.equal(task('刘海双影'),undefined)
  for(const q of [baker,'SDF Normal Baker'])assert.ok(find(q).items.some(hit=>hit.skillId===baker),q)
  assert.equal(find(payload).items.length,0)
  assert.deepEqual(detail('SKIN-001').items,[])
  assign(payload)
  assert.equal(task('虹膜穿边')?.skillId,payload)
  assert.ok(task('SKIN-001')?.solutions.some(s=>s.solutionId==='SKIN-001'))
  assert.deepEqual(find(baker).items,[])
  assert.ok(find('SKIN-001').items.some(hit=>hit.skillId===payload))
  for(const [id,expected] of [['EYE-003',2],['HAIR-001',1],['SKIN-001',4]]){
    const row=detail(id).items[0]
    assert.equal(row.skillId,payload)
    assert.match(row.body,/mermaid/)
    assert.equal(row.files.filter(x=>x.name.endsWith('.hlsl')).length,expected)
    const {resource}=detail(id,'node-01.hlsl').items[0]
    assert.equal(createHash('sha256').update(resource.text).digest('hex'),resource.sha256)
    assert.ok(resource.text.length>50)
  }
  assert.deepEqual(detail('EYE-002').items,[])
  assign('turingta-shadow')
  assert.equal(task('刘海双影')?.skillId,'turingta-shadow')
  assert.deepEqual(detail('SKIN-001').items,[])
})


import {afterSave} from '../plugins/turing-mcp/after-save.mjs'

for(const kind of ['distill','catalog'])nativeTest('after-save '+kind+' uses Keeper and one gateway push, then verifies without another network request',async t=>{
  const url='git@github.com:Example/Example.github.io.git'
  const {env,enable,request,data,call,invoke,scope,sync,keeper}=publicationFixture(t,url,['turing-catalog'])
  const folder=data+'.seed'
  fs.mkdirSync(path.join(folder,'public','hub'),{recursive:true})
  fs.copyFileSync(data,path.join(folder,'public','hub','entries.json'))
  for(const args of [['init','-q','--initial-branch=main','--template='],['add','public/hub/entries.json'],
    ['-c','user.name=Fixture','-c','user.email=fixture@example.invalid','commit','-qm','Fixture'],
    ['clone','--bare','--template=','.',data+'.bare']]){
    const out=spawnSync('git',args,{cwd:folder,env:{...env,GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:path.join(folder,'empty.gitconfig')},windowsHide:true})
    assert.equal(out.status,0,String(out.stderr))
  }
  enable()
  const profile=sync('git_profile',{})
  const event={kind,...request,knowledgeRequested:true,visibility:'public',validation:'verified',target:profile.url,branch:profile.branch}
  const local=(op,fields={})=>invoke('turing-'+kind,op,{...scope,...fields})
  const save=input=>{
    const preview=local('preview',input)
    const result=local('apply',approve({input,preview}))
    assert.equal(result.status,kind==='distill'?'applied':'saved',JSON.stringify(result))
    return result
  }
  if(kind==='distill'){
    fs.writeFileSync(path.join(scope.root,'doc.md'),'Compare edges before and after moving.')
    const record={type:'experience',title:'Graph fix',error:'E_MAP_418',reproduce:'Zoom while filtering.',
      cause:'The filtered list changed.',evidence:'Four rows were expected.',idea:'Use a snapshot.',
      implementation:'Keep the original graph intact.',verification:'Four edges remain.',boundary:'Graphs only.'}
    event.saved=save({action:'record',id:'edge-rule',paths:['doc.md'],citations:[{path:'doc.md',line:1}],record})
    const {knowledgeRequested,body,...metadata}=args
    event.knowledge=metadata
  }else{
    save({action:'collect',id:'jq'})
    event.saved=save({action:'review',id:'jq',verified:true})
    const {revision,items}=local('status')
    event.handoff={knowledgeRequested:true,id:'jq',fingerprint:items[0].fingerprint,expectedRevision:revision,
      knowledgeId:'jq-check',version:1,scenario:'设计与创作',reason:'Read JSON',environment:'Shell',
      usage:'jq .name',example:'Extracted name',lesson:'Validate input',limits:'Requires JSON'}
  }
  fs.writeFileSync(data+'.gitlog','')
  const seen=[]
  const out=await afterSave({
    tools:['sync_git_profile','catalog_status','turing_knowledge_publish'],
    call(name,fields){
      if(name==='sync_git_profile')return sync('git_profile',fields)
      if(name==='catalog_status')return local('status',fields)
      assert.equal(name,'turing_knowledge_publish')
      const result=call('knowledge_publish',fields)
      seen.push([fields.action,result.status,result.error])
      return result
    },
    approve({record,...x}){
      assert.equal(record.visibility,'public')
      assert.ok(record.body.length>0)
      return {...x,confirm:true,public:true}
    }
  },event)
  assert.equal(out.status,'git_confirmed',JSON.stringify({out,seen}))
  assert.equal(out.siteChecked,false)
  assert.deepEqual(seen.map(x=>x[0]),['preview','apply','verify'])
  const saved=keeper('knowledge_query',{...scope,knowledgeId:out.ref.knowledgeId})
  assert.equal(saved.items[0].id,out.ref.contentId)
  const audit=fs.readFileSync(data+'.gitlog','utf8').trim().split('\n')
  assert.equal(audit.at(-1),'push')
  assert.equal(audit.filter(op=>op==='push').length,1)
})

nativeTest('TA role projections preserve read-only scope, ownership and revocation',t=>{
 const pluginId='turing-three-d'
 const {scope,root,second,packages,init,grant,link,entries,codex,call,configure}=fixture(t,[...all,pluginId])
 const mapping={'turingta-lead':'turingta-route','turingta-assets':'turingta-material','turingta-render':'turingta-payload','turingta-review':'turingta-transfer'}
 const dir=path.dirname(entries[pluginId]),index=checkedIndex(dir)
 call('mcp',JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/list'}))
 const folder=path.join(codex,'agents'),names=fs.readdirSync(folder)
 assert.equal(names.length,4)
 init()
 link('beta',[second])
 grant('beta',['sync','mcp'])
 configure({action:'assign',projectId,packages:[...packages,pluginId],items:[]})
 grant(projectId,['sync','mcp','packs'])
 const refs=[]
 for(const [agentId,skillId] of Object.entries(mapping)){
  const owner=index.skills.find(s=>s.skillId===skillId)
  const file=owner.files.find(f=>f.template?.name===agentId)
  assert.equal(file.template.current,true)
  const ref={pluginId,skillId,agentId,version:file.template.version,pluginVersion:index.version,sha256:file.sha256}
  const name=names.find(n=>n.startsWith('turing-'+agentId+'-'))
  const body=fs.readFileSync(path.join(folder,name),'utf8')
  assert.ok(body.includes('sandbox_mode = "read-only"')&&body.includes(file.sha256)&&body.includes('turing_agent_resolve'))
  const hit=call('search',{...scope,query:'*',registry:{kind:'agent',id:agentId}})
  assert.equal(hit.total,1,JSON.stringify(hit))
  const result=call('agent_resolve',{root,...ref})
  assert.equal(result.status,'ready',JSON.stringify(result))
  assert.equal(result.content,fs.readFileSync(path.join(dir,'skills',skillId,file.path),'utf8').replaceAll('\r\n','\n'))
  assert.ok(!body.includes(result.content.split('\n')[3]))
  const check=call('search',{root,query:'请修改 '+agentId})
  assert.equal(check.routing.tasks[0]?.hostRole+'.toml',name,JSON.stringify(check.routing))
  assert.equal(check.routing.tasks[0]?.readOnly,true)
  assert.ok(call('agent_resolve',{root:second,...ref}).error)
  assert.ok(call('agent_resolve',{root,...ref,sha256:'0'.repeat(64)}).error)
  refs.push(ref)
 }
 configure({action:'assign',projectId,packages:[...packages,pluginId],items:['exclude:turingta-payload']})
 grant(projectId,['sync','mcp','packs'])
 for(const ref of refs){
  const result=call('agent_resolve',{root,...ref})
  if(ref.agentId==='turingta-render')assert.ok(result.error)
  else assert.equal(result.status,'ready')
 }
})

nativeTest('TA-Rex archive is paged through MCP with the live skill, digest, root and exclusion checks intact',t=>{
  const pluginId='turing-three-d', skillId='turingta-history'
  const {scope,link,grant,configure,call,packages}=fixture(t,[...all,pluginId])
  link()
  const assign=id=>{
    configure({action:'assign',projectId,packages,items:['skill:'+id]})
    grant(projectId,['sync','mcp','packs'])
  }
  assign(skillId)
  const data={...scope,pluginId,query:'interaction-history',archive:true}
  const run=extra=>call('skill_find',{...data,...extra})
  const reply=run({})
  assert.ok(reply.items?.length,JSON.stringify(reply))
  const a=reply.items[0]
  assert.equal(a.skillId,skillId)
  assert(!a.page&&!a.content)
  // History contains citations of this chapter. Only engine owns the chapter itself.
  const chapter='===== skills/toon-development/references/toonskin-substrate/07-equivalent-light.md ====='
  assert.equal(run({query:chapter}).items.length,0)
  assert.ok(run({query:'equivalent-light'}).items.every(x=>x.skillId===skillId))
  const ref={skillId,path:a.path,version:a.version,sha256:a.sha256}
  let text='',offset=0
  do{
    const row=run({reference:{...ref,offset}}).items[0]
    assert.equal(row.page.offset,offset)
    text+=row.page.text
    offset=row.page.next
  }while(offset!==null)
  assert.equal(createHash('sha256').update(text).digest('hex'),a.sha256)
  assert.ok(text.length>12288)
  for(const change of [{sha256:'a'.repeat(64)},{version:'0.0.1'},{path:'../../other'},{skillId:'turingta-engine'},{offset:1048576}]){
    assert.ok(run({reference:{...ref,...change}}).error)
  }
  assert.ok(run({projectId:'other',reference:ref}).error)
  assign('turingta-engine')
  assert.ok(run({reference:ref}).error)
  assert.ok(run({query:chapter}).items.some(i=>i.skillId==='turingta-engine'))
  assign('turingta-author')
  assert.ok(run({query:'ue-5.8-material-python'}).items.some(i=>i.skillId==='turingta-author'))
  assert.deepEqual(run({query:'equivalent-light'}).items,[])
})

nativeTest('Modeling selects the approved 3D entry and separates host guidance from software availability',t=>{
 const pluginId='turing-three-d',catalog='turing-catalog'
 const {root,second,scope,packages,init,call,configure,grant,user,link}=fixture(t,[...all,pluginId,catalog])
 const base=[...packages,catalog]
 packages.push(catalog,pluginId)
 init()
 link('other',[second])
 const allow=()=>grant(projectId,['sync','mcp','keeper','packs','catalog'])
 const search=(query,dir=root)=>call('search',{root:dir,query,limit:5})
 const model='做一个可导出 GLB 的低模茶壶模型'
 const check=q=>{
   const response=search(q)
   assert.equal(response.routing.status,'ready',q)
   assert.deepEqual(response.routing.tasks.map(t=>t.skillId),[pluginId],q)
   const task=response.routing.tasks[0]
   assert.deepEqual(task.hostLoad,{skillId:'blender-skills',sourceId:'blender-skills-v130',version:'1.3.0',
     entry:'skills/turing-three-d/references/blender.md',mode:'bundled',native:'trusted-enabled-same-version',onDisabled:'stop',requiresHostVerification:true,install:false})
   assert.ok(!response.routing.tools.some(r=>r.id==='blender-skills-v130'))
   return response
 }
 const absent=(q,dir=root)=>assert.ok(!search(q,dir).routing.tasks.some(t=>t.hostLoad),q)
 absent(model)
 allow()
 grant('other',['sync','mcp','keeper','catalog'])
 absent(model,second)
 for(const q of ['blender-skills','三维建模','Blender 建模']){
   const response=check(q)
   assert.ok(response.results.tools.items.some(r=>r.id==='blender-skills-v130'&&r.state==='builtin'),q)
   assert.deepEqual(response.results.skills.items.filter(r=>r.pluginId===pluginId).map(r=>r.skillId),[pluginId])
   const found=call('skill_find',{...scope,pluginId,query:q})
   assert.deepEqual(found.items.map(r=>r.skillId),[pluginId])
 }
 for(const q of [model,'制作一盏台灯，黄铜灯架。交付可编辑模型、GLB 和侧面产品图。','建个低模水壶','用 blender-skills 给我做一个模型'])assert.equal(check(q).routing.tasks[0].hostRole,'worker')
 for(const q of ['不用 blender-skills，'+model,'只读分析三维建模','检查已有 GLB','使用 Blender MCP 连接 Blender'])absent(q)
 user([pluginId])
 absent(model)
 user()
 configure({action:'assign',projectId,packages:base,items:['skill:three-d-export-check']})
 allow()
 assert.deepEqual(search(model).routing.tasks,[])
 configure({action:'assign',projectId,packages:base,items:['skill:'+pluginId]})
 allow()
 check(model)
 grant(projectId,['sync','mcp','keeper','catalog'])
 absent(model)
})

nativeTest('3D art entries require their own live approval, independently of existing checks',t=>{
 const pluginId='turing-three-d'
 const {root,second,scope,packages,init,call,configure,grant,user,link}=fixture(t,[...all,pluginId])
 const base=[...packages],entries=['turing-animation-rigging','turing-materials-textures']
 const labels=['动画与绑定','材质与贴图']
 const sequence='先给角色绑定骨骼，再绘制 PBR 贴图'
 const search=(query,dir=root)=>call('search',{root:dir,query,limit:5})
 const lookup=(q,dir)=>search(q,dir).routing.tasks.map(t=>t.skillId)
 const find=query=>{
   const result=call('skill_find',{...scope,pluginId,query})
   assert.ok(!result.error,result.error)
   return result.items.map(s=>s.skillId)
 }
 const allow=()=>grant(projectId,['sync','mcp','keeper','packs'])
 packages.push(pluginId)
 init()
 link('other',[second])
 assert.deepEqual(lookup(sequence),[])
 allow()
 grant('other',['sync','mcp','keeper'])
 assert.deepEqual(lookup(sequence,second),[])
 assert.equal(call('pack_resolve',{...scope,pluginId}).items.length,25)
 for(const [i,id] of entries.entries()){
   for(const key of [id,labels[i]]){
     assert.deepEqual(find(key),[id])
     const item=search(key)
     assert.deepEqual(item.routing.tasks.map(t=>t.skillId),[id])
     assert.deepEqual(item.results.skills.items.filter(r=>r.pluginId===pluginId).map(r=>r.skillId),[id])
   }
 }
 const result=search(sequence).routing
 assert.equal(result.combination.order,'sequential')
 assert.deepEqual(result.tasks.map(t=>t.skillId),entries)
 user([pluginId])
 assert.deepEqual(lookup(sequence),[])
 user()
 for(const [i,id] of entries.entries()){
   configure({action:'assign',projectId,packages:base,items:['skill:'+id]})
   allow()
   assert.deepEqual(lookup(sequence),[id])
   assert.deepEqual(find(entries[1-i]),[])
   assert.deepEqual(lookup(labels[1-i]),[])
   assert.deepEqual(lookup('检查骨骼重定向和 UV 覆盖率'),[])
 }
 const checks=['animation-rigging-method-retarget-review','materials-textures-method-uv-coverage']
 configure({action:'assign',projectId,packages:base,items:checks.map(id=>'skill:'+id)})
 allow()
 assert.deepEqual(lookup('检查骨骼重定向和 UV 覆盖率'),checks)
 assert.deepEqual(lookup(sequence),[])
 configure({action:'assign',projectId,packages,items:['exclude:'+entries[1]]})
 allow()
 assert.deepEqual(lookup(sequence),[entries[0]])
 assert.deepEqual(find(entries[1]),[])
 assert.deepEqual(lookup('材质与贴图'),[])
 grant(projectId,['sync','mcp','keeper'])
 assert.deepEqual(lookup(sequence),[])
})

nativeTest('Development entries stay independent across search, assignment, disable and revocation',t=>{
 const pluginId='turing-development',entries=['turing-web','turing-ai-engineering','turing-automation']
 const {root,scope,packages,init,call,configure,grant,user}=fixture(t,[...all,pluginId])
 const base=[...packages]
 packages.push(pluginId)
 init()
 const query='先实现网页表单，再接入本地模型适配器，最后写批处理脚本'
 const search=query=>call('search',{root,query,limit:5})
 const lookup=query=>search(query).routing.tasks.map(t=>t.skillId)
 const allow=()=>grant(projectId,['sync','mcp','keeper','packs'])
 const find=query=>call('skill_find',{...scope,pluginId,query}).items.map(s=>s.skillId)
 assert.deepEqual(lookup(query),[])
 allow()
 assert.deepEqual(call('pack_resolve',{...scope,pluginId}).items,['turing-development',...entries,'turing-engine-development','ai-engineering-method-stage-approval','development-method-repository-check','web-method-acceptance'])
 const result=search(query).routing
 assert.equal(result.combination.order,'sequential')
 assert.deepEqual(result.tasks.map(t=>t.skillId),entries)
 for(const id of entries){
  assert.deepEqual(find(id),[id])
  const item=search(id)
  assert.deepEqual(item.routing.tasks.map(t=>t.skillId),[id])
  assert.deepEqual(item.results.skills.items.filter(r=>r.pluginId===pluginId).map(r=>r.skillId),[id])
 }
 assert.deepEqual(lookup('用 Turing MCP 开发网站'),[entries[0]])
 assert.deepEqual(lookup('只做网站本地验收'),['web-method-acceptance'])
 user([pluginId])
 assert.deepEqual(lookup(query),[])
 user()
 for(const id of entries){
  configure({action:'assign',projectId,packages:base,items:['skill:'+id]})
  allow()
  assert.deepEqual(lookup(query),[id])
  assert.deepEqual(find(entries.find(v=>v!==id)),[])
  assert.deepEqual(lookup('只做网站本地验收'),[])
 }
 grant(projectId,['sync','mcp','keeper'])
 assert.deepEqual(lookup(query),[])
})

nativeTest('Design methods route separately after grant, including sibling exclusion and revocation',t=>{
 const pluginId='turing-design',stanford='design-stanford-thinking',diamond='design-double-diamond'
 const {root,scope,packages,init,call,configure,grant,user}=fixture(t,[...all,pluginId])
 const base=[...packages],entries=['turing-design','turing-writing','turing-image','turing-presentation']
 const sequence='先为《纸上漫游》做视觉排版，再润色展览说明，接着修整配图，最后做一份两分钟的 PPT'
 packages.push(pluginId)
 init()
 const search=query=>call('search',{root,query,limit:2}).routing
 const lookup=query=>search(query).tasks.map(t=>t.skillId)
 const resolve=()=>call('pack_resolve',{...scope,pluginId})
 const allow=()=>grant(projectId,['sync','mcp','keeper','packs'])
 assert.deepEqual(lookup('双钻设计模型'),[])
 allow()
 const methods=['design-method-spatial-review','image-method-cover-crops','image-method-sprite-audit','presentation-method-demo-timeline']
 assert.deepEqual(resolve().items,[...entries,stanford,diamond,...methods])
 const find=query=>call('skill_find',{...scope,pluginId,query}).items.map(s=>s.skillId)
 const raw=query=>call('search',{root,query,limit:5})
 for(const id of entries){
  assert.deepEqual(find(id),[id])
  const response=raw(id)
  assert.deepEqual(response.routing.tasks.map(t=>t.skillId),[id])
  assert.deepEqual(response.results.skills.items.filter(r=>r.pluginId===pluginId).map(r=>r.skillId),[id])
 }
 const result=search(sequence)
 assert.deepEqual(result.tasks.map(t=>t.skillId),entries)
 assert.equal(result.combination.order,'sequential')
 assert.ok(result.tasks.every(t=>t.readOnly))
 assert.deepEqual(lookup('PPT排版'),['turing-presentation'])
 assert.deepEqual(lookup('图像处理中的封面裁切'),['image-method-cover-crops'])
 user([pluginId])
 assert.deepEqual(lookup(sequence),[])
 user()
 assert.deepEqual(lookup('用双钻规划产品方案，同时用斯坦福设计思维验证原型'),[diamond,stanford])
 configure({action:'assign',projectId,packages,items:['exclude:'+diamond]})
 allow()
 assert.deepEqual(resolve().items,[...entries,stanford,...methods])
 assert.deepEqual(lookup('双钻设计模型'),[])
 assert.deepEqual(lookup('做一个产品原型'),[stanford])
 grant(projectId,['sync','mcp','keeper'])
 assert.deepEqual(lookup('做一个产品原型'),[])
 assert.deepEqual(lookup(sequence),[])
 for(const id of entries){
  configure({action:'assign',projectId,packages:base,items:['skill:'+id]})
  allow()
  assert.deepEqual(lookup(sequence),[id])
  if(id==='turing-image'){
   assert.deepEqual(lookup('图像处理中的封面裁切'),[])
   assert.deepEqual(find('图像处理'),[id])
   assert.deepEqual(find('turing-design'),[])
   assert.deepEqual(lookup('turing-design'),[])
  }
 }
 grant(projectId,['sync','mcp','keeper'])
 assert.deepEqual(lookup(sequence),[])
})

test('Development method across unbound and denied projects and specialist routing',async t=>{
 const id='turing-development'
 const {env,root,entries,user,link,grant,call,scope}=fixture(t,[...all,id])
 function hint(prompt){
  const input=JSON.stringify({hook_event_name:'UserPromptSubmit',cwd:root,prompt})
  const out=spawnSync(process.execPath,[entries[pkg],'hook'],{cwd:root,env,input,encoding:'utf8',windowsHide:true})
  assert.equal(out.status,0)
  assert.equal(out.stderr,'')
  return out.stdout?JSON.parse(out.stdout).hookSpecificOutput.additionalContext:''
 }
 const text=hint('帮我写代码 SECRET_MARKER')
 assert.match(text,/turing-development/)
 assert.doesNotMatch(text,/SECRET_MARKER|turing_search|alpha/)
 for(const q of ['帮我重构这个函数','修一下这个 bug','写个解析 CSV 的脚本','review this diff','写回归测试','按 Ponytail 重构','按通用开发规范写代码'])assert.equal(hint(q),text,q)
 for(const q of ['早安','帮我写个短视频脚本','什么是代码审查','只翻译这段代码','帮我写代码'+' '.repeat(4200)+'请不要用通用开发规范'])assert.equal(hint(q),'',q)
 link()
 assert.equal(hint('排查编译报错'),text)
 assert.ok(call('search',{...scope,query:'代码审查'}).error)
 grant()
 const active=hint('修复代码')
 assert.equal(call('search',{...scope,query:'修复代码'}).routing.guidance,text)
 assert.equal(call('search',{...scope,query:'你好'}).routing.guidance,undefined)
 assert.match(active,/turing-development/)
 assert.match(active,/turing_search/)
 user([id])
 assert.equal(call('search',{...scope,query:'修复代码'}).routing.guidance,undefined)
 assert.doesNotMatch(hint('修复代码'),/turing-development/)
 user()
 fs.appendFileSync(path.join(path.dirname(entries[id]),'skills',id,'SKILL.md'),'changed')
 assert.doesNotMatch(hint('修复代码'),/turing-development/)
 const {plan}=await import('../plugins/turing-mcp/routing.mjs')
 const tasks=JSON.parse(fs.readFileSync(path.join(repo,'plugins',id,'skill-index.json'),'utf8')).skills.map(x=>({...x,pluginId:id,agents:[]}))
 assert.equal(plan('turing-development',tasks).status,'none')
 assert.deepEqual(plan('turing-engine-development',tasks).tasks.map(x=>x.skillId),['turing-engine-development'])
})

test('Operations routes real requests only after explicit project approval',t=>{
 const pluginId='turing-operations'
 const {root,packages,init,call,grant,user}=fixture(t,[...all,pluginId,'turing-design'])
 packages.push(pluginId,'turing-design')
 init()
 const lookup=query=>call('search',{root,query,limit:2}).routing.tasks
 const prompts=JSON.parse(fs.readFileSync(path.join(repo,'plugins',pluginId,'.codex-plugin/plugin.json'),'utf8')).interface.defaultPrompt
 assert.equal(prompts.length,3)
 assert.deepEqual(lookup(prompts[0]),[])
 grant(projectId,['sync','mcp','keeper','packs'])
 assert.deepEqual(lookup(prompts[1]).map(t=>t.skillId),['turing-project'])
 assert.deepEqual(lookup(prompts[2]).map(t=>t.skillId),['turing-governance'])
 for(const query of [prompts[0],'计算 7 天留存率，比较不同同期群。','本周交付排队，还能接几单？','我们针对于运营 有没有什么研究方法和工作流，帮我整理一下']){
  const tasks=lookup(query)
  assert.deepEqual(tasks.map(t=>t.skillId),[pluginId],query)
  assert.equal(tasks[0].readOnly,true)
 }
 user([pluginId])
 assert.deepEqual(lookup(prompts[0]),[])
 user()
 grant(projectId,['sync','mcp','keeper'])
 assert.deepEqual(lookup(prompts[0]),[])
})

nativeTest('Media and Sales execute no external actions and route independently of Operations',t=>{
 const media='turing-media',sales='turing-sales',ops='turing-operations'
 const ids=[ops,media,sales]
 const {root,packages,init,call,grant,user,configure}=fixture(t,[...all,...ids])
 const base=[...packages]
 packages.push(...ids)
 init()
 const query='先分析转化漏斗，再写一篇公众号文章，最后拟一份客户跟进话术'
 function lookup(q){
  const reply=call('search',{root,query:q,limit:2})
  assert.ok(reply.routing,reply.error||q)
  return reply.routing
 }
 const tasks=q=>lookup(q).tasks.map(t=>t.skillId)
 const allow=()=>grant(projectId,['sync','mcp','keeper','packs'])
 assert.deepEqual(tasks(query),[])
 allow()
 const sequence=lookup(query)
 assert.deepEqual(sequence.tasks.map(t=>t.skillId),ids)
 assert.equal(sequence.combination.order,'sequential')
 assert.ok(sequence.tasks.every(t=>t.readOnly))
 assert.deepEqual(tasks('平台运营'),[media])
 assert.deepEqual(tasks('销售跟进'),[sales])
 user([sales])
 assert.deepEqual(tasks(query),[ops,media])
 user()
 configure({action:'assign',projectId,packages:base,items:['skill:media-method-source-matrix','skill:'+sales]})
 allow()
 assert.deepEqual(tasks('来源矩阵'),['media-method-source-matrix'])
 assert.deepEqual(tasks(query),[sales])
 grant(projectId,['sync','mcp','keeper'])
 assert.deepEqual(tasks(query),[])
})

nativeTest('Teaching, career and production route through search with live individual grants',t=>{
 const edu='turing-education',career='turing-career',media='turing-media'
 const video='turing-video',audio='turing-audio'
 const {root,packages,init,call,grant,user,configure}=fixture(t,[...all,edu,career,media])
 const base=[...packages]
 packages.push(edu,career,media)
 init()
 const query='先设计一节课，再做视频分镜，最后安排配音混音'
 function lookup(q){
  const reply=call('search',{root,query:q,limit:2})
  assert.ok(reply.routing,reply.error||q)
  return reply.routing
 }
 const tasks=q=>lookup(q).tasks.map(t=>t.skillId)
 const allow=()=>grant(projectId,['sync','mcp','keeper','packs'])
 assert.deepEqual(tasks(query),[])
 allow()
 const result=lookup(query)
 assert.deepEqual(result.tasks.map(t=>t.skillId),[edu,video,audio])
 assert.equal(result.combination.order,'sequential')
 assert.ok(result.tasks.every(t=>t.readOnly))
 assert.deepEqual(tasks('按岗位匹配简历'),[career])
 user([media])
 assert.deepEqual(tasks(query),[edu])
 user()
 configure({action:'assign',projectId,packages:base,items:['skill:'+audio,'skill:education-method-outcome-planning']})
 allow()
 assert.deepEqual(tasks(query),[audio])
 assert.deepEqual(tasks('核对课程目标与课时安排'),['education-method-outcome-planning'])
 grant(projectId,['sync','mcp','keeper'])
 assert.deepEqual(tasks(query),[])
})

nativeTest('Exam and research hand off to project and governance only with live grants',t=>{
 const education='turing-education',ops='turing-operations'
 const exam='turing-exam',research='turing-research',project='turing-project',governance='turing-governance'
 const {root,packages,init,call,grant,user,configure}=fixture(t,[...all,education,ops])
 const base=[...packages]
 packages.push(education,ops)
 init()
 const query='先做文献综述，再设计模拟试卷，接着安排项目里程碑，最后核查文件权限'
 function lookup(q){
  const reply=call('search',{root,query:q,limit:2})
  assert.ok(reply.routing,reply.error||q)
  return reply.routing
 }
 const tasks=q=>lookup(q).tasks.map(t=>t.skillId)
 const allow=()=>grant(projectId,['sync','mcp','keeper','packs'])
 assert.deepEqual(tasks(query),[])
 allow()
 assert.deepEqual(tasks('文件治理中的同标题异文'),['governance-method-conflict-review'])
 assert.deepEqual(tasks('试卷小题边界'),['exam-method-question-boundaries'])
 assert.deepEqual(tasks('检查学习诊断'),['education-method-learning-diagnosis'])
 assert.deepEqual(tasks('考试'),[exam])
 assert.deepEqual(tasks('研究分析'),[research])
 const paired=lookup('先做项目里程碑再做文件治理')
 assert.deepEqual(paired.tasks.map(t=>t.skillId),[project,governance])
 assert.equal(paired.combination.order,'sequential')
 const result=lookup(query)
 assert.deepEqual(result.tasks.map(t=>t.skillId),[research,exam,project,governance])
 assert.equal(result.combination.order,'sequential')
 assert.ok(result.tasks.every(t=>t.readOnly))
 assert.deepEqual(tasks('只做文献检索，不组卷'),[research])
 assert.deepEqual(tasks('项目授权配置'),['turing-sync'])
 user([education])
 assert.deepEqual(tasks(query),[project,governance])
 user()
 configure({action:'assign',projectId,packages:base,items:['skill:'+governance,'skill:'+exam]})
 allow()
 assert.deepEqual(tasks('文件治理中的同标题异文'),[])
 assert.deepEqual(tasks('试卷小题边界'),[])
 configure({action:'assign',projectId,packages:base,items:['skill:'+research,'skill:project-method-handoff']})
 allow()
 assert.deepEqual(tasks(query),[research])
 assert.deepEqual(tasks('核对两次项目交接'),['project-method-handoff'])
 grant(projectId,['sync','mcp','keeper'])
 assert.deepEqual(tasks(query),[])
})

function verifiedCrayonHost(env,entries){
  const source=path.join(repo,'plugins',pkg)
  const {version}=JSON.parse(fs.readFileSync(path.join(source,'.codex-plugin/plugin.json'),'utf8'))
  const cache=path.join(env.CODEX_HOME,'plugins/cache/restart-toolset',pkg,version)
  assert.equal(path.dirname(entries[pkg]),cache)
  const file=path.join(cache,'crayon-run.mjs')
  assert.ok(fs.lstatSync(file).isFile())
  assert.equal(path.relative(file,fs.realpathSync.native(file)),'')
  assert.deepEqual(fs.readFileSync(file),fs.readFileSync(path.join(source,'crayon-run.mjs')))
  return file
}

nativeTest('Crayon host rechecks minimal grants, native switches, project scope and action before reading the tool',t=>{
  const id='turing-three-d',ids=['turing-sync',pkg,id]
  const {root,scope,packages,link,grant,call,env,entries,user,configure}=fixture(t,ids)
  packages.splice(0,packages.length,...ids)
  link()
  grant(projectId,['sync','mcp','packs'])
  const query='让角色挥手',request={action:'preview',clips:['wave']}
  const invoke=(args={})=>{
    const p=spawnSync(process.execPath,[verifiedCrayonHost(env,entries)],{
      cwd:root,encoding:'utf8',env,input:JSON.stringify({...scope,query,request,...args}),timeout:30000,windowsHide:true})
    assert.equal(p.status,1,p.stdout+p.stderr)
    return JSON.parse(p.stderr).error
  }
  const lookup=()=>call('search',{...scope,query})
  const first=lookup()
  assert.equal(first.routing?.tasks[0]?.hostRun?.status,'missing',JSON.stringify(first.routing??first.error))
  assert.equal(invoke(),'CRAYON_MISSING')
  assert.equal(invoke({query:'只帮角色搜一下挥手动作'}),'INVALID_INPUT')
  assert.equal(invoke({query:'把视频里的动作套到我的角色上，导出 GLB'}),'INVALID_INPUT')
  const index=path.join(root,'.restart/distill/index.json')
  fs.mkdirSync(path.dirname(index),{recursive:true})
  const skillId='turing-animation-rigging'
  fs.writeFileSync(index,JSON.stringify({schema:1,projectId,capabilities:[{source:'pack',id:'fixture',pluginId:id,
    skillId,master:'skills/'+skillId+'/SKILL.md',version:'0.5.0',fingerprint:'0'.repeat(64)}]}))
  assert.equal(lookup().routing?.tasks[0]?.hostRun,undefined)
  assert.equal(invoke(),'PACKAGE_NOT_ASSIGNED')
  fs.writeFileSync(index,JSON.stringify({schema:1,projectId,capabilities:[]}))
  assert.equal(invoke({request:{...request,action:'export'}}),'INVALID_INPUT')
  assert.equal(invoke({request:{...request,output:'../other'}}),'INVALID_INPUT')
  assert.equal(invoke({query:'不要用 Crayon Humans，让角色挥手'}),'PACKAGE_NOT_ASSIGNED')
  user([id])
  assert.equal(lookup().routing?.tasks[0]?.hostRun,undefined)
  assert.equal(invoke(),'DISABLED')
  user()
  configure({action:'assign',projectId,packages:ids,items:['version:'+id+'@0.5.0']})
  grant(projectId,['sync','mcp','packs'])
  assert.equal(lookup().routing?.tasks[0]?.hostRun,undefined)
  assert.equal(invoke(),'VERSION_MISMATCH')
  configure({action:'assign',projectId,packages:ids,items:[]})
  grant(projectId,['sync','mcp'])
  assert.equal(lookup().routing?.tasks[0]?.hostRun,undefined)
  assert.equal(invoke(),'PROJECT_NOT_AUTHORIZED')
  assert.deepEqual(fs.readdirSync(env.TOOLS_ROOT),[])
})

nativeTest('Crayon ready host runs Chinese search in an isolated, explicitly pinned synthetic library',async t=>{
  const ids=['turing-sync',pkg,'turing-three-d']
  const {root,scope,packages,link,grant,call,env,entries,codex}=fixture(t,ids)
  const dir=path.join(env.TOOLS_ROOT,'crayon-humans')
  const file=(name,obj)=>{
    const data=Buffer.from(typeof obj==='string'?obj:JSON.stringify(obj))
    fs.writeFileSync(path.join(dir,name),data)
    return data
  }
  fs.mkdirSync(path.join(dir,'site'),{recursive:true})
  const meta=file('package.json',{name:'crayon-humans',version:'0.1.0'})
  const app=file('site/app.js',"const HOME = Object.fromEntries(Object.entries({Gestures: 'rb-m-wave-01'})); const HIDDEN = new Set('none'.split(' '))")
  const starter=file('site/clips.json',{clips:[{id:'rb-m-wave-01',name:'Wave',pack:'demo',dur:2}]})
  const moves=file('site/moves.json',{clips:Array.from({length:2112},(_,i)=>({id:'sample-'+i,name:'sample',pack:'demo'}))})
  const oid=(type,data)=>createHash('sha1').update(type+' '+data.length+'\0').update(data).digest()
  const blob=(name,data)=>Buffer.concat([Buffer.from('100644 '+name+'\0'),oid('blob',data)])
  const site=oid('tree',Buffer.concat([blob('app.js',app),blob('clips.json',starter),blob('moves.json',moves)]))
  const tree=oid('tree',Buffer.concat([blob('package.json',meta),Buffer.from('40000 site\0'),site])).toString('hex')
  const bytes=[meta,app,starter,moves].reduce((n,b)=>n+b.length,0)
  const {verifyCrayon}=await import('../plugins/turing-mcp/crayon-source.mjs')
  assert.throws(()=>verifyCrayon(dir),/CRAYON_UNVERIFIED/)
  // The market and cache below are both disposable copies created by fixture().
  for(const local of [path.dirname(entries[pkg]),path.join(codex,'.tmp/marketplaces/restart-toolset/plugins',pkg)]){
    const f=path.join(local,'crayon-source.mjs')
    fs.writeFileSync(f,fs.readFileSync(f,'utf8').replace(/ commit:'.+[\r\n]+ files:.+/,
      ' commit:"'+'e'.repeat(40)+'",tree:"'+tree+'",files:4,dirs:1,bytes:'+bytes+',maxFile:'+moves.length))
  }
  packages.splice(0,packages.length,...ids)
  link()
  grant(projectId,['sync','mcp','packs'])
  const query='只帮角色搜一下挥手动作'
  const result=call('search',{...scope,query})
  const run=result.routing?.tasks[0]?.hostRun
  assert.equal(run?.status,'ready',JSON.stringify(result.routing??result.error))
  assert.equal(run.entry,'crayon-run.mjs')
  assert.deepEqual(run.allowedActions,['search'])
  const command=()=>{
    const input=JSON.stringify({...scope,query,request:{action:'search',query:'挥手'}})
    return spawnSync(process.execPath,[verifiedCrayonHost(env,entries)],{
      cwd:root,encoding:'utf8',env,input,timeout:60000,windowsHide:true})
  }
  const before=fs.readdirSync(root)
  const p=command()
  assert.equal(p.status,0,p.stderr)
  const out=JSON.parse(p.stdout)
  assert.equal(out.status,'completed')
  assert.equal(out.action,'search')
  assert.equal(out.result.total,2113)
  assert.deepEqual(out.result.items.map(i=>i.id),['rb-m-wave-01'])
  assert.deepEqual(fs.readdirSync(root),before)
  fs.appendFileSync(path.join(dir,'site/app.js'),' ')
  const bad=command()
  assert.equal(bad.status,1)
  assert.equal(JSON.parse(bad.stderr).error,'CRAYON_UNVERIFIED')
})

nativeTest('native workflow host rechecks the installed package and grant on every resume, offline',t=>{
 const pluginId='turing-development'
 const {scope,packages,env,entries,init,grant,user,call}=fixture(t,[...all,pluginId])
 packages.push(pluginId)
 init()
 const allow=()=>grant(projectId,['sync','mcp','keeper','packs'])
 const step={id:'dedup',name:'Deduplicate',detail:'Group articles',failure:'Stop',after:[],kind:'solution',ref:'wf-rss-review',when:''}
 const flow={schema:2,id:'local',title:'Local',version:'1.0.0',status:'checked',trigger:'Manual',input:'RSS',output:'Groups',source:'Test',dependencies:[],steps:[step]}
 const query='执行 RSS 去重'
 const items=Array(2).fill({title:'News',url:'https://example.org/story'})
 const host=(request,extra={})=>{
  const runner=path.join(path.dirname(entries[pkg]),'workflow-run.mjs')
  assert.ok(path.isAbsolute(runner)&&fs.lstatSync(runner).isFile())
  const out=spawnSync(process.execPath,[runner],{
   env,cwd:scope.root,input:JSON.stringify({...scope,query,request,...extra}),encoding:'utf8',windowsHide:true})
  assert.equal(out.error,undefined)
  return JSON.parse(out.status===0?out.stdout:out.stderr)
 }
 const run={flow,action:'run',items}
 assert.equal(host(run).error,'GRANT_REQUIRED')
 allow()
 const plan=host({flow,action:'plan'})
 assert.equal(plan.status,'planned',JSON.stringify(plan))
 assert.equal(plan.result.executed,false)
 assert.ok(plan.result.actions.some(a=>a.kind==='skill'&&a.ref==='turing-automation'))
 const done=host(run)
 assert.equal(done.status,'completed',JSON.stringify(done))
 assert.equal(done.result.steps[0].result.duplicateCount,1)
 assert.equal(done.network||done.writes,false)
 const example=JSON.parse(fs.readFileSync(path.join(path.dirname(entries[pkg]),'skills/turing-mcp/references/workflow-example.json'),'utf8'))
 const guarded={...run,flow:example}
 const paused=host(guarded)
 assert.equal(paused.status,'waiting')
 assert.equal(paused.result.executed,false)
 const resumed={...guarded,answers:{check:'yes'},resume:paused.result.resume}
 const review=host(resumed)
 assert.equal(review.status,'waiting',JSON.stringify(review))
 assert.equal(review.result.steps[2].status,'skipped')
 assert.equal(review.result.steps[3].reason,'REVIEW_REQUIRED')
 const finished=host({...resumed,answers:{check:'yes',review:'approve'},resume:review.result.resume})
 assert.equal(finished.status,'completed',JSON.stringify(finished))
 assert.equal(finished.result.steps[1].result.reviewCount,1)
 assert.equal(host({...resumed,items:items.slice(1)}).error,'WORKFLOW_STALE')
 const row=call('search',{...scope,query:'wf-rss-review',sources:['workflows']}).results.workflows.items[0]
 assert.equal(row.workflowId,step.ref)
 const direct=host({pluginId,workflowId:row.workflowId,fingerprint:row.fingerprint,action:'run',items})
 assert.equal(direct.result.resultId,done.result.steps[0].result.resultId)
 assert.equal(host(run,{projectId:'different'}).error,'PROJECT_NOT_AUTHORIZED')
 user([pluginId])
 assert.equal(host(run).status,'blocked')
 user()
 grant()
 assert.equal(host(run).error,'GRANT_REQUIRED')
})
