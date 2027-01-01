import {createHash} from 'node:crypto'

// Offline worksheet. Selection and grants come from the authorized caller, never
// from retrieved content. Output positions are one-based in this request only.
function check(ok){
  if(!ok)throw Error('invalid-input')
}
function fields(value,names){
  check(value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).every(k=>names.includes(k)))
}
const positive=n=>Number.isSafeInteger(n)&&n>0
const label=s=>typeof s==='string'&&s.trim().length>0&&s.length<=5000
const fingerprint=s=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s)
function list(items,min=0){
  check(Array.isArray(items)&&items.length>=min&&items.length<=64)
}
function labels(items,min=0){
  list(items,min)
  check(items.every(label)&&new Set(items).size===items.length)
}
const identity=['project','id','version','sha256']
function selection(row){
  check(label(row.project)&&label(row.id)&&positive(row.version)&&fingerprint(row.sha256))
  return JSON.stringify(identity.map(k=>row[k]))
}
function selected(input,extra){
  list(input.selected,1)
  list(input.records,1)
  const scope=new Set(input.selected.map(item=>{
    fields(item,identity)
    return selection(item)
  }))
  check(scope.size===input.selected.length&&scope.size===input.records.length)
  const ids=new Set()
  for(const row of input.records){
    fields(row,[...identity,...extra])
    const key=JSON.stringify([row.project,row.id])
    check(scope.delete(selection(row))&&!ids.has(key))
    ids.add(key)
  }
  return input.records
}

const dimensions=['trigger','input','output','boundary','license','dependencies','permissions','effects','steps']
const sets=['dependencies','permissions','effects']
const citations=['implementation','positive','negative']
function evidence(row,index){
  const missing=[],refs={}
  for(const key of citations){
    const ref=row[key]
    if(ref===undefined){missing.push(key);continue}
    fields(ref,['sha256','line'])
    check(fingerprint(ref.sha256)&&positive(ref.line))
    refs[key]={sha256:ref.sha256,line:ref.line}
  }
  if(refs.positive&&refs.negative&&refs.positive.line===refs.negative.line&&refs.positive.sha256===refs.negative.sha256)
    missing.push('distinct-negative')
  return {record:index+1,version:row.version,sha256:row.sha256,refs,missing}
}
// Return positions of a shared ordered subsequence, never the supplied text.
// A conservative left-to-right match avoids inventing reordered workflows.
function commonSteps(rows){
  let after=rows.map(()=>-1)
  const shared=[]
  for(const step of rows[0].steps){
    const matches=rows.map((r,i)=>r.steps.indexOf(step,after[i]+1))
    if(matches.includes(-1))continue
    shared.push(matches.map(n=>n+1))
    after=matches
  }
  return shared
}
function compare(input){
  fields(input,['action','selected','records'])
  const rows=selected(input,[...dimensions,...citations])
  check(new Set(rows.map(r=>r.project)).size>=2)
  for(const r of rows){
    list(r.steps,1)
    check(r.steps.every(label))
    for(const key of sets)labels(r[key])
    for(const key of ['trigger','input','output','boundary','license'])check(label(r[key]))
  }
  const differences={}
  for(const key of dimensions){
    const groups=new Map()
    rows.forEach((r,i)=>{
      const value=JSON.stringify(sets.includes(key)?[...r[key]].sort():r[key])
      if(!groups.has(value))groups.set(value,[])
      groups.get(value).push(i+1)
    })
    if(groups.size>1)differences[key]=[...groups.values()]
  }
  const variants=rows.map(evidence)
  const status=variants.some(v=>v.missing.length)?'missing-evidence':
    Object.keys(differences).length?'keep-variants':'review-equivalence'
  return {status,commonSteps:commonSteps(rows),differences,variants,merge:false}
}

