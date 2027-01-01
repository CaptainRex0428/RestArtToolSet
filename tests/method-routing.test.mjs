import {readFileSync} from 'node:fs'
import test from 'node:test'
import assert from 'node:assert/strict'
import {applyTools,enrich,plan,route} from '../plugins/turing-mcp/routing.mjs'

const method=(skillId,description,agents=[])=>({
 pluginId:'turing-design',pluginVersion:'1.2.3',skillId,description,agents,fingerprint:'a'.repeat(64)
})
const hierarchy=method('ds-visual-hierarchy','用视觉层级区分标题与正文。')
const spacing=method('ds-spacing-system','核验间距系统和组件留白。')
const catalog=[
 ...Array.from({length:98},(_,i)=>method('ds-example-'+i,'视觉设计练习 '+i+'，不处理视觉层级和间距。')),
 hierarchy,spacing
]
const selected=(q,items=catalog)=>plan(q,items).tasks.map(t=>t.skillId)
const both=[hierarchy.skillId,spacing.skillId]

test('One hundred peer skills are ranked by scope, not catalog order or shared vocabulary',()=>{
 for(const items of [catalog,catalog.toReversed()]){
  assert.deepEqual(selected('检查海报的视觉层级与间距',items),both)
  assert.deepEqual(selected('视觉层级配合间距系统',items),both)
  assert.deepEqual(selected('视觉层级+间距+视觉层级',items),both)
  assert.deepEqual(selected('实现视觉层级并优化间距',items),both)
  assert.deepEqual(selected('检查视觉层级及间距',items),both)
  assert.deepEqual(selected('间距',items),[spacing.skillId])
  assert.deepEqual(selected('视觉层级',items),[hierarchy.skillId])
 }
 assert.deepEqual(selected('间距',[method('all','调整间距'),method('specific','适用于「间距」')]),['specific'])
 const combined=plan('先优化视觉层级再调整间距',catalog)
 assert.equal(combined.combination.order,'sequential')
 assert.deepEqual(combined.tasks.map(t=>t.evidence),[['视觉层级'],['间距']])
 assert.equal(plan('视觉层级+间距',catalog).combination.order,'independent')
})

test('Explicit IDs, negatives and the authorized candidate set constrain combinations',()=>{
 assert.deepEqual(selected('使用 ds-visual-hierarchy + ds-spacing-system'),both)
 assert.deepEqual(selected('ds-example-11 + ds-example-1'),['ds-example-11','ds-example-1'])
 assert.deepEqual(selected('ds-example-110'),[])
 assert.deepEqual(selected('不用视觉层级和间距'),[])
 assert.deepEqual(selected('排除 ds-spacing-system、ds-visual-hierarchy'),[])
 assert.deepEqual(selected('使用视觉层级，不要用间距'),[hierarchy.skillId])
 assert.deepEqual(selected('不要委派，检查视觉层级和间距'),[])
 assert.deepEqual(selected('视觉层级与间距',[hierarchy]),[hierarchy.skillId])
 assert.deepEqual(selected('ds-spacing-system',[hierarchy]),[])
 const access={call:()=>({items:[hierarchy,{...spacing,pluginId:'disabled'}],sources:[]}),enabled:p=>p==='turing-design'}
 const result=route(access,{query:'视觉层级与间距'}, {})
 assert.deepEqual(result.tasks.map(t=>t.skillId),[hierarchy.skillId])
 assert.equal(result.combination,undefined)
 assert.ok(!JSON.stringify(result).includes('ds-spacing-system'))
})

test('Conflicting methods and alternatives remain bounded review metadata without tasks',()=>{
 const tie=plan('视觉设计练习',catalog)
 assert.equal(tie.status,'ambiguous')
 assert.deepEqual(tie.tasks,[])
 assert.equal(tie.candidates.length,4)
 assert.ok(tie.candidates.every(c=>c.skillId&&!c.hostRole&&!c.description))
 for(const q of ['视觉层级或间距','ds-visual-hierarchy or ds-spacing-system','视觉层级和间距二选一']){
  assert.equal(plan(q,catalog).status,'ambiguous',q)
 }
 assert.equal(plan('模型法线材质色偏',[method('three-d-model-review',''),method('three-d-material-review','')]).status,'ambiguous')
 assert.equal(plan(catalog.slice(0,7).map(t=>t.skillId).join('+'),catalog).status,'ambiguous')
})

