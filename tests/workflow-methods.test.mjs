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
const checked=new Map()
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
    agents:files.filter(f=>f.template?.current).map(f=>({agentId:f.template.name,description:f.template.description,version:f.template.version,sha256:f.sha256}))
  })))
  const crops='image-method-cover-crops',spoken='media-method-spoken-adaptation'
  const selection=(query,items=catalog)=>plan(query,items).tasks.map(t=>t.skillId)
  for(const [plugin,expected] of [
    ['turing-media',['media-method-source-matrix','media-method-claim-review',spoken]],
    ['turing-education',Array(3).fill('education-method-outcome-planning')]
  ]){
    const meta=JSON.parse(readFileSync(join(root,plugin,'.codex-plugin/plugin.json'),'utf8'))
    assert.deepEqual(meta.interface.defaultPrompt.map(q=>selection(q)),expected.map(id=>[id]))
  }
  assert.deepEqual(selection('检查封面裁切'),[crops])
  assert.deepEqual(selection('检查封面裁切和口播时长'),[crops,spoken])
  assert.deepEqual(selection('核对来源矩阵和事实审查'),['media-method-source-matrix','media-method-claim-review'])
  assert.deepEqual(selection('检查封面裁切，不要口播时长'),[crops])
  assert.deepEqual(selection('检查封面裁切和口播时长',catalog.filter(item=>item.skillId!==spoken)),[crops])
})
