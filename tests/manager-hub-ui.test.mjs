import test from 'node:test'
import assert from 'node:assert/strict'
import vm from 'node:vm'
import {readFileSync} from 'node:fs'

const read=name=>readFileSync(new URL('../plugins/turing-manager/'+name,import.meta.url),'utf8')
const source=read('hub.js')
const {catalog,matches,splitBlocks,form}=vm.runInNewContext(source.split('// END LOCAL CATALOG')[0]+'\n;({catalog,matches,splitBlocks,form})')
const entry={id:'current',type:'knowledge',title:'当前',body:'[hub:article]\n文章',knowledgeId:'eye',projectId:'a',version:2,section:'材质',related:[],capabilities:['Unreal']}

test('local catalog keeps versions and references inside each project',()=>{
 const old={...entry,id:'old',version:1,body:'历史'}
 const other={...entry,id:'other',projectId:'b',body:'[hub:prompt]\n提示词'}
 const link={...entry,id:'link',knowledgeId:'hair',related:['eye']}
 const db=catalog([old,other,link,entry])
 assert.equal(db.rows.length,3)
 assert.equal(db.chains.get('a/eye')[0],entry)
 assert.equal(db.found.get('old'),old)
 assert.equal(db.incoming.get('a/eye')[0],link)
 assert.equal(db.incoming.has('b/eye'),false)
 assert.equal(matches(db,{},'历史').length,0)
 assert.equal(matches(db,{projectId:'a',section:'材质',form:'article'},'eye Ｕnreal')[0],entry)
 assert.equal(matches(db,{form:'prompt'},'')[0],other)
})

test('local documents use known formats and treat code as text',()=>{
 for(const kind of ['prompt','article','solution','render:eye','render:custom']){
  assert.equal(form({...entry,body:'[hub:'+kind+']\n内容'}),kind==='render:custom'?'knowledge':kind.split(':')[0])
 }
 const blocks=splitBlocks('## 测试\n- A\n- B\n```js\n<script>bad()</script>\n```')
 assert.equal(blocks[1].items.length,2)
 assert.equal(blocks[2].type,'code')
 assert.equal(blocks[2].text,'<script>bad()</script>')
 assert.doesNotMatch(source,/innerHTML|outerHTML|insertAdjacentHTML|eval\(/)
})

test('local page uses only the bound session and local resources',()=>{
 assert.match(read('knowledge.js'),/window\.open\('hub\.html#'\+saved\.localTicket,'_blank','noopener,noreferrer'\)/)
 assert.doesNotMatch(read('hub.html'),/https?:|<iframe|<base\b/)
 assert.doesNotMatch(read('hub.css'),/url\(|@import/)
 assert.equal(source.match(/fetch\(/g).length,1)
 assert.match(source,/fetch\('api'/)
 assert.match(source,/action:'page',ticket/)
 assert.match(source,/\[0-9a-f\]\{32\}/)
})

test('format badges do not inherit article or prompt layout rules',()=>{
 assert.match(source,/'tag is-'\+form\(r\)/)
 const css=read('hub.css')
 for(const name of ['article','prompt','render','solution','note','asset'])assert.ok(css.includes('.tag.is-'+name))
 assert.doesNotMatch(css,/\.tag\.(article|prompt)\b/)
})