test('Keep agent identity, sensitivity and explicit vetoes when combining methods',()=>{
 const agent={agentId:'visual-expert',description:'视觉层级检查',version:2,sha256:'b'.repeat(64)}
 const items=[{...hierarchy,agents:[agent]},spacing]
 const named=method('design-double-diamond','用于产品规划',[agent])
 assert.equal(plan('visual-expert',[named]).tasks[0].agent.agentId,agent.agentId)
 const result=plan('生成 visual-expert + ds-spacing-system，发布',items)
 assert.deepEqual(result.tasks.map(t=>t.skillId),both)
 assert.equal(result.tasks[0].agent.agentId,agent.agentId)
 assert.match(result.tasks[0].hostRole,/^turing-visual-expert-/)
 assert.ok(result.tasks.every(t=>t.readOnly))
 const query='不要用 gap-check'
 const veto=plan(query,items)
 const solution={solutionId:'gap-check',title:'gap',object:'gap',features:[],goal:'gap',pluginId:spacing.pluginId,skillId:spacing.skillId}
 const enriched=enrich(veto,{query},{solutions:{items:[solution]}},items)
 enriched.tools=[{association:'skill',pluginId:spacing.pluginId,skillId:spacing.skillId,id:'gap-check',name:'gap',evidence:['gap-check']}]
 applyTools(enriched,items,query)
 assert.deepEqual(enriched.tasks,[])
})

test('Chinese creation and review goals distinguish English methods despite sibling cross-references',()=>{
 const build=method('design-method-visual-hierarchy','Establish visual hierarchy with contrast and spacing. For review use critique-visual-hierarchy.')
 const audit=method('design-method-critique-visual-hierarchy','Critique an existing layout. For new layouts use visual-hierarchy.')
 const gaps=method('design-method-spacing-system','Create a spacing scale for margins and padding. See layout-grid.')
 const grid=method('layout-grid','Build a layout grid. See spacing-system and visual-hierarchy.')
 const cross=method('design-method-brand','Define brand attributes. See visual hierarchy and spacing.')
 const items=[...catalog.slice(0,95),audit,grid,cross,gaps,build]
 const combined=plan('新设计海报，先建立视觉层级再统一间距',items)
 assert.deepEqual(combined.tasks.map(t=>t.skillId),[build.skillId,gaps.skillId])
 assert.equal(combined.combination.order,'sequential')
 assert.deepEqual(combined.tasks.map(t=>t.evidence),[['视觉层级'],['间距']])
 assert.ok(combined.tasks.every(t=>!t.readOnly))
 for(const query of ['审阅已有稿的视觉层级','检查视觉层级','检查间距和视觉层级，不要用间距','Review visual hierarchy']){
  assert.deepEqual(selected(query,items),[audit.skillId])
  assert.equal(plan(query,items).tasks[0].readOnly,true)
 }
 assert.deepEqual(selected('建立视觉层级',[audit,grid,gaps]),[])
 assert.deepEqual(selected('Create visual hierarchy',[audit,grid,cross,gaps]),[])
 assert.deepEqual(selected('审阅视觉层级',[build,grid,gaps]),[])
 assert.deepEqual(selected('Create visual hierarchy and spacing',items),[build.skillId,gaps.skillId])
 assert.equal(plan('视觉层级',items).status,'ambiguous')
 assert.equal(plan('建立间距和视觉层级，不要用间距',items).status,'ambiguous')
 assert.equal(plan('不要创建新稿，视觉层级',items).status,'ambiguous')
 assert.deepEqual(selected('新建海报，先建立视觉层级再统一间距',items.slice(0,-1)),[gaps.skillId])
})

