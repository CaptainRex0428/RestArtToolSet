// Host-side event handler. The installed gateway owns the single-use ticket and all writes.
import {isDeepStrictEqual as equal} from 'node:util'
const check=(v,code='INVALID_RELEASE')=>{if(!v)throw Error(code)}
const sha=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x)
const head=x=>typeof x==='string'&&/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(x)
const required=['projectId','root','profile']
const pick=(o,names)=>Object.fromEntries(names.map(k=>[k,o[k]]))
const scope=o=>pick(o,required)
const fields=['knowledgeId','version','supersedes','title','summary','section','scenario','assetType']
const tool='turing_knowledge_publish'
const stop=(reason)=>({status:'blocked',reason,onlineSynced:false})
const uncertain=(x)=>({status:'unknown',onlineSynced:false,verifyOnly:true,previewId:x.previewId,ref:x.ref})
const fresh=x=>check(sha(x.previewId)&&Number.isSafeInteger(x.expiresAt)&&x.expiresAt>Date.now(),'STALE_PREVIEW')
function target(s,p){
  check(p.configured===true&&p.profile===s.profile&&p.provider==='github'&&p.url===s.target&&p.branch===s.branch,'PROFILE_CHANGED')
}
function assertReceipt(x,r){
  const d=r?.delivery
  check(r?.status==='verified'&&r.onlineSynced===true&&r.projectId===x.projectId&&r.previewId===x.previewId&&
    equal(r.ref,x.ref)&&d?.projectId===x.projectId&&equal(pick(d,Object.keys(x.ref)),x.ref)&&
    d.onlineSynced===true&&d.gitConfirmed===true&&d.onlineReason==='confirmed'&&['remote','site'].includes(d.targetKind)&&
    d.verified===true&&head(d.onlineHead)&&Number.isSafeInteger(d.onlineCheckedAt)&&d.onlineCheckedAt>0&&
    d.onlineCheckedAt<=Date.now()&&typeof d.branch==='string'&&d.branch.length>0&&
    (x.branch==='HEAD'||d.branch===x.branch),'RECEIPT_MISMATCH')
  return d
}
export async function verifyOnly(call,x) {
  try {
    target(x,await call('sync_git_profile',{}))
    const r=await call(tool,{...scope(x),action:'verify',confirm:true,previewId:x.previewId})
    const delivery=assertReceipt(x,r)
    return {status:'git_confirmed',onlineSynced:true,siteChecked:false,delivery}
  } catch {return uncertain(x)}
}

