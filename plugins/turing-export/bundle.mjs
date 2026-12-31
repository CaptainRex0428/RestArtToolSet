import fs from 'node:fs'
import path from 'node:path'
import {archive,checkContent} from './archive.mjs'
import {portable} from './portable.mjs'
import {hash,check,stat,exact,context,catalog,resolveSelection} from './sources.mjs'
import {withinProject,packageIds} from './project-policy.mjs'
import {versionOk} from './installed.mjs'

const json=value=>JSON.stringify(value,null,2)+'\n'
const ttl=10*60*1000
const validName=v=>typeof v==='string'&&/^[a-z][a-z0-9-]{0,46}[a-z0-9]$/.test(v)&&
  !/^(?:con|prn|aux|nul|com\d|lpt\d)$/.test(v)&&!packageIds.includes(v)
const validLabel=s=>typeof s==='string'&&s.trim()===s&&/^[\p{L}\p{N} ()（）·._-]{1,64}$/u.test(s)
const validKey=k=>typeof k==='string'&&/^turing-[a-z0-9-]+\/[a-z][\w-]{0,79}(?:\/[a-z][a-z0-9-]{0,62})?$/.test(k)
const selection=a=>Array.isArray(a)&&a.length>0&&a.length<=64&&a.every(validKey)&&new Set(a).size===a.length
const fields=(o,names)=>o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).every(k=>names.includes(k))
const lines=list=>list.map(s=>'- '+s).join('\n')
const scopeId=ctx=>hash(JSON.stringify([ctx.root,ctx.projectId]))

function destination(ctx,name,version){
  const {root,projectId,state}=ctx
  const parent=path.join(root,'turing-exports'),base=name+'-'+version,dir=path.join(parent,base)
  const zip=path.join(dir,base+'.zip'),recipe=path.join(dir,'recipe.json')
  for(const file of [parent,dir,zip,recipe]){
    check(withinProject(root,projectId,file,state),'EXPORT_UNSAFE_OUTPUT')
    const info=stat(file)
    if(info)check(exact(file)&&([parent,dir].includes(file)?info.isDirectory():info.isFile()&&info.nlink===1),'EXPORT_UNSAFE_OUTPUT')
  }
  return {parent,dir,zip,recipe}
}
function prior(ctx,{name,previousVersion,version}){
  check(versionOk(previousVersion)&&previousVersion!==version)
  const {recipe}=destination(ctx,name,previousVersion)
  const info=stat(recipe)
  check(info?.size<=131072,'EXPORT_RECIPE_UNAVAILABLE')
  const raw=fs.readFileSync(recipe,'utf8')
  const old=JSON.parse(raw)
  check(old.schema===1&&old.scope===scopeId(ctx)&&old.name===name&&old.version===previousVersion&&selection(old.select)&&
    validLabel(old.displayName)&&Array.isArray(old.sources)&&old.sources.length<=128&&
    old.sources.every(s=>validKey(s.key)&&/^[a-f0-9]{64}$/.test(s.fingerprint)),'EXPORT_RECIPE_UNAVAILABLE')
  return {...old,digest:hash(raw)}
}
function savedPlans(ctx,query){
  const {parent}=destination(ctx,'lookup','0.0.0')
  const plans=[]
  if(!stat(parent))return {plans,partial:false}
  const dir=fs.opendirSync(parent)
  let count=0
  try{
    for(let entry;(entry=dir.readSync());){
      if(++count>512)return {plans,partial:true}
      const match=/^([a-z][a-z0-9-]+)-(\d+\.\d+\.\d+)$/.exec(entry.name)
      if(!match||!entry.isDirectory()||!validName(match[1]))continue
      try{
        const {name,displayName,version}=prior(ctx,{name:match[1],previousVersion:match[2]})
        checkContent(new Map([['title.txt',displayName]]))
        if((name+' '+displayName).toLowerCase().includes(query))plans.push({name,displayName,version})
      }catch{} // Skip private, damaged, or out-of-scope recipes without exposing their names.
    }
  }finally{dir.closeSync()}
  return {plans:plans.sort((a,b)=>a.name.localeCompare(b.name)||b.version.localeCompare(a.version,'en',{numeric:true})),partial:false}
}
function compare(old,sources){
  const before=new Map(old.sources.map(s=>[s.key,s.fingerprint]))
  const after=new Map(sources.map(s=>[s.key,s.fingerprint]))
  return {from:old.version,added:[...after.keys()].filter(k=>!before.has(k)),
    removed:[...before.keys()].filter(k=>!after.has(k)),
    changed:[...after.keys()].filter(k=>before.has(k)&&before.get(k)!==after.get(k))}
}

