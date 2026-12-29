import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import {spawnSync} from 'node:child_process'
import {run} from '../plugins/turing-sync/sync.mjs'

const record={id:'tool-image',kind:'tool',name:'Image Editor',path:'${TOOLS_ROOT}/ImageEditor',
  source:'https://example.org/editor',version:'1.0.0',install:'Install from vendor',verify:'Check version'}
const management={management:true}
const register=(asset=record,scope=management)=>({action:'register',asset,...scope})
const attach=(projectId,id=record.id)=>({action:'attach',projectId,id})
const list=(scope=management)=>run('asset_status',scope)
const preview=o=>run('asset_preview',o)
const commit=(o,{previewId,expiresAt})=>run('asset_apply',{...o,previewId,expiresAt,confirm:true})
const accept=async o=>commit(o,await preview(o))
async function settings(o){
  const {previewId}=await run('private_preview',o)
  return run('private_apply',{...o,previewId,confirm:true})
}
const grant=(projectId,...grants)=>settings({action:'authorize',projectId,grants})
function fixture(t){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'assets-'))
  function make(name){
    const p=path.join(dir,name)
    fs.mkdirSync(p,{recursive:true})
    return p
  }
  const env={...process.env}
  process.env.TURING_SYNC_HOME=make('sync')
  process.env.TURING_KEEPER_HOME=make('keeper')
  t.after(()=>{
    for(const k of ['TURING_SYNC_HOME','TURING_KEEPER_HOME']){
      if(env[k]===undefined)delete process.env[k]
      else process.env[k]=env[k]
    }
    fs.rmSync(dir,{recursive:true,force:true,maxRetries:3})
  })
  const link=(projectId='A',name=projectId)=>settings({action:'link',projectId,name,sidebarId:'local-'+projectId,
    roots:[make(name)],packages:['turing-sync'],items:[]})
  return {dir,link,make}
}

test('registration is metadata only, references require explicit attach and separate grants',async t=>{
  const {link,dir}=fixture(t)
  await assert.rejects(list({}),/SCOPE_REQUIRED/)
  await accept(register())
  assert.deepEqual((await list()).references,[{id:record.id,projectIds:[]}])
  await link()
  const scope={projectId:'A'}, ref=attach('A')
  await grant('A','sync')
  await assert.rejects(preview({...ref,...management}),/NOT_AUTHORIZED/)
  await grant('A','assets')
  await assert.rejects(list(scope),/NOT_AUTHORIZED/)
  await accept({...ref,...management})
  await grant('A','assets','sync')
  assert.deepEqual((await list(scope)).assets,[record])
  assert.equal((await list(scope)).references,undefined)
  assert.deepEqual((await list()).references,[{id:record.id,projectIds:['A']}])
  await assert.rejects(preview(ref),/ALREADY_ATTACHED/)
  await accept({...ref,action:'detach'})
  await assert.rejects(preview(ref),/UNAVAILABLE/)
  await accept({...ref,...management})
  await settings({action:'remove',projectId:'A',mode:'unmanage'})
  assert.deepEqual((await list()).references[0].projectIds,[])
  assert.deepEqual(fs.readdirSync(path.join(dir,'A')),[])
})

test('no cross-project lookup by ID, stale ownership or grant reuse',async t=>{
  const {link}=fixture(t)
  for(const key of ['A','B']){
    await link(key)
    await grant(key,'assets','sync')
  }
  await accept(register(record,{projectId:'A'}))
  assert.deepEqual((await list({projectId:'A'})).assets,[])
  await assert.rejects(preview(attach('B')),/UNAVAILABLE/)
  const ref=attach('A')
  const ticket=await preview(ref)
  await grant('A','sync')
  await assert.rejects(commit(ref,ticket),/NOT_AUTHORIZED/)
  await grant('A','assets','sync')
  await assert.rejects(commit(ref,ticket),/STALE/)
  await accept(ref)
  assert.deepEqual((await list({projectId:'B'})).assets,[])
  await link('A','another')
  await grant('A','assets','sync')
  await assert.rejects(preview(ref),/UNAVAILABLE/)
  assert.deepEqual((await list()).references[0].projectIds,[])
})

test('relinking a rotated sidebar ID retains references on the exact project but resets grants',async t=>{
  const {link,dir}=fixture(t)
  await link()
  await grant('A','assets','sync')
  await accept(register())
  await accept({...attach('A'),...management})
  await settings({action:'link',projectId:'A',sidebarId:'new-A',name:'A',roots:[path.join(dir,'A')]})
  await assert.rejects(list({projectId:'A'}),/NOT_AUTHORIZED/)
  assert.deepEqual((await list()).references[0].projectIds,['A'])
  await grant('A','assets','sync')
  assert.deepEqual((await list({projectId:'A'})).assets,[record])
})

