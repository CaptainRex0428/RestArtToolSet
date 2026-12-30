import {createHash} from 'node:crypto'
import {workspaceManager} from '../plugins/turing-manager/workspace.mjs'
import {test} from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {spawnSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {checkedIndex,matchRefs} from '../plugins/turing-sync/skill-index.mjs'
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

test('standalone MCP installs without companions, reports missing packages and exposes eleven read-only routes',t=>{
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
  assert.equal(rpc[0].result.serverInfo.version,'0.5.2')
  for(const op of ['distill','catalog','knowledge']){
    const schema=rpc[1].result.tools.find(t=>t.name==='turing_'+op+'_preview').inputSchema
    assert.equal(schema.properties.topic.maxLength,80)
    assert.ok(!schema.required.includes('topic'))
  }
  assert.match(rpc[0].result.instructions,/Keeper 辅助决策.*Sync 回执.*只读/)
  assert.equal(rpc[1].result.tools.length,11)
  assert.ok(rpc[1].result.tools.every(t=>/[\p{Script=Han}]/u.test(t.description)))
  assert.ok(rpc[1].result.tools.every(t=>t.annotations.readOnlyHint&&!t.annotations.openWorldHint))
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
  configure({action:'assign',projectId,packages,items:['version:turing-keeper@0.3.2']})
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
  assert.deepEqual(call('pack_resolve',{...scope,pluginId:game}).items,[skill])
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
  const pluginId='turing-design',skill='turing-writing',grants=['mcp','sync','packs']
  const {scope,second,call,sync,codex,link,grant,configure,packages}=fixture(t,[...all,pluginId,'turing-three-d'])
  const source=path.join(codex,'.tmp/marketplaces/restart-toolset/plugins',pluginId)
  const read=name=>JSON.parse(fs.readFileSync(path.join(source,name),'utf8'))
  const write=(name,v)=>fs.writeFileSync(path.join(source,name),JSON.stringify(v,null,2)+'\n')
  const meta=read('.codex-plugin/plugin.json'),pack=read('pack.json'),requirements=read('requirements.json')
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
  assert.equal(call('pack_resolve',{...scope,pluginId:'turing-three-d'}).skills.length,7)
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

nativeTest('authorized task hook runs the same bounded read as search and keeps untrusted evidence out of context',async t=>{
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
