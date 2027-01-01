import fs from 'node:fs'
import {createInterface} from 'node:readline'
import {preflight,requirementsStatus} from './requirements.mjs'
import {enrichCatalog} from './intake.mjs'
import {catalog} from './library.mjs'
import {handoffSchema} from './handoff.mjs'
import {featurePackages} from './project-policy.mjs'
const name='turing-catalog',version='0.3.10'
const instructions='收录或整理选型经验前，先用 catalog_status 核对本机目录。项目已授权时，用 turing_search 按短主题查全部来源，核对 results.hub 的 status、cache、partial 和 items。'+
  '已获准联网刷新时先核对 sync_git_profile，再用 sync_git_refresh 刷新并复查，不用 sync_git_run。按命中 id 用单一来源 hub 与 entryId 查正文，对照来源、版本和适用条件决定复用、增补或新建。'+
  '未配置、未授权、空镜像、过期、截断或查询失败时说明缺口，仅按可用证据处理。Distill 保留可复用实现，Catalog 整理同源的选型与用法。目录审定后用 catalog_status 的 handoff 核对版本和指纹。用户指定定稿公开入库时，处理本机结果后自动交给 turing_knowledge_publish 预览。已有该目标与版本的明确批准时连续执行一次 apply 和同票据 verify。结果不明仅复验，不重发。'
const str={type:'string'},bool={type:'boolean'},int={type:'integer'}
const list=items=>({type:'array',items})
const schema=(properties,required=[])=>({type:'object',properties,required,additionalProperties:false})
const pin=schema({platform:str,asset:str,tag:str,format:{type:'string',enum:['file','zip']},sha256:str,entry:str,bytes:int},
  ['platform','asset','tag','format','sha256','entry'])
const record=schema({id:str,name:str,kind:{type:'string',enum:['tool','mcp','plugin','skill','model','service','workflow']},
  author:str,license:str,version:str,purpose:str,source:str,features:list(str),manual:str,releases:list(pin)},
  ['source'])
const pluginId={type:'string',enum:featurePackages}
const request={
  action:{type:'string',enum:['collect','collect_many','extract','review','replace','attach','detach','retire','rollback','adopt']},
  paths:{type:'array',items:str,minItems:1,maxItems:32},
  records:{type:'array',minItems:1,maxItems:32,items:record},expectedRevision:int,
  record,id:str,previous:str,required:bool,pluginId,verified:{type:'boolean',description:'仅在用户已核对来源、版本、许可及适用的文件摘要后传 true。'},
  bundle:schema({schema:{type:'integer',const:1},entries:list(schema({record,bindings:list(schema({pluginId,required:bool},['pluginId','required']))},['record','bindings'])),fingerprint:str},['schema','entries','fingerprint'])
}
function tool(op,description,properties,required){
  return {name:'catalog_'+op,description,inputSchema:schema({root:str,projectId:str,...properties},['root','projectId',...required]),
    annotations:{readOnlyHint:op!=='apply',openWorldHint:op==='preview',destructiveHint:op==='apply'}}
}
const tools=[
  tool('status','查本机目录与原始出处，结合 turing_search 核对已有知识。exportIds 用于迁移复核。仅用户明确指定一条已审核记录入库后，单独用 handoff 生成 Keeper 私有预览参数。不会保存或推送。',{query:str,offset:int,limit:int,exportIds:list(str),handoff:handoffSchema},[]),
  tool('preview','先查项目目录及可用的知识库。预览收录、审核、关联、解除关联、替换、导入、停用或回退。只收录一个公开链接时传 record.source。用户明确给出的公开链接可用 readPublicSource 匿名读取一次，不会安装。',{...request,readPublicSource:{type:'boolean',const:true}},['action']),
  tool('apply','用户确认后保存同一预览的目录变更。不会下载、安装或授权。',{...request,previewId:str,expiresAt:int,confirm:bool},['action','previewId','expiresAt','confirm'])
]
function invoke(op,input){
  preflight(name,version,op)
  if(op==='requirements_status')return requirementsStatus(name,version)
  if(op==='preview'&&input.action==='collect'&&input.readPublicSource===true){
    const {readPublicSource,...draft}=input
    const first=catalog(op,draft)
    if(first.status!=='preview'||!draft.record?.source)return first
    return enrichCatalog(draft).then(next=>({...catalog(op,next),input:next}))
  }
  return catalog(op,input)
}
const message=e=>e instanceof SyntaxError?'CATALOG_INPUT':
  /^(?:CATALOG_|PROJECT_|PACKAGE_|PRIVATE_|INSTALL_|UNSAFE_)[A-Z_]+$/.test(e?.message)?e.message:'CATALOG_UNAVAILABLE'
async function rpc(req){
  if(req?.id===undefined)return
  const reply={jsonrpc:'2.0',id:req.id}
  const protocols=['2024-11-05','2025-03-26','2025-06-18','2025-11-25']
  if(req.method==='initialize')reply.result={protocolVersion:protocols.includes(req.params?.protocolVersion)?req.params.protocolVersion:protocols.at(-1),serverInfo:{name,version},capabilities:{tools:{}},instructions}
  else if(req.method==='tools/list')reply.result={tools}
  else if(req.method==='ping')reply.result={}
  else if(req.method==='tools/call'){
    const t=tools.find(x=>x.name===req.params?.name)
    if(!t)return {...reply,error:{code:-32602,message:'Unknown tool.'}}
    try{
      reply.result={content:[{type:'text',text:JSON.stringify(await invoke(t.name.slice(8),req.params.arguments??{}))}]}
    }catch(e){reply.result={isError:true,content:[{type:'text',text:message(e)}]}}
  }else reply.error={code:-32601,message:'Method not found.'}
  return reply
}
function parse(line){
  if(line.length>512000)throw Error('CATALOG_INPUT')
  return JSON.parse(line)
}
const op=process.argv[2]
if(op==='mcp'){
  for await(const line of createInterface({input:process.stdin,crlfDelay:Infinity})){
    try{const reply=await rpc(parse(line));if(reply)console.log(JSON.stringify(reply))}
    catch{console.log(JSON.stringify({jsonrpc:'2.0',id:null,error:{code:-32700,message:'Parse error.'}}))}
  }
}else if(!op||op==='--help')console.log('node catalog.mjs mcp|status|preview|apply|requirements_status')
else try{
  const raw=op==='requirements_status'?'{}':fs.readFileSync(0,'utf8').replace(/^\uFEFF/,'').trim()
  console.log(JSON.stringify(await invoke(op,parse(raw))))
}catch(e){console.error(JSON.stringify({error:message(e)}));process.exitCode=1}
