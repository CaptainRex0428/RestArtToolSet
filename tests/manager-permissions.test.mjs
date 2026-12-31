import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import vm from 'node:vm'

const source=readFileSync(new URL('../plugins/turing-manager/workspace.js',import.meta.url),'utf8')
function fixture(){
 const p={projectId:'p',linked:true,packages:['turing-catalog','turing-distill'],items:[],grants:[]}
 const buttons={},messages={}
 const scope={p,chosen:'p',packs:[],current:{switches:{knowledge:true},revision:7},reading:false,
  selected:()=>p,button:()=>{},values:()=>scope.draft,readAssignment:()=>scope.assignment,
  show:(key,msg)=>{messages[key]=msg},$:()=>({querySelector:key=>buttons[key]??={dataset:{},classList:{toggle(){}}}}),
  draft:[],assignment:{packages:[...p.packages].reverse(),items:[]}}
 const part=(start,end)=>source.slice(source.indexOf(start),source.indexOf(end,source.indexOf(start)))
 const api=vm.runInNewContext([
  part(' const packOn=',' function itemStatus('),
  part(' function structureOptions(',' function structurePanel('),
  part(' const sameList=',' function resetStructure('),
  part(' function projectMatches(',' async function applyProject('),
  '({structureOptions,updateSaves,projectMatches})'
 ].join('\n'),scope)
 return {p,scope,messages,...api,disabled:key=>buttons['[data-ws="'+key+'"]'].disabled}
}

test('same assignment cannot reset grants, clearing the last permission is a change',()=>{
 const {p,scope,messages,disabled,updateSaves}=fixture()
 updateSaves()
 assert.ok(disabled('assign')&&disabled('authorize'))
 assert.match(messages.wsGrantDraft,/已授权 0 项/)
 p.grants=['catalog']
 updateSaves()
 assert.ok(disabled('assign')&&!disabled('authorize'))
 assert.match(messages.wsGrantDraft,/撤销全部授权/)
 scope.assignment.items=['exclude:catalog_apply']
 updateSaves()
 assert.ok(!disabled('assign')&&disabled('authorize'))
 assert.match(messages.wsAssignDraft,/清空本机授权/)
})

test('bulk selection explains every missing prerequisite at the save button',()=>{
 const {p,scope,messages,disabled,updateSaves}=fixture()
 scope.draft=['distill','catalog','packs','install','assets','mcp','keeper','sync','knowledge','recovery','contribution']
 scope.current.switches.knowledge=false
 updateSaves()
 assert.ok(disabled('authorize'))
 for(const label of ['已授权 0 项','已勾选 11 项','Keeper','Sync','Turing MCP','已发布的技能','私有设置'])assert.ok(messages.wsGrantDraft.includes(label))
 p.packages.push('turing-keeper','turing-sync','turing-mcp','turing-design')
 scope.assignment=p
 scope.packs=[{id:'turing-design',status:'ready',feature:true,skills:['layout'],features:{active:['layout']}}]
 scope.current.switches.knowledge=true
 updateSaves()
 assert.ok(!disabled('authorize'))
 p.grants=scope.draft
 updateSaves()
 assert.match(messages.wsGrantDraft,/新技能待授权/)
 assert.ok(!disabled('authorize'))
 p.approvedSkills={'turing-design':['layout']}
 updateSaves()
 assert.ok(disabled('authorize'))
})

test('Export permissions require the package or an available individual operation',()=>{
 const {p,scope,messages,disabled,updateSaves}=fixture()
 scope.draft=['export']
 updateSaves()
 assert.ok(disabled('authorize'))
 assert.match(messages.wsGrantDraft,/Export/)
 scope.assignment=p
 p.items=['mcp:export_list']
 updateSaves()
 assert.ok(!disabled('authorize'))
 p.items.push('exclude:export_list')
 updateSaves()
 assert.ok(disabled('authorize'))
 p.packages.push('turing-export')
 updateSaves()
 assert.ok(!disabled('authorize'))
})

test('structure requires an allowed apply operation and its own grant, separately from installation status',()=>{
 const {p,scope,structureOptions}=fixture()
 scope.packs=[{id:'turing-catalog',status:'ready'}]
 p.packages=['turing-distill']
 p.items=['exclude:distill_apply','mcp:catalog_apply']
 p.grants=['distill']
 const [distill,catalog]=structureOptions(p)
 assert.match(distill.issue,/排除/)
 assert.match(distill.installed,/未核验/)
 assert.ok(catalog.needsGrant)
 p.grants.push('catalog')
 assert.equal(structureOptions(p)[1].issue,'')
 p.items.pop()
 assert.match(structureOptions(p)[1].issue,/分配/)
})

test('success requires the same project, saved revision, grants, and effective structure on readback',()=>{
 const {p,scope,projectMatches}=fixture()
 const body={action:'authorize',projectId:'p',grants:['catalog']}
 p.grants=['catalog']
 const preview={next:{projects:[structuredClone(p)]}}
 const matches=()=>projectMatches(body,preview,{revision:7})
 assert.ok(matches())
 p.grants=[]
 assert.ok(!matches())
 p.grants=['catalog']
 p.projectId='other'
 assert.ok(!matches())
 p.projectId='p'
 scope.current.revision++
 assert.ok(!matches())
 scope.current.revision--
 Object.assign(body,{action:'structure',portable:false,allowReorganize:true})
 preview.structure={effective:true}
 p.structure={portable:false,allowReorganize:true,effective:false}
 assert.ok(!matches())
 p.structure.effective=true
 assert.ok(matches())
})
