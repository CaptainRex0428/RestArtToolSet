import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {runInNewContext,Script} from 'node:vm'
import {webcrypto} from 'node:crypto'
import {canonicalKnowledge,contentId} from '../plugins/turing-sync/knowledge-contract.mjs'

const read=name=>readFileSync(new URL('../plugins/turing-sync/template/'+name,import.meta.url),'utf8').replaceAll('\r\n','\n')
const html=read('index.html')
const script=html.split('<script>')[1].split('</script>')[0]
const validator=/\/\/ BEGIN HUB VALIDATOR[\s\S]+?\/\/ END HUB VALIDATOR/
const {library,matches,related,validateHubIndex}=runInNewContext(script.split('// END HUB MODEL')[0]+
 '\n;({library,matches,related,validateHubIndex})',{crypto:webcrypto,TextEncoder})
const row=(projectId,entry)=>({id:contentId(projectId,entry),projectId,entry})
const knowledge=(project,id,extra={})=>row(project,canonicalKnowledge({
 knowledgeId:id,version:1,title:'画面检查',summary:'核对贴图',body:'检查颜色空间',section:'知识库',scenario:'设计与创作',
 assetType:'知识与规范',visibility:'public',level:'reviewed',validation:'verified',...extra
},'2026-01-03T09:00:00.000Z'))
const encode=items=>JSON.stringify({schema:1,items:[...items].sort((a,b)=>a.id.localeCompare(b.id))})

test('Hub template embeds the complete validator and model without external renderers',()=>{
 assert.ok(html.includes('__HUB_OWNER__')&&html.includes('__HUB_REPO__'))
 assert.equal(script.match(validator)[0],read('validate.mjs').match(validator)[0])
 assert.ok(Buffer.byteLength(html)<=4*1024*1024)
 assert.doesNotThrow(()=>new Script(script))
 assert.doesNotMatch(html,/innerHTML|outerHTML|insertAdjacentHTML|document\.write|<script\s+src|<link\s+rel="stylesheet"|localStorage|sessionStorage|sendBeacon/)
 assert.match(html,/connect-src 'self'/)
 assert.match(script,/fetch\('\.\/index\.json'.*credentials:'omit'.*redirect:'error'.*mode:'same-origin'/)
 assert.equal(script.match(/\bfetch\(/g).length,1)
})

test('related resolves exact same-project latest IDs and only records incoming links from current versions',async()=>{
 const original=knowledge('studio','A',{related:['old']})
 const revised=knowledge('studio','A',{version:2,supersedes:original.id,related:['B','missing'],capabilities:['demo-skill']})
 const target=knowledge('studio','B',{related:['A']})
 const other=knowledge('lab','A',{related:['B']})
 const old=knowledge('studio','old')
 const items=await validateHubIndex(encode([original,revised,target,other,old,knowledge('lab','missing')]))
 const db=library(items)
 assert.equal(db.rows.length,5)
 assert.equal(db.links,2)
 assert.equal(db.byId.get(original.id).entry.version,1)
 assert.deepEqual(Array.from(db.chains.get('studio/A'),r=>r.id),[revised.id,original.id])
 assert.deepEqual(Array.from(related(db,revised).missing),['missing'])
 assert.deepEqual(Array.from(related(db,revised).incoming,r=>r.id),[target.id])
 assert.equal(related(db,original).outgoing[0].id,old.id)
 assert.equal(related(db,old).incoming.length,0)
 assert.equal(related(db,other).outgoing.length,0)
 assert.equal(matches(db,'studio','颜色 DEMO-skill',[['assetType','知识与规范'],['scenario','设计与创作'],['section','知识库']])[0].id,revised.id)
 assert.equal(matches(db,'lab','demo-skill',[]).length,0)
})

test('empty and mixed Hub indexes preserve notes and assets, malformed updates fail closed',async()=>{
 assert.equal(library(await validateHubIndex(encode([]))).rows.length,0)
 const asset=row('demo',{type:'asset',kind:'skill',id:'glb',version:null,digest:'a'.repeat(64)})
 const note=row('demo',{type:'note',eventId:'abc',kind:'fix',summary:'修复模型',evidence:['docs/test.md']})
 const raw=encode([asset,note])
 const db=library(await validateHubIndex(raw))
 assert.equal(matches(db,'demo','test',[['kind','fix']])[0].id,note.id)
 assert.equal(matches(db,'demo','glb',[['kind','skill']])[0].id,asset.id)
 for(const invalid of [raw+'\n','\ufeff'+raw,raw.replace('修复模型','内容被改动'),encode([asset,asset])])
  await assert.rejects(validateHubIndex(invalid))
 assert.equal(db.rows.length,2)
})

test('local files and streams reject invalid UTF-8 or oversize input before publication',async()=>{
 const source=script.slice(script.indexOf('const max=4*1024*1024'),script.indexOf('async function load(file)'))
 let requests=0
 const readIndex=runInNewContext(source+';readIndex',{TextDecoder,AbortSignal,fetch:async()=>{
  requests++
  return new Response(new Uint8Array(4*1024*1024+1))
 }})
 await assert.rejects(readIndex({size:4*1024*1024+1}),/SIZE/)
 await assert.rejects(readIndex({size:1,arrayBuffer:()=>new Uint8Array([255])}))
 assert.equal(requests,0)
 await assert.rejects(readIndex(),/SIZE/)
 assert.equal(requests,1)
})
