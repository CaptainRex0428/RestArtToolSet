# ZIP 包体积与路径的正反例

将整段代码保存为独立的 .mjs 文件，用 Node.js 22.13 或更高版本运行。示例使用合成数据，断言通过后仍须用[实际输入](./archive.md)复核。

```js
import assert from 'node:assert/strict'

export function archiveAudit({archiveBytes,packedLimit,expandedLimit,maxEntries,entries,required}){
  const valid=n=>Number.isSafeInteger(n)&&n>0
  if(![archiveBytes,packedLimit,expandedLimit,maxEntries].every(valid)||!Array.isArray(required)||!required.length||
     !Array.isArray(entries)||!entries.length)throw Error('scope')
  if(archiveBytes>packedLimit||entries.length>maxEntries)return 'limit'
  const names=new Set(),dirs=new Set(),files=new Set()
  let expanded=0,compressed=0,unverified=false
  for(const e of entries){
    if(typeof e.path!=='string'||!['file','directory'].includes(e.type)||e.link||e.encrypted)return 'unsafe'
    const dir=e.type==='directory',path=e.path.normalize('NFKC')
    const parts=(dir?path.replace(/\/$/,''):path).split('/')
    if(parts.some(p=>!p||p.trim()!==p||/[. ]$|[\x5c:*?"<>|%\x00-\x1f]|^(?:con|aux|prn|nul|com\d|lpt\d)(?:\.|$)/i.test(p)))return 'unsafe'
    const key=parts.join('/').toLowerCase()
    if(names.has(key)||!dir&&dirs.has(key))return 'collision'
    names.add(key)
    let parent=''
    for(const part of parts.slice(0,-1)){
      parent=(parent?parent+'/':'')+part.toLowerCase()
      if(files.has(parent))return 'collision'
      dirs.add(parent)
    }
    if(dir)dirs.add(key)
    else files.add(key)
    if(![e.size,e.packed].every(n=>Number.isSafeInteger(n)&&n>=0)||dir&&e.size!==0)return 'invalid'
    compressed+=e.packed
    expanded+=e.size
    if(expanded>expandedLimit||compressed>archiveBytes)return 'limit'
    if((e.actual!=null&&e.actual!==e.size)||e.checked===false)return 'mismatch'
    if(!dir){
      if(e.actual!==e.size||e.checked!==true)unverified=true
    }
  }
  if(!required.every(p=>entries.some(e=>e.type==='file'&&e.path===p&&e.size>0)))return 'missing'
  return unverified?'pending':'verified'
}

const entry={path:'index.html',type:'file',size:100,packed:30,actual:100,checked:true}
const input={archiveBytes:200,packedLimit:200,expandedLimit:100,maxEntries:5,entries:[entry],required:['index.html']}
assert.equal(archiveAudit(input),'verified')
assert.equal(archiveAudit({...input,expandedLimit:99}),'limit')
assert.equal(archiveAudit({...input,packedLimit:199}),'limit')
for(const path of ['../index.html','/a','d:'+ '/a','a\\b','a/../b','a/CON.txt'])assert.equal(archiveAudit({...input,entries:[{...entry,path}]}),'unsafe')
assert.equal(archiveAudit({...input,entries:[entry,{...entry,path:'INDEX.html'}]}),'collision')
assert.equal(archiveAudit({...input,entries:[{...entry,actual:null}]}),'pending')
assert.equal(archiveAudit({...input,entries:[{...entry,actual:150}]}),'mismatch')
const badDir={type:'directory',path:'data/',size:0,packed:0,actual:1,checked:false}
assert.equal(archiveAudit({...input,entries:[entry,badDir]}),'mismatch')
```
