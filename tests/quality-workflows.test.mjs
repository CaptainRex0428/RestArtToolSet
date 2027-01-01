import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import {join,sep} from 'node:path'
import {fileURLToPath} from 'node:url'
import {execFileSync,spawnSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {checkedIndex,matchRefs} from '../plugins/turing-sync/skill-index.mjs'
import {approvedItems} from '../plugins/turing-sync/pack-state.mjs'
import {archive} from '../plugins/turing-export/archive.mjs'
import {currentTemplate} from '../plugins/turing-sync/agent-projection.mjs'
import {plan} from '../plugins/turing-mcp/routing.mjs'

const plugins=fileURLToPath(new URL('../plugins/',import.meta.url))
const indexes=new Map()
for(const id of fs.readdirSync(plugins)){
  const dir=join(plugins,id)
  if(fs.existsSync(join(dir,'pack.json')))indexes.set(id,checkedIndex(dir))
}
const catalog=[...indexes.values()].flatMap(index=>index.skills.map(({skillId,description,fingerprint,files})=>({
  pluginId:index.pluginId,pluginVersion:index.version,skillId,description,fingerprint,
  agents:files.filter(f=>currentTemplate(index.pluginId,skillId,f.template)).map(f=>({agentId:f.template.name,description:f.template.description,version:f.template.version,sha256:f.sha256}))
})))
const jobs=[
  ["turing-development","development-method-repository-check","检查仓库完整性","2872c000a80b7b54bb2afbca9e529cbaed5454e8ec64a7c90e4dcaebfa72608b"],
  ["turing-operations","governance-method-conflict-review","核对多来源冲突","0a3600820130fdd2bbb1ce712f084c949bab3e148451a2562b980436d48a4af2"],
  ["turing-design","image-method-sprite-audit","检查精灵帧透明","9cd37f94591cca963eec5c816a52d8f6f65cb3505c36fc36addaa109de9d2d6a"],
  ["turing-media","audio-method-game-loops","检查游戏音频循环","92d53e2198ac699bd003338d4d96f6196709a00e37b921389ba82837c7c71703"],
  ["turing-development","web-method-acceptance","网站本地验收","6d3c00b139bf86b53fde5049ca9a047a55d8741b03b91ae1998fcec52c47e364"],
  ["turing-development","ai-engineering-method-stage-approval","检查分段计费审批","d975cd558f7e699d43865a54f0c89c93e2204a0d44a1b0a645e82f4a52e406ea"],
  ["turing-education","exam-method-question-boundaries","检查题目拆分","3f22e63d9114996f00a0a587c104ea77775de33be7299bf2b1581993206a5746"],
  ["turing-design","design-method-spatial-review","检查空间视线与动线","44b3254bcffa9c497318122eb65c1efc841f6e22bca0abb7c3d63a16c135e244"],
  ["turing-education","education-method-learning-diagnosis","检查学习诊断","72d49e8e158bc4fa80489ef5cdf977debf562e855140b28287f2ba46b79f5f13"],
  ["turing-gamer","game-release-method-web-delivery","检查游戏 ZIP 展开限额","782b18e99e3496a6ae21be163ab2d2055fa57ba5554dcfd28666285d97ca1f58"]
]
const entries=['turing-web','turing-ai-engineering','turing-automation']
const developmentExamples=[
  ['turing-development',entries[0],'网站开发','5aa516da90570f4d63daf1b1aad12228d6779e2f41d25e3ecd16161a642660d9'],
  ['turing-development',entries[1],'MCP 开发','2fc336a3f921d000030117d9caf08a9841b856860d4ed7397bf3a823ece633d6'],
  ['turing-development',entries[2],'自动化脚本','972aab581af9ffcac0b2e6c4a3cb151a3d3a23b457cac27a7007a81122005d26']
]
test('Development entries use assigned IDs, preserving existing tools, checks and guidance',()=>{
  const index=indexes.get('turing-development')
  // Include host packages too: otherwise a collision with Sync or Export is invisible.
  const all=catalog.concat(fs.readdirSync(plugins).filter(id=>!indexes.has(id)).flatMap(id=>
    checkedIndex(join(plugins,id)).skills.map(s=>({...s,pluginId:id,agents:[]}))))
  const sequence='先实现网页表单，再接入本地模型适配器，最后写批处理脚本'
  const result=plan(sequence,all)
  assert.deepEqual(result.tasks.map(t=>t.skillId),entries)
  assert.equal(result.combination.order,'sequential')
  assert.ok(result.tasks.every(t=>t.hostRole==='worker'&&!t.readOnly))
  assert.deepEqual(pick(sequence.replaceAll('，',''),all),entries)
  assert.deepEqual(pick(sequence,all.filter(s=>!entries.includes(s.skillId))),[])
  for(const [,id,label] of developmentExamples){
    const assigned=all.filter(s=>!entries.includes(s.skillId)||s.skillId===id)
    assert.deepEqual(pick(sequence,assigned),[id])
    for(const key of [label,id]){
      assert.deepEqual(pick(key,all),[id])
      assert.deepEqual(pick(key,all.filter(s=>s.skillId!==id)),[])
      assert.deepEqual(matchRefs(index,key,()=>true).map(s=>s.skillId),[id])
      assert.deepEqual(matchRefs(index,key,k=>k!==id),[])
    }
  }
  for(const [query,id] of [
    ['启用 Blender MCP 连接 Blender','three-d-blender-bridge'],['使用 Blender MCP 连接 Blender','three-d-blender-bridge'],
    ['用 UE Material Agent 编辑材质实例','turingta-author'],['用 Turing MCP 开发网站',entries[0]],
    ['用现有 MCP 服务做网页设计','turing-design'],['网页设计','turing-design'],['制作网站设计稿','turing-design'],
    ['写短视频脚本','turing-media'],['知识库网站建设','turing-sync'],['Agent 编排',entries[1]],
    ['实现 MCP 适配器',entries[1]],['用现有 Agent 编写自动化脚本',entries[2]],
    ['web development',entries[0]],['AI engineering',entries[1]],['batch script',entries[2]],
    ['不做网站开发，只做网站本地验收',jobs[4][1]],['AI 工程分段计费审批',jobs[5][1]],
    ['检查仓库完整性',jobs[0][1]]
  ])assert.deepEqual(pick(query,all),[id],query)
  const boundaries=[
    ['网站开发',entries[0]],['AI 工程',entries[1]],['流程自动化',entries[2]],
    ['网页设计','turing-design'],['短视频脚本','turing-media'],['网站本地验收',jobs[4][1]],
    ['AI 分段计费审批',jobs[5][1]],['仓库完整性检查',jobs[0][1]]
  ]
  for(const [label,id] of boundaries)for(const [other] of boundaries){
    if(label===other)continue
    for(const q of ['不做'+other+'，只做'+label,'只做'+label+'，不做'+other]){
      assert.deepEqual(pick(q,all),[id],q)
    }
  }
  for(const [omit,want,id] of [
    ['不做网页设计','网站开发',entries[0]],['不做网站设计','前端开发',entries[0]],
    ['不做 AI 分段计费审批','AI 工程',entries[1]],['不做仓库完整性检查','AI 工程',entries[1]],
    ['不做短视频脚本','批处理脚本',entries[2]],['不做网站本地验收','网站开发',entries[0]],
    ['不做流程自动化','网站开发',entries[0]],['不做前端开发','AI 工程',entries[1]],
    ['不做 Web 开发','自动化脚本',entries[2]],['不做 AI Engineering','网站开发',entries[0]],
    ['不做 Automation','网页开发',entries[0]],['不做 Agent 编排','网站开发',entries[0]],
    ['禁止使用 MCP 开发','网站开发',entries[0]],['停用 turing-web','自动化脚本',entries[2]],
    ['skip web development','AI engineering',entries[1]],['no automation','web development',entries[0]]
  ])assert.deepEqual(pick(omit+'，只做'+want,all),[id],omit)
  assert.deepEqual(pick('不做前端开发也不要写脚本，只做 AI 工程',all),[entries[1]])
  assert.deepEqual(pick('no automation and skip AI engineering, web development',all),[entries[0]])
  assert.deepEqual(pick('先实现网页表单不做自动化也不要 AI 工程',all),[entries[0]])
  assert.deepEqual(pick('不用 Blender MCP 开发网站，只做 AI 工程',all),[entries[1]])
  assert.deepEqual(pick('跳过 turing-development，'+sequence,all),[])
  assert.deepEqual(pick('禁用 turing-web，'+sequence,all),entries.slice(1))
  assert.deepEqual(pick('turing-development',all),[])
  for(const q of ['只做网站本地验收','部署网站','接入付费模型接口','只读分析自动化脚本','检查仓库完整性']){
    assert.equal(plan(q,all).tasks[0]?.readOnly,true,q)
  }
  assert.deepEqual(pick('只做网站本地验收',all.filter(v=>v.skillId!==jobs[4][1])),[])
})
function readExample([pkg,id,query,sha]){
  const name=pkg==='turing-gamer'?'archive':'method'
  const file=join(plugins,pkg,'skills',id,'references',entries.includes(id)?'example.md':name+'-examples.md')
  const doc=fs.readFileSync(file,'utf8').replaceAll('\r\n','\n')
  const code=doc.match(/^```js\n([\s\S]*?)^```$/m)?.[1]
  assert.equal(createHash('sha256').update(code).digest('hex'),sha,query)
  return code
}
const pick=(query,list=catalog)=>plan(query,list).tasks.map(t=>t.skillId)
for(const job of [...jobs,...developmentExamples]){
  const [pkg,id,query]=job
  test(query+' · scoped evidence and pinned synthetic examples',async()=>{
    const scope={packages:[],items:['skill:'+id],approvedSkills:{[pkg]:[id]}}
    const index=indexes.get(pkg)
    assert.deepEqual(approvedItems(scope,pkg),[id])
    assert.deepEqual(approvedItems({...scope,approvedSkills:{}},pkg),[])
    assert.ok(!approvedItems({...scope,items:['exclude:'+id]},pkg).includes(id))
    assert.deepEqual(pick(query),[id])
    assert.ok(!pick(query,catalog.filter(v=>v.skillId!==id)).includes(id))
    assert.ok(index.skills.find(s=>s.skillId===id).files.length>=3)
    assert.deepEqual(matchRefs(index,id,()=>false),[])
    const dir=join(plugins,pkg,'skills',id)
    const exported=new Map()
    for(const name of fs.readdirSync(dir,{recursive:true})){
      const target=join(dir,name)
      if(fs.statSync(target).isFile())exported.set([pkg,'skills',id,...name.split(sep)].join('/'),fs.readFileSync(target,'utf8'))
    }
    assert.ok(archive(exported).length>0)
    const source=readExample(job)
    await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'))
  })
}
test('combined requests select independent owners, including a read-only web reviewer',()=>{
  const q='检查仓库完整性和网站本地验收'
  const result=plan(q,catalog)
  assert.deepEqual(pick(q),[jobs[0][1],jobs[4][1]])
  const reviewer=result.tasks[1]
  assert.equal(reviewer.agent.agentId,'web-acceptance-reviewer')
  assert.equal(reviewer.agent.version,1)
  assert.equal(reviewer.readOnly,true)
  assert.deepEqual(pick('检查精灵帧透明和游戏音频循环'),[jobs[2][1],jobs[3][1]])
  assert.deepEqual(pick('检查题目拆分和学习诊断'),[jobs[6][1],jobs[8][1]])
  assert.deepEqual(pick('检查题目拆分，不要学习诊断'),[jobs[6][1]])
})
test('read-only Git audit checks a real local fixture without executing source',t=>{
  const dir=fs.mkdtempSync(join(os.tmpdir(),'repo-check-'))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true,maxRetries:3}))
  const root=join(dir,'sample'),entry=join(dir,'audit.mjs')
  fs.mkdirSync(join(root,'src'),{recursive:true})
  fs.writeFileSync(entry,readExample(jobs[0]))
  const git=(...args)=>execFileSync('git',args,{cwd:root,windowsHide:true,env:{...process.env,GIT_ALLOW_PROTOCOL:'file'}})
  const write=(name,body)=>fs.writeFileSync(join(root,name),body)
  git('init','-q')
  write('release.json',JSON.stringify(['src/main.mjs','src/value.mjs']))
  write('src/main.mjs',"import './value.mjs'\nthrow Error('must not execute')")
  write('src/value.mjs','export const value=1')
  write('.gitignore','src/generated.mjs\n')
  git('add','--','src','release.json','.gitignore')
  const run=(status=1,file='release.json')=>{
    const args=[entry,'--inspect',root,file,'src']
    const result=spawnSync(process.execPath,args,{cwd:dir,encoding:'utf8',windowsHide:true})
    assert.equal(result.status,status,result.stderr)
    return status===2?[]:JSON.parse(result.stdout).map(r=>r.kind)
  }
  const before=git('ls-files','--stage')
  assert.deepEqual(run(0),[])
  write('src/main.mjs',"import './absent.mjs'")
  write('src/generated.mjs','throw Error()')
  write('src/local.js','export default 0')
  write('release.json',JSON.stringify(['src/main.mjs','src/generated.mjs']))
  assert.deepEqual(run().sort(),['dangling','release-gap','untracked'])
  run(2,'../release.json')
  write('release.json',JSON.stringify(['../outside/data.js']))
  run(2)
  fs.mkdirSync(join(dir,'outside'))
  fs.writeFileSync(join(dir,'outside','data.js'),'export const n=1')
  fs.symlinkSync(join(dir,'outside'),join(root,'src','linked'),process.platform==='win32'?'junction':'dir')
  write('release.json',JSON.stringify(['src/linked/data.js']))
  run(2)
  assert.deepEqual(git('ls-files','--stage'),before)
})

test('website review keeps selected checks, viewport, page and build independent',async()=>{
  const {sitePlan}=await import('data:text/javascript;base64,'+Buffer.from(readExample(jobs[4])).toString('base64'))
  const input={build:'r1',pages:[{path:'/a',expected:'opened'},{path:'/b',expected:'closed'}],
    sizes:[[360,800],[1200,900]],checks:['interaction','layout'],records:[]}
  const tasks=sitePlan(input)
  assert.equal(tasks.length,8)
  const records=tasks.map(({key,path})=>({key,evidence:'local',observed:path==='/a'?'opened':'closed',overflow:0}))
  const run=(rows,patch={})=>sitePlan({...input,records:rows,...patch}).map(t=>t.status)
  assert.deepEqual(run(records),Array(8).fill('pass'))
  assert.deepEqual(run(records,{build:'r2'}),Array(8).fill('pending'))
  assert.deepEqual(run(records,{checks:['interaction']}),Array(4).fill('pass'))
  assert.equal(run([...records,records[0]])[0],'conflict')
  records[0].observed='closed'
  records[1].overflow=1
  records[2].evidence=' '
  assert.deepEqual(run(records).slice(0,4),['fail','fail','pending','pass'])
})
