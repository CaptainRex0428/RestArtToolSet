import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {fileURLToPath} from 'node:url'
import {join} from 'node:path'
import {fingerprint} from '../plugins/turing-sync/installed.mjs'
import {checkedIndex} from '../plugins/turing-sync/skill-index.mjs'
import {approvedItems} from '../plugins/turing-sync/pack-state.mjs'
const base=fileURLToPath(new URL('../plugins/turing-three-d/',import.meta.url))
const sha=b=>createHash('sha256').update(b).digest('hex')
const keys=['turingta-author','turingta-history','turingta-engine','turingta-recovery']
test('project approval is per added capability, including authoring and restoration',()=>{
 const id='turing-three-d'
 for(const key of keys){
  const p={items:['skill:'+key],packages:[],approvedSkills:{[id]:[key]}}
  assert.deepEqual(approvedItems(p,id),[key])
  assert.deepEqual(approvedItems({...p,items:['skill:'+key,'exclude:'+key]},id),[])
 }
})
test('all TA historical ranges round-trip through the actual installable plugin',()=>{
 assert.match(fingerprint(base),/^[a-f0-9]{64}$/)
 const index=checkedIndex(base)
 for(const skillId of keys.slice(0,3)){
  const files=index.skills.find(s=>s.skillId===skillId).files
  const root=join(base,'skills',skillId)
  const rows=JSON.parse(readFileSync(join(root,'references/sources.json'),'utf8'))
  assert.ok(rows.length>=3)
  for(const row of rows){
   const file=files.find(f=>f.path===row.path)
   assert.ok(file)
   const buf=Buffer.from(readFileSync(join(root,row.path),'utf8').replaceAll('\r\n','\n'))
   assert.equal(sha(buf),file.sha256)
   assert.equal(sha(buf.subarray(row.offset,row.offset+row.length)),row.sha256)
   assert.ok(row.sources.every(([key,sig])=>['project','workspace','release'].includes(key)&&/^[a-f0-9]{64}$/.test(sig)))
  }
 }
 const scripts=id=>index.skills.find(s=>s.skillId===id).files.filter(f=>f.path.startsWith('scripts/')).map(f=>f.path)
 assert.deepEqual(scripts(keys[0]).sort(),['scripts/launch.py','scripts/material_job.py'])
 assert.equal(scripts(keys[3]).length,5)
})
