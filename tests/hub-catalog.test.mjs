import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {canonicalKnowledge,contentId} from '../plugins/turing-sync/knowledge-contract.mjs'
import {decode,encodeHub} from '../plugins/turing-sync/hub-git.mjs'
import {normalizeTag} from '../plugins/turing-sync/hub-taxonomy.mjs'
import {validateHubIndex} from '../plugins/turing-sync/template/validate.mjs'

const read=file=>readFileSync(new URL('../plugins/'+file,import.meta.url),'utf8').replaceAll('\r','')
const entry=(projectId,version=1,supersedes='',title='UE5 材质参数')=>{
 const entry=canonicalKnowledge({knowledgeId:'sample',title,summary:'核对参数。',version,supersedes,
  section:'知识库',scenario:'数字艺术与技术',assetType:'知识与规范',body:'测试内容',
  level:'reviewed',visibility:'public',validation:'verified'},'2026-01-01T00:00:00.000Z')
 return {id:contentId(projectId,entry),projectId,entry}
}
test('catalog projections are standalone, shared and contain no personal site maps',()=>{
 const tax=read('turing-sync/hub-taxonomy.mjs')
 assert.equal(read('turing-manager/hub-taxonomy.mjs'),tax)
 assert.doesNotMatch(tax,/https?:|captainrex|[a-f0-9]{8}-[a-f0-9]{4}-/i)
 const source=read('turing-sync/template/index.html')
 assert.ok(source.includes(tax.match(/\/\/ BEGIN HUB TAXONOMY[\s\S]*?\/\/ END HUB TAXONOMY/)[0]))
 assert.ok(source.includes(read('turing-manager/hub.js').match(/\/\/ BEGIN HUB DIRECTORY[\s\S]*?\/\/ END HUB DIRECTORY/)[0]))
})
test('single v2 index preserves IDs, manual corrections and every version with a latest-only directory',async()=>{
 const row=entry('project'),legacy=JSON.stringify({schema:1,items:[row]})
 const approved={contentId:row.id,metadata:{author:'作者',format:'文章',project:'项目',sourceVersion:'v1',evidence:'示例验证'}}
 const raw=encodeHub(decode(legacy),undefined,approved),{catalog}=decode(raw)
 assert.equal(catalog.indexSha256,createHash('sha256').update(legacy).digest('hex'))
 assert.notEqual(catalog.indexSha256,createHash('sha256').update(raw).digest('hex'))
 assert.equal(catalog.entries[0].author,'作者')
 assert.equal(catalog.entries[0].format,'文章')
 for(const term of ['UE','UE5','Unreal Engine'])assert.equal(normalizeTag(term),'Unreal Engine')
 assert.ok(catalog.entries[0].tags.includes('UE 5'))
 catalog.entries[0].topic='手工分类'
 catalog.entries[0].series='手工专题'
 catalog.tags.push({id:'自选',label:'自选',group:'方法'})
 catalog.entries[0].tags.push('自选')
 const revision=entry('project',2,row.id,'新版')
 const rows=[row,revision,entry('other')].sort((a,b)=>a.id.localeCompare(b.id))
 const next=encodeHub(rows,catalog,{contentId:revision.id,metadata:{project:'project'}})
 const result=decode(next)
 assert.deepEqual(result,rows)
 assert.deepEqual(await validateHubIndex(next),rows)
 assert.equal(result.catalog.entries.length,2)
 const revised=result.catalog.entries.find(e=>e.id===revision.id)
 assert.deepEqual([revised.topic,revised.author,revised.project,revised.series],['手工分类','作者','项目','手工专题'])
 assert.ok(revised.tags.includes('自选'))
 assert.equal(revised.evidence,undefined)
 assert.equal(revised.sourceVersion,undefined)
 assert.equal(encodeHub(result,result.catalog),next)
})
test('browser and transport reject stale, dangling, malformed or sensitive catalog data',async()=>{
 for(const change of [
  c=>c.entries.push(c.entries[0]),c=>c.entries[0].tags.push('absent'),c=>c.entries[0].author='token: opaque',
  c=>c.entries[0].body='extra',c=>c.entries[0].id='0'.repeat(64),c=>c.indexSha256='0'.repeat(64),
  c=>c.entries[0].project='C:/Users/demo',c=>c.tags.push(c.tags[0]),c=>c.tags[0].group='unknown'
 ]){
  const data=JSON.parse(encodeHub([entry('fixture')]))
  change(data.catalog)
  const raw=JSON.stringify(data)
  assert.throws(()=>decode(raw))
  await assert.rejects(validateHubIndex(raw))
 }
})
