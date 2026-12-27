import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {runInNewContext} from 'node:vm'
const manager=file=>fs.readFileSync(new URL('../plugins/turing-manager/'+file,import.meta.url),'utf8')
const {scope,view,groups}=runInNewContext(manager('graph.js')+'\n'+manager('workbench.js')+
 '\n;({scope:managerLocalScope,view:managerGraphView,groups:managerResourceGroups})')

test('market includes only direct proven identities and their precise dependencies, with reverse lookup',()=>{
 const nodes=[
  {id:'p',kind:'project',label:'Parent'},{id:'q',kind:'project',label:'Other'},
  {id:'s',kind:'skill',label:'paint'},{id:'x',kind:'skill',label:'paint'},
  {id:'plugin',kind:'plugin',market:'restart-toolset'},
  {id:'private',kind:'agent',sourceProject:'p'}
 ]
 const edges=[['plugin','s','包含组件'],['p','s','项目引用'],['p','private','项目发现'],
  ['private','s','项目引用'],['q','s','读取入口'],['q','s','执行脚本'],['q','x','项目引用']]
  .map(([from,to,label])=>({from,to,label}))
 const filtered=scope({nodes,edges},true)
 assert.equal(filtered.nodes.length,5)
 assert(!filtered.nodes.some(n=>n.id==='x'))
 assert.equal(filtered.edges.length,6)
 const graph=view(filtered,{relation:'观测事件'})
 assert.deepEqual(Array.from(graph.lines,l=>l.label),['读取入口','执行脚本'])
 assert.deepEqual(Array.from(groups(graph,1,'paint'),g=>g.project.id),['q'])
 assert.deepEqual(Array.from(groups(view(filtered),1,'paint'),g=>g.project.id).sort(),['p','q'])
})
