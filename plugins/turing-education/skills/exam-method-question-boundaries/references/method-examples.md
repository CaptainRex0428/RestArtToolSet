# 题目拆分的正反例

将整段代码保存为独立的 .mjs 文件，用 Node.js 22.13 或更高版本运行。示例使用合成数据，断言通过后仍须用[实际输入](./method.md)复核。

```js
import assert from 'node:assert/strict'

export function splitQuestions(lines,images=[]){
  const text=v=>typeof v==='string'&&!!v.trim()
  if(!Array.isArray(images)||![...images].every(id=>text(id)&&id.trim()===id))throw Error('image identifiers')
  const shared=[],questions=[],seen=new Set(),available=new Set(images)
  let current=null
  for(const [i,line] of lines.entries()){
    if(line.type==='group'){shared.length=0;current=null;continue}
    if(line.type==='shared'){
      if(current||!text(line.value))throw Error('shared boundary')
      shared.push(line.value);continue
    }
    if(line.type==='question'){
      const id=line.id?.trim()
      if(!text(id)||seen.has(id))throw Error('question boundary')
      seen.add(id)
      current={id,start:i+1,shared:[...shared],stem:[],needed:[],points:[],
        source:text(line.anchor)&&line.verified===true?'located':'pending'}
      questions.push(current)
      if(text(line.value))current.stem.push(line.value)
      continue
    }
    if(!current||!text(line.value))throw Error('unassigned line')
    if(line.type==='figure')current.needed.push(line.value)
    else if(line.type==='answer')current.points.push(...line.value.split(/[；;\n]/).map(s=>s.trim()).filter(Boolean))
    else if(line.type==='stem'&&!current.points.length)current.stem.push(line.value)
    else throw Error('boundary review')
  }
  if(!questions.length)throw Error('no questions')
  return questions.map(q=>{
    const missing=q.needed.filter(id=>!available.has(id))
    return {...q,missing,answerable:!!q.stem.length&&!missing.length,hasAnswer:q.points.length>0}
  })
}

const q={type:'question',id:'1',value:'Compare both shapes',anchor:'page 1',verified:true}
const lines=[{type:'shared',value:'Same scale'},q,{type:'figure',value:'shape'}, {type:'answer',value:'1. outline；2. area'},{...q,id:'2',verified:false}]
const [a,b]=splitQuestions(lines)
assert.deepEqual([a.source,a.answerable,a.points.length],['located',false,2])
assert.deepEqual([b.source,b.answerable,b.hasAnswer],['pending',true,false])
assert.equal(splitQuestions(lines,['shape'])[0].answerable,true)
assert.throws(()=>splitQuestions([q,q]))
assert.throws(()=>splitQuestions([q,{type:'figure',value:'a'}],'abc'))
assert.throws(()=>splitQuestions([q],[' ']))
```
