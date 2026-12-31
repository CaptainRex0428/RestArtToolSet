import test from 'node:test'
import assert from 'node:assert/strict'
import {afterSave,verifyOnly,withKnowledgeDelivery} from '../plugins/turing-mcp/after-save.mjs'
function fixture(kind='distill',failure=''){
  const projectId='demo',root='/fixture',profile='github-v1',branch='HEAD',target='https://github.com/demo/demo.github.io.git'
  const base={projectId,root,profile,branch,target}
  const id='rim',index={sha256:'a'.repeat(64),version:2,type:'experience',visibility:'public'}
  const knowledge={knowledgeId:'rim',version:1,title:'Test',summary:'S',scenario:'数字艺术与技术',section:'工作流库',assetType:'工程实现'}
  const ref={profile,knowledgeId:id,version:1,contentId:'b'.repeat(64)}
  const handoff={id,knowledgeId:id,version:1,knowledgeRequested:true,expectedRevision:11,fingerprint:'c'.repeat(64)}
  const saved=kind==='distill'?{status:'applied',projectId,id,index}:{status:'saved',changed:[id],revision:11,projectId}
  const event={...base,saved,knowledgeRequested:true,kind,visibility:'public',validation:'verified',...(kind==='distill'?{knowledge}:{handoff})}
  const calls=[],previewId='d'.repeat(64)
  const body='float3 color = normal.xyz;\n// 第 2 行'
  const tools=['sync_git_profile','turing_knowledge_publish','catalog_status']
  const host={tools,call:async(name,p)=>{
    calls.push(p.action??name)
    if(name==='sync_git_profile')return {profile,provider:'github',configured:true,url:failure==='switch'&&calls.length>2?'wrong':target,branch}
    if(name==='catalog_status')return {...handoff,revision:11,status:'prepared',projectId,input:{knowledgeRequested:true,projectId,root,...knowledge,body,source:'https://example.com/tool'}}
    assert.equal(name,'turing_knowledge_publish')
    const record={...knowledge,body,visibility:'public',validation:'verified',level:'reviewed',source:kind==='catalog'?'https://example.com/tool':'distill/'+id+'/v2/'+index.sha256}
    if(p.action==='preview')return {...base,status:'review',onlineSynced:false,record,ref,previewId,expiresAt:Date.now()+45000}
    assert.equal(p.previewId,previewId)
    if(p.action==='apply'&&failure==='lost')throw Error('network')
    if(failure==='unknown')return {status:'unknown',onlineSynced:false}
    const delivery={...ref,projectId,verified:true,gitConfirmed:true,branch:'main',targetKind:'site',onlineSynced:true,onlineReason:'confirmed',onlineCheckedAt:Date.now(),onlineHead:'e'.repeat(40)}
    if(failure==='wrong'&&p.action==='verify')delivery.contentId='f'.repeat(64)
    if(failure==='no-proof')delivery.gitConfirmed=false
    return {status:'verified',onlineSynced:true,projectId,previewId,ref,delivery}
  },approve:async({record,...rest})=>{assert.equal(record.body,body);return {...rest,public:true,confirm:true}}}
  return {host,event,calls,run:()=>afterSave(host,event)}
}
for(const kind of ['distill','catalog']){
 test(kind+' chains a confirmed save into delivery without a second source write',async()=>{
   const {host,event,calls}=fixture(kind)
   const {call}=host
   const name=kind+'_apply'
   host.call=async(k,args)=>{
     if(k!==name)return call(k,args)
     calls.push(k)
     return event.saved
   }
   const client=withKnowledgeDelivery(host,async e=>{
     assert.deepEqual(e.saved,event.saved)
     return event
   })
   const result=await client(name,{root:event.root,projectId:event.projectId,confirm:true,action:kind==='distill'?'record':'review'})
   assert.equal(result.publication.status,'git_confirmed')
   assert.deepEqual(calls.filter(x=>x===name||x==='apply'||x==='verify'),[name,'apply','verify'])
 })
 test(kind+' publishes only once and checks the matching branch receipt',async()=>{
  const f=fixture(kind),out=await f.run()
  assert.equal(out.siteChecked,false)
  assert.equal(out.status,'git_confirmed')
  assert.deepEqual(f.calls.filter(k=>['preview','apply','verify'].includes(k)),['preview','apply','verify'])
 })
 test(kind+' stops at review without a matching per-item approval',async()=>{
  const f=fixture(kind)
  f.host.approve=async()=>true
  assert.equal((await f.run()).status,'review')
  assert.ok(!f.calls.includes('apply'))
 })
}
test('Catalog revision changes during review are not published',async()=>{
 const {host,event,calls}=fixture('catalog')
 const {call}=host
 host.call=async(k,p)=>{
   const result=await call(k,p)
   if(k==='catalog_status'&&calls.filter(x=>x===k).length===2)result.revision++
   return result
 }
 await assert.rejects(afterSave(host,event),/CATALOG_CHANGED/)
 assert.ok(!calls.includes('apply'))
})
test('queries, unreviewed Catalog rows, private records and another project never start delivery',async()=>{
 const client=withKnowledgeDelivery({call:async(name,o)=>o.out},()=>assert.fail('unexpected handoff'))
 for(const [name,action,out] of [
   ['catalog_status','review',{status:'saved'}],
   ['catalog_apply','collect',{status:'saved'}],
   ['distill_apply','record',{status:'applied',index:{visibility:'private'}}],
   ['distill_apply','record',{status:'applied',index:{visibility:'public'},projectId:'other'}]
 ]){
   const value={projectId:'demo',...out}
   assert.equal(await client(name,{action,root:'/fixture',projectId:'demo',confirm:true,out:value}),value)
 }
})
for(const error of ['lost','wrong','unknown','no-proof','switch'])test(error+' never causes a second push',async()=>{
  const f=fixture('distill',error)
  if(error==='switch'){await assert.rejects(f.run,/PROFILE_CHANGED/);assert.ok(!f.calls.includes('apply'));return}
  const out=await f.run()
  assert.equal(out.onlineSynced,error==='lost')
  if(!out.onlineSynced)assert.equal((await verifyOnly(f.host.call,out.verification)).onlineSynced,false)
  assert.equal(f.calls.filter(k=>k==='apply').length,1)
})
