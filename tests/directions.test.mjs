import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {bundleDirections,featureIds} from '../plugins/turing-distill/project-policy.mjs'
import {classifyDirection,directions,directionSchema,validateDirection} from '../plugins/turing-distill/directions.mjs'

import {directions as catalogDirections} from '../plugins/turing-catalog/directions.mjs'

const proposal={
  'id': 'geodesy',
  'name': '大地测量',
  'scope': '以地面控制点和卫星观测值建立坐标基准，计算水准闭合差并完成高程平差。',
  'exclusions': [
    '三维建模和网格导出',
    '论文检索和研究综述'
  ],
  'deliverables': [
    '坐标基准成果表',
    '水准闭合差报告'
  ],
  'acceptance': [
    '坐标基准经独立控制点复测通过',
    '水准闭合差小于四毫米'
  ],
  'keywords': [
    '坐标基准',
    '水准闭合差',
    '高程平差'
  ],
  'nearest': [
    {
      'id': 'three-d',
      'overlap': '三维建模也用空间坐标',
      'difference': '坐标基准要通过控制点复测'
    },
    {
      'id': 'research',
      'overlap': '研究综述也要核对数据来源',
      'difference': '水准闭合差必须经现场观测核算'
    }
  ],
  'evidence': [
    {
      'path': 'a.md',
      'line': 1,
      'claim': '控制点复测用于验证坐标基准'
    },
    {
      'path': 'b.md',
      'line': 1,
      'claim': '现场观测值用于计算水准闭合差'
    }
  ]
}
const classify=(name,description='',custom=[])=>classifyDirection(custom,{name,description,kind:'tool'})
const known=directions()
const check=(input,id)=>{
  const result=classify(input)
  assert.deepEqual([result.verdict,...result.matches.map(m=>m.id)],['existing',id],input)
}

test('direction IDs come from the same project policy and market state as each package',()=>{
  assert.deepEqual(known.map(item=>item.id),featureIds)
  const states=rows=>rows.map(({id,status,marketActive})=>({id,status,marketActive}))
  assert.deepEqual(states(catalogDirections()),states(known))
  for(const [pack,ids] of Object.entries(bundleDirections)){
    const data=JSON.parse(readFileSync(new URL('../plugins/'+pack+'/pack.json',import.meta.url)))
    for(const id of ids){
      const row=known.find(r=>r.id===id)
      assert.equal(row.marketActive,data.skills.includes(data.slots.find(s=>s.id===id).skillId))
      assert.equal(row.status,data.slots?.find(s=>s.id===id)?.status??'active')
    }
  }
  const copy=directions()
  copy[0].keywords.length=0
  assert.deepEqual(directions(),known)
})

for(const row of known)test(row.id+': both outputs land here, each exclusion resolves to its own neighbour',()=>{
  assert.ok(row.scope&&row.deliverables.length>=2&&row.acceptance.length>=2&&row.exclusions.length>=2)
  assert.equal(row.redirects.length,new Set(row.redirects).size)
  check(row.name,row.id)
  for(const item of row.deliverables)check(item,row.id)
  for(const [index,label] of row.exclusions.entries()){
    assert.notEqual(row.id,row.redirects[index])
    check(label,row.redirects[index])
  }
})

test('examples resolve by outcome, not tool name, path, package or evidence alone',()=>{
  for(const [name,id] of [
    ['UI design','design'],['copywriting','writing'],['image editing','image'],['data visualization','presentation'],
    ['Blender model export','three-d'],['garment simulation','garment'],['Unreal Engine','unreal'],['level design','level-design'],['玩法设计','gameplay'],
    ['unit test','development'],['front-end development','web'],['MCP server','ai-engineering'],['workflow automation','automation'],
    ['Blender video editing','video'],['audio mixing','audio'],['social media','media'],['lesson plan','education'],
    ['question bank','exam'],['literature review','research'],['project management','project'],['access control','governance'],
    ['business operations','operations'],['lead qualification','sales'],['job application','career'],
    ['Blender 视频剪辑','video'],['Blender 三维建模','three-d'],['Blender 服装打版','garment'],
    ['视觉规范','design'],['图像加工','image'],['前端实现','web'],['界面原型，不做前端实现','design']
  ])check(name,id)
  assert.equal(classify('Blender').verdict,'overlap')
  assert.equal(classify('Unreal').verdict,'overlap')
  assert.equal(classify('digital webbing').verdict,'unresolved')
  assert.equal(classify('还没定用途').verdict,'unresolved')
  assert.equal(classify('视觉规范与前端实现').verdict,'cross')
  assert.equal(classifyDirection([],{kind:'evidence',name:'销售话术'}).verdict,'excluded')
  assert.equal(classifyDirection([],{id:'turing-sales'}).verdict,'overlap')
  assert.equal(classifyDirection([],{kind:'script',id:'gallery',features:['前端页面']}).matches[0].id,'web')
})

