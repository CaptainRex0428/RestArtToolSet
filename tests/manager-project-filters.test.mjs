import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'

const source=fs.readFileSync(new URL('../plugins/turing-manager/workspace.js',import.meta.url),'utf8')
const script=source.slice(source.indexOf(" let filter='active'"),source.indexOf(' const selected='))
const row=projectId=>({projectId,label:'视觉',path:'/shared',rootPaths:['/shared','/project/Design']})

test('one project list keeps distinct IDs, excludes linked and archived candidates and searches every root',()=>{
 const current={projects:[{projectId:'ID',name:'工程',sidebarId:'mapped',roots:['/shared'],sidebarStatus:'active'}]}
 const sidebar={projects:[row('mapped'),row('ID'),row('other'),{...row('old'),archived:true}]}
 const items=[{dataset:{id:'ID'}},{dataset:{side:'ID'}},{dataset:{side:'other'}}]
 const nodes={wsManaged:{querySelectorAll:()=>items},wsDetails:{},wsEmpty:{},wsTotal:{},wsCandidateHelp:{},workspaceExtras:{}}
 for(const el of items)el.setAttribute=()=>{}
 const api=vm.runInNewContext(script+';({list:unlinkedProjects,show(f,q,id){filter=f;query=q;candidate=id;filterManaged();return candidate}})',{
  current,sidebar,chosen:'',candidate:'',linking:false,$:id=>nodes[id],caption:s=>s,alert(){},alertProject(){}
 })
 assert.deepEqual([...api.list()].map(p=>p.projectId),['ID','other'])
 const flags=()=>items.map(el=>el.hidden)
 assert.equal(api.show('active','','ID'),'')
 assert.deepEqual(flags(),[false,true,true])
 assert.equal(nodes.workspaceExtras.hidden,true)
 assert.equal(api.show('candidate','design','ID'),'ID')
 assert.deepEqual(flags(),[true,false,false])
 assert.equal(api.show('candidate','other','ID'),'')
 assert.deepEqual(flags(),[true,true,false])
 api.show('all','/shared','')
 assert.deepEqual(flags(),[false,false,false])
 assert.equal(nodes.wsTotal.textContent,'显示 3 / 3 个项目')
 api.show('candidate','视觉','')
 assert.deepEqual(flags(),[true,false,false])
 api.show('candidate','none','other')
 assert.equal(nodes.wsEmpty.hidden,false)
})
