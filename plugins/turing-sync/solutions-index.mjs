// Independent pack projection. An index is never treated as a list of paths to open.
import fs from 'node:fs'
import path from 'node:path'
import {createHash} from 'node:crypto'
import {fold,text,packageMeta} from './installed.mjs'
import {describeFeatures} from './pack-state.mjs'
import {featurePackages} from './project-policy.mjs'

const hash=s=>createHash('sha256').update(s).digest('hex')
const check=(ok,reason)=>{if(!ok)throw Error(reason)}
const valid=ok=>check(ok,'SOLUTION_INDEX_INVALID')
const stat=file=>fs.lstatSync(file,{throwIfNoEntry:false})
const slug=s=>typeof s==='string'&&/^[a-z0-9][a-z0-9_-]{0,63}$/i.test(s)&&!device(s)
const device=s=>/^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i.test(s)
const line=(s,max=500)=>typeof s==='string'&&s.length>0&&s===s.trim()&&s.length<=max&&
  !/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(s)
const distinct=items=>new Set(items.map(s=>s.toLowerCase())).size===items.length
const resource=s=>typeof s==='string'&&/^[a-z0-9][a-z0-9._-]{0,85}\.(?:md|txt|json|wgsl|glsl|hlsl|ush|usf|mjs|js|py|cpp|h)$/i.test(s)&&!device(s)
const ordered=items=>JSON.stringify([...items].sort())
const fields=['schema','id','version','domain','object','skillId','title','goal','features','requirements','tradeoffs','origin','license','verification','resources']
function manifest(raw,domain,object,id,active){
  const item=JSON.parse(raw)
  valid(item?.schema===1&&ordered(Object.keys(item))===ordered(fields)&&
    [...raw.matchAll(/"(?:[^"\\]|\\.)*"\s*(:?)/g)].filter(m=>m[1]===':').length===fields.length)
  valid(item.id===id&&item.domain===domain&&item.object===object&&active.includes(item.skillId))
  valid(Number.isSafeInteger(item.version)&&item.version>0&&line(item.title,120))
  for(const key of ['goal','origin','license','verification'])valid(line(item[key]))
  for(const list of [item.features,item.requirements,item.tradeoffs])
    valid(Array.isArray(list)&&list.length>0&&list.length<=16&&list.every(v=>line(v,240))&&distinct(list))
  valid(Array.isArray(item.resources)&&item.resources.length<=16&&item.resources.every(resource)&&
    distinct(['solution.json','SOLUTION.md',...item.resources]))
  return item
}
function directory(dir){
  valid(stat(dir)?.isDirectory()&&fold(fs.realpathSync.native(dir))===fold(path.resolve(dir)))
  const names=fs.readdirSync(dir).sort()
  valid(names.length&&names.length<=128&&distinct(names))
  return names
}
function read(file,max=131072){
  const raw=text(file,max).replaceAll('\r\n','\n')
  valid(raw.trim()&&!/[\u0000\ufffd]/.test(raw))
  return raw
}
function inspect(dir){
  const root=path.join(dir,'solutions')
  if(!stat(root))return null
  const {name:pluginId,version}=packageMeta(dir,JSON.parse(text(path.join(dir,'.codex-plugin/plugin.json'),65536)).name)
  valid(featurePackages.includes(pluginId))
  const {active}=describeFeatures(dir,pluginId,version,true)
  const solutions=[],ids=new Set()
  let size=0,count=0
  for(const domain of directory(root)){
    valid(slug(domain)&&domain.toLowerCase()===domain)
    for(const object of directory(path.join(root,domain))){
      valid(slug(object))
      for(const id of directory(path.join(root,domain,object))){
        valid(slug(id)&&!ids.has(id.toLowerCase())&&ids.size<128)
        ids.add(id.toLowerCase())
        const base=['solutions',domain,object,id].join('/')
        const folder=path.join(dir,base)
        const names=directory(folder)
        const raw=read(path.join(folder,'solution.json'),65536)
        const data=manifest(raw,domain,object,id,active)
        valid(ordered(names)===ordered(['solution.json','SOLUTION.md',...data.resources]))
        const files=names.map(name=>{
          const body=name==='solution.json'?raw:read(path.join(folder,name))
          const bytes=Buffer.byteLength(body)
          valid(++count<=384&&(size+=bytes)<=4_000_000)
          // A portable Markdown document may only reference its own declared resources.
          if(/\.md$/i.test(name)){
            for(const m of body.matchAll(/\[[^\]\n]*\]\(([^)\n]*)\)|^\s*\[[^\]\n]+\]:\s*(\S+)/gm)){
              const ref=m[1]??m[2]
              valid(ref.startsWith('#')||data.resources.includes(ref.replace(/^\.\//,'').split('#')[0]))
            }
          }
          return {name,bytes,sha256:hash(body)}
        })
        solutions.push({...data,path:base+'/SOLUTION.md',files,fingerprint:hash(JSON.stringify(files))})
      }
    }
  }
  const result={schema:1,pluginId,version,solutions}
  valid(Buffer.byteLength(JSON.stringify(result,null,2))<1048576)
  return result
}
export function solutionIndex(dir,{write=false}={}){
  try{
    const expected=inspect(dir)
    const file=path.join(dir,'solutions-index.json')
    const info=stat(file)
    if(!expected){valid(!info);return null}
    if(info)valid(info.isFile()&&info.nlink===1)
    if(write)fs.writeFileSync(file,JSON.stringify(expected,null,2)+'\n')
    if(!stat(file))throw Error('SOLUTION_INDEX_MISSING')
    valid(read(file,1250000)===JSON.stringify(expected,null,2)+'\n')
    return expected
  }catch(err){
    if(err.message==='SOLUTION_INDEX_MISSING')throw err
    throw Error('SOLUTION_INDEX_INVALID')
  }
}
export function matchSolutions(dir,row,names,queries,solutionId,resourceName){
  const index=solutionIndex(dir)
  if(!index)return []
  valid(index.pluginId===row.id&&index.version===row.version)
  const hits=[]
  for(const item of index.solutions){
    const {id,skillId,title,domain,object,features,goal,version,fingerprint}=item
    if(!names.includes(skillId)||solutionId&&solutionId!==id)continue
    const summary={pluginId:row.id,pluginVersion:row.version,solutionId:id,version,skillId,
      domain,object,title,features,goal,fingerprint}
    if(solutionId){
      const body=read(path.join(dir,item.path))
      valid(hash(body)===item.files.find(f=>f.name==='SOLUTION.md').sha256)
      const attachment={}
      if(resourceName!==undefined){
        check(item.resources.includes(resourceName),'INVALID_INPUT')
        const source=read(path.join(dir,path.posix.dirname(item.path),resourceName))
        const digest=hash(source)
        valid(item.files.some(file=>file.name===resourceName&&file.sha256===digest))
        attachment.resource={name:resourceName,sha256:digest,text:source}
      }
      hits.push({...summary,...attachment,requirements:item.requirements,tradeoffs:item.tradeoffs,origin:item.origin,
        license:item.license,verification:item.verification,files:item.files,path:item.path,body,score:1})
    }else{
      const source=[domain,object,title,features,goal,item.requirements,item.tradeoffs,id]
        .flat().join(' ').normalize('NFKC').toLowerCase()
      const score=queries.reduce((n,term)=>{
        const t=term.normalize('NFKC').toLowerCase()
        return n+(t===id.toLowerCase()?1000:source.includes(t)?Math.min(t.length,16)+1:0)
      },0)
      if(score)hits.push({...summary,score})
    }
  }
  return hits
}
