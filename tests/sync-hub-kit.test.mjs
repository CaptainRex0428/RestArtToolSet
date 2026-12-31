import {test} from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import {spawnSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {contentId} from '../plugins/turing-sync/knowledge-contract.mjs'
import {decode,encodeHub} from '../plugins/turing-sync/hub-git.mjs'
import {validateHubIndex} from '../plugins/turing-sync/template/validate.mjs'

const template = fileURLToPath(new URL('../plugins/turing-sync/template/',import.meta.url))
const kit = path.join(template,'hub-kit.mjs')
assert.ok(fs.statSync(kit).isFile())
const read = file=>fs.readFileSync(file,'utf8')
const empty = '{"schema":1,"items":[]}'
function fixture(t) {
  const temp = fs.realpathSync.native(os.tmpdir())
  const base = fs.mkdtempSync(path.join(temp,'hub-kit-'))
  const root = path.join(base,'offline Hub')
  const env = {...process.env,HOME:base,USERPROFILE:base,CODEX_HOME:path.join(base,'empty'),
    TURING_SYNC_HOME:path.join(base,'sync'),TURING_KEEPER_HOME:path.join(base,'keeper')}
  t.after(()=>{
    assert.equal(path.dirname(base),temp)
    fs.rmSync(base,{recursive:true,force:true,maxRetries:3})
  })
  const run = (action,fail=false,target=root) => {
    const result = spawnSync(process.execPath,[kit,action,target],
      {encoding:'utf8',cwd:base,windowsHide:true,env})
    assert.equal(result.status,fail ? 1 : 0,result.stderr || result.stdout)
    if (fail) {
      assert.equal(result.stdout,'')
      assert.match(result.stderr,/^[A-Z_0-9]+\s*$/)
      return result.stderr.trim()
    }
    return JSON.parse(result.stdout)
  }
  const hub = path.join(root,'site','hub')
  return {base,root,run,hub,native:path.join(root,'native.json'),extra:path.join(root,'entries.json'),
    json:path.join(hub,'index.json'),page:path.join(hub,'index.html')}
}

test('standalone HTML embeds the same browser validator without importing a local module',async()=>{
  const block = read(path.join(template,'validate.mjs')).match(/\/\/ BEGIN HUB VALIDATOR[\s\S]+?\/\/ END HUB VALIDATOR/)[0]
  assert.ok(read(path.join(template,'index.html')).replaceAll('\r','').includes(block.replaceAll('\r','')))
  assert.deepEqual(await validateHubIndex(empty),[])
  for (const bad of [empty+'\n','\uFEFF'+empty,' '.repeat(4194305),JSON.stringify({schema:1,items:Array(5001).fill({})})])
    await assert.rejects(validateHubIndex(bad))
})

test('two inputs produce only the standalone public page and a stable Sync-readable index',async t=>{
  const {run,root,base,hub,json,page,extra} = fixture(t)
  const demo = run('demo')
  assert.deepEqual(fs.readdirSync(base),[path.basename(root)])
  assert.equal(demo.items,5)
  assert.equal(demo.page,page)
  assert.deepEqual(fs.readdirSync(hub).sort(),['index.html','index.json'])
  assert.doesNotMatch(read(page),/__HUB_|demo-studio|demo-lab/)
  const raw = read(json), rows = decode(raw)
  assert.deepEqual(await validateHubIndex(raw),rows)
  assert.equal(new Set(rows.map(r=>r.projectId+'/'+r.entry.knowledgeId)).size,4)
  const revised = rows.find(r=>r.entry.version===2)
  assert.equal(rows.find(r=>r.id===revised.entry.supersedes).projectId,revised.projectId)
  run('demo',true)
  assert.equal(run('check').sha256,demo.sha256)
  fs.writeFileSync(extra,raw)
  assert.equal(run('build').changed,false)
  assert.equal(read(json),raw)
  assert.equal(run('rollback',true),'HUB_NO_BACKUP')
})

test('one-step rollback restores the last changed build and preserves editable inputs',t=>{
  const {run,native,extra,json} = fixture(t)
  const first = run('demo')
  const original = read(json)
  fs.writeFileSync(native,'[]')
  assert.equal(run('check',true),'HUB_STALE')
  const second = run('build')
  assert.equal(second.items,1)
  assert.equal(run('build').changed,false)
  assert.equal(run('rollback').sha256,first.sha256)
  assert.equal(read(native),'[]')
  assert.equal(read(json),original)
  assert.equal(run('rollback',true),'HUB_NO_BACKUP')
  assert.equal(run('build').sha256,second.sha256)
  fs.writeFileSync(extra,empty)
  assert.equal(run('build').items,0)
  assert.equal(read(json),encodeHub([]))
  assert.equal(run('rollback').sha256,second.sha256)
})

test('rejects conflicts, duplicate fields, private drafts, missing links, invalid UTF-8 and leaked metadata',t=>{
  const {run,json,native,extra} = fixture(t)
  run('demo')
  const original = read(json), journal = read(extra)
  const [a,b] = JSON.parse(read(native))
  const changed = fields=>({...a,entry:{...a.entry,...fields}})
  for (const data of [[b],[a,changed({title:'different'})],[a,changed({supersedes:'f'.repeat(64),version:2})],
    [changed({visibility:'private'})],[changed({visibility:'shared'})],[changed({level:'draft'})],
    [changed({validation:'unverified'})],[changed({source:'file:///example'})],[changed({body:'token=EXAMPLE_KEY'})],
    [changed({title:'<script>bad</script>'})],[changed({related:['missing']})],[changed({internal:'EXAMPLE_KEY'})],
    [{...a,internal:true}]]) {
    fs.writeFileSync(native,JSON.stringify(data))
    run('build',true)
  }
  for (const bad of [JSON.stringify([a]).replace('"visibility":','"visibility":"private","visibility":'),
    Buffer.from([91,0xff,93]),Buffer.alloc(4194305)]) {
    fs.writeFileSync(native,bad)
    run('build',true)
  }
  fs.writeFileSync(native,'[]')
  for (const bad of [journal+'\n','\uFEFF'+journal,journal.replace('demo-studio','demo-lab')]) {
    fs.writeFileSync(extra,bad)
    run('build',true)
  }
  assert.equal(read(json),original)
})

test('browser checks canonical order, hashes, cross-project history and legacy note and asset records',async t=>{
  const {run,json} = fixture(t)
  run('demo')
  const rows = decode(read(json))
  const pack = items=>JSON.stringify({schema:1,items:items.sort((a,b)=>a.id.localeCompare(b.id))})
  const row = (entry,projectId='demo')=>({id:contentId(projectId,entry),projectId,entry})
  const note = row({type:'note',eventId:'e1',kind:'decision',summary:'Demo',evidence:['docs/readme.md']})
  const asset = row({type:'asset',kind:'skill',id:'demo-web-check',version:null,digest:'a'.repeat(64)})
  assert.deepEqual(await validateHubIndex(pack([note,asset])),decode(pack([note,asset])))
  const prior = rows.find(r=>r.projectId==='demo-lab')
  const revised = rows.find(r=>r.entry.version===2)
  const mismatched = row({...revised.entry,supersedes:prior.id},revised.projectId)
  for (const bad of [[{...note,id:'0'.repeat(64)}],[{...asset,secret:true}],[asset,asset],[prior,mismatched],
    [note,row({...note.entry,summary:'Conflict'})],[row({...prior.entry,visibility:'private'})],
    [row({...note.entry,evidence:['../bad']})],[row({...asset.entry,digest:'broken'})]]) {
    await assert.rejects(validateHubIndex(pack(bad)))
  }
  await assert.rejects(validateHubIndex(JSON.stringify({schema:1,items:rows.reverse()})))
})

test('Git reads allow plain text and distinct asset digests while site outputs enforce publication rules',async t=>{
  const {run,native,json,extra} = fixture(t)
  run('demo')
  const record = (entry,projectId='example')=>({id:contentId(projectId,entry),projectId,entry})
  const encode = items=>JSON.stringify({schema:1,items:items.sort((a,b)=>a.id.localeCompare(b.id))})
  const article = decode(read(json)).find(r=>r.projectId==='demo-lab').entry
  const asset = {type:'asset',kind:'skill',id:'example',version:'1',digest:'a'.repeat(64)}
  const snapshots = encode([record(asset),record({...asset,digest:'b'.repeat(64)})])
  fs.writeFileSync(native,'[]')
  fs.writeFileSync(extra,snapshots)
  assert.equal(run('build').items,2)
  assert.deepEqual(await validateHubIndex(read(json)),decode(snapshots))
  for (const fields of [{body:'Use <img> for images'},{source:'docs/.env'}]) {
    const entry = {...article,...fields}
    const raw = encode([record(entry)])
    assert.deepEqual(await validateHubIndex(raw),decode(raw))
    fs.writeFileSync(extra,raw)
    run('build',true)
    fs.writeFileSync(extra,empty)
    fs.writeFileSync(native,JSON.stringify([{projectId:'captainrex-hub',entry}]))
    run('build',true)
    fs.writeFileSync(native,'[]')
    assert.equal(read(json),encodeHub(decode(snapshots)))
  }
  const reserved = record(article,'captainrex-hub')
  fs.writeFileSync(extra,encode([reserved]))
  run('build',true)
  fs.writeFileSync(extra,empty)
  fs.writeFileSync(native,JSON.stringify([{projectId:reserved.projectId,entry:article}]))
  assert.equal(run('build').items,1)
  assert.deepEqual(await validateHubIndex(read(json)),[reserved])
  await assert.rejects(validateHubIndex(encode([record(article),record({...article,title:'conflict'})])))
  await assert.rejects(validateHubIndex(encode([record(article),
    record({...article,version:2,supersedes:'f'.repeat(64)})])))
})

test('ownership checks protect unknown files, user edits, locks and external paths',t=>{
  const {run,root,base,native,json,page,hub} = fixture(t)
  run('demo')
  const original = read(json)
  const foreign = path.join(hub,'personal.txt')
  fs.writeFileSync(foreign,'untouched')
  assert.equal(run('build',true),'HUB_OUTPUT')
  assert.equal(read(foreign),'untouched')
  fs.unlinkSync(foreign)
  const external = path.join(base,'external')
  fs.linkSync(native,external)
  assert.equal(run('build',true),'HUB_FILE')
  fs.unlinkSync(external)
  fs.symlinkSync(root,external,process.platform==='win32'?'junction':'dir')
  run('build',true,external)
  run('build',true,'../outside')
  fs.writeFileSync(page,'change')
  assert.equal(run('build',true),'HUB_DRIFT')
  assert.equal(read(page),'change')
  assert.equal(read(json),original)
  const lock = path.join(root,'.hub-kit.lock')
  fs.writeFileSync(lock,'held')
  run('build',true)
  assert.equal(read(lock),'held')
})
