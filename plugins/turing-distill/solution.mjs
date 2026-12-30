import {instructions} from './template.mjs'
import {check,clean,digest,hash,json,keys,list,local,outputRead,parse,slug,safePath} from './scope.mjs'
import {references} from './inspect.mjs'

const labels={principle:'原理',parameters:'输入、输出与参数',steps:'接入步骤',implementation:'可复用实现',
  test:'测试与负例',result:'观察结果',troubleshooting:'排障',boundary:'适用边界',source:'来源与复用条件',rollback:'回退'}
const metadata={title:120,goal:500,origin:500,license:500,verification:500}
const groups={features:'特性',requirements:'前提',tradeoffs:'取舍'}
const strings={type:'string'}
const mandatory=properties=>({type:'object',additionalProperties:false,required:Object.keys(properties),properties})
export const schema=mandatory({
  manifest:mandatory({schema:{const:1},id:strings,version:{type:'integer',minimum:1},domain:strings,object:strings,skillId:strings,
    ...Object.fromEntries(Object.entries(metadata).map(([k,maxLength])=>[k,{...strings,maxLength}])),
    ...Object.fromEntries(Object.keys(groups).map(k=>[k,{type:'array',minItems:1,maxItems:16,items:strings}])),
    resources:{type:'array',maxItems:0,items:strings}}),
  ...Object.fromEntries(Object.entries(labels).map(([key,description])=>[key,{...strings,description}]))
})
const checkAll=(value,spec)=>{
  keys(value,spec.required)
  check(spec.required.every(k=>Object.hasOwn(value,k)),'INCOMPLETE_SOLUTION')
}
const segment=name=>typeof name==='string'&&/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(name)&&safePath(name)
function validate(m,id,version){
  checkAll(m,schema.properties.manifest)
  check(m.schema===1&&segment(m.id)&&m.id.toLowerCase()===id&&m.version===version&&
    segment(m.domain)&&m.domain===m.domain.toLowerCase()&&segment(m.object)&&slug(m.skillId)&&
    Array.isArray(m.resources)&&m.resources.length===0,'INVALID_SOLUTION')
  const short=(s,n)=>check(clean(s,n)===s.trim()&&!/[\u202a-\u202e\u2066-\u2069]/.test(s),'INVALID_SOLUTION')
  for(const [field,n] of Object.entries(metadata))short(m[field],n)
  for(const field of Object.keys(groups)){
    list(m[field],16)
    for(const item of m[field])short(item,240)
    check(new Set(m[field].map(v=>v.toLowerCase())).size===m[field].length,'INVALID_SOLUTION')
  }
}
export function solutionDir(row){
  const {domain,object,number}=row
  check(segment(domain)&&domain===domain.toLowerCase()&&segment(object)&&segment(number)&&
    number.toLowerCase()===row.id&&digest(row.manifestSha256),'INVALID_INDEX')
  return local+'solutions/'+domain+'/'+object+'/'+number+'/v'+row.version+'/'
}
export function readSolution(ctx,row){
  const raw=outputRead(ctx,solutionDir(row)+'solution.json')
  check(hash(raw)===row.manifestSha256,'STALE_RECORD')
  const m=parse(raw)
  validate(m,row.id,row.version)
  check(m.domain===row.domain&&m.object===row.object&&m.id===row.number,'STALE_RECORD')
  return m
}
export function solutionPlan(input,index,put,provenance){
  const {id,solution,designRef}=input
  checkAll(solution,schema)
  const m=solution.manifest
  const history=index.records.filter(r=>r.id===id)
  const prior=history.at(-1)
  check(!prior||prior.type==='solution','NAME_CONFLICT')
  check(Number.isSafeInteger(m?.version)&&m.version>0,'INVALID_SOLUTION')
  validate(m,id,m.version)
  if(prior)check(m.domain===prior.domain&&m.object===prior.object&&m.id===prior.number,'SOLUTION_ID_CONFLICT')
  const meta=json(m)
  const sections=Object.entries(labels).map(([key,label])=>{
    const value=clean(solution[key],key==='implementation'?48000:5000,true)
    check(!/^\s*(?:```|~~~)/m.test(value),'INVALID_SOLUTION')
    return '## '+label+'\n\n'+(key==='implementation'?'```text\n'+value+'\n```':value)
  })
  const content=['# '+m.id+' · '+m.title,m.goal,
    ...Object.entries(groups).map(([k,label])=>'## '+label+'\n\n'+m[k].map(v=>'- '+v).join('\n')),
    ...sections,...(input.template?[instructions(input.template)]:[]),'## 复核说明',m.origin+' · '+m.license,m.verification,'以上结果由提交者提供。Distill 未执行代码。'].join('\n\n')+'\n'
  check(Buffer.byteLength(content)<=131072&&Buffer.byteLength(meta)<=65536&&!/[\ufffd]/.test(content+meta),'OUTPUT_LIMIT')
  const refs=references('SOLUTION.md',content,'reference')
  check(!refs.out.length&&![...refs.flags].some(v=>v!=='external')&&
    !/!?\[[^\]\r\n]*\]\((?!#)|^\s*\[[^\]\n]+\]:\s*(?!#)/m.test(content),'UNSAFE_REFERENCE')
  const row={id,type:'solution',version:m.version,domain:m.domain,object:m.object,number:m.id,manifestSha256:hash(meta),
    sha256:hash(content),provenance,...(designRef?{designRef}:{}),...(prior?{supersedes:prior.sha256}:{})}
  if(prior&&prior.version===row.version&&prior.sha256===row.sha256&&prior.manifestSha256===row.manifestSha256&&
    JSON.stringify(prior.provenance)===JSON.stringify(provenance)&&JSON.stringify(prior.designRef)===JSON.stringify(designRef))return false
  check(m.version===history.length+1,'SOLUTION_VERSION_CONFLICT')
  const dir=solutionDir(row)
  row.path=dir+'SOLUTION.md'
  put(dir+'solution.json',meta)
  put(row.path,content)
  index.records.push(row)
  return true
}
