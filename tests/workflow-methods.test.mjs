import {currentTemplate} from '../plugins/turing-sync/agent-projection.mjs'
import {plan} from '../plugins/turing-mcp/routing.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {taskTerms} from '../plugins/turing-mcp/task-context.mjs'
import {checkedIndex,matchRefs} from '../plugins/turing-sync/skill-index.mjs'
import {approvedItems} from '../plugins/turing-sync/pack-state.mjs'

const workflows=[
  ["turing-three-d","materials-textures-method-uv-coverage","UV 覆盖率","references/method-examples.md","cd73a1771695be59f676dbe552677c9a418b6294e39c35c555481e02f10c37b6"],
  ["turing-gamer","game-programming-method-font-audit","Godot 中文字体","references/method-examples.md","d681cb7d03d29549933e011ae8333d5ae8006707a140bb72f2f13f43dc197585"],
  ["turing-gamer","game-programming-method-web-audio","Godot Web 音频","references/method-examples.md","372db1d4bd98bead9b0627fe222c54fc1661fb253c3c9c76208fc86dad8092d9"],
  ["turing-gamer","game-release-method-web-delivery","Web 游戏交付","references/method-examples.md","7209f3c86dbe778751e0aa1000286f140b03c4c62516553f482c43f2cd58fb7a"],
  ["turing-three-d","animation-rigging-method-retarget-review","骨骼重定向","references/method-examples.md","0ecc2273e59d2db935b65eb7a2847673b2ddc73cfc1d5f10522484eebf4c80ec"],
  ["turing-three-d","turing-garment","换袖走缝","references/sleeve-check-examples.md","446cca16d218571524ad1b13ab1557fa10dc56a7322150ba73a23fbe005057bb"],
  ["turing-gamer","turing-game-dev","玩法单项改动","references/gameplay-trial-examples.md","2444d89ff7d6aeb21fff237e3831144f10509dd307898b1e751a747fcc4b5360"],
  ["turing-development","turing-development","工程接入自检","references/environment-evidence-examples.md","e857805dd73c9fb982f9776761fbeba1793dcf7dda6a0782fe0c281613573886"],
  ["turing-education","education-method-outcome-planning","课程目标与课时安排","references/method-examples.md","fc734d6133cdb92b76ad5b20c0696bba1f72a0f76609d0b92b19d8a92e6d7074"],
  ["turing-media","media-method-source-matrix","来源矩阵","references/method-examples.md","c96f8c5186ea98e9fed5a4fdb57e77abe678132f1c54efb01a9134d05d9da91f"],
  ["turing-media","media-method-claim-review","事实审查","references/method-examples.md","517c69fa5361b748a2bb5c02aad52b7204d22f331e9a0110878ab65b2b118054"],
  ["turing-operations","governance-method-release-audit","交付版本审计","references/method-examples.md","cf957786b08257c2c2909ee4de4087cd16cbe9f8206074733b7efa8192b3a4f2"],
  ["turing-media","video-method-transcript-evidence","字幕时间码","references/method-examples.md","6d5dd37775b3a91fbcd99507d1c2c64aedd0dc0aa10f7542b26c22fc87f55123"],
  ["turing-design","image-method-cover-crops","封面裁切","references/method-examples.md","b860a64f6442f4b888c4d994a122fa1f708d7cf97547283e48367fa4ddd0253d"],
  ["turing-design","presentation-method-demo-timeline","演示时间轴","references/method-examples.md","942951af15f5ae0b3b0bb16574687b1f50b4c6fa1ad45e04a4d0410962b85cb6"],
  ["turing-media","media-method-evidence-grading","样本证据分级","references/method-examples.md","933f77dd145852786804d3f92657bba480913a365d34ecac6afa6cbbef3f734f"],
  ["turing-operations","operations-method-exceptions","流程例外","references/method-examples.md","8468f20b9fff797c8e8b820e4ab8d9f876e1321a972a2f38014121987c7648e5"],
  ["turing-operations","project-method-handoff","项目交接","references/method-examples.md","09c1916f5956134f92c8b2310d8bf7bfe7921fd244fffa3b0d674cda60f56df4"],
  ["turing-media","media-method-spoken-adaptation","口播时长","references/method-examples.md","085ad28e59fd129f6cfdc6dd5fe27ba582b6fa8e26db04be9e20fbc1c493b4c1"]
]
const root=fileURLToPath(new URL('../plugins/',import.meta.url))
const checked=new Map(['turing-sales','turing-career'].map(id=>[id,checkedIndex(join(root,id))]))
for(const [plugin,id,query,name,sha] of workflows){
  const dir=join(root,plugin)
  if(!checked.has(plugin))checked.set(plugin,checkedIndex(dir))
  const index=checked.get(plugin)
  test(query+' · assigned method, local references and example',async()=>{
    const project={packages:[],items:['skill:'+(id==='turing-game-dev'?'turing-gameplay':id)],approvedSkills:{[plugin]:[id]}}
    const allowed=approvedItems(project,plugin)
    assert.deepEqual(allowed,[id])
    const results=matchRefs(index,query,key=>allowed.includes(key))
    assert.deepEqual([...new Set(results.map(v=>v.skillId))],[id])
    const denied=approvedItems({...project,approvedSkills:{}},plugin)
    // Existing garment assignments retain the documented legacy 3D selection.
    assert.equal(denied.includes(id),id==='turing-garment')
    assert.deepEqual(approvedItems({...project,items:[]},plugin),[])
    const method=index.skills.find(v=>v.skillId===id)
    assert.ok(method.files.length>=3&&method.files.some(f=>f.path===name))
    const doc=readFileSync(join(dir,'skills',id,name),'utf8').replaceAll('\r\n','\n')
    const source=doc.match(/^```js\n([\s\S]*?)^```$/m)?.[1]
    // Only fixed repository fixtures with separately pinned digests can execute.
    assert.equal(createHash('sha256').update(source).digest('hex'),sha)
    await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'))
  })
}
test('Chinese compound requests retrieve both independently assigned methods',()=>{
  for(const [query,skills] of [
    ['检查封面裁切和口播时长',['image-method-cover-crops','media-method-spoken-adaptation']],
    ['核对来源矩阵和事实审查',['media-method-source-matrix','media-method-claim-review']]
  ]){
    const candidates=taskTerms(query).flatMap(term=>[...checked.values()].flatMap(idx=>matchRefs(idx,term,()=>true)))
    for(const skill of skills)assert.ok(candidates.some(r=>r.skillId===skill),skill)
    const first=skills[0]
    const selected=taskTerms(query).flatMap(term=>[...checked.values()].flatMap(idx=>matchRefs(idx,term,id=>id===first)))
    assert.deepEqual([...new Set(selected.map(r=>r.skillId))],[first])
  }
})

