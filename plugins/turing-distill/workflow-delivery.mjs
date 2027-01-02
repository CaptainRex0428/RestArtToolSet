// Offline authoring API. No filesystem access, session, executable node or
// registration. The same body goes to the canvas, Manager, and workflow-run.
import {createHash} from 'node:crypto'
import {parseWorkflow} from './workflow-contract.mjs'

const marker='[hub:workflow]\n'
const hash=text=>createHash('sha256').update(text,'utf8').digest('hex')
const check=(ok,code='INVALID_WORKFLOW')=>{if(!ok)throw Error(code)}
const keys=['id','title','version','schema','status','stepCount','handle','sha256']
const privateData=/(?:password|passwd|api[_ -]?key|authorization|token|secret|cookie|密钥|口令|令牌|密码|授权码)\s*[:=：]\s*\S|(?:^|\W)bearer\s+\S+|(?:sk-|gh[pousr]_|github_pat_|AKIA|ASIA)[\w-]{8,}|-----BEGIN |(?:^|[\s"'])[a-z]:\/|\/(?:users|home|private|var|tmp|root)\//i

// This prefix is the existing Hub compatibility identifier, not a runtime.
function handle(flow){
 const data=[flow.schema,flow.id,flow.title,flow.status,flow.version,flow.trigger,flow.input,flow.output,
  flow.source,flow.dependencies,flow.steps.map(s=>[s.id,s.name,s.detail,s.after,s.failure,...(flow.schema===2?[s.kind,s.ref,s.when]:[])])]
 const prefix=flow.schema===2?'restart-workflow:v2:':'hub-n8n:v1:'
 return prefix+flow.id+':'+flow.version+':'+hash(JSON.stringify(data))
}
function guide(flow){
 const lines=[flow.title+' · '+flow.version,'触发条件　'+flow.trigger,'输入　'+flow.input,'输出　'+flow.output,
  '来源　'+flow.source,'依赖　'+(flow.dependencies.join('、')||'无')]
 for(const [i,s] of flow.steps.entries()){
  const when=s.when?s.when.split(':'):null
  const condition=when?(s.after.length>1?'。当 ':'，当 ')+when[0]+' 选择“'+(when[1]==='yes'?'是':'否')+'”时进入':''
  const start=s.after.length>1?'汇合 '+s.after.join('、')+'。等待各前置步骤完成或跳过。如果全部跳过，本步也跳过':
   s.after.length?'接在 '+s.after[0]+' 之后':'从这里开始'
  const gate=s.kind==='approval'?'审批':s.kind==='review'?'复核':''
  const role=(s.kind??'step')+(s.ref?' · '+s.ref:'')
  lines.push('',(i+1)+'. '+s.name+' ['+s.id+' · '+role+']',start+condition+'。',s.detail)
  if(gate)lines.push(gate+'通过后才能继续。拒绝后，依赖本步的步骤不会执行。')
  lines.push('失败时　'+s.failure)
 }
 return lines.join('\n')
}

export function inspectWorkflow(text,expected){
 check(typeof text==='string'&&text.length<=12004)
 const json=text.replace(/^\uFEFF/,'').replaceAll('\r\n','\n').replace(/^\[hub:workflow\]\n/,'').replace(/\n$/,'')
 const flow=parseWorkflow(json)
 check(flow&&!privateData.test(json))
 const {id,title,version,schema,status,steps}=flow
 const index={id,title,version,schema,status,stepCount:steps.length,handle:handle(flow),sha256:hash(json)}
 if(expected!==undefined)check(expected&&typeof expected==='object'&&Object.keys(expected).length===keys.length&&
  keys.every(key=>Object.hasOwn(expected,key)&&expected[key]===index[key]),'WORKFLOW_STALE')
 return {flow,json,body:marker+json,index,guide:guide(flow)}
}

// Take plain metadata plus a topologically ordered table. Authoring a new
// template does not confer the signed package's "verified" status.
export function buildWorkflow(meta,rows){
 check(meta&&Object.getPrototypeOf(meta)===Object.prototype&&!Object.hasOwn(meta,'steps')&&
  Array.isArray(rows)&&rows.length>0&&rows.length<=32)
 const doc={...meta}
 if(!Object.hasOwn(doc,'schema'))doc.schema=2
 if(!Object.hasOwn(doc,'status'))doc.status='checked'
 if(!Object.hasOwn(doc,'dependencies'))doc.dependencies=[]
 doc.steps=rows
 check(doc.status!=='verified')
 return inspectWorkflow(JSON.stringify(doc))
}
