import {serverIndex,toolMetadata} from './registry-metadata.mjs'
import {agentRole,parseAgentTemplate,templateId,currentKey,currentTemplate} from './agent-projection.mjs'
import {checkedTerms} from './task-match.mjs'
// Read-only package metadata. All relative links resolve inside one skill.
// A document body requires an explicit solution ID inside a named, assigned pack.
import {matchSolutions} from './solutions-index.mjs'
import fs from 'node:fs'
import path from 'node:path'
import {hash,canonical,check} from './scan.mjs'
import {text} from './installed.mjs'
import {approvedItems,describeFeatures,featureInventory as inventory} from './pack-state.mjs'
import {projectEnabled,packageIds,featurePackages,packAccess,projectScope,readRegistry,assigned,uniqueReadOwner} from './project-policy.mjs'

const requireIndex=v=>check(v,'SKILL_INDEX_INVALID')
const id=v=>typeof v==='string'&&/^[a-z][a-z0-9_-]{0,79}$/.test(v)
const read=(base,file)=>{
  const segments=file.split('/')
  requireIndex(segments.length<=10&&file.length<=320&&segments.every(s=>/^[\p{L}\p{N}_][\p{L}\p{N}._-]*$/u.test(s)&&!s.endsWith('.')))
  let p=base
  for(const part of segments){
    p=path.join(p,part)
    const info=fs.lstatSync(p)
    requireIndex(!info.isSymbolicLink()&&(info.isDirectory()||info.isFile()&&info.nlink===1))
  }
  const raw=text(p,1048576)
  requireIndex(!raw.includes('\ufffd')&&!raw.includes('\x00'))
  return raw.replace(/\r\n/g,'\n')
}
const parse=(body,name)=>{
  const meta=body.match(/^---\n([\s\S]*?)\n---(?:\n|$)/)?.[1]??''
  const value=key=>meta.match(new RegExp('^'+key+':[ \\t]*(.+)$','m'))?.[1]?.trim().replace(/^(['"])(.*)\1$/,'$2')
  requireIndex(value('name')===name&&value('description'))
  return value('description').slice(0,600)
}
function references(file,body){
  if(!/\.md$/i.test(file))return []
  const refs=[]
  const add=(label,raw)=>{
    if(/^https?:\/\//i.test(raw)||raw.startsWith('#'))return
    requireIndex(raw.length>0&&raw.length<=260&&!/[\\:%?#\s]/.test(raw)&&!path.posix.isAbsolute(raw))
    const target=path.posix.join(path.posix.dirname(file),raw)
    requireIndex(!target.startsWith('../')&&target!=='.'&&target!=='..')
    refs.push({label:label.trim().slice(0,160),path:target})
    requireIndex(refs.length<=96)
  }
  const doc=body.replace(/^\x60\x60\x60[^\n]*\n[\s\S]*?^\x60\x60\x60[ \t]*$/gm,'')
  for(const m of doc.matchAll(/\[([^\]\n]*)\]\(([^)\n]*)\)/g))add(m[1],m[2])
  for(const m of doc.matchAll(/^\s*\[([^\]\n]+)\]:\s*(\S+)/gm))add(m[1],m[2])
  return refs
}
export const agentTemplate=(raw,name)=>parseAgentTemplate(raw,name,requireIndex)
function indexTemplates(base,files,pluginId,skillId){
  const refs=path.join(base,'references'),root=path.join(refs,'agent-templates')
  if(!fs.lstatSync(refs,{throwIfNoEntry:false}))return
  requireIndex(fs.lstatSync(refs).isDirectory())
  if(!fs.lstatSync(root,{throwIfNoEntry:false}))return
  requireIndex(fs.lstatSync(root).isDirectory())
  const ids=fs.readdirSync(root).sort()
  requireIndex(ids.length>0&&ids.length<=64)
  for(const name of ids){
    requireIndex(templateId(name)&&fs.lstatSync(path.join(root,name)).isDirectory())
    const entries=fs.readdirSync(path.join(root,name))
    requireIndex(entries.length>0&&entries.length+files.size<=128&&entries.every(e=>/^v[1-9]\d{0,2}\.toml\.txt$/.test(e)))
    entries.sort((a,b)=>parseInt(a.slice(1),10)-parseInt(b.slice(1),10))
    for(const filename of entries){
      const file='references/agent-templates/'+name+'/'+filename
      requireIndex(!files.has(file))
      const raw=read(base,file),description=agentTemplate(raw,name)
      const template={name,version:parseInt(filename.slice(1),10),description,[currentKey({pluginId,skillId,agentId:name})]:filename===entries.at(-1)}
      files.set(file,{path:file,bytes:Buffer.byteLength(raw),sha256:hash(raw),links:[],template})
    }
  }
}
export function buildIndex(dir){
  const plugin=JSON.parse(text(path.join(dir,'.codex-plugin/plugin.json'),65536))
  requireIndex(id(plugin.name)&&typeof plugin.version==='string')
  if(featurePackages.includes(plugin.name)){
    const features=describeFeatures(dir,plugin.name,plugin.version,true)
    if(!features.active.length)return {schema:1,pluginId:plugin.name,version:plugin.version,skills:[]}
  }
  const root=path.join(dir,'skills')
  requireIndex(fs.lstatSync(root).isDirectory())
  const entries=fs.readdirSync(root).sort()
  requireIndex(entries.length>0&&entries.length<=128)
  const skills=entries.map(skillId=>{
    requireIndex(id(skillId))
    const base=path.join(root,skillId),entry='SKILL.md'
    requireIndex(fs.lstatSync(base).isDirectory())
    const files=new Map()
    let description
    function visit(file,depth){
      if(files.has(file))return
      requireIndex(depth<=12&&files.size<128)
      const body=read(base,file)
      if(file===entry)description=parse(body,skillId)
      const links=references(file,body)
      files.set(file,{path:file,bytes:Buffer.byteLength(body),sha256:hash(body),links})
      for(const ref of links)visit(ref.path,depth+1)
    }
    visit(entry,0)
    if(featurePackages.includes(plugin.name))indexTemplates(base,files,plugin.name,skillId)
    const members=[...files.values()]
    return {skillId,entry,description,fingerprint:hash(JSON.stringify(members)),files:members}
  })
  return {schema:1,pluginId:plugin.name,version:plugin.version,skills}
}
export function checkedIndex(dir){
  const expected=buildIndex(dir)
  const file=path.join(dir,'skill-index.json')
  // Old packages may predate the projection. Only a genuinely absent
  // projection on a legacy single-file package permits a minimal fallback.
  if(!fs.lstatSync(file,{throwIfNoEntry:false})){
    requireIndex(!fs.existsSync(path.join(dir,'pack.json'))&&expected.skills.every(s=>s.files.length===1))
    return expected
  }
  const stored=JSON.parse(text(file,1048576))
  if(stored.mcp)expected.mcp=serverIndex(dir,expected.pluginId,stored.mcp.operations)
  if(stored.tools&&expected.pluginId==='turing-catalog'){
    const rows=stored.tools.map(({fingerprint,...row})=>row)
    expected.tools=toolMetadata(rows)
  }
  requireIndex(JSON.stringify(stored)===JSON.stringify(expected))
  return expected
}

const words=q=>q.normalize('NFKC').toLowerCase().match(/[\p{Script=Han}]+|[\p{L}\p{N}]+/gu)??[]
const aliases={gamer:'游戏 玩法 Godot','three-d':'3D 三维',sales:'销售',design:'设计',development:'开发',operations:'机构管理',career:'简历求职',education:'教学',media:'影音自媒体'}
// An entry can share the package name or a method prefix. Bind the
// whole label before tokenizing so a denied entry cannot select its siblings.
const designEntries=new Map([
  ['设计','turing-design'],['视觉设计','turing-design'],['写作','turing-writing'],['文本创作','turing-writing'],
  ['图像','turing-image'],['图像处理','turing-image'],['图像制作','turing-image'],
  ['演示','turing-presentation'],['演示文稿','turing-presentation'],['演示与图表','turing-presentation']
])
const artEntries=new Map([
  ...['blender-skills','blender skills','blender 建模','三维建模','3d 建模'].map(s=>[s,'turing-three-d']),
  ...['crayon humans','crayon-humans','角色动作匹配','视频动作提取','动画与绑定','动画和绑定','动画绑定','骨骼绑定','动画制作与绑定','animation and rigging','animation & rigging','animation rigging','rigging'].map(s=>[s,'turing-animation-rigging']),
  ...['材质与贴图','材质与纹理','材质和纹理','材质和贴图','材质贴图','纹理绘制','materials and textures','materials & textures','materials textures','texture painting'].map(s=>[s,'turing-materials-textures'])
])
const developmentEntries=new Map([
  ['web','turing-web'],['web 开发','turing-web'],['网站开发','turing-web'],['网页开发','turing-web'],['web development','turing-web'],
  ['ai 工程','turing-ai-engineering'],['ai工程','turing-ai-engineering'],['ai engineering','turing-ai-engineering'],
  ['mcp 开发','turing-ai-engineering'],['agent 编排','turing-ai-engineering'],['ai 接口','turing-ai-engineering'],
  ['自动化','turing-automation'],['自动化脚本','turing-automation'],['流程自动化','turing-automation'],['automation','turing-automation']
])
export function matchRefs(index,query,allow){
  const key=query.normalize('NFKC').trim().toLowerCase()
  const labels=index.pluginId==='turing-three-d'?artEntries:index.pluginId==='turing-development'?developmentEntries:index.pluginId==='turing-design'?designEntries:null
  const exact=labels&&(labels.get(key)??([...labels.values()].includes(key)?key:undefined))
  const terms=words(query)
  requireIndex(terms.length>0)
  const matches=[]
  for(const skill of index.skills){
    const {skillId,description,entry}=skill
    if(!allow(skillId)||exact&&skillId!==exact)continue
    const pack=index.pluginId
    const context=[pack,aliases[pack.slice(7)]??'',skillId,description].join(' ').normalize('NFKC').toLowerCase()
    const dir='skills/'+skillId+'/'
    const hits=new Map()
    const emit=(file,label,score)=>{
      if((hits.get(file.path)?.score??-1)>=score)return
      hits.set(file.path,{pluginId:pack,version:index.version,skillId,entry:dir+entry,path:dir+file.path,label,
        fingerprint:skill.fingerprint,sha256:file.sha256,bytes:file.bytes,score})
    }
    const files=new Map(skill.files.map(f=>[f.path,f]))
    if(exact){
      emit(files.get(entry),description.slice(0,100),terms.length+1)
      matches.push(...hits.values())
      continue
    }
    for(const file of skill.files)for(const ref of file.links){
      const title=(ref.label+' '+ref.path).normalize('NFKC').toLowerCase()
      const count=terms.filter(t=>title.includes(t)).length
      if(count&&terms.every(t=>title.includes(t)||context.includes(t)))emit(files.get(ref.path),ref.label,count+1)
    }
    for(const file of skill.files){
      const template=file.template
      if(!currentTemplate(pack,skillId,template))continue
      const text=('agent template 智能体模板 '+template.name+' '+template.description).normalize('NFKC').toLowerCase()
      if(terms.some(t=>text.includes(t))&&terms.every(t=>text.includes(t)||context.includes(t))){
        emit(file,'智能体（使用前核对项目权限） '+template.name+' v'+template.version,terms.length+1)
        Object.assign(hits.get(file.path),{agentId:template.name,agentVersion:template.version,
          hostRole:agentRole({pluginId:pack,skillId,agentId:template.name})})
      }
    }
    if(!hits.size&&terms.every(t=>context.includes(t)))emit(files.get(entry),description.slice(0,100),1)
    matches.push(...hits.values())
  }
  return matches
}

export function findSkills(o){
  const {projectId,pluginId,query,limit=5,mode,solutionId,resource}=o
  const solutions=mode==='solutions'
  check(resource===undefined||solutionId&&typeof resource==='string'&&/^[a-z0-9][a-z0-9._-]{0,95}$/i.test(resource),'INVALID_INPUT')
  check((mode===undefined||solutions&&(!pluginId||featurePackages.includes(pluginId)))&&
    (solutionId===undefined||solutions&&pluginId&&typeof solutionId==='string'&&/^[a-z0-9][a-z0-9_-]{0,63}$/i.test(solutionId)&&
       o.terms===undefined&&o.limit===undefined),'INVALID_INPUT')
  check(Object.keys(o).every(k=>['root','projectId','pluginId','query','terms','limit','mode','solutionId','resource','archive','reference'].includes(k))&&
    typeof projectId==='string'&&typeof query==='string'&&query.trim()&&query.length<=160&&
    Number.isSafeInteger(limit)&&limit>=1&&limit<=12&&(!Object.hasOwn(o,'pluginId')||packageIds.includes(pluginId)),'INVALID_INPUT')
  const root=canonical(o.root)
  const auth=projectScope(root,projectId,'sync',undefined,'skill_find')
  check(auth.managed,'PROJECT_NOT_AUTHORIZED')
  const state=readRegistry()
  const project=state.projects.find(p=>p.projectId===projectId)
  const queries=o.terms?checkedTerms(o.terms):[query]
  const ref=o.reference
  if(o.archive!==undefined||ref!==undefined){
    check(o.archive===true&&pluginId==='turing-three-d'&&!o.terms&&!mode&&project.grants.includes('packs'),'INVALID_INPUT')
    if(ref!==undefined)check(ref&&typeof ref==='object'&&Object.keys(ref).every(k=>['skillId','path','version','sha256','offset'].includes(k))&&
      id(ref.skillId)&&typeof ref.path==='string'&&typeof ref.version==='string'&&typeof ref.sha256==='string'&&
      Number.isSafeInteger(ref.offset??0)&&(ref.offset??0)>=0,'INVALID_INPUT')
  }
  if(solutions)check(project.grants.includes('packs'),'GRANT_REQUIRED')
  const results=[]
  for(const row of inventory().rows){
    if((pluginId&&row.id!==pluginId)||!packageIds.includes(row.id))continue
    const role=row.id.slice(7)
    const names=featurePackages.includes(row.id)&&project.grants.includes('packs')?approvedItems(project,row.id).filter(k=>row.features?.active.includes(k)):[]
    const base=['sync','keeper','mcp','distill','catalog','export'].includes(role)&&project.grants.includes(role)&&assigned(project,role)
    if((!base&&!names.length)||!projectEnabled(row,root,projectId,state))continue
    const pin=[...state.preferences.items,...project.items].filter(x=>x.startsWith('version:'+row.id+'@')).at(-1)?.split('@')[1]
    if(pin&&pin!=='market'&&pin!==row.version)continue
    if(solutions){
      if(names.length)results.push(...matchSolutions(path.dirname(row.file),row,names,queries,solutionId,resource))
      continue
    }
    const index=checkedIndex(path.dirname(row.file))
    requireIndex(index.pluginId===row.id&&index.version===row.version)
    if(o.archive){
      const phrase=query.trim().normalize('NFKC').toLowerCase()
      for(const skill of index.skills){
        const {skillId,fingerprint}=skill
        if(!names.includes(skillId)||!['turingta-engine','turingta-author','turingta-history'].includes(skillId)||
           ref&&(ref.version!==row.version||ref.skillId!==skillId))continue
        const prefix='skills/'+skillId+'/'
        for(const file of skill.files){
          if(!file.path.startsWith('references/record/')||!file.path.endsWith('.txt'))continue
          const key=prefix+file.path
          if(ref&&(ref.path!==key||ref.sha256!==file.sha256))continue
          const raw=read(path.join(path.dirname(row.file),'skills',skillId),file.path)
          requireIndex(hash(raw)===file.sha256)
          const pos=raw.normalize('NFKC').toLowerCase().indexOf(phrase)
          if(pos===-1&&!file.path.toLowerCase().includes(phrase))continue
          const hit={pluginId,version:row.version,skillId,entry:prefix+skill.entry,path:key,label:file.path,
            fingerprint,sha256:file.sha256,bytes:file.bytes,score:pos<0?1:2}
          if(ref){
            const chars=Array.from(raw),offset=ref.offset??0
            check(offset<chars.length,'INVALID_INPUT')
            const end=Math.min(chars.length,offset+12288)
            hit.page={offset,text:chars.slice(offset,end).join(''),next:end<chars.length?end:null}
          }
          results.push(hit)
        }
      }
      continue
    }
    const matched=new Map()
    for(const term of queries)for(const hit of matchRefs(index,term,skill=>base||names.includes(skill))){
      const prior=matched.get(hit.path)
      if(prior)prior.score+=hit.score
      else matched.set(hit.path,hit)
    }
    results.push(...matched.values())
  }
  check(projectScope(root,projectId,'sync',undefined,'skill_find').epoch===auth.epoch&&readRegistry().revision===state.revision,'STALE_AUTHORIZATION')
  if(ref)check(results.length===1,'STALE_REFERENCE')
  results.sort((a,b)=>b.score-a.score||(solutions?a.pluginId.localeCompare(b.pluginId)||a.solutionId.localeCompare(b.solutionId):a.path.localeCompare(b.path)))
  return {projectId,partial:results.length>limit,items:results.slice(0,limit)}
}

export function resolveAgent(o){
  const {pluginId,skillId,agentId,version,sha256,pluginVersion}=o
  const keys=['root','projectId','pluginId','skillId','agentId','version','sha256','pluginVersion']
  check(Object.keys(o).every(k=>keys.includes(k))&&featurePackages.includes(pluginId)&&id(skillId)&&templateId(agentId)&&
    Number.isSafeInteger(version)&&version>0&&version<=999&&typeof sha256==='string'&&/^[a-f0-9]{64}$/.test(sha256),'INVALID_INPUT')
  const root=canonical(o.root)
  function authorize(){
    const state=readRegistry()
    const p=uniqueReadOwner(state,root)
    check(p&&(o.projectId===undefined||p.projectId===o.projectId),'PROJECT_NOT_AUTHORIZED')
    const projectId=p.projectId
    for(const service of ['mcp','sync'])projectScope(root,projectId,service,undefined,'skill_find')
    const scope=packAccess(root,projectId,pluginId)
    check(scope.items.includes(skillId)&&approvedItems(p,pluginId).includes(skillId)&&
      (scope.version==='market'||scope.version===pluginVersion),'PACKAGE_NOT_ASSIGNED')
    const row=inventory().rows.find(r=>r.id===pluginId)
    check(row?.status==='ready'&&row.enabled&&row.version===pluginVersion&&row.features?.active.includes(skillId)&&
      projectEnabled(row,root,projectId,state),'PACK_UNAVAILABLE')
    return {projectId,dir:path.dirname(row.file),epoch:scope.epoch,hash:row.hash}
  }
  const auth=authorize()
  const index=checkedIndex(auth.dir)
  const skill=index.skills.find(s=>s.skillId===skillId)
  const file=skill?.files.find(f=>currentTemplate(pluginId,skillId,f.template)&&f.template.name===agentId&&f.template.version===version)
  check(index.pluginId===pluginId&&index.version===pluginVersion&&file?.sha256===sha256,'STALE_AGENT')
  const content=read(path.join(auth.dir,'skills',skillId),file.path)
  const description=agentTemplate(content,agentId)
  check(hash(content)===sha256&&JSON.stringify(authorize())===JSON.stringify(auth),'STALE_AUTHORIZATION')
  return {projectId:auth.projectId,pluginId,skillId,agentId,version,sha256,pluginVersion,status:'ready',description,content}
}