test('dispatch uses the complete assigned feature catalog and honours exclusions',()=>{
  const catalog=[...checked.values()].flatMap(index=>index.skills.map(({skillId,description,fingerprint,files})=>({
    pluginId:index.pluginId,pluginVersion:index.version,skillId,description,fingerprint,
    agents:files.filter(f=>currentTemplate(index.pluginId,skillId,f.template)).map(f=>({agentId:f.template.name,description:f.template.description,version:f.template.version,sha256:f.sha256}))
  })))
  const crops='image-method-cover-crops',spoken='media-method-spoken-adaptation'
  const selection=(query,items=catalog)=>plan(query,items).tasks.map(t=>t.skillId)
  for(const [plugin,expected] of [
    ['turing-media',['turing-media','turing-video','turing-audio']],
    ['turing-sales',Array(3).fill('turing-sales')],
    ['turing-education',['turing-education','turing-exam','turing-research']],
    ['turing-operations',['turing-operations','turing-project','turing-governance']],
    ['turing-career',Array(3).fill('turing-career')]
  ]){
    const meta=JSON.parse(readFileSync(join(root,plugin,'.codex-plugin/plugin.json'),'utf8'))
    assert.deepEqual(meta.interface.defaultPrompt.map(q=>selection(q)),expected.map(id=>[id]))
  }
  for(const [q,id] of [['把这些资料整理成来源矩阵，标出每个渠道能用的内容。','media-method-source-matrix'],['核对成稿事实，列出缺少依据的说法。','media-method-claim-review'],['按这段试读的语速和停顿，估算口播时长。',spoken],['给公众号文章检查样本证据分级','media-method-evidence-grading'],['短视频脚本字幕时间码','video-method-transcript-evidence']]){
    assert.deepEqual(selection(q),[id],q)
    assert.ok(!selection(q,catalog.filter(x=>x.skillId!==id)).includes('turing-media'))
  }
  const edu='turing-education',video='turing-video',audio='turing-audio',career='turing-career'
  const outcome='education-method-outcome-planning'
  const sequence='先设计一节课，再做视频分镜，最后安排配音混音'
  assert.deepEqual(selection(sequence),[edu,video,audio])
  assert.equal(plan(sequence,catalog).combination.order,'sequential')
  for(const [id,queries] of [
    [edu,['给新手做一份课程大纲','设计一节入门课','设计一套练习','课程练习','课堂评估','课程设计','准备教案','设计课堂练习','安排教学评估']],
    [outcome,['按课程目标安排课时、练习和考核。','检查这份教学计划，哪些学习成果还缺少验收标准？','课时有限，怎样让每项练习都能检验一个学习成果？']],
    [career,['按这个岗位写一封求职信','我要准备公司岗位复试面试','求职复试','公司复试','招聘二面','职业规划','职业发展','职业发展规划','简历求职','模拟一次面试','简历匹配','检查作品集','准备模拟面试','准备一场面试']],
    [video,['把这几段素材剪成一条短片','素材粗剪','剪一个视频','视频制作','视频分镜','视频剪辑验收','制作短视频分镜','视频制作与验收','视频如何剪辑']],
    [audio,['给视频录一段旁白，处理底噪','对白录音','音频制作','配音混音','音频制作验收']],
    ['turing-media',['起草短视频脚本','写短视频文案']],
    [spoken,['检查配音口播时长']],
    ['video-method-transcript-evidence',['核对视频字幕时间码']]
  ])for(const query of queries){
    assert.deepEqual(selection(query),[id],query)
    assert.deepEqual(selection(query,catalog.filter(t=>t.skillId!==id)),[],query)
  }
  assert.deepEqual(selection('只做教案，不做视频分镜'),[edu])
  assert.deepEqual(selection('禁用视频，'+sequence),[edu,audio])
  assert.deepEqual(selection('关闭音频，'+sequence),[edu,video])
  assert.deepEqual(selection('不用媒体，'+sequence),[edu])
  assert.deepEqual(selection('不用教育，检查学习成果'),[])
  assert.deepEqual(selection('只用课程目标与课时安排，不用教育主入口'),[outcome])
  assert.deepEqual(selection('不用求职，帮我检查简历'),[])
  assert.deepEqual(selection('不用媒体主入口，安排配音混音'),[audio])
  assert.equal(plan('视频剪辑或配音混音',catalog).status,'ambiguous')
  for(const query of ['考研岗位复试面试','考研复试，按岗位匹配简历','复试面试','招考面试','考研面试','考研复试面试','招生面试','试题组卷','论文研究'])assert.ok(!selection(query).some(id=>[edu,career].includes(id)))
  const ops='turing-operations',media='turing-media',sales='turing-sales'
  const q='先分析转化漏斗，再写一篇公众号文章，最后拟一份客户跟进话术'
  const result=plan(q,catalog)
  assert.deepEqual(selection(q),[ops,media,sales])
  assert.equal(result.combination.order,'sequential')
  assert.ok(result.tasks.every(t=>t.readOnly))
  for(const query of ['平台运营','把这份简报改成多渠道图文稿','给这篇内容安排渠道执行'])assert.deepEqual(selection(query),[media],query)
  for(const query of ['客户说太贵了，怎么回复','处理销售咨询，写异议回复'])assert.deepEqual(selection(query),[sales],query)
  assert.deepEqual(selection('不用媒体，核对来源矩阵'),[])
  assert.deepEqual(selection('只用来源矩阵，不用媒体主入口'),['media-method-source-matrix'])
  for(const query of ['帮我写一个跨平台脚本','做产品需求访谈'])assert.ok(!selection(query).some(id=>[sales,media].includes(id)))

  assert.deepEqual(selection('只做用户访谈，不做销售跟进'),[ops])
  assert.deepEqual(selection('不需要销售，拟一份客户跟进话术'),[])
  assert.deepEqual(selection('只写公众号文章，不做客户跟进'),[media])
  for(const q of ['拟一份客户跟进话术，不发消息','只做销售跟进草稿，不联系客户','客户说太贵了，不知道怎么回复'])assert.deepEqual(selection(q),[sales],q)
  for(const q of ['别做客户跟进','不进行客户跟进','先不要做销售跟进','不做销售跟进'])assert.deepEqual(selection(q),[],q)
  assert.deepEqual(selection('只用来源矩阵，别做媒体主入口'),['media-method-source-matrix'])
  assert.deepEqual(selection('先不要做媒体，核对来源矩阵'),[])
  assert.deepEqual(selection('销售跟进'),[sales])
  assert.deepEqual(selection('禁用媒体，'+q),[ops,sales])
  assert.deepEqual(selection('关闭销售技能，'+q),[ops,media])
  assert.deepEqual(selection(q,catalog.filter(t=>t.skillId!==media)),[ops,sales])
  assert.deepEqual(selection('平台运营',catalog.filter(t=>t.skillId!==media)),[])
  assert.deepEqual(selection('商机复盘',catalog.filter(t=>t.skillId!==sales)),[])
  for(const task of ['代发公众号文章','请给客户发销售跟进话术','登录账号发布公众号文章']){
    const routed=plan(task,catalog).tasks
    assert.ok(routed.length&&routed.every(t=>t.readOnly),task)
  }
  assert.deepEqual(selection('检查封面裁切'),[crops])
  assert.deepEqual(selection('检查封面裁切和口播时长'),[crops,spoken])
  assert.deepEqual(selection('核对来源矩阵和事实审查'),['media-method-source-matrix','media-method-claim-review'])
  assert.deepEqual(selection('检查封面裁切，不要口播时长'),[crops])
  assert.deepEqual(selection('检查封面裁切和口播时长',catalog.filter(item=>item.skillId!==spoken)),[crops])
})