test('a new project direction can be reused without activating a market entry or leaking sources',()=>{
  assert.equal(validateDirection([],proposal).verdict,'independent')
  assert.equal(validateDirection([],proposal).accepted,true)
  assert.equal(validateDirection([proposal],proposal).verdict,'existing')
  assert.equal(validateDirection([proposal],{...proposal,id:'variant',name:'地表复测'}).verdict,'overlap')
  const projected=directions([proposal,proposal,null,{id:'design'},{...proposal,id:'sales'},{...proposal,id:'bad',name:'unsafe',scope:'see /private/file.txt'}])
  assert.equal(projected.length,known.length+1)
  const project=projected.at(-1)
  assert.equal(project.status,'project')
  assert.equal(project.marketActive,false)
  assert.equal(Object.hasOwn(project,'nearest'),false)
  assert.equal(Object.hasOwn(project,'evidence'),false)
  assert.ok(!JSON.stringify(projected).includes(proposal.evidence[0].path))
  for(const custom of [[proposal],[project],projected]){
    const report=classify('大地测量','坐标基准和水准闭合差',custom)
    assert.equal(report.verdict,'existing')
    assert.equal(report.matches[0].id,proposal.id)
    assert.equal(JSON.stringify(report).includes('坐标基准'),false)
  }
  assert.equal(classify('大地测量').verdict,'unresolved')
  assert.deepEqual(directions(),known)
})

test('an alias, tool variant, combined workflow or unrelated list of neighbours cannot be promoted',()=>{
  const reject=(changes,expected)=>{
    const result=validateDirection([],{...proposal,...changes})
    assert.equal(result.accepted,false)
    assert.equal(result.verdict,expected)
    assert.ok(result.reasons.length)
  }
  reject({id:'design'},'existing')
  reject({name:'图像加工'},'existing')
  reject({name:'Blender 加强版'},'overlap')
  reject({name:'文本创作与视频剪辑'},'cross')
  reject({name:'图像处理增强'},'overlap')
  reject({scope:known[0].scope},'overlap')
  reject({exclusions:['试题组卷及解析','销售跟进与复盘'],nearest:[
    {id:'exam',overlap:'试题组卷也需数据',difference:'坐标基准要通过控制点复测'},
    {id:'sales',overlap:'销售跟进也用数据',difference:'水准闭合差必须经现场观测核算'}]},'unresolved')
  reject({nearest:[proposal.nearest[0],{...proposal.nearest[1],id:'career'}]},'unresolved')
  reject({nearest:[proposal.nearest[0],{...proposal.nearest[1],overlap:'我们处理同一种数据'}]},'unresolved')
  reject({nearest:[proposal.nearest[0],{...proposal.nearest[1],difference:'还有很多不一样的地方'}]},'unresolved')
  reject({acceptance:['坐标基准比较好用','水准闭合差也很方便']},'unresolved')
  reject({keywords:['测量学','某个新术语']},'unresolved')
  reject({acceptance:['坐标基准经独立控制点复测通过','这个成果会在将来完成']},'unresolved')
})

test('reject missing, forged, duplicate or unsafe evidence and malformed fields without echoing user data',()=>{
  assert.equal(directionSchema.additionalProperties,false)
  assert.deepEqual(directionSchema.required.toSorted(),Object.keys(proposal).toSorted())
  for(const key of ['nearest','evidence'])assert.equal(directionSchema.properties[key].items.additionalProperties,false)
  const [a,b]=proposal.evidence
  for(const changes of [
    {private:true},{nearest:[]},{name:'待定'},{id:'bad-id-'},{name:'    '},{id:'test--case'},
    {name:'\u202econfusing'},{scope:'file:///secret/credentials.md'},{name:'X'.repeat(80)},
    {name:'<script>'},{name:'1234'},{keywords:[null,'关键词']},{keywords:new Array(3)},
    {deliverables:['交付物一','交付物一']},{acceptance:['等待测试通过','等待测试通过！']},
    {evidence:[a]},{evidence:[a,{...b,line:0}]},{evidence:[a,{...b,path:'A.md'}]},
    {evidence:[a,{...b,path:'../b.md'}]},{evidence:[a,{...b,path:'C:/private.txt'}]},
    {evidence:[a,{...b,claim:a.claim}]},{evidence:[a,{...b,claim:'这份证据与主题无关'}]},
    {evidence:[a,{...b,other:42}]},{nearest:[proposal.nearest[0],{...proposal.nearest[1],id:'three-d'}]}
  ]){
    const report=validateDirection([],{...proposal,...changes})
    assert.equal(report.accepted,false,JSON.stringify(changes))
    assert.equal(JSON.stringify(report).includes('private.txt'),false)
  }
})
