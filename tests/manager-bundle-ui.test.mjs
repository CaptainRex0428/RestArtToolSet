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

test('Catalog labels Blender Skills as a reference and keeps the separate Blender tool action',async()=>{
 const {tools}=await import('../plugins/turing-manager/tool-recipes.mjs')
 const output={},calls=[]
 const panel=vm.runInNewContext(source('packages')+';packagePanel',{esc:identity,$:id=>{
  assert.equal(id,'wsCatalogResult')
  return output
 }})
 const ui=panel({context:()=>({project:{...project,packages:['turing-catalog'],grants:['catalog']},packs:[],revision:1}),
  value:()=>'',caption:identity,button:identity,post:async(_,request)=>{
   calls.push(request.op)
   return {items:[],builtins:tools.filter(t=>['blender-skills-v130','blender','zie619-n8n-workflows'].includes(t.id)),total:0,revision:1,next:null}
  }})
 await ui.actions.showCatalog()
 assert.deepEqual(calls,['status'])
 const html=output.innerHTML
 assert.match(html,/n8n Workflows · 工作流参考/)
 assert.match(html,/目录不安装 n8n/)
 assert.match(html,/Blender Skills · 技能资料/)
 assert.match(html,/按任务自动选读，无需另装技能/)
 assert.match(html,/Blender · 内置参考/)
 assert.equal(html.match(/data-ws="catalogCollect"/g).length,1)
 assert.doesNotMatch(html.split('<details>')[1],/收录工具|下载安装|启动安装/)
})
