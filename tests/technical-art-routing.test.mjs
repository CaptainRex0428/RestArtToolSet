import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {plan} from '../plugins/turing-mcp/routing.mjs'
const read=path=>readFileSync(new URL('../plugins/'+path,import.meta.url),'utf8')
const items=JSON.parse(read('turing-three-d/skill-index.json')).skills.map(x=>({...x,pluginId:'turing-three-d',agents:[]}))
const vocabulary=[
  ['turingta-author','材质资产写入','编辑材质实例'],
  ['turingta-engine','引擎着色研发','旧版着色路径'],
  ['turingta-history','项目历史经验','查找历史事故'],
  ['turingta-recovery','技能备份与恢复','恢复项目技能'],
  ['toon-sdf-normal-baker','SDF Normal Baker','手绘阴影序列'],
  ['turingta-route','技术美术分工','渲染ta分派'],
  ['turingta-material','角色装配与材质','角色衣服材质'],
  ['turingta-payload','角色着色与数据传递','闭包读写'],
  ['turingta-lookdev','角色灯光与曝光','角色入场景过曝'],
  ['turingta-shadow','逐灯投影与自阴影','tooncharacter'],
  ['turingta-transfer','方案迁移与归档','离线依赖检查'],
  ['turingta-trace','运行时追踪','流式加载追踪'],
  ['turingta-ui','界面绘制与命中','ui交接'],
  ['turingta-vfx','Niagara 与角色特效','命中特效'],
]
test('TA labels in both Manager views resolve to the same skill as the stable id',()=>{
 for(const [id,label,example] of vocabulary){
   for(const view of ['workbench','workspace'])assert.ok(read('turing-manager/'+view+'.js').includes("'"+id+"':'"+label+"'"))
   for(const q of [id,label,example]){
     const r=plan(q,items)
     assert.equal(r.tasks[0]?.skillId,id,q)
     assert.ok(!plan(q,items.filter(row=>row.skillId!==id)).tasks.some(x=>x.skillId===id))
   }
 }
 assert.equal(plan('SDF Normal Baker',items).tasks[0]?.skillId,'toon-sdf-normal-baker')
 assert.equal(plan('发布 SDF Normal Baker',items).tasks[0].readOnly,true)
 assert.equal(plan('检查模型法线',items).tasks[0]?.skillId,'three-d-model-review')
})

test('TA skill-only requests keep their read-only agreement even when the user asks for changes',()=>{
 for(const [id] of vocabulary.filter(([id])=>id.startsWith('turingta-'))){
   const result=plan('修改 '+id,items)
   assert.equal(result.tasks[0]?.skillId,id)
   assert.equal(result.tasks[0]?.readOnly,true)
   assert.equal(result.tasks[0]?.hostRole,'explorer')
 }
 assert.equal(plan('修改 three-d-model-review',items).tasks[0]?.readOnly,false)
})