// Run only on an explicit knowledge request, after distill_apply or catalog_apply succeeds.
export async function afterSave(host,event) {
  if(event.knowledgeRequested!==true||event.visibility!=='public')return stop('LOCAL_ONLY')
  const {tools,call,approve}=host
  if(!tools.includes(tool)||!tools.includes('sync_git_profile'))return stop('NATIVE_GATEWAY_REQUIRED')
  const e=structuredClone(event)
  const {kind,projectId,root,profile,saved,validation}=e
  const ctx={projectId,root,profile}
  check([...required,'target','branch'].every(k=>typeof e[k]==='string'&&e[k].length>0)&&
    saved?.projectId===projectId&&['verified','adopted'].includes(validation))
  const finalize={level:'reviewed',validation,visibility:'public'}
  target(e,await call('sync_git_profile',{}))
  let input,recheck
  if(kind==='distill'){
    const data=saved.index
    if(saved.status!=='applied'||data?.visibility!=='public'||
       !['experience','standard','architecture','method'].includes(data.type))return stop('PUBLIC_RECORD_REQUIRED')
    check(saved.id&&sha(data.sha256)&&Number.isSafeInteger(data.version)&&data.version>0&&
      e.knowledge&&Object.keys(e.knowledge).every(k=>fields.includes(k)))
    input={...e.knowledge,...finalize,recordRef:{id:saved.id,version:data.version,sha256:data.sha256}}
  }else if(kind==='catalog'){
    const h=e.handoff
    check(tools.includes('catalog_status')&&saved.status==='saved'&&saved.changed?.includes(h?.id)&&
      h.knowledgeRequested===true&&sha(h.fingerprint)&&h.expectedRevision===saved.revision,'CATALOG_CHANGED')
    const result=await call('catalog_status',{projectId,root,handoff:h})
    check(result?.status==='prepared'&&result.projectId===projectId&&result.revision===saved.revision&&
      result.fingerprint===h.fingerprint&&result.id===h.id&&result.input?.knowledgeRequested===true&&
      result.input.root===root&&result.input.projectId===projectId&&result.input.knowledgeId===h.knowledgeId&&
      result.input.version===h.version&&result.input.body&&result.input.source,'CATALOG_CHANGED')
    const {knowledgeRequested,root:r,projectId:p,...draft}=result.input
    input={...draft,...finalize}
    const original=structuredClone(result)
    recheck=async()=>check(equal(await call('catalog_status',{projectId,root,handoff:h}),original),'CATALOG_CHANGED')
  }else return stop('UNSUPPORTED_EVENT')
  const plan=await call(tool,{...ctx,action:'preview',input})
  const ref=plan?.ref
  check(plan?.status==='review'&&plan.onlineSynced===false&&plan.projectId===projectId&&plan.target===e.target&&
    plan.branch===e.branch&&sha(ref?.contentId)&&ref.profile===profile&&ref.knowledgeId===input.knowledgeId&&
    ref.version===input.version&&plan.record?.body&&Object.entries(input).every(([k,v])=>
      k==='recordRef'||plan.record[k]===v),'PREVIEW_MISMATCH')
  if(input.recordRef){
    const {id,version,sha256}=input.recordRef
    check(plan.record.source==='distill/'+id+'/v'+version+'/'+sha256,'SOURCE_MISMATCH')
  }
  fresh(plan)
  const x={...ctx,target:plan.target,branch:plan.branch,ref,previewId:plan.previewId,expiresAt:plan.expiresAt}
  const review={...x,record:structuredClone(plan.record)}
  const grant=approve&&await approve(structuredClone(review))
  if(!equal(grant,{...x,confirm:true,public:true}))return {status:'review',onlineSynced:false,review}
  target(e,await call('sync_git_profile',{}))
  if(recheck)await recheck()
  fresh(plan)
  let direct
  try{
    const r=await call(tool,{...ctx,action:'apply',input,confirm:true,previewId:x.previewId,expiresAt:x.expiresAt})
    if(r?.onlineSynced===true)direct=assertReceipt(x,r)
    if(r?.status==='conflict')return {...stop('REMOTE_CONFLICT'),ref}
  }catch{ /* Preserve the original ticket on lost responses. */ }
  const receipt=await verifyOnly(call,x)
  if(!receipt.onlineSynced||direct&&receipt.delivery.onlineHead!==direct.onlineHead)return {...uncertain(x),verification:x}
  return {...receipt,previewId:x.previewId,ref}
}

// The host keeps approvals and configuration outside the source tool's arguments.
export function withKnowledgeDelivery(host,select) {
  return async (name,args)=>{
    const saved=await host.call(name,args)
    const distill=name==='distill_apply'&&saved?.status==='applied'&&saved.index?.visibility==='public'
    const catalog=name==='catalog_apply'&&saved?.status==='saved'&&['review','adopt'].includes(args.action)
    if(!distill&&!catalog)return saved
    const {root,projectId}=args
    if(!root||!projectId||projectId!==saved.projectId||args.confirm!==true)return saved
    const event={kind:distill?'distill':'catalog',projectId,root,saved}
    try{
      const choice=await select(structuredClone(event))
      if(!choice)return saved
      const publication=await afterSave(host,{...choice,...event})
      return {...saved,publication}
    }catch{
      return {...saved,publication:stop('REVIEW_REQUIRED')}
    }
  }
}