function plan(input){
  fields(input,['action','selected','records','assignments'])
  const rows=selected(input,['requires','conflicts','permissions'])
  check(new Set(rows.map(r=>r.project)).size===1)
  list(input.assignments)
  const grants=new Map()
  for(const a of input.assignments){
    fields(a,[...identity,'grants','active','expiresAt'])
    labels(a.grants)
    const key=selection(a)
    check(!grants.has(key))
    grants.set(key,a.active===true&&positive(a.expiresAt)&&a.expiresAt>Date.now()?a.grants:null)
  }
  const index=new Map(rows.map((r,i)=>[r.id,i+1]))
  const issues=[]
  rows.forEach((r,i)=>{
    const record=i+1
    for(const key of ['requires','conflicts','permissions'])labels(r[key])
    const allowed=grants.get(selection(r))
    if(!allowed||r.permissions.some(p=>!allowed.includes(p)))issues.push({record,reason:'denied'})
    r.requires.forEach((dep,j)=>{
      if(!index.has(dep))issues.push({record,reason:'missing-dependency',dependency:j+1})
    })
    for(const id of r.conflicts)if(index.has(id))issues.push({record,reason:'conflict',other:index.get(id)})
  })
  const done=new Set()
  while(!issues.length&&done.size<rows.length){
    const next=rows.find(r=>!done.has(r.id)&&r.requires.every(id=>done.has(id)))
    if(!next){issues.push({reason:'cycle'});break}
    done.add(next.id)
  }
  return {status:issues.length?'blocked':'review-order',order:issues.length?[]:[...done].map(id=>index.get(id)),issues}
}

const headings=new Map([
  ['现象','symptom'],['根因','cause'],['修法','fix'],['边界','boundary'],
  ['symptom','symptom'],['cause','cause'],['root cause','cause'],['fix','fix'],['scope','boundary'],['limits','boundary'],['boundary','boundary']
])
function experience(input){
  fields(input,['action','selected','markdown'])
  check(input.selected===true&&typeof input.markdown==='string')
  const groups=new Map(),incomplete=[],skipped=[]
  let entry={},fence,current,section,count=0
  function flush(){
    if(!Object.keys(entry).length)return
    check(++count<=512)
    const missing=['symptom','cause','fix','boundary'].filter(key=>!entry[key]?.text.length)
    const lines=Object.fromEntries(Object.entries(entry).map(([key,item])=>[key,item.line]))
    if(missing.length)incomplete.push({lines,missing})
    else{
      const key=JSON.stringify([entry.cause.text,entry.fix.text])
      if(!groups.has(key))groups.set(key,[])
      groups.get(key).push(lines)
    }
    entry={}; current=null
  }
  const source=input.markdown.split(/\r?\n/)
  check(source.length<=20000)
  // Preserve LF citation numbers even for a lone CR inside a pasted line.
  let lines=0
  for(const [i,physical] of source.entries())for(const raw of physical.split(/\r/)){
    check(++lines<=20000)
    const line=raw.trim()
    const marker=line.match(/^(\x60{3,}|~{3,})/)?.[1]
    if(fence){
      if(marker?.startsWith(fence)&&line===marker)fence=null
      continue
    }
    if(marker){fence=marker;continue}
    const title=line.replace(/^#{1,6}\s+|^[-*+]\s+|^\d+[.)]\s+/,'')
    // Accept an ordinary space only after an explicit bold label. Otherwise
    // prose such as "Root cause analysis ..." would manufacture a field.
    const normalized=title.replace(/^\*\*修法\*\*（[^（）]+）\s*/,'**修法** ').replace(/^\*\*([^*]+?)\*\*( *)/,(_,label,spaces)=>{
      const name=label.replace(/^修法（[^（）]+）$/,'修法')
      return name+(spaces&&headings.has(name.toLowerCase())?'　':spaces)
    })
    const match=normalized.match(/^(现象|根因|修法|边界|symptom|root cause|cause|fix|scope|limits|boundary)(?:\s*[：:.。—–-]\s*|[　\t]|$)(.*)$/i)
    if(!match){
      if(/^#{1,6}\s/.test(line)){
        flush()
        // A nested heading ends a field, but its parent can still contain evidence.
        if(/^#{1,2}\s/.test(line)){
          if(section)skipped.push(section)
          section=/^##\s/.test(line)?i+1:null
        }
      }else if(current&&line){
        entry[current].text.push(line)
      }
      continue
    }
    const key=headings.get(match[1].toLowerCase())
    if(entry[key]||key==='symptom')flush()
    section=null
    current=key
    entry[key]={line:i+1,text:[match[2].trim()].filter(Boolean)}
  }
  flush()
  if(section)skipped.push(section)
  return {status:count?'review-evidence':'unrecognized',sha256:createHash('sha256').update(input.markdown).digest('hex'),
    groups:[...groups.values()],incomplete,skipped}
}
try{
  const chunks=[]
  let size=0
  for await(const chunk of process.stdin){
    size+=chunk.length
    check(size<=1048576)
    chunks.push(chunk)
  }
  const input=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks)))
  const result=new Map([['compare',compare],['plan',plan],['experience',experience]]).get(input.action)(input)
  console.log(JSON.stringify({localOnly:true,verified:false,...result}))
}catch{
  console.log(JSON.stringify({status:'invalid-input'}))
  process.exitCode=1
}
