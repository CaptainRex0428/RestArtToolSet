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
const artIds=['turing-animation-rigging','turing-materials-textures']
const artExamples=[
  ['turing-three-d',artIds[0],'动画与绑定','0ec44b1fe179e5784909082c894b5fe400eb4c1253197b91f0607dc19270309e'],
  ['turing-three-d',artIds[1],'材质与贴图','cff5d20c63b415c949784673c1a9fb3b90e72d21cb5d8413253fc51d25419e06']
]
// Host packages must participate too: ambiguous matches with Sync or Export
// disappear if the test includes only the nine feature packages.
const all=catalog.concat(fs.readdirSync(plugins).filter(id=>!indexes.has(id)).flatMap(id=>
  checkedIndex(join(plugins,id)).skills.map(s=>({...s,pluginId:id,agents:[]}))))
test('Modeling requires the approved 3D entry, keeps export constraints and respects host opt-outs',()=>{
  const id='turing-three-d'
  const denied=all.filter(s=>s.skillId!==id)
  const model='做一个原创低模水壶模型，宽 60、深 50、高 90 毫米。金属壶盖和陶瓷壶身，保留手柄内孔，底面中心为原点，三角面不超过 3000，交付源文件、GLB 和一张预览图。'
  for(const q of [model,'不用 Maya，改用 Blender 做低模水壶','帮我建模一个保温杯','给我做一个3D杯子','把模型的手柄加厚','做一把椅子并导出 GLB','制作一个可编辑的三维水壶','做一盏墨绿台灯，浅色灯罩。交付可编辑模型、GLB 和侧面产品图。','制作一把木椅，交付 GLB 和预览图','做一把可导出 GLB 的木椅','建个低模路灯','用 blender-skills 给我做一个模型',
    '用 Blender 做一把木椅','用 Blender 做一个杯子','用 Blender 制作灯笼','用 Blender 建模一个杯子',
    '修改现有模型的轮廓','把现有 3D 模型的底座缩小','用 Blender 做一只水壶，导出 GLB']){
    const result=plan(q,all)
    assert.deepEqual(result.tasks.map(t=>t.skillId),[id],q)
    const [task]=result.tasks
    assert.equal(task.hostLoad?.skillId,'blender-skills',q)
    assert.equal(task.hostLoad.install,false)
    assert.equal(task.hostLoad.mode,'bundled')
    assert.equal(task.hostLoad.onDisabled,'stop')
    assert.equal(task.hostRole,'worker',q)
    assert.equal(task.readOnly,false,q)
    assert.equal(plan(q,denied).status,'none',q)
  }
  for(const version of ['0.4.0','0.5.0','0.5.1','0.10.0','1.0.0','unknown']){
    const rows=all.map(s=>s.skillId===id?{...s,pluginVersion:version}:s)
    assert.equal(!!plan(model,rows).tasks[0].hostLoad,!['0.4.0','unknown'].includes(version))
  }
  for(const q of ['三维建模','Blender 建模','blender-skills','不用 Blender MCP，只用 Blender 建模']){
    assert.equal(plan(q,all).tasks[0]?.hostLoad?.skillId,'blender-skills',q)
    assert.equal(plan(q,denied).status,'none',q)
  }
  for(const q of ['制作 AI 模型','创建一个语言模型','修改商业模型','建立数学模型','做模型训练']){
    assert.ok(!pick(q,all).includes(id),q)
  }
  for(const q of ['用三维建模预测销量','建模分析运营数据','做一个3D风格的图标','把数据模型的字段加厚','必须在 Maya 里做低模茶壶','建模预测销售数据','帮我做一张3D风格的海报','不要建模，只讲步骤','制作图标，交付 GLB','制作网页，交付 GLB','只看已有茶具，交付可编辑模型','做一台烤箱，不要交付可编辑模型','只读分析三维建模','先分析，再做一个低模水壶','检查现有模型','仅查看 Blender 建模',
    '不用 blender-skills，做一个低模茶壶','用 Blender 做一个陶罐，跳过 blender-skills',
    '用 Maya 制作三维模型','安装 blender-skills','停用 turing-three-d，做一个低模茶壶',
    '只做导出检查','不做三维建模，只做材质贴图','不用 Blender，做一个低模水壶']){
    assert.ok(!plan(q,all).tasks.some(t=>t.hostLoad),q)
  }
  for(const [q,expected] of [['修改三维模型的材质',artIds[1]],['检查现有模型','three-d-model-review'],
    ['导出 GLB','three-d-export-check'],['连接 Blender MCP','three-d-blender-bridge'],
    ['用 Blender 制作角色动画',artIds[0]],['检查模型法线','three-d-model-review']]){
    assert.deepEqual(pick(q,all),[expected],q)
  }
  for(const q of ['做三维模型并检查 GLB 回导','用 Blender 做一把椅子再检查 GLB']){
    const [build,review]=plan(q,all).tasks
    assert.equal(build.hostLoad.skillId,'blender-skills')
    assert.equal(build.readOnly,false)
    assert.equal(review.skillId,'three-d-export-check')
    assert.equal(review.readOnly,true)
    assert.equal(review.hostLoad,undefined)
  }
})
test('3D creation keeps the requested scope before eligibility and leaves existing checks independent',()=>{
  const index=indexes.get('turing-three-d')
  const [animation,materials]=artIds
  const boundaries=[
    ['动画与绑定',animation],['材质与贴图',materials],
    ['骨骼重定向','animation-rigging-method-retarget-review'],['UV 覆盖率','materials-textures-method-uv-coverage'],
    ['材质色偏','three-d-material-review'],['SDF Normal Baker','toon-sdf-normal-baker'],
    ['编辑材质实例','turingta-author'],['角色装配','turingta-material'],['Blender 连接','three-d-blender-bridge'],
    ['PPT 动画','turing-presentation'],['模型法线','three-d-model-review'],['界面绘制','turingta-ui'],['UE 材质编辑','turing-unreal']
  ]
  for(const [label,id] of boundaries)for(const [other,otherId] of boundaries){
    if(id===otherId||!artIds.includes(id)&&!artIds.includes(otherId))continue
    for(const q of ['不做'+other+'，只做'+label,'只做'+label+'，不做'+other])assert.deepEqual(pick(q,all),[id],q)
  }
  for(const [label,id] of boundaries)assert.deepEqual(pick(label,all.filter(s=>s.skillId!==id)),[],label)
  const sequence='先给角色绑定骨骼，再绘制 PBR 贴图'
  for(const [i,keys] of [['动画与绑定','动画和绑定','Animation and Rigging','Animation & Rigging'],['材质与贴图','材质和贴图','Materials and Textures','Materials & Textures']].entries()){
    const id=artIds[i],denied=all.filter(s=>s.skillId!==id)
    for(const key of [id,...keys]){
      assert.deepEqual(pick(key,all),[id],key)
      assert.deepEqual(pick(key,denied),[],key)
      assert.deepEqual(matchRefs(index,key,()=>true).map(s=>s.skillId),[id])
      assert.deepEqual(matchRefs(index,key,k=>k!==id),[])
    }
    assert.deepEqual(pick(sequence,denied),[artIds[1-i]])
    assert.deepEqual(pick('跳过 '+id+'，'+sequence,all),[artIds[1-i]])
  }
  for(const q of [sequence,sequence.replace('，',''),'Animation and Rigging then Materials and Textures']){
    const result=plan(q,all)
    assert.deepEqual(result.tasks.map(t=>t.skillId),artIds,q)
    assert.equal(result.combination.order,'sequential')
  }
  assert.ok(plan(sequence,all).tasks.every(t=>!t.readOnly&&t.hostRole==='worker'))
  assert.deepEqual(pick('用 Blender 制作角色动画和贴图',all),artIds)
  assert.deepEqual(pick('用 Blender 制作材质和动画',all),[materials,animation])
  for(const q of ['给 UE 创建材质实例','在 UE 中新建材质实例','编辑 UE 材质实例']){
    assert.deepEqual(pick(q,all),['turingta-author'],q)
    assert.deepEqual(pick(q,all.filter(s=>s.skillId!=='turingta-author')),[],q)
  }
  assert.deepEqual(pick('先绘制 PBR 贴图再给角色绑定骨骼',all),[materials,animation])
  assert.deepEqual(pick('跳过 turing-three-d，'+sequence,all),[])
  assert.deepEqual(pick(sequence,all.filter(s=>!artIds.includes(s.skillId))),[])
  assert.deepEqual(pick('不做动画与绑定也不做材质与贴图，只做材质复核',all),['three-d-material-review'])
  assert.deepEqual(pick('先给角色绑定骨骼再检查动作重定向',all),[animation,boundaries[2][1]])
  assert.deepEqual(pick('制作材质并检查 UV 覆盖率',all),[materials,boundaries[3][1]])
  assert.equal(plan('动画与绑定或材质与贴图',all).status,'ambiguous')
  for(const [q,id] of [
    ['给角色绑骨',animation],['给机械臂建骨并做关键帧动画',animation],['给机械臂做骨架绑定',animation],['制作走路动画',animation],['为角色制作蒙皮权重',animation],
    ['绘制金属度和粗糙度贴图',materials],['用 Blender MCP 制作材质贴图',materials],['展开 UV',materials],
    ['检查贴图丢失','three-d-material-review'],['检查 PBR 贴图色偏','three-d-material-review'],
    ['帮我查清材质导入后反光过强的原因。','three-d-material-review'],
    ['使用 Blender MCP 连接 Blender','three-d-blender-bridge'],['用 UE Material Agent 编辑材质实例','turingta-author'],
    ['在 UE 中编辑材质实例','turingta-author'],['演示动画','presentation-method-demo-timeline'],
    ['skip materials and textures, animation and rigging',animation],['no animation and rigging, materials and textures',materials]
  ])assert.deepEqual(pick(q,all),[id],q)
  for(const q of ['UI 绑定','数据绑定','账号绑定','网页设计','制作动画脚本'])assert.ok(!pick(q,all).some(id=>artIds.includes(id)),q)
  for(const q of ['制作骨架绑定，再打包 ORM','先制作骨架绑定再打包 ORM']){
    const tasks=plan(q,all).tasks
    assert.deepEqual(tasks.map(t=>t.skillId),artIds)
    assert.ok(tasks.every(t=>!t.readOnly&&t.hostRole==='worker'))
  }
  for(const q of ['检查 ORM','只读分析打包 ORM','打包 ORM 导出审批','发布 ORM 贴图','只读分析骨骼绑定','检查动画重定向','检查 UV 覆盖率','发布 PBR 贴图'])assert.equal(plan(q,all).tasks[0]?.readOnly,true,q)
})
test('Development entries use assigned IDs, preserving existing tools, checks and guidance',()=>{
  const index=indexes.get('turing-development')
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
  const file=join(plugins,pkg,'skills',id,'references',entries.includes(id)||artIds.includes(id)?'example.md':name+'-examples.md')
  const doc=fs.readFileSync(file,'utf8').replaceAll('\r\n','\n')
  const code=doc.match(/^```js\n([\s\S]*?)^```$/m)?.[1]
  assert.equal(createHash('sha256').update(code).digest('hex'),sha,query)
  return code
}
const pick=(query,list=catalog)=>plan(query,list).tasks.map(t=>t.skillId)
for(const job of [...jobs,...developmentExamples,...artExamples]){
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

test('Crayon recognizes whole motion goals without product names and preserves grants and exclusions',()=>{
  const tasks=(q,items=catalog)=>plan(q,items).tasks
  for(const [q,action] of [
    ['给这个角色匹配待机、慢走、快跑，检查滑步，导出 Godot GLB','export'],
    ['帮我找待机动作','search'],['找一下挥手的动作','search'],['帮我给这个模型匹配挥手动作','preview'],
    ['帮我做一个挥手的动画，模型在 hero.glb','preview'],['将一个人的姿势从照片还原到我的角色上','preview'],
    ['给 FBX 角色添加挥手并导出 GLB','export'],['让这个角色走两步','preview'],['让已绑定的角色挥手，不要动原件','preview'],
    ['从视频提取动作，不开摄像头','preview'],['把视频里的动作套到我的角色上，导出 GLB','export'],['把视频动作迁移到我的角色上','preview'],['让这个人物挥手，只预览，不要导出','preview'],...['搜','搜下','搜一下','搜一搜','查','查一下','找个','挑一下'].map(verb=>['只帮角色'+verb+'挥手动作','search']),
    ['在动作库找挥手','search'],['给角色找匹配的动作','search'],['让角色挥手，只预览，别导出','preview'],['检查角色走路','inspect']
  ]){
    const result=tasks(q)
    assert.equal(result.length,1,q)
    const [{hostRun,readOnly,skillId}]=result
    assert.equal(skillId,'turing-animation-rigging',q)
    assert.equal(hostRun?.action,action,q)
    assert.equal(hostRun.requiresMotion,/视频|照片/.test(q))
    assert.equal(hostRun.motionType,q.includes('视频')?'video':q.includes('照片')?'photo':undefined)
    assert.equal(hostRun.install||hostRun.executed,false)
    assert.equal(readOnly,['search','inspect'].includes(action))
  }
  const q='让角色挥手'
  for(const input of ['我用的是一个没绑定的角色，想让他走路','让无骨模型做挥手动画','给角色添加挥手并导出 FBX']){
    const [task]=tasks(input)
    assert.equal(task?.skillId,'turing-animation-rigging',input)
    assert.equal(task.readOnly,true)
    assert(!task.hostRun)
  }
  for(const prefix of ['不','别','勿','禁止','拒绝','只咨询',"don't ",'do not ','no '])for(const op of ['保存','写入','生成文件','落盘','存盘']){
    const input='角色走路，只预览，'+prefix+op
    assert(!tasks(input).some(t=>t.hostRun||!t.readOnly),input)
  }
  for(const clause of ["don't save","don’t write files",'do not generate files','no saving','no files','no disk writes','no file creation','no writing','不保存文件','请勿直接写入磁盘','不要生成任何文件']){
    const input='让角色挥手，'+clause
    assert(!tasks(input).some(t=>t.hostRun||!t.readOnly),input)
  }
  const selected=catalog.find(s=>s.skillId==='turing-animation-rigging')
  assert.equal(tasks(q,catalog.filter(s=>s!==selected)).length,0)
  assert.equal(tasks(q,[{...selected,pluginVersion:'0.5.0'}])[0]?.hostRun,undefined)
  for(const input of ['只找角色挥手动作，别生成','只找角色挥手动作，别导出','不用 Crayon Humans，让角色挥手','角色走路，不导出','角色走路，别写文件','禁止动捕','让角色挥手需要多少预算','只读检查角色走路',
    '制作四足动物角色走路','给角色做镜头动画','角色动作视频剪辑','检查骨骼重定向','修复滑步','角色骨骼绑定','用 Blender 给角色做行走动画']){
    assert(!tasks(input).some(x=>x.hostRun),input)
  }
})
