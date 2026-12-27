import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {DatabaseSync} from 'node:sqlite'
import {discoverCodexProjects} from '../plugins/turing-manager/codex-projects.mjs'

function fixture(t){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'manager-codex-projects-'))
 t.after(()=>{
  fs.rmSync(dir,{recursive:true,force:true})
 })
 const db=new DatabaseSync(path.join(dir,'state_5.sqlite'))
 db.exec('CREATE TABLE projects (id TEXT PRIMARY KEY,name TEXT NOT NULL,metadata TEXT NOT NULL,position INTEGER NOT NULL,created_at_ms INTEGER NOT NULL,updated_at_ms INTEGER NOT NULL); CREATE TABLE project_roots (project_id TEXT NOT NULL,position INTEGER NOT NULL,path TEXT NOT NULL,PRIMARY KEY(project_id,position));')
 db.prepare('INSERT INTO projects VALUES (?,?,?,?,?,?)').run('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','Alpha','{}',0,0,0)
 db.prepare('INSERT INTO projects VALUES (?,?,?,?,?,?)').run('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','Beta','{}',1,0,0)
 db.prepare('INSERT INTO project_roots VALUES (?,?,?)').run('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',0,path.join(dir,'alpha'))
 db.prepare('INSERT INTO project_roots VALUES (?,?,?)').run('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',1,path.join(dir,'alpha-extra'))
 db.prepare('INSERT INTO project_roots VALUES (?,?,?)').run('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',0,path.join(dir,'beta'))
 db.close()
 return dir
}

test('Manager reads Codex project metadata automatically without opening project files',async t=>{
 const dir=fixture(t)
 const snapshot=discoverCodexProjects({home:dir})
 assert.deepEqual(snapshot.projects.map(p=>p.label),['Alpha','Beta'])
 assert.deepEqual(snapshot.projects[0].rootPaths,[path.join(dir,'alpha'),path.join(dir,'alpha-extra')])
})

test('Codex project IDs keep projects independent when roots overlap',t=>{
 const dir=fixture(t)
 const db=new DatabaseSync(path.join(dir,'state_5.sqlite'))
 db.prepare('INSERT INTO projects VALUES (?,?,?,?,?,?)').run('cccccccc-cccc-4ccc-8ccc-cccccccccccc','Shared Root','{}',2,0,0)
 db.prepare('INSERT INTO project_roots VALUES (?,?,?)').run('cccccccc-cccc-4ccc-8ccc-cccccccccccc',0,path.join(dir,'alpha'))
 db.close()
 const snapshot=discoverCodexProjects({home:dir})
 assert.equal(snapshot.projects.length,3)
 assert.equal(snapshot.projects.filter(p=>p.rootPaths.includes(path.join(dir,'alpha'))).length,2)
})

test('non-UUID Codex project IDs are preserved exactly',t=>{
 const dir=fixture(t)
 const db=new DatabaseSync(path.join(dir,'state_5.sqlite'))
 db.prepare('INSERT INTO projects VALUES (?,?,?,?,?,?)').run('codex-project-custom-id','Custom ID','{}',2,0,0)
 db.prepare('INSERT INTO project_roots VALUES (?,?,?)').run('codex-project-custom-id',0,path.join(dir,'custom'))
 db.close()
 const snapshot=discoverCodexProjects({home:dir})
 assert.equal(snapshot.projects.find(p=>p.label==='Custom ID')?.projectId,'codex-project-custom-id')
})

test('one invalid registry row does not break bootstrap, while malformed host input is rejected',async t=>{
 const {workspaceManager,projectSnapshot}=await import('../plugins/turing-manager/workspace.mjs')
 const {mergeCodexSnapshots}=await import('../plugins/turing-manager/codex-projects.mjs')
 const dir=fixture(t)
 const db=new DatabaseSync(path.join(dir,'state_5.sqlite'))
 for(const [i,id] of ['unsafe/path','团队:Demo 1@local','团队:demo 1@local'].entries()){
  db.prepare('INSERT INTO projects VALUES (?,?,?,?,?,?)').run(id,'Custom','{}',i+2,0,0)
  db.prepare('INSERT INTO project_roots VALUES (?,?,?)').run(id,0,path.join(dir,'test-'+i))
 }
 db.close()
 const snapshot=mergeCodexSnapshots(discoverCodexProjects({home:dir}))
 const ws=workspaceManager({runtime:()=>null,cli:async()=>{throw Error('unexpected CLI')}})
 assert.equal(ws.receive(snapshot),4)
 const {sidebar}=await ws.run({op:'sidebar'})
 assert.equal(sidebar.skipped,1)
 assert.deepEqual(sidebar.projects.slice(2).map(p=>p.projectId),['团队:Demo 1@local','团队:demo 1@local'])
 for(const projectId of ['unsafe/path','bad\nkey',' '.repeat(3),'x'.repeat(161)]){
  const invalid={schemaVersion:2,projects:[{...sidebar.projects[0],projectId}]}
  assert.throws(()=>projectSnapshot(invalid),/SIDEBAR/)
  assert.throws(()=>ws.receive(invalid),/SIDEBAR/)
 }
})
