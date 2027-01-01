import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import {createHash} from 'node:crypto'
import {mapping,verifyWorkflows} from '../build-workflow-index.mjs'
import {buildIndex} from '../plugins/turing-sync/skill-index.mjs'
import {buildCatalog} from '../plugins/turing-sync/hub-taxonomy.mjs'
import {keywordsFor} from '../scripts/extract-n8n-workflows.mjs'

const dirOf=name=>fileURLToPath(new URL('../plugins/'+name,import.meta.url))
const sha=value=>createHash('sha256').update(value).digest('hex')
test('every pack workflow is assigned, bilingual, fully linked and accepted by the Hub reader',()=>{
 const rows=[],ids=new Set()
 assert.equal(Object.keys(mapping).length,9)
 for(const name of Object.keys(mapping)){
  const dir=dirOf(name)
  const {workflows}=verifyWorkflows(dir,buildIndex(dir))
  assert.ok(workflows.length)
  for(const row of workflows){
   assert.ok(!ids.has(row.id))
   ids.add(row.id)
   assert.match(row.keywords.join(' '),/\p{Script=Han}/u)
   assert.match(row.keywords.join(' '),/[a-z]/i)
   assert.ok(row.body.steps.length>=3&&row.body.steps.every(s=>s.failure.length>=8))
   assert.equal(row.status,row.id==='wf-rss-review'?'verified':'checked')
   rows.push({id:sha(row.id),projectId:name,entry:{type:'knowledge',title:row.title,
    summary:row.body.trigger,body:'[hub:workflow]\n'+JSON.stringify(row.body)}})
  }
 }
 const catalog=buildCatalog(rows,sha(JSON.stringify(rows)))
 assert.equal(catalog.entries.length,rows.length)
 assert.ok(catalog.entries.every(row=>row.format==='工作流'&&row.topic==='工作流设计'))
})
test('reference graphs retain provenance without original workflow data or runtime claims',()=>{
 const dir=dirOf('turing-development')
 const {upstream}=verifyWorkflows(dir,buildIndex(dir))
 assert.match(fs.readFileSync(path.join(dir,'LICENSE-Zie619.txt'),'utf8'),/Copyright \(c\) 2025 Zie619/)
 const counts=key=>Object.fromEntries(Object.entries(Object.groupBy(upstream.items,row=>row[key])).map(([k,v])=>[k,v.length]))
 assert.deepEqual(counts('state'),{valid:4,broken:1363,empty:694})
 assert.deepEqual(counts('history'),{valid:1993,broken:8,empty:44,unknown:10,missing:6})
 assert.deepEqual(counts('basis'),{current:4,historical:1993,none:64})
 assert.equal(new Set(upstream.items.map(x=>x.path)).size,2061)
 for(const row of upstream.items){
  assert.ok(row.id.endsWith('-'+sha(row.path).slice(0,8)))
  assert.equal(row.basis,row.state==='valid'?'current':row.history==='valid'?'historical':'none')
  assert.deepEqual(row.keywords,keywordsFor(row.title,row.nodes))
  assert.match(row.keywords.join(' '),/\p{Script=Han}/u)
  assert.doesNotMatch(JSON.stringify(row),/https?:|@|\\|(?:"(?:parameters|credentials|connections|headers|authentication|code)"\s*:)|\{\{/i)
  assert.ok([...row.nodes,...row.flow].every(x=>/^[a-zA-Z][a-zA-Z0-9_-]{0,62}$/.test(x)))
  assert.equal(row.basis==='none',!row.flow.length)
 }
 const rss=upstream.items.find(row=>row.id==='n8n-1122-d863c9e8')
 assert.equal(rss.state,'empty')
 assert.equal(rss.basis,'historical')
 assert.deepEqual(rss.edges,[[2,3],[0,3],[3,0],[1,2]])
 const ai=upstream.items.find(row=>row.id==='n8n-9004-a248da53')
 assert.equal(ai.basis,'current')
 assert.ok(ai.flow.includes('openAi')&&!ai.edges.flat().includes(ai.flow.indexOf('openAi')))
})
test('offline build rejects missing, unregistered and stale bodies or revoked skill assignments',t=>{
 const source=dirOf('turing-design'),projection=buildIndex(source)
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'workflow-check-'))
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
 const check=()=>verifyWorkflows(dir,projection)
 const copy=name=>fs.cpSync(path.join(source,name),path.join(dir,name),{recursive:true})
 copy('pack.json')
 assert.throws(check)
 copy('workflows')
 assert.ok(check())
 assert.throws(()=>verifyWorkflows(dir,{...projection,skills:[]}))
 const body=path.join(dir,'workflows',mapping['turing-design'][0].id+'.json')
 fs.appendFileSync(body,' ')
 assert.throws(check)
 copy('workflows')
 fs.writeFileSync(path.join(dir,'workflows','extra.json'),'{}')
 assert.throws(check)
})
