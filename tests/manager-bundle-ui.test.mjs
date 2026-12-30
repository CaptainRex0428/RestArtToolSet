import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'

const source=name=>fs.readFileSync(new URL('../plugins/turing-manager/'+name+'.js',import.meta.url),'utf8')
const identity=x=>x
const project={projectId:'example',roots:['C:/a','C:/b','C:/c'],linked:true,name:'sample',items:[],packages:['turing-legacy'],grants:['install']}
test('bundle preview uses the saved scope, renders nine packs and never confirms a blocked plan',async()=>{
 const requests=[],reviews=[]
 const panel=vm.runInNewContext(source('packages')+';packagePanel',{esc:identity,pluginLabel:identity,$:()=>({replaceChildren(){}})})
 const packs=Array.from({length:9},(_,i)=>({id:'id'+i,feature:true,features:{status:'active'},name:'Pack'+i,status:'ready'}))
 const row=k=>({pluginId:k.id,status:'ready',assigned:['one'],selected:['one'],excluded:['other'],approved:[],blockers:[],warnings:[]})
 const tools=[{id:'shared',name:'Shared',pluginIds:['id1','id2'],action:'reuse',detail:'local'}]
 const ui=panel({context:()=>({project,packs,revision:8}),assignedSkills:()=>[{name:'only',id:'one'}],
  post:async(_,data)=>{requests.push(data);return {mode:'standard',packages:packs.map(row),tools,blockers:['stop'],warnings:[],canApply:false}},
  value:id=>id==='wsInstallRoot'?'2':'standard',caption:identity,button:identity,select:identity,review:x=>reviews.push(x)})
 const html=ui.render(project,packs)
 assert.doesNotMatch(html,/wsInstallPack|请选择功能包/)
 assert.match(html,/turing-legacy.*版本未核验/)
 assert.equal(requests.length,0)
 await ui.actions.planInstall()
 assert.deepEqual(JSON.parse(JSON.stringify(requests)),[{op:'preview',kind:'bundle',index:2,input:{mode:'standard'},projectId:'example',revision:8}])
 assert.equal(reviews[0].allowed,false)
 assert.equal(reviews[0].content.match(/已分配/g).length,9)
 assert.equal(reviews[0].content.match(/Shared/g).length,1)
 await ui.actions.detachTools({dataset:{record:'1'}})
 assert.equal(requests[1].input.pluginId,'id1')
 assert.equal(requests[1].input.action,'detach')
})
test('unsafe only lists exact linked roots, including archived associations',()=>{
 const s=source('workspace')
 const projects=[project,{...project,projectId:'archived',localArchived:true,roots:['c:/B/']},
  {...project,projectId:'unlinked',linked:false},{...project,projectId:'nested',roots:['C:/b/child']}]
 const warning=vm.runInNewContext(s.slice(s.indexOf(' function sharedRoots'),s.indexOf(' function structurePanel'))+';structureWarning',
  {current:{projects},esc:identity,caption:identity,block:(_,html)=>html})
 assert.match(warning(project),/C:\/b.*example.*archived/)
 assert.doesNotMatch(warning(project),/nested|unlinked|wsReorganize/)
 projects.splice(1,1)
 assert.match(warning(project),/toolset.json/)
})
