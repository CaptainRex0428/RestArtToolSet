import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import {join,sep} from 'node:path'
import {fileURLToPath} from 'node:url'
import {execFileSync,spawnSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {checkedIndex,matchRefs} from '../plugins/turing-sync/skill-index.mjs'
import {approvedItems} from '../plugins/turing-sync/pack-state.mjs'
import {archive} from '../plugins/turing-export/archive.mjs'
import {currentTemplate} from '../plugins/turing-sync/agent-projection.mjs'
import {plan} from '../plugins/turing-mcp/routing.mjs'

const plugins=fileURLToPath(new URL('../plugins/',import.meta.url))
const indexes=new Map()
for(const id of fs.readdirSync(plugins)){
  const dir=join(plugins,id)
  if(fs.existsSync(join(dir,'pack.json')))indexes.set(id,checkedIndex(dir))
}
const catalog=[...indexes.values()].flatMap(index=>index.skills.map(({skillId,description,fingerprint,files})=>({
  pluginId:index.pluginId,pluginVersion:index.version,skillId,description,fingerprint,
  agents:files.filter(f=>currentTemplate(index.pluginId,skillId,f.template)).map(f=>({agentId:f.template.name,description:f.template.description,version:f.template.version,sha256:f.sha256}))
})))
const jobs=[
  ["turing-development","development-method-repository-check","检查仓库完整性","2872c000a80b7b54bb2afbca9e529cbaed5454e8ec64a7c90e4dcaebfa72608b"],
  ["turing-operations","governance-method-conflict-review","核对多来源冲突","0a3600820130fdd2bbb1ce712f084c949bab3e148451a2562b980436d48a4af2"],
  ["turing-design","image-method-sprite-audit","检查精灵帧透明","9cd37f94591cca963eec5c816a52d8f6f65cb3505c36fc36addaa109de9d2d6a"],
  ["turing-media","audio-method-game-loops","检查游戏音频循环","92d53e2198ac699bd003338d4d96f6196709a00e37b921389ba82837c7c71703"],
  ["turing-development","web-method-acceptance","网站本地验收","6d3c00b139bf86b53fde5049ca9a047a55d8741b03b91ae1998fcec52c47e364"],
  ["turing-development","ai-engineering-method-stage-approval","检查分段计费审批","d975cd558f7e699d43865a54f0c89c93e2204a0d44a1b0a645e82f4a52e406ea"],
  ["turing-education","exam-method-question-boundaries","检查题目拆分","3f22e63d9114996f00a0a587c104ea77775de33be7299bf2b1581993206a5746"],
  ["turing-design","design-method-spatial-review","检查空间视线与动线","44b3254bcffa9c497318122eb65c1efc841f6e22bca0abb7c3d63a16c135e244"],
  ["turing-education","education-method-learning-diagnosis","检查学习诊断","72d49e8e158bc4fa80489ef5cdf977debf562e855140b28287f2ba46b79f5f13"],
  ["turing-gamer","game-release-method-web-delivery","检查游戏 ZIP 展开限额","782b18e99e3496a6ae21be163ab2d2055fa57ba5554dcfd28666285d97ca1f58"]
]
function readExample([pkg,id,query,sha]){
  const name=pkg==='turing-gamer'?'archive':'method'
  const file=join(plugins,pkg,'skills',id,'references',name+'-examples.md')
  const doc=fs.readFileSync(file,'utf8').replaceAll('\r\n','\n')
  const code=doc.match(/^```js\n([\s\S]*?)^```$/m)?.[1]
  assert.equal(createHash('sha256').update(code).digest('hex'),sha,query)
  return code
}
const pick=(query,list=catalog)=>plan(query,list).tasks.map(t=>t.skillId)
for(const job of jobs){
  const [pkg,id,query]=job
  test(query+' · scoped evidence and pinned synthetic examples',async()=>{
    const scope={packages:[],items:['skill:'+id],approvedSkills:{[pkg]:[id]}}
    const index=indexes.get(pkg)
    assert.deepEqual(approvedItems(scope,pkg),[id])
    assert.deepEqual(approvedItems({...scope,approvedSkills:{}},pkg),[])
    assert.ok(!approvedItems({...scope,items:['exclude:'+id]},pkg).includes(id))
    assert.deepEqual(pick(query),[id])
    assert.ok(!pick(query,catalog.filter(v=>v.skillId!==id)).includes(id))
    assert.ok(index.skills.find(s=>s.skillId===id).files.length>=3)
    assert.deepEqual(matchRefs(index,id,()=>false),[])
    const dir=join(plugins,pkg,'skills',id)
    const exported=new Map()
    for(const name of fs.readdirSync(dir,{recursive:true})){
      const target=join(dir,name)
      if(fs.statSync(target).isFile())exported.set([pkg,'skills',id,...name.split(sep)].join('/'),fs.readFileSync(target,'utf8'))
    }
    assert.ok(archive(exported).length>0)
    const source=readExample(job)
    await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'))
  })
}
test('combined requests select independent owners, including a read-only web reviewer',()=>{
  const q='检查仓库完整性和网站本地验收'
  const result=plan(q,catalog)
  assert.deepEqual(pick(q),[jobs[0][1],jobs[4][1]])
  const reviewer=result.tasks[1]
  assert.equal(reviewer.agent.agentId,'web-acceptance-reviewer')
  assert.equal(reviewer.agent.version,1)
  assert.equal(reviewer.readOnly,true)
  assert.deepEqual(pick('检查精灵帧透明和游戏音频循环'),[jobs[2][1],jobs[3][1]])
  assert.deepEqual(pick('检查题目拆分和学习诊断'),[jobs[6][1],jobs[8][1]])
  assert.deepEqual(pick('检查题目拆分，不要学习诊断'),[jobs[6][1]])
})
test('read-only Git audit checks a real local fixture without executing source',t=>{
  const dir=fs.mkdtempSync(join(os.tmpdir(),'repo-check-'))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true,maxRetries:3}))
  const root=join(dir,'sample'),entry=join(dir,'audit.mjs')
  fs.mkdirSync(join(root,'src'),{recursive:true})
  fs.writeFileSync(entry,readExample(jobs[0]))
  const git=(...args)=>execFileSync('git',args,{cwd:root,windowsHide:true,env:{...process.env,GIT_ALLOW_PROTOCOL:'file'}})
  const write=(name,body)=>fs.writeFileSync(join(root,name),body)
  git('init','-q')
  write('release.json',JSON.stringify(['src/main.mjs','src/value.mjs']))
  write('src/main.mjs',"import './value.mjs'\nthrow Error('must not execute')")
  write('src/value.mjs','export const value=1')
  write('.gitignore','src/generated.mjs\n')
  git('add','--','src','release.json','.gitignore')
  const run=(status=1,file='release.json')=>{
    const args=[entry,'--inspect',root,file,'src']
    const result=spawnSync(process.execPath,args,{cwd:dir,encoding:'utf8',windowsHide:true})
    assert.equal(result.status,status,result.stderr)
    return status===2?[]:JSON.parse(result.stdout).map(r=>r.kind)
  }
  const before=git('ls-files','--stage')
  assert.deepEqual(run(0),[])
  write('src/main.mjs',"import './absent.mjs'")
  write('src/generated.mjs','throw Error()')
  write('src/local.js','export default 0')
  write('release.json',JSON.stringify(['src/main.mjs','src/generated.mjs']))
  assert.deepEqual(run().sort(),['dangling','release-gap','untracked'])
  run(2,'../release.json')
  write('release.json',JSON.stringify(['../outside/data.js']))
  run(2)
  fs.mkdirSync(join(dir,'outside'))
  fs.writeFileSync(join(dir,'outside','data.js'),'export const n=1')
  fs.symlinkSync(join(dir,'outside'),join(root,'src','linked'),process.platform==='win32'?'junction':'dir')
  write('release.json',JSON.stringify(['src/linked/data.js']))
  run(2)
  assert.deepEqual(git('ls-files','--stage'),before)
})

test('website review keeps selected checks, viewport, page and build independent',async()=>{
  const {sitePlan}=await import('data:text/javascript;base64,'+Buffer.from(readExample(jobs[4])).toString('base64'))
  const input={build:'r1',pages:[{path:'/a',expected:'opened'},{path:'/b',expected:'closed'}],
    sizes:[[360,800],[1200,900]],checks:['interaction','layout'],records:[]}
  const tasks=sitePlan(input)
  assert.equal(tasks.length,8)
  const records=tasks.map(({key,path})=>({key,evidence:'local',observed:path==='/a'?'opened':'closed',overflow:0}))
  const run=(rows,patch={})=>sitePlan({...input,records:rows,...patch}).map(t=>t.status)
  assert.deepEqual(run(records),Array(8).fill('pass'))
  assert.deepEqual(run(records,{build:'r2'}),Array(8).fill('pending'))
  assert.deepEqual(run(records,{checks:['interaction']}),Array(4).fill('pass'))
  assert.equal(run([...records,records[0]])[0],'conflict')
  records[0].observed='closed'
  records[1].overflow=1
  records[2].evidence=' '
  assert.deepEqual(run(records).slice(0,4),['fail','fail','pending','pass'])
})