// The archive contains one installable local marketplace. The private rebuild
// recipe and approval are deliberately kept out of the distribution.
function render(plan,choice){
  const {name,version,displayName}=plan
  const {skills,agents,dependencies}=choice
  const {files,requirements,changes}=portable({skills,agents,name})
  const market=name+'-local',prefix='plugins/'+name+'/'
  const label=displayName+' '+version
  const description='包含 '+skills.length+' 个技能'+(agents.length?'和 '+agents.length+' 个可选智能体':'')+'。'
  const entries=new Map()
  for(const [file,body] of files)entries.set(prefix+file,body)
  entries.set(prefix+'.codex-plugin/plugin.json',json({name,version,description,skills:'./skills/',
    interface:{displayName,shortDescription:description,category:'Developer Tools'}}))
  entries.set('.agents/plugins/marketplace.json',json({name:market,interface:{displayName},plugins:[
    {name,source:{source:'local',path:'./plugins/'+name},policy:{installation:'AVAILABLE',authentication:'ON_INSTALL'},category:'Developer Tools'}
  ]}))
  entries.set('README.md',[
    '# '+label,description,'[安装与验证](INSTALL.md)','## 技能',
    lines(skills.map(s=>{
      const file='skills/'+s.skillId+'/SKILL.md'
      const purpose=files.get(file).match(/^description:[ \t]*(.+)$/m)?.[1]?.trim().replace(/^(['"])(.*)\1$/,'$2')
      const detail=purpose&&!/[<>&\[\]\\\x60]/.test(purpose)?' · '+purpose:''
      return '['+s.skillId+']('+prefix+file+')'+detail
    })),
    ...(agents.length?['## 智能体',lines(agents.map(a=>'['+a.agentId+']('+prefix+'agents/'+a.agentId+'.toml) · '+a.skillId))]:[]),
    '## 使用','新开任务，点名插件 '+displayName+' 的 '+skills[0].skillId+'，说明任务并提供已获授权的输入。先核对范围，再运行需要的工具。',
    '## 外部依赖',requirements.length?lines(requirements):'没有识别到额外运行环境。实际操作仍需对应软件和资料。',
    '本包不含原项目的数据、设置或授权。使用者需自行核对许可、项目权限和脚本。'
  ].join('\n\n')+'\n')
  entries.set('INSTALL.md',[
    '# 安装 '+label,'1. 解压并保留完整目录（含隐藏目录）。先审阅 manifest.json、技能、脚本与角色。',
    '2. 在包含本说明文件的目录里，用支持本地插件市场的 Codex CLI 执行以下命令。',
    '    codex plugin marketplace add .\n    codex plugin add '+name+'@'+market,
    '3. 在新任务中确认插件已启用。若已有同名市场，请先核对来源，避免覆盖其他插件。',
    ...(agents.length?['4. 安装角色时，将 '+prefix+'agents/ 中选定的 TOML 文件复制到接收项目的 .codex/agents/，保留原文件名。遇到同名文件或角色请停止，核对后再决定。仅在受信任的项目中启用，重新打开会话后按名称调用。角色依赖上面的插件。']:[]),
    '## 验证','用 codex plugin list --marketplace '+market+' --json 核实版本 '+version+'。新开任务，要求 '+name+':'+skills[0].skillId+' 说明所需输入，确认可以打开随附资料。'+
      (agents.length?'再让 '+agents[0].agentId+' 读取所属技能并说明检查步骤。':'')+'在副本上验证实际任务，外部工具按 README.md 另行准备。'
  ].join('\n\n')+'\n')
  const members=[...entries.keys()].sort().map(file=>({file,sha256:hash(entries.get(file))}))
  entries.set('manifest.json',json({schema:1,name,displayName,version,sources:plan.sources,dependencies,requirements,changes,members}))
  const content=new Map([...entries].map(([file,body])=>[name+'/'+file,body]))
  const bytes=archive(content)
  return {bytes,sha256:hash(bytes),requirements,changes,files:[...entries.keys()].sort()}
}

function save(ctx,plan,target,bytes){
  const {parent,dir,zip,recipe}=target
  if(!stat(parent))fs.mkdirSync(parent,{mode:0o700})
  destination(ctx,plan.name,plan.version)
  check(!stat(dir),'EXPORT_EXISTS')
  fs.mkdirSync(dir,{mode:0o700})
  const created=[]
  try{
    for(const [file,data] of [[recipe,json(plan)],[zip,bytes]]){
      destination(ctx,plan.name,plan.version)
      const fd=fs.openSync(file,'wx',0o600)
      try{
        created.push([file,fs.fstatSync(fd)])
        fs.writeFileSync(fd,data)
        fs.fsyncSync(fd)
      }finally{fs.closeSync(fd)}
      check(hash(fs.readFileSync(file))===hash(data),'EXPORT_VERIFY_FAILED')
    }
  }catch(error){
    // Never remove an unrelated file if another writer replaced an entry.
    for(const [file,original] of created){
      const info=stat(file)
      if(info&&info.dev===original.dev&&info.ino===original.ino&&exact(file))fs.unlinkSync(file)
    }
    try{if(exact(dir))fs.rmdirSync(dir)}catch{}
    throw error
  }
}

export function run(op,request){
  const base=['root','projectId'],args=['name','version','select','displayName','previousVersion']
  check(['list','preview','apply'].includes(op)&&fields(request,[...base,...(op==='list'?['query','plans']:args),
    ...(op==='apply'?['confirm','previewId','expiresAt']:[])]))
  const {confirm,previewId,expiresAt,...input}=request
  const {name,version,previousVersion}=input
  const ctx=context(input,op)
  const current=()=>{
    const fresh=context(input,op)
    check(fresh.identity===ctx.identity,'STALE_AUTHORIZATION')
    return fresh
  }
  if(op==='list'){
    const q=input.query??''
    check(typeof q==='string'&&q.length<=160&&(input.plans===undefined||typeof input.plans==='boolean'))
    if(input.plans){
      const saved=savedPlans(ctx,q.trim().toLowerCase())
      current()
      return {projectId:ctx.projectId,...saved,network:false}
    }
    const items=[...catalog(ctx).values()].map(e=>e.info).filter(s=>
      (s.key+' '+s.description).toLowerCase().includes(q.trim().toLowerCase()))
    current()
    return {projectId:ctx.projectId,items,omissions:ctx.omissions,network:false}
  }
  check(validName(name)&&versionOk(version))
  const target=destination(ctx,name,version)
  check(!stat(target.dir),'EXPORT_EXISTS')
  if(previousVersion!==undefined)check(input.select===undefined&&input.displayName===undefined)
  const old=previousVersion===undefined?null:prior(ctx,input)
  const {select,displayName}=old??input
  check(selection(select)&&validLabel(displayName))
  const choice=resolveSelection(catalog(ctx),select)
  const sources=choice.included.map(({key,version,fingerprint})=>({key,version,fingerprint}))
  const plan={schema:1,scope:scopeId(ctx),name,version,displayName,select,sources}
  checkContent(new Map([['recipe.json',json(plan)]]))
  const {bytes,...summary}=render(plan,choice)
  const until=op==='preview'?Date.now()+ttl:expiresAt
  const id=hash(JSON.stringify([ctx.identity,plan,old?.digest,summary.sha256,until]))
  const fresh=current()
  if(op==='preview'){
    return {status:'preview',input,previewId:id,expiresAt:until,applyWith:'export_apply',
      displayName,select,included:choice.included,dependencies:choice.dependencies,
      addedDependencies:sources.map(s=>s.key).filter(key=>!select.includes(key)),
      ...(old?{diff:compare(old,sources)}:{}),zip:target.zip,recipe:target.recipe,...summary,
      exclusions:['项目覆盖规则与私有记录','未选角色及历史版本','未登记文件与外部软件'],
      notice:'请确认全部依赖都可分享。自动检查不能替代人工内容和许可审查。仅在本地生成，不会发送或安装。'}
  }
  check(confirm===true&&Number.isSafeInteger(until)&&until>Date.now()&&until<=Date.now()+ttl&&id===previewId,'EXPORT_STALE_PREVIEW')
  save(fresh,plan,target,bytes)
  return {status:'exported',projectId:ctx.projectId,name,version,zip:target.zip,sha256:summary.sha256,
    bytes:bytes.length,recipe:target.recipe,requirements:summary.requirements,network:false}
}