test('per-operation exclusions are enforced at apply',async t=>{
  const {link}=fixture(t)
  await link()
  await settings({action:'assign',projectId:'A',packages:['turing-sync'],items:['exclude:sync_asset_apply','exclude:sync_asset_status']})
  await grant('A','assets','sync')
  const o=register(record,{projectId:'A'})
  await assert.rejects(commit(o,await preview(o)),/PACKAGE_NOT_ASSIGNED/)
  await assert.rejects(list({projectId:'A'}),/PACKAGE_NOT_ASSIGNED/)
  assert.deepEqual((await list()).assets,[])
})

test('exact review is bounded, deduplicated and rejects unsafe fields',async t=>{
  fixture(t)
  for(const override of [{path:'C:/tool'},{path:'${DEV_ROOT}/wrong'},{path:'${TOOLS_ROOT}/../parent'},
    {path:'${TOOLS_ROOT}/id_rsa'},{path:'${TOOLS_ROOT}/.env'},{source:'https://example.org/?x=3'},
    {name:'a'.repeat(321)},{version:'token=demo'},{verify:'a; b'},{install:'a && b'},{args:[]}]){
    await assert.rejects(preview(register({...record,...override})),/ASSET_/)
  }
  const o=register(), ticket=await preview(o)
  await assert.rejects(commit(o,{...ticket,expiresAt:Date.now()-10}),/CONFIRM_REQUIRED/)
  await assert.rejects(commit(register({...record,version:'2'}),ticket),/STALE/)
  await assert.rejects(run('asset_apply',{...o,previewId:ticket.previewId,expiresAt:ticket.expiresAt}),/CONFIRM_REQUIRED/)
  await commit(o,ticket)
  await assert.rejects(preview(register({...record,id:'TOOL-image'})),/DUPLICATE_ID/)
  await assert.rejects(preview(register({...record,id:'another'})),/DUPLICATE_LOCATION/)
  await assert.rejects(preview(register({...record,id:'other',path:'${TOOLS_ROOT}/Other'})),/DUPLICATE_SOURCE/)
})

test('management is local CLI only. MCP rejects attempts regardless of the client schema',async t=>{
  const {dir}=fixture(t)
  await accept(register())
  const cli=fileURLToPath(new URL('../plugins/turing-sync/sync.mjs',import.meta.url))
  function call(op,input){
    const r=spawnSync(process.execPath,[cli,op],{cwd:dir,input,encoding:'utf8'})
    assert.equal(r.status,0,r.stderr)
    return r.stdout.trim().split('\n').map(line=>JSON.parse(line))
  }
  assert.deepEqual(call('asset_status',JSON.stringify(management))[0].assets,[record])
  const req=[{method:'tools/list'},...['status','preview','apply'].flatMap(op=>[management,{}, {...management,projectId:'A'}]
    .map(args=>({method:'tools/call',params:{name:'sync_asset_'+op,arguments:args}})))]
  const [info,...results]=call('mcp',req.map((r,id)=>JSON.stringify({jsonrpc:'2.0',id,...r})).join('\n')+'\n')
  assert.equal(info.result.tools.length,41)
  assert.ok(!info.result.tools.some(x=>x.name.startsWith('sync_roots_move')))
  for(const {inputSchema} of info.result.tools.filter(x=>x.name.startsWith('sync_asset_'))){
    assert.ok(inputSchema.required.includes('projectId'))
    assert.ok(!Object.hasOwn(inputSchema.properties,'management'))
  }
  for(const r of results){
    assert.equal(r.result.isError,true)
    assert.match(r.result.content[0].text,/ASSET_SCOPE_REQUIRED/)
  }
})

test('private settings never transfer the local catalog or revive detached links',async t=>{
  const {make,link}=fixture(t)
  const folder=make('remote')
  await settings({action:'settings',target:{type:'folder',folder},switches:{projects:true}})
  await link()
  await grant('A','sync','assets')
  await accept(register())
  await accept({...attach('A'),...management})
  const revision=(await list()).revision
  await settings({action:'sync'})
  const body=fs.readFileSync(path.join(folder,'restart-settings-v1.json'),'utf8')
  assert.doesNotMatch(body,/ImageEditor|tool-image|localAssets|Install from vendor/)
  await settings({action:'restore',mode:'fresh'})
  assert.deepEqual((await list()).references[0].projectIds,[])
  await settings({action:'rollback',revision})
  await assert.rejects(list({projectId:'A'}),/NOT_AUTHORIZED/)
  assert.deepEqual((await list()).references[0].projectIds,[])
})
