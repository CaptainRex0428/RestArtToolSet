import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import {fileURLToPath,pathToFileURL} from 'node:url'
import {spawnSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {buildIndex} from '../plugins/turing-sync/skill-index.mjs'
import {run as sync} from '../plugins/turing-sync/sync.mjs'

const repository=fileURLToPath(new URL('../',import.meta.url))
const sha=value=>createHash('sha256').update(value).digest('hex')
const slug='mesh-lab',projectId='example-studio',pack='turing-three-d',owner='three-d-model-review'
const parameters={name:slug,version:'1.0.0',displayName:'学生质检助手',select:[pack+'/'+owner]}
const apply=p=>({...p.input,confirm:true,expiresAt:p.expiresAt,previewId:p.previewId})
const read=file=>JSON.parse(fs.readFileSync(file,'utf8'))
function write(file,body){
  fs.mkdirSync(path.dirname(file),{recursive:true})
  fs.writeFileSync(file,typeof body==='string'?body:JSON.stringify(body))
}

async function fixture(t,extra=[]){
  const tmp=fs.realpathSync.native(os.tmpdir()),base=fs.mkdtempSync(path.join(tmp,'export-'))
  const old={...process.env}
  for(const key of ['CODEX_HOME','TURING_SYNC_HOME','TURING_KEEPER_HOME','HOME','USERPROFILE','TOOLS_ROOT','DEV_ROOT']){
    process.env[key]=path.join(base,key)
    fs.mkdirSync(process.env[key])
  }
  t.after(()=>{
    for(const key of Object.keys(process.env))if(!(key in old))delete process.env[key]
    Object.assign(process.env,old)
    assert.equal(path.dirname(base),tmp)
    fs.rmSync(base,{recursive:true,force:true,maxRetries:3})
  })
  const home=process.env.CODEX_HOME,market=path.join(home,'.tmp/marketplaces/restart-toolset')
  const root=path.join(base,'studio'),scope={root,projectId}
  fs.mkdirSync(root)
  const packages=['turing-export',pack,'turing-gamer','turing-development',...extra]
  const listing='.agents/plugins/marketplace.json'
  const doc=read(path.join(repository,listing))
  doc.plugins=doc.plugins.filter(p=>packages.includes(p.name))
  write(path.join(market,listing),doc)
  write(path.join(home,'config.toml'),'[marketplaces.restart-toolset]\nsource_type = "git"\nsource = "CaptainRex0428/RestArtToolSet"\nref = "main"\n'+
    packages.map(id=>'[plugins."'+id+'@restart-toolset"]\nenabled = true\n').join(''))
  const cache={},source={}
  for(const id of packages){
    const dir=path.join(repository,'plugins',id)
    const {version}=read(path.join(dir,'.codex-plugin/plugin.json'))
    source[id]=path.join(market,'plugins',id)
    fs.cpSync(dir,source[id],{recursive:true})
    cache[id]=path.join(home,'plugins/cache/restart-toolset',id,version)
    if(id===pack){
      const base=path.join(source[id],'skills',owner)
      for(const role of ['inspector','separate'])for(const v of [1,2]){
        write(path.join(base,'references/agent-templates',role,'v'+v+'.toml.txt'),
          'name = "'+role+'"\ndescription = "拓扑检查"\ndeveloper_instructions = \x27\x27\x27\n'+
          (v===1?'old-template':'核对 skill:turing-gamer/turing-game-dev。')+'\n\x27\x27\x27\n')
      }
      write(path.join(base,'notes.txt'),'unlisted data')
      write(path.join(source[id],'skill-index.json'),buildIndex(source[id]))
    }
    fs.cpSync(source[id],cache[id],{recursive:true})
  }
  const save=async input=>{
    const {previewId}=await sync('private_preview',input)
    return sync('private_apply',{...input,previewId,confirm:true})
  }
  await save({action:'link',projectId,sidebarId:'demo',name:'Example',roots:[root],packages})
  const grant=(grants=['export','packs'])=>save({action:'authorize',projectId,grants})
  await grant()
  const {run}=await import(pathToFileURL(path.join(cache['turing-export'],'bundle.mjs')))
  const invoke=(op,args={})=>run(op,{...scope,...args})
  return {base,scope,invoke,cache,source,save,grant}
}

// Decode only the STORE records produced by archive.mjs, with no filesystem extraction.
function unpack(zip){
  const bytes=fs.readFileSync(zip),files=new Map()
  let offset=0
  while(bytes.readUInt32LE(offset)===0x04034b50){
    const len=bytes.readUInt32LE(offset+18),start=offset+30
    const end=start+bytes.readUInt16LE(offset+26)
    files.set(bytes.toString('utf8',start,end),bytes.toString('utf8',end,end+len))
    offset=end+len
  }
  assert.equal(bytes.readUInt32LE(offset),0x02014b50)
  return files
}

test('export from a standalone cache via MCP, relocate the selected files, reuse the recipe without shipping it',async t=>{
  const {base,scope,invoke,cache}=await fixture(t)
  const calls=['list','preview'].map((op,id)=>JSON.stringify({id,method:'tools/call',
    params:{name:'export_'+op,arguments:op==='list'?scope:{...scope,...parameters}}}))
  const dir=cache['turing-export']
  const server=read(path.join(dir,'.mcp.json')).mcpServers.turing_export
  assert.deepEqual(server,{command:'node',cwd:'.',args:['./export.mjs','mcp']})
  const serverEntry=path.join(dir,server.args[0])
  assert.ok(fs.lstatSync(serverEntry).isFile())
  const child=spawnSync(process.execPath,[serverEntry,server.args[1]],
    {input:calls.join('\n')+'\n',cwd:base,encoding:'utf8',windowsHide:true})
  assert.equal(child.status,0,child.stderr)
  const [list,preview]=child.stdout.trim().split('\n').map(line=>{
    const result=JSON.parse(line).result
    assert.ok(!result.isError,result.content[0].text)
    return JSON.parse(result.content[0].text)
  })
  assert.ok(list.items.some(x=>x.key===pack+'/'+owner+'/inspector'&&x.version===2))
  assert.ok(!JSON.stringify(list).includes('developer_instructions'))
  assert.ok(!fs.existsSync(path.join(scope.root,'turing-exports')))
  assert.deepEqual(preview.addedDependencies,[])
  assert.equal(preview.sha256,invoke('preview',parameters).sha256)
  const saved=invoke('apply',apply(preview))
  assert.equal(sha(fs.readFileSync(saved.zip)),preview.sha256)
  assert.throws(()=>invoke('apply',apply(preview)),/EXPORT_EXISTS/)
  const files=unpack(saved.zip)
  const entry=slug+'/plugins/'+slug+'/skills/'+owner+'/SKILL.md'
  assert.match(files.get(entry),/当前任务的授权/)
  assert.doesNotMatch(files.get(entry),/pack_resolve/)
  assert.ok(fs.readFileSync(path.join(cache[pack],'skills',owner,'SKILL.md'),'utf8').includes('pack_resolve'))
  const manifest=JSON.parse(files.get(slug+'/manifest.json'))
  for(const {file,sha256} of manifest.members)assert.equal(sha(files.get(slug+'/'+file)),sha256)
  assert.equal(JSON.parse(files.get(slug+'/.agents/plugins/marketplace.json')).plugins.length,1)
  assert.doesNotMatch([...files].flat().join('\n'),/recipe.json|unlisted data|\.toml|old-template|example-studio|three-d-material-review/)
  const repeat={name:slug,version:'1.1.0',previousVersion:'1.0.0'}
  assert.deepEqual(invoke('list',{plans:true,query:'质检'}).plans,[{name:slug,version:'1.0.0',displayName:parameters.displayName}])
  const update=invoke('preview',repeat)
  assert.deepEqual(update.diff,{from:'1.0.0',added:[],removed:[],changed:[]})
  assert.equal(invoke('apply',apply(update)).version,'1.1.0')
  write(saved.recipe,{...read(saved.recipe),scope:sha('another project')})
  assert.deepEqual(invoke('list',{plans:true}).plans.map(p=>p.version),['1.1.0'])
  assert.throws(()=>invoke('preview',{...repeat,version:'2.0.0'}),/EXPORT_RECIPE_UNAVAILABLE/)
})

test('Design exports a single approved method with its references and omits the excluded method',async t=>{
  const pluginId='turing-design',first='design-stanford-thinking',other='design-double-diamond'
  const {invoke,save,grant}=await fixture(t,[pluginId])
  const methods=()=>invoke('list').items.filter(s=>s.pluginId===pluginId).map(s=>s.skillId).sort()
  const workflows=['turing-design','turing-writing','turing-image','turing-presentation',
    'design-method-spatial-review','image-method-cover-crops','image-method-sprite-audit','presentation-method-demo-timeline']
  assert.deepEqual(methods(),[other,first,...workflows].sort())
  await save({action:'assign',projectId,packages:['turing-export',pluginId],items:[other,...workflows].map(k=>'exclude:'+k)})
  await grant()
  assert.deepEqual(methods(),[first])
  const input={...parameters,name:'design-lab',displayName:'原型验证',select:[pluginId+'/'+first]}
  const preview=invoke('preview',input)
  assert.deepEqual(preview.addedDependencies,[])
  const files=unpack(invoke('apply',apply(preview)).zip)
  const folder='design-lab/plugins/design-lab/skills/'
  assert.deepEqual([...files.keys()].filter(p=>p.startsWith(folder)).sort(),
    ['SKILL.md','references/example.md','references/fieldwork.md'].map(f=>folder+first+'/'+f))
  assert.doesNotMatch([...files.values()].join('\n'),/design-double-diamond|pack_resolve|projectId/)
})

test('selecting a static role recursively includes its owner and authorized cross-pack dependency only',async t=>{
  const {invoke,save,grant}=await fixture(t)
  const select=[pack+'/'+owner+'/inspector'],input={...parameters,select}
  const preview=invoke('preview',input)
  assert.deepEqual(preview.addedDependencies,[pack+'/'+owner,'turing-gamer/turing-game-dev'])
  const files=unpack(invoke('apply',apply(preview)).zip)
  const role=files.get(slug+'/plugins/'+slug+'/agents/inspector.toml')
  assert.match(role,/mesh-lab:turing-game-dev/)
  assert.doesNotMatch([...files].flat().join('\n'),/separate|old-template|turing_agent_resolve|agent-templates/)
  await save({action:'assign',projectId,packages:['turing-export',pack],items:[]})
  await grant()
  assert.throws(()=>invoke('preview',{...input,version:'2.0.0'}),{
    message:'EXPORT_DEPENDENCY_UNAVAILABLE',affected:select[0]
  })
})

test('rebuilding a saved plan discovers changes in dependencies, including a cycle, without changing the old ZIP',async t=>{
  const {invoke,cache,source}=await fixture(t)
  const first=invoke('apply',apply(invoke('preview',parameters)))
  for(const root of [source[pack],cache[pack]]){
    const alter=(id,other)=>fs.appendFileSync(path.join(root,'skills',id,'SKILL.md'),'\n参阅 skill:'+other+'。\n')
    alter(owner,'three-d-material-review')
    alter('three-d-material-review',owner)
    write(path.join(root,'skill-index.json'),buildIndex(root))
  }
  const update=invoke('preview',{name:slug,previousVersion:'1.0.0',version:'1.1.0'})
  assert.deepEqual(update.diff,{from:'1.0.0',added:[pack+'/three-d-material-review'],removed:[],changed:[pack+'/'+owner]})
  assert.equal(update.dependencies.length,2)
  assert.equal(update.included.length,2)
  const bytes=unpack(invoke('apply',apply(update)).zip)
  assert.match(bytes.get(slug+'/plugins/'+slug+'/skills/'+owner+'/SKILL.md'),/mesh-lab:three-d-material-review/)
  assert.equal(sha(fs.readFileSync(first.zip)),first.sha256)
})

test('approval is invalid after edits, stale sources, changed grants, version pins or exclusions',async t=>{
  const {invoke,cache,scope,grant,save}=await fixture(t)
  const preview=invoke('preview',parameters),approved=apply(preview)
  for(const changes of [{confirm:false},{expiresAt:0},{name:'another-plugin'},{select:[pack+'/three-d-export-check']}]){
    assert.throws(()=>invoke('apply',{...approved,...changes}),/EXPORT_STALE_PREVIEW/)
  }
  assert.throws(()=>invoke('preview',{...parameters,name:'../other'}),/EXPORT_INPUT/)
  assert.throws(()=>invoke('preview',{...parameters,projectId:'other'}),/NOT_AUTHORIZED/)
  await grant(['packs'])
  assert.throws(()=>invoke('apply',approved),/NOT_AUTHORIZED/)
  await grant()
  assert.throws(()=>invoke('apply',approved),/EXPORT_STALE_PREVIEW/)
  const packages=[pack,'turing-export']
  for(const item of ['exclude:'+owner,'version:'+pack+'@9.0.0','exclude:export_apply']){
    await save({action:'assign',projectId,packages,items:[item]})
    await grant()
    if(item==='exclude:export_apply'){
      const p=invoke('preview',parameters)
      assert.throws(()=>invoke('apply',apply(p)),/NOT_ASSIGNED/)
    }else assert.throws(()=>invoke('preview',parameters),/SELECTION_UNAVAILABLE/)
  }
  fs.appendFileSync(path.join(cache[pack],'skills',owner,'SKILL.md'),'change')
  assert.throws(()=>invoke('preview',parameters),/SELECTION_UNAVAILABLE/)
  assert.ok(!fs.existsSync(path.join(scope.root,'turing-exports')))
})

test('reject nested project outputs, redirections, stale indexed bytes and secret-bearing references',async t=>{
  const {invoke,scope,cache,base,source,save}=await fixture(t)
  const target=path.join(scope.root,'turing-exports')
  const outside=path.join(base,'elsewhere')
  fs.mkdirSync(outside)
  fs.symlinkSync(outside,target,process.platform==='win32'?'junction':'dir')
  assert.throws(()=>invoke('preview',parameters),/UNSAFE_OUTPUT/)
  fs.unlinkSync(target)
  const child=path.join(target,slug+'-1.0.0')
  fs.mkdirSync(child,{recursive:true})
  await save({action:'link',projectId:'nested',sidebarId:'nested',name:'Nested',roots:[child],packages:[]})
  assert.throws(()=>invoke('preview',parameters),/UNSAFE_OUTPUT/)
  const input={...parameters,version:'2.0.0'}
  for(const folder of [cache[pack],source[pack]])
    fs.appendFileSync(path.join(folder,'skills',owner,'references/topology.md'),'\npassword = fake\n')
  assert.throws(()=>invoke('preview',input),/INDEX_INVALID/)
  for(const folder of [cache[pack],source[pack]])write(path.join(folder,'skill-index.json'),buildIndex(folder))
  assert.throws(()=>invoke('preview',input),/SENSITIVE_CONTENT/)
  assert.equal(fs.readdirSync(outside).length,0)
})

test('web acceptance exports the method without the read-only host role',async t=>{
  const {invoke}=await fixture(t)
  const key='turing-development/web-method-acceptance'
  const entries=invoke('list').items.filter(item=>item.key===key||item.key.startsWith(key+'/'))
  assert.deepEqual(entries.map(item=>item.key),[key])
  const input={...parameters,name:'web-check',select:[key]}
  const preview=invoke('preview',input)
  const files=unpack(invoke('apply',apply(preview)).zip)
  assert.ok([...files.keys()].some(p=>p.endsWith('/web-method-acceptance/references/method-examples.md')))
  assert.doesNotMatch([...files].flat().join('\n'),/agent-templates|web-acceptance-reviewer/)
})
