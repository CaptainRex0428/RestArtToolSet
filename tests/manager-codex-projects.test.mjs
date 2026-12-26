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
 db.prepare('INSERT INTO projects VALUES (?,?,?,?,?,?)').run('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','RestArtEducation','{}',0,0,0)
 db.prepare('INSERT INTO projects VALUES (?,?,?,?,?,?)').run('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','BellaLib','{}',1,0,0)
 db.prepare('INSERT INTO project_roots VALUES (?,?,?)').run('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',0,'E:\\BaiduSync\\BaiduSyncdisk\\RestArtEducation')
 db.prepare('INSERT INTO project_roots VALUES (?,?,?)').run('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',1,'E:\\BaiduSync\\BaiduSyncdisk\\TuringDigiArt')
 db.prepare('INSERT INTO project_roots VALUES (?,?,?)').run('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',0,'E:\\Private\\BellaLib')
 db.close()
 return dir
}

test('Manager reads Codex project metadata automatically without opening project files',async t=>{
 const dir=fixture(t)
 const snapshot=discoverCodexProjects({home:dir})
 assert.deepEqual(snapshot.projects.map(p=>p.label),['RestArtEducation','BellaLib'])
 assert.deepEqual(snapshot.projects[0].rootPaths,['E:\\BaiduSync\\BaiduSyncdisk\\RestArtEducation','E:\\BaiduSync\\BaiduSyncdisk\\TuringDigiArt'])
})

test('Codex project IDs keep projects independent when roots overlap',t=>{
 const dir=fixture(t)
 const db=new DatabaseSync(path.join(dir,'state_5.sqlite'))
 db.prepare('INSERT INTO projects VALUES (?,?,?,?,?,?)').run('cccccccc-cccc-4ccc-8ccc-cccccccccccc','Shared Root','{}',2,0,0)
 db.prepare('INSERT INTO project_roots VALUES (?,?,?)').run('cccccccc-cccc-4ccc-8ccc-cccccccccccc',0,'E:\\BaiduSync\\BaiduSyncdisk\\RestArtEducation')
 db.close()
 const snapshot=discoverCodexProjects({home:dir})
 assert.equal(snapshot.projects.length,3)
 assert.equal(snapshot.projects.filter(p=>p.rootPaths.includes('E:\\BaiduSync\\BaiduSyncdisk\\RestArtEducation')).length,2)
})

test('non-UUID Codex project IDs are preserved exactly',t=>{
 const dir=fixture(t)
 const db=new DatabaseSync(path.join(dir,'state_5.sqlite'))
 db.prepare('INSERT INTO projects VALUES (?,?,?,?,?,?)').run('codex-project-custom-id','Custom ID','{}',2,0,0)
 db.prepare('INSERT INTO project_roots VALUES (?,?,?)').run('codex-project-custom-id',0,'E:\\Private\\CustomProject')
 db.close()
 const snapshot=discoverCodexProjects({home:dir})
 assert.equal(snapshot.projects.find(p=>p.label==='Custom ID')?.projectId,'codex-project-custom-id')
})
