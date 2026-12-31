import fs from 'node:fs'
import {createInterface} from 'node:readline'
import {preflight,requirementsStatus} from './requirements.mjs'
import {run} from './bundle.mjs'

const name='turing-export',version='0.1.0'
const instructions='只在当前项目打包已授权的业务技能和当前智能体模板。export_list 查完整 key，export_preview 核对新增依赖、文件、外部要求、版本和目标。用户明确确认本次分享范围后才用 export_apply 原样提交。仅生成本机 ZIP，方案留在项目内。不上传、不自动安装、不执行包内脚本。'
const str={type:'string'}
const plan={
  name:{type:'string',description:'独立插件的英文短名，2 到 48 个小写字母、数字或中划线，以字母开头。'},
  version:{type:'string',description:'新包版本，例如 1.0.0。'},
  displayName:{type:'string',description:'新方案的展示名称，可以使用中文。'},
  select:{type:'array',items:str,minItems:1,maxItems:64,uniqueItems:true,description:'选定的完整 key，技能为 包/技能，角色为 包/技能/角色。'},
  previousVersion:{type:'string',description:'复用该名称旧版本的方案。此时省略 displayName、select。'}
}
function tool(op,description,fields,required=[]){
  return {name:'export_'+op,description,inputSchema:{type:'object',additionalProperties:false,
    properties:{root:str,projectId:str,...fields},required:['root','projectId',...required]},
    annotations:{readOnlyHint:op!=='apply',openWorldHint:false,destructiveHint:false}}
}
const tools=[
  tool('list','列出本项目可以打包的已发布技能与当前角色。按完整 key 选取，不返回正文。传 plans=true 列出本项目保存的打包方案名称和版本。',{query:str,plans:{type:'boolean'}}),
  tool('preview','只读生成分享清单，核对自动附带的依赖、引用、敏感信息和保存位置。新方案请传 displayName 和 select，或用 previousVersion 复用旧方案。',plan,['name','version']),
  tool('apply','用户确认完整范围后，原样传入预览的 input 和确认字段。在项目内另存独立插件 ZIP 和更新方案，不覆盖、不上传。',
    {...plan,previewId:str,expiresAt:{type:'integer'},confirm:{type:'boolean',const:true}},['name','version','previewId','expiresAt','confirm'])
]
function invoke(op,args){
  if(op==='requirements_status')return requirementsStatus(name,version)
  preflight(name,version,op)
  return run(op,args)
}
function reason(error){
  if(error instanceof SyntaxError)return 'EXPORT_INVALID_DOCUMENT'
  if(error.message==='EXPORT_DEPENDENCY_UNAVAILABLE'&&error.affected)
    return JSON.stringify({error:error.message,affected:error.affected,message:'该条目的必要依赖缺失、未授权或不唯一，无法生成独立包。'})
  return /^(?:(?:EXPORT|PROJECT|PACKAGE|ARCHIVE|PRIVATE)_[A-Z_]+|SENSITIVE_CONTENT|LOCAL_PATH|STALE_AUTHORIZATION|SOURCE)$/.test(error.message)?
    error.message:'EXPORT_UNAVAILABLE'
}
function rpc(req){
  if(req?.id===undefined)return
  const reply={jsonrpc:'2.0',id:req.id}
  const protocols=['2024-11-05','2025-03-26','2025-06-18','2025-11-25']
  if(req.method==='initialize'){
    const v=req.params?.protocolVersion
    reply.result={protocolVersion:protocols.includes(v)?v:protocols.at(-1),serverInfo:{name,version},capabilities:{tools:{}},instructions}
  }else if(req.method==='tools/list')reply.result={tools}
  else if(req.method==='ping')reply.result={}
  else if(req.method==='tools/call'){
    const t=tools.find(tool=>tool.name===req.params?.name)
    if(!t)return {...reply,error:{code:-32602,message:'Unknown tool.'}}
    try{
      const result=invoke(t.name.slice(7),req.params.arguments)
      reply.result={content:[{type:'text',text:JSON.stringify(result)}]}
    }catch(error){reply.result={isError:true,content:[{type:'text',text:reason(error)}]}}
  }else reply.error={code:-32601,message:'Method not found.'}
  return reply
}
function parse(raw){
  if(raw.length>65536)throw Error('EXPORT_INPUT')
  return JSON.parse(raw.replace(/^\uFEFF/,''))
}
const op=process.argv[2]
if(op==='mcp'){
  for await(const line of createInterface({input:process.stdin,crlfDelay:Infinity})){
    try{const reply=rpc(parse(line));if(reply)console.log(JSON.stringify(reply))}
    catch{console.log(JSON.stringify({jsonrpc:'2.0',id:null,error:{code:-32700,message:'Parse error.'}}))}
  }
}else if(!op||op==='--help')console.log('node export.mjs mcp|list|preview|apply|requirements_status')
else try{
  console.log(JSON.stringify(invoke(op,op==='requirements_status'?{}:parse(fs.readFileSync(0,'utf8')))))
}catch(error){console.error(JSON.stringify({error:reason(error)}));process.exitCode=1}
