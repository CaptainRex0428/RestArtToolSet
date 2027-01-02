// Host-only adapter. Unlike search and hooks, this command can create a new local deliverable.
// Never accept module names, trusted paths, a grant or a verification result from stdin.
import path from 'node:path'
import {randomUUID} from 'node:crypto'
import {pathToFileURL} from 'node:url'
import {session,check,reason} from './access.mjs'
import {plan} from './routing.mjs'
import {animation,motionPack} from './crayon-route.mjs'
import {crayonStatus} from './crayon-source.mjs'
import {preflight} from './requirements.mjs'

const fields=(v,keys)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).every(k=>keys.includes(k))
const requestKeys=['action','query','offset','person','character','clips','motion','output','rootMotion','joints']
async function invoke(input){
 check(fields(input,['root','projectId','query','request']))
 const {root,projectId,query,request}=input
 check(typeof query==='string'&&query.trim()&&query.length<=4096&&fields(request,requestKeys))
 check(['search','inspect','preview','export'].includes(request.action))
 if(request.action==='search')check(fields(request,['action','query','offset']))
 if(request.action==='inspect')check(!Object.hasOwn(request,'output'))
 if(['preview','export'].includes(request.action)&&request.output===undefined)request.output='crayon-'+randomUUID()
 const scope={root,projectId}
 let approved
 const authorize=async()=>{
  const access=session('search',scope)
  const pack=access.animationPackage([request.character,request.motion,request.output].filter(p=>p!==undefined))
  if(access.eligibility('keeper_status')==='permitted')check(!access.call('keeper_status',scope).paused,'PAUSED')
  const {items}=access.call('routing_candidates',scope)
  const result=plan(query,items.filter(s=>s.pluginId==='turing-three-d'&&s.skillId===animation))
  const task=result.tasks[0],run=task?.hostRun
  check(result.status==='ready'&&result.tasks.length===1&&run&&task.skillId===animation&&
    task.pluginVersion===pack.version,'PACKAGE_NOT_ASSIGNED')
  check(run.allowedActions.includes(request.action),'INVALID_INPUT')
  if(run.requiresMotion&&request.action!=='search'){
   const format=run.motionType==='video'?/\.(?:mp4|webm|mov)$/i:/\.(?:png|jpe?g|webp)$/i
   check(typeof request.motion==='string'&&format.test(request.motion))
  }
  if(['preview','export'].includes(request.action)){
   check(!task.readOnly&&(request.motion||Array.isArray(request.clips)&&request.clips.length),'INVALID_INPUT')
  }
  const overlays=motionPack(access,scope,task)
  const tool=crayonStatus(root)
  if(tool.status!=='ready')throw Error('CRAYON_'+tool.status.toUpperCase())
  access.finish()
  const current={...pack,overlays,toolRoot:tool.dir,fingerprint:task.fingerprint}
  check(!approved||JSON.stringify(approved)===JSON.stringify(current),'STALE_AUTHORIZATION')
  approved=current
  return true
 }
 await authorize()
 const runtime=pathToFileURL(path.join(approved.dir,'crayon','runtime.mjs'))
 const {runCrayon}=await import(runtime.href)
 return runCrayon({projectRoot:root,toolRoot:approved.toolRoot,request,authorize})
}
try{
 check(process.argv.length===2)
 preflight('turing-mcp','0.11.1','search')
 let bytes=0
 const chunks=[]
 for await(const chunk of process.stdin){
  check((bytes+=chunk.length)<=32768)
  chunks.push(chunk)
 }
 const input=JSON.parse(Buffer.concat(chunks).toString('utf8').replace(/^\uFEFF/,''))
 const result=await invoke(input)
 console.log(JSON.stringify({status:'completed',action:input.request.action,result}))
}catch(e){
 const label=e.code??e.message
 const error=/^CRAYON_[A-Z0-9_]{1,72}$/.test(label)?label:e instanceof SyntaxError?'INVALID_INPUT':reason(e)
 console.error(JSON.stringify({error}))
 process.exitCode=1
}
