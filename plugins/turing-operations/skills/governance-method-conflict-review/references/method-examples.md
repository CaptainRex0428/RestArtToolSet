# 多来源冲突复核的正反例

将整段代码保存为独立的 .mjs 文件，用 Node.js 22.13 或更高版本运行。示例使用合成数据，断言通过后仍须用[实际输入](./method.md)复核。

```js
import assert from 'node:assert/strict'

export function reviewConflicts(sources,merged){
  const label=s=>s.normalize('NFKC').trim().replace(/\s+/gu,' ')
  const body=s=>s.replace(/\r\n?/g,'\n')
  const map=rows=>{
    const m=new Map()
    for(const r of rows){
      if(![r.id,r.title,r.text].every(s=>typeof s==='string'&&s.trim())||r.id!==label(r.id)||m.has(r.id))throw Error('identity')
      m.set(r.id,r)
    }
    return m
  }
  const input=map(sources),out=map(merged),links=new Map(),issues=[]
  if(!input.size)throw Error('empty source')
  for(const [key,other,kind] of [['title','text','conflict'],['text','title','renamed']]){
    const groups=new Map()
    for(const row of input.values()){
      const value=key==='title'?label(row.title):body(row.text)
      if(!groups.has(value))groups.set(value,[])
      groups.get(value).push(row)
    }
    for(const group of groups.values())if(new Set(group.map(r=>other==='text'?body(r.text):label(r.title))).size>1)
      issues.push({kind,ids:group.map(r=>r.id)})
  }
  for(const row of out.values()){
    if(!Array.isArray(row.refs)||!row.refs.length){issues.push({kind:'unattributed',id:row.id});continue}
    for(const ref of row.refs){
      const src=input.get(ref)
      if(!src){issues.push({kind:'unknown',ref});continue}
      if(links.has(ref))issues.push({kind:'duplicate',ref,ids:[links.get(ref),row.id]})
      links.set(ref,row.id)
      if(body(src.text)!==body(row.text)||label(src.title)!==label(row.title))issues.push({kind:'edited',ref,id:row.id})
    }
  }
  for(const ref of input.keys())if(!links.has(ref))issues.push({kind:'omitted',ref})
  return issues
}

const a={id:'a',title:'Section 1',text:'Keep the file.'}
const out={...a,id:'m',refs:['a']}
assert.deepEqual(reviewConflicts([a],[out]),[])
const b={...a,id:'b',title:' Section １ ',text:'Do not keep the file.'}
assert.deepEqual(reviewConflicts([a,b],[out]).map(x=>x.kind),['conflict','omitted'])
assert.deepEqual(reviewConflicts([a],[{...out,text:'other',refs:['a','z']}]).map(x=>x.kind),['edited','unknown'])
assert.throws(()=>reviewConflicts([a,a],[]))
```
