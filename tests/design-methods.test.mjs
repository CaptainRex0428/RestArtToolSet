import test from 'node:test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
import {fileURLToPath} from 'node:url'
import {checkedIndex,matchRefs} from '../plugins/turing-sync/skill-index.mjs'
import {describeFeatures,approvedItems} from '../plugins/turing-sync/pack-state.mjs'
import {packSelection} from '../plugins/turing-sync/project-policy.mjs'
import {plan} from '../plugins/turing-mcp/routing.mjs'

const pluginId='turing-design',stanford='design-stanford-thinking',diamond='design-double-diamond'
const dir=fileURLToPath(new URL('../plugins/turing-design/',import.meta.url))
const index=checkedIndex(dir)
const items=index.skills.map(s=>({...s,pluginId,pluginVersion:index.version,agents:[]}))
const entries=['turing-design','turing-writing','turing-image','turing-presentation']
const assigned=(query,available=items)=>plan(query,available).tasks.map(t=>t.skillId)

test('Design publishes six discoverable methods while the four creative slots remain independent',()=>{
 const pack=describeFeatures(dir,pluginId,index.version)
 assert.deepEqual(pack.active,[...entries,stanford,diamond,'design-method-spatial-review','image-method-cover-crops','image-method-sprite-audit','presentation-method-demo-timeline'])
 assert.deepEqual(pack.pending,[])
 for(const [term,id] of [['斯坦福设计思维',stanford],['双钻',diamond],['用户研究',stanford],['项目计划',diamond]]){
   const refs=matchRefs(index,term,()=>true)
   assert.ok(refs.length,term)
   assert.ok(refs.every(r=>r.skillId===id))
   assert.ok(refs.every(r=>r.path.startsWith('skills/'+id+'/')))
 }
 assert.deepEqual(matchRefs(index,'双钻',id=>id===stanford),[])
 for(const [i,term] of ['视觉设计','写作','图像处理','演示文稿'].entries()){
  const id=entries[i]
  for(const query of [id,term]){
   const refs=matchRefs(index,query,()=>true)
   assert.deepEqual(refs.map(row=>row.path),['skills/'+id+'/SKILL.md'])
   assert.deepEqual(matchRefs(index,query,other=>other!==id),[])
   assert.deepEqual(matchRefs({...index,skills:index.skills.filter(s=>!entries.includes(s.skillId))},query,()=>true),[])
  }
 }
})
test('The previous Design package remains readable, with no methods granted by an old pack choice',t=>{
 const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'design-legacy-'))
 t.after(()=>fs.rmSync(tmp,{recursive:true,force:true}))
 const version='0.1.0'
 const put=(file,data)=>fs.writeFileSync(path.join(tmp,file),JSON.stringify(data))
 fs.mkdirSync(path.join(tmp,'.codex-plugin'))
 const historical=JSON.parse(fs.readFileSync(path.join(dir,'pack.json'),'utf8'))
 for(const slot of historical.slots){slot.status='pending';delete slot.methods}
 put('pack.json',{...historical,version,skills:[]})
 put('.codex-plugin/plugin.json',{name:pluginId,version})
 put('skill-index.json',{schema:1,pluginId,version,skills:[]})
 const old=describeFeatures(tmp,pluginId,version)
 assert.equal(old.status,'pending')
 assert.deepEqual(old.active,[])
 assert.ok(old.pending.includes(stanford)&&old.pending.includes(diamond))
 assert.deepEqual(approvedItems({packages:[pluginId],items:[],approvedSkills:{[pluginId]:old.active}},pluginId),[])
 put('pack.json',{...JSON.parse(fs.readFileSync(path.join(dir,'pack.json'),'utf8')),skills:[]})
 assert.throws(()=>describeFeatures(tmp,pluginId,index.version),/PACK_INVALID/)
})
test('Design allocation respects explicit choices, prior approvals and exclusions',()=>{
 const project={packages:[pluginId],items:[],approvedSkills:{[pluginId]:['turing-writing']}}
 assert.deepEqual(approvedItems(project,pluginId),['turing-writing'])
 project.approvedSkills[pluginId]=[stanford,diamond]
 assert.deepEqual(approvedItems(project,pluginId),[stanford,diamond])
 project.items=['exclude:'+diamond]
 assert.deepEqual(approvedItems(project,pluginId),[stanford])
 assert.deepEqual(packSelection({packages:[],items:['skill:'+diamond]},pluginId).items,[diamond])
 assert.deepEqual(packSelection({packages:['design'],items:[]},pluginId).items,['turing-design'])
})
test('Design routes by decision, keeps explicit methods distinct and skips non-design tasks',()=>{
 for(const q of ['用斯坦福设计模式做一个 Demo','用 Stanford design thinking 设计产品','为新手做一个产品原型','设计一个可测试的 Demo','做一个小 Demo','用原型验证用户能否完成任务','用户访谈','产品设计']){
  assert.deepEqual(assigned(q),[stanford],q)
 }
 for(const q of ['双钻设计模式','Double Diamond','写一份项目计划','制定产品设计项目计划','帮我梳理交付流程','比较两个产品方案','给服务流程设计验收计划','用双钻做产品设计']){
  assert.deepEqual(assigned(q),[diamond],q)
 }
 assert.deepEqual(assigned('用双钻做项目计划，同时用斯坦福设计思维验证原型'),[diamond,stanford])
 for(const q of ['斯坦福和双钻','结合斯坦福设计思维与双钻模型','斯坦福设计思维 + 双钻','Stanford Design Thinking and Double Diamond']){
  assert.deepEqual(assigned(q),[stanford,diamond],q)
 }
 assert.deepEqual(assigned('用双钻配合斯坦福设计思维做原型'),[diamond,stanford])
 for(const q of ['修复 Demo 启动失败','仅改产品原型颜色','把界面上的双钻戒指换成单钻','整理斯坦福大学的申请材料','JavaScript 原型链','不要用双钻做项目计划','不要用斯坦福和双钻','只翻译项目计划','闲聊']){
  assert.deepEqual(assigned(q),[],q)
 }
 assert.deepEqual(assigned('用双钻设计一个产品原型',items.filter(i=>i.skillId===stanford)),[])
 assert.deepEqual(assigned('用户访谈',[]),[])
 assert.equal(plan('用双钻规划发布流程',items).tasks[0].readOnly,true)
})
