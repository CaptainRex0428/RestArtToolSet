import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {localView} from '../plugins/turing-manager/local.mjs'

test('sidebar uses exact live IDs, retains shared resources and never reads hidden indexes or lineage',async t=>{
 const home=fs.mkdtempSync(path.join(os.tmpdir(),'graph-scope-'))
 const env={HOME:home,USERPROFILE:home,CODEX_HOME:path.join(home,'codex'),TURING_SYNC_HOME:path.join(home,'sync'),TURING_KEEPER_HOME:path.join(home,'keeper')}
 const old=Object.keys(env).map(k=>[k,process.env[k]])
 Object.assign(process.env,env)
 t.after(()=>{
  for(const [k,v] of old)if(v===undefined)delete process.env[k];else process.env[k]=v
  fs.rmSync(home,{recursive:true,force:true})
 })
 const roots=[path.join(home,'shared')]
 const rows=Array.from({length:55},(_,i)=>({projectId:'side'+i,label:'same',rootPaths:roots,historical:i>=8,archived:i===9,fallback:i===10}))
 const supplied={projects:rows.slice(0,8)}
 const sidebar={source:'codex',complete:true,projects:rows}
 const projects=[0,1,2,3,4,8,9].map(i=>({projectId:'p'+i,sidebarId:'side'+i,name:'alias'+i,roots,linked:true,
  grants:['sync','assets','distill'],packages:['turing-sync','turing-distill'],items:['skill:skill'+i]}))
 const verified=['turing-sync','turing-distill'].map(id=>({id,status:'ready',version:'0.10.1'}))
 const assets=['shared','exclusive','global'].map(id=>({id,name:id,kind:'tool',version:'1'}))
 const references=[{id:'shared',projectIds:['p0','p8']},{id:'exclusive',projectIds:['p8']}]
 const calls=[]
 const sync=async op=>{
  if(op==='private_status')return {revision:1,projects}
  if(op==='asset_status')return {revision:1,assets,references}
  calls.push(op)
 }
 const view=opts=>localView({sidebar,supplied,sidebarOnly:true,verified,sync,distill:async()=>calls.push('distill'),...opts})
 const ids=v=>v.nodes.filter(n=>n.kind==='project').map(n=>n.identifier)
 const full=await view({sidebarOnly:false,focus:'side8'})
 assert.equal(ids(full).length,55)
 assert.ok(full.focus)
 assert.ok(full.nodes.some(n=>n.label==='exclusive'))
 const current=await view({focus:'side8',index:full.focus,lineage:full.focus})
 assert.deepEqual(calls,[])
 assert.equal(current.focus,'')
 assert.equal(current.sidebarSource,'live')
 assert.deepEqual(ids(current),['p0','p1','p2','p3','p4','side5','side6','side7'])
 assert.ok(current.nodes.filter(n=>n.kind==='project').every(n=>n.label==='same'&&n.sharedRoots===1))
 assert.ok(!current.nodes.some(n=>['exclusive','skill8','skill9'].includes(n.label)))
 for(const label of ['shared','global','skill0'])assert.ok(current.nodes.some(n=>n.label===label),label)
 const keys=new Set(current.nodes.map(n=>n.id))
 assert.ok(current.edges.every(e=>keys.has(e.from)&&keys.has(e.to)))
 assert.equal(current.edges.filter(e=>e.label==='登记引用').length,1)
 const registry=await view({supplied:null})
 assert.equal(registry.sidebarSource,'registry')
 assert.deepEqual(ids(registry),ids(current))
 const empty=await view({supplied:{projects:[]}})
 assert.equal(empty.sidebarSource,'live')
 assert.deepEqual(ids(empty),[])
 for(const opt of [{supplied:{...supplied,skipped:1}},{supplied:null,sidebar:{...sidebar,complete:false}},{sidebar:{...sidebar,source:'paste'}},{sidebar:null}]){
  const unavailable=await view(opt)
  assert.equal(unavailable.sidebarSource,'unavailable')
  assert.deepEqual(ids(unavailable),[])
 }
 assert.deepEqual(ids(await view({sidebarOnly:false})),ids(full))
})