test('Negations veto matching skills, topics and agents across the entire request before ranking',()=>{
 for(const q of ['不要使用 ds-spacing-system，检查间距','检查 spacing，但不要用留白','不要只考虑间距，检查间距','不要用间距，采用 ds-spacing-system']){
  assert.deepEqual(selected(q),[],q)
 }
 for(const q of ['检查视觉层级和间距，但不要使用 ds-spacing-system','检查间距和视觉层级，不要用间距','检查视觉层级与间距，排除留白','不用 spacing，检查视觉层次与间距']){
  assert.deepEqual(selected(q),[hierarchy.skillId],q)
 }
 const agent={agentId:'gap-expert',description:'间距系统',version:1,sha256:'b'.repeat(64)}
 const withAgent={...spacing,agents:[agent]}
 assert.deepEqual(selected('用 gap-expert，排除 ds-spacing-system',[withAgent]),[])
 assert.deepEqual(selected('使用 gap-expert，排除间距',[withAgent]),[])
 const opaque=method('gap-fixer','统一留白',[agent])
 assert.deepEqual(selected('用 gap-fixer，排除间距',[opaque]),[])
 assert.deepEqual(selected('用 gap-expert，排除留白',[{...hierarchy,agents:[agent]}]),[])
 const noAgent=plan('检查间距，不用 gap-expert',[withAgent])
 assert.equal(noAgent.tasks[0].hostRole,'explorer')
 assert.ok(!JSON.stringify(noAgent).includes('gap-expert'))
 const other=method('alt-spacing','布局间距')
 const tie=plan('检查间距，不用 ds-spacing-system',[spacing,other,{...other,skillId:'alt-spacing-v2'}])
 assert.equal(tie.status,'ambiguous')
 assert.deepEqual(tie.candidates.map(c=>c.skillId),['alt-spacing','alt-spacing-v2'])
 assert.deepEqual(selected('不用双钻，制定项目计划',[method('design-double-diamond','双钻')]),[])
})

test('Read-only instructions constrain all clauses and compound IDs stay intact',()=>{
 for(const q of ['不要修改文件，先建立间距','请只读分析，建立间距','Create spacing without changes']){
  const result=plan(q,catalog)
  assert.deepEqual(result.tasks.map(t=>t.skillId),[spacing.skillId],q)
  assert.ok(result.tasks.every(t=>t.readOnly&&t.hostRole==='explorer'),q)
 }
 const items=['ds-grid-and-layout','ds-grid','layout','design-double-diamond','design-stanford-thinking'].map(id=>method(id,''))
 assert.deepEqual(selected('ds-grid-and-layout',items),['ds-grid-and-layout'])
 assert.deepEqual(selected('design-double-diamond-x',items),[])
 assert.deepEqual(selected('design-stanford-thinking-other',items),[])
})

test('Compound TA labels stay intact and general development remains guidance only',()=>{
 const ta=['turingta-payload','turingta-vfx','turingta-recovery','turingta-shadow'].map(id=>({...method(id,''),pluginId:'turing-three-d'}))
 const result=plan('修改角色着色与数据传递、Niagara 与角色特效和技能备份与恢复，检查自投排除',ta)
 assert.deepEqual(result.tasks.map(t=>t.skillId),ta.map(t=>t.skillId))
 assert.ok(result.tasks.every(t=>t.readOnly&&t.hostRole==='explorer'))
 const pluginId='turing-development',skillId=pluginId,query='ponytail'
 const guide={...method(skillId,'Ponytail'),pluginId}
 const solution={solutionId:query,title:query,object:query,features:[],goal:query,pluginId,skillId}
 const only=enrich(plan(query,[guide]),{query},{solutions:{items:[solution]}},[guide])
 only.tools=[{association:'skill',pluginId,skillId,id:query,name:query,evidence:[query]}]
 applyTools(only,[guide],query)
 assert.deepEqual(only.tasks,[])
})

test('Operations distinguishes recurring business problems from design, sales and channel execution',()=>{
 const id='turing-operations'
 const items=[id,'turing-design'].flatMap(pluginId=>{
  const index=JSON.parse(readFileSync(new URL('../plugins/'+pluginId+'/skill-index.json',import.meta.url)))
  return index.skills.map(s=>({...s,pluginId,pluginVersion:index.version,agents:[]}))
 })
 for(const q of ['运营研究方法和工作流','我们针对于运营 有没有什么研究方法和工作流，帮我整理一下','资料打开率高，有效咨询少','计算7天留存率/同期群','本周交付排队，还能接几单','安装多复用少','帮我做竞品分析','现有客户复购率低','计算每单成本和产能','评估用户旅程','设计一次运营实验','用户访谈','产品试验','渠道分析','分析转化漏斗','经营复盘']){
  assert.deepEqual(selected(q,items),[id],q)
  assert.equal(plan(q,items).tasks[0].readOnly,true)
 }
 assert.deepEqual(selected('用双钻做产品计划',items),['design-double-diamond'])
 assert.deepEqual(selected('用斯坦福设计思维设计用户访谈',items),['design-stanford-thinking'])
 for(const q of ['帮我写公众号文案','请给客户发销售跟进话术','排项目里程碑','关闭运营技能','禁用运营，分析留存率','整理账号运营工作流','文件治理','平台运营分析','不用 turing-operations，分析留存率'])
  assert.ok(!selected(q,items).includes(id),q)
})