test('Exam, research, project and governance use exact approved methods with read-only handoffs',()=>{
  const catalog=[...checked.values()].flatMap(({pluginId,version,skills})=>skills.map(s=>({...s,pluginId,pluginVersion:version,agents:[]})))
  const selected=(q,items=catalog)=>plan(q,items).tasks.map(t=>t.skillId)
  const exam='turing-exam',research='turing-research',project='turing-project',governance='turing-governance'
  const sequence='先做文献综述，再设计模拟试卷，接着安排项目里程碑，最后核查文件权限'
  const order=[research,exam,project,governance]
  assert.deepEqual(selected(sequence),order)
  assert.equal(plan(sequence,catalog).combination.order,'sequential')
  assert.ok(plan(sequence,catalog).tasks.every(t=>t.readOnly))
  for(const [id,questions] of [
    [exam,['考试','模拟口试','试卷与答案','考试与题库','考试标准','试题组卷','出一套模拟题','模拟试卷','考研复试面试','按题库组卷','核对试卷评分细则']],
    [research,['研究分析','写一份文献综述不要出题','研究与检索','查文献','研究检索','找几篇相关论文','文献检索，不出卷','文献检索，不出题','只做文献检索，不组卷','文献综述','论文研究','研究综述','梳理研究文献']],
    [project,['项目进度和风险','做一份项目目标与风险清单','只做项目管理，不做文件治理','项目里程碑','项目管理','整理项目风险清单','项目排期']],
    [governance,['资产与权限治理','给文件做分类','核对文件夹访问权限','文件与资产治理','文件分类','核查文件权限','资产登记']],
    ['governance-method-conflict-review',['核对多来源冲突','文件治理中的同标题异文','文件治理中的同文异名']],
    ['exam-method-question-boundaries',['检查题目拆分','试卷小题边界','试卷中的共用题干']],
    ['education-method-learning-diagnosis',['检查学习诊断','教学设计中的学习诊断']],
    ['project-method-handoff',['核对两次项目交接','项目管理交接清单']],
    ['governance-method-release-audit',['检查交付版本','文件治理中的交付版本审计']],
    ['operations-method-exceptions',['核对流程例外','业务流程异常恢复']],
    ['education-method-outcome-planning',['检查课程目标与课时安排']]
  ])for(const query of questions){
    assert.deepEqual(selected(query),[id],query)
    assert.deepEqual(selected(query,catalog.filter(x=>x.skillId!==id)),[],query)
  }
  for(const [q,expected] of [['不用教育，'+sequence,[project,governance]],['关闭运营，'+sequence,[research,exam]],
    ['禁用研究，'+sequence,[exam,project,governance]],['不用考试，'+sequence,[research,project,governance]],
    ['不做项目管理，'+sequence,[research,exam,governance]],['不用文件治理，'+sequence,[research,exam,project]],
    ['不用运营主入口，核对两次项目交接',['project-method-handoff']]])assert.deepEqual(selected(q),expected,q)
  const paired='先做项目里程碑再做文件治理'
  assert.deepEqual(selected(paired),[project,governance])
  assert.equal(plan(paired,catalog).combination.order,'sequential')
  assert.deepEqual(selected(paired,catalog.filter(x=>x.skillId!==project)),[governance])
  assert.deepEqual(selected(sequence,catalog.filter(x=>!order.includes(x.skillId))),[])
  for(const q of ['研究一下','研究一下这个问题','项目管理软件配置','用户研究分析','市场研究分析','项目授权配置','配置项目权限','项目管理器设置','用户研究','市场研究','客户访谈','求职复试','直接删除文件','移动资料到另一个目录'])assert.ok(!selected(q).some(id=>order.includes(id)),q)
  assert.deepEqual(selected('不用运营主入口，安排项目里程碑和核查文件权限'),[project,governance])
  for(const q of ['项目计划','项目规划'])assert.deepEqual(selected(q),['design-double-diamond'])
  const safety=plan('核查文件权限并删除旧文件',catalog)
  assert.deepEqual(safety.tasks.map(t=>t.skillId),[governance])
  assert.ok(safety.tasks.every(t=>t.readOnly))
})
