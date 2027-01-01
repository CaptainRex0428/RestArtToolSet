// Offline only. The mapping is reviewed in source control, never inferred from filenames.
import fs from 'node:fs'
import path from 'node:path'
import {createHash} from 'node:crypto'
import {fileURLToPath} from 'node:url'
import {buildIndex} from './plugins/turing-sync/skill-index.mjs'
import {readWorkflowIndex} from './plugins/turing-mcp/workflow-index.mjs'

const root=fileURLToPath(new URL('.',import.meta.url))
const digest=text=>createHash('sha256').update(text).digest('hex')
const upstreamHash='4487ea0bc6963c197dc307df72f4b3e1fb31af95e725f8740c5c88bd2389969a'
export const mapping={
  'turing-design':[{"id":"wf-comfyui-batch","skillId":"turing-image","keywords":["ComfyUI","批量出图","出图","图片","生成","图像","image","batch","seed"]}],
  'turing-three-d':[{"id":"wf-glb-roundtrip","skillId":"three-d-export-check","keywords":["GLB","glTF","Blender","3D","模型","导出","材质","export","roundtrip"]}],
  'turing-gamer':[{"id":"wf-game-loop","skillId":"turing-game-dev","keywords":["游戏","试玩","玩法","回归","存档","game","gameplay","demo","restart"]}],
  'turing-development':[{"id":"wf-rss-review","skillId":"turing-automation","keywords":["RSS","订阅","订阅源","摘要","去重","整理","feed","newsletter","review","deduplicate"]}],
  'turing-media':[{"id":"wf-media-evidence","skillId":"turing-media","keywords":["内容","选题","口播","引用","来源","事实核查","media","fact","check","evidence"]}],
  'turing-education':[{"id":"wf-research-screen","skillId":"turing-research","keywords":["论文","研究","文献","筛选","综述","research","paper","literature","review"]}],
  'turing-operations':[{"id":"wf-operations-drop","skillId":"turing-operations","keywords":["运营","漏斗","转化","异常","转化率","funnel","conversion","operations"]}],
  'turing-sales':[{"id":"wf-sales-followup","skillId":"turing-sales","keywords":["销售","咨询","客户","跟进","需求","sales","lead","followup"]}],
  'turing-career':[{"id":"wf-career-evidence","skillId":"turing-career","keywords":["简历","求职","岗位","招聘","作品集","resume","job","career","portfolio"]}]
}
function check(value){if(!value)throw Error('Missing, stale or unregistered workflow data')}
function read(file){
 const stat=fs.lstatSync(file)
 check(stat.isFile()&&stat.nlink===1&&stat.size<=1800000)
 return fs.readFileSync(file,'utf8').replaceAll('\r\n','\n')
}
export function verifyWorkflows(dir,projection,write=false){
 const {pluginId,version}=projection
 const skills=projection.skills.map(s=>s.skillId)
 const base=path.join(dir,'workflows')
 const stat=fs.lstatSync(base,{throwIfNoEntry:false})
 if(!Object.hasOwn(mapping,pluginId)){check(!stat);return}
 check(stat?.isDirectory())
 const pack=JSON.parse(read(path.join(dir,'pack.json')))
 check(pack.id===pluginId&&pack.version===version)
 const workflows=mapping[pluginId].map(({id,skillId,keywords})=>{
  const raw=read(path.join(base,id+'.json'))
  const body=JSON.parse(raw)
  check(body.id===id&&skills.includes(skillId)&&pack.skills.includes(skillId))
  check(body.status===(id==='wf-rss-review'?'verified':'checked'))
  return {id,skillId,title:body.title,version:body.version,status:body.status,keywords,sha256:digest(raw)}
 })
 const expected={schema:1,pluginId,version,workflows}
 if(pluginId==='turing-development'){
  const sha256=digest(read(path.join(base,'upstream.json')))
  check(sha256===upstreamHash)
  expected.upstream={skillId:'turing-automation',count:2061,sha256}
 }
 const file=path.join(base,'index.json'),old=fs.lstatSync(file,{throwIfNoEntry:false})
 check(!old||old.isFile()&&old.nlink===1)
 const content=JSON.stringify(expected,null,2)+'\n'
 if(write&&(!old||read(file)!==content))fs.writeFileSync(file,content)
 check(read(file)===content)
 return readWorkflowIndex(dir,{pluginId,version,skills})
}

if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 check(process.argv.slice(2).every(arg=>arg==='--write'))
 for(const name of Object.keys(mapping)){
  const dir=path.join(root,'plugins',name)
  const doc=verifyWorkflows(dir,buildIndex(dir),process.argv.includes('--write'))
  console.log(name,doc.workflows.length,'workflows',doc.upstream?.items.length??0,'references')
 }
}
