import fs from 'node:fs'
import {sync} from './market.mjs'
import {installation,packErrors} from './pack-service.mjs'
import {featurePackages} from './project-policy.mjs'
import readline from 'node:readline'
import {pathToFileURL} from 'node:url'
import {dashboard} from './server.mjs'
import {requirementsStatus,preflight} from './requirements.mjs'

const version='0.7.1'
const string={type:'string'}
const schema=(properties,required=[])=>({type:'object',properties,required,additionalProperties:false})
const project=schema({projectId:string,projectKind:{const:'local',type:'string'},hostId:{const:'local',type:'string'},label:string,path:string,rootPaths:{type:'array',items:string,minItems:1,maxItems:64}},['projectId','projectKind','hostId','label','path','rootPaths'])
const installTool=apply=>{
 const base={root:string,projectId:string,pluginId:{type:'string',enum:featurePackages},mode:{type:'string',enum:['light','standard','full']},action:{type:'string',enum:['install','detach','rollback']}}
 const proof=apply?{previewId:string,expiresAt:{type:'integer'},confirm:{type:'boolean',const:true}}:{}
 return {name:apply?'manager_install_apply':'manager_install_preview',
  description:apply?'用户明确确认后，原样提交同一安装、解除引用或回退预览。不会分配或授权功能包。':'预览一个项目目录的功能包与工具。轻量仅插件，默认标准含必需工具，完整含可选工具。可预览解除引用或回退。不会下载或安装。',
  annotations:{readOnlyHint:!apply,destructiveHint:apply,openWorldHint:apply},
  inputSchema:schema({...base,...proof},['root','projectId','pluginId',...Object.keys(proof)])}
}
const structureTools=['status','preview','apply'].map(mode=>{
 const status=mode==='status',apply=mode==='apply'
 const args={projectId:string,...status?{}:{allowReorganize:{type:'boolean'},portable:{type:'boolean'}},
  ...apply?{previewId:string,confirm:{type:'boolean',const:true}}:{}}
 return {name:'manager_structure_'+mode,description:status?'查看已关联项目的整理偏好、来源和当前状态。':apply?'仅在用户明确确认预览后保存该项目的整理偏好。不会整理源文件或上传。':'预览是否允许整理结构。portable 为 true 会把偏好写到项目 .restart/toolset.json，默认请用 false。',
  inputSchema:schema(args,Object.keys(args)),annotations:{readOnlyHint:!apply,destructiveHint:apply,openWorldHint:false}}
})
async function structure(op,data){
 const tool=structureTools.find(x=>x.name==='manager_'+op)
 const props=tool?.inputSchema.properties
 if(!props||!data||Object.keys(data).length!==Object.keys(props).length||Object.entries(props).some(([key,s])=>typeof data[key]!==s.type)||!data.projectId||data.confirm===false)throw Error('INPUT')
 const status=op==='structure_status'
 const r=await sync(op.replace('structure_','private_'),status?{}:{...data,action:'structure'})
 const project=(r.next||r).projects.find(p=>p.projectId===data.projectId)
 if(!project?.linked||!project.structure)throw Error('ACCESS')
 return {projectId:data.projectId,structure:project.structure,preview:r.structure,previewId:r.previewId,result:r.result}
}
const allowedError=e=>['PRIVATE_STRUCTURE_UNSAFE','PRIVATE_STALE_PREVIEW','SYNC','ACCESS','SIDEBAR','INPUT','BUSY',...packErrors].includes(e?.message)?e.message:'FAILED'
function runInstall(op,data){
 preflight('turing-manager',version,op)
 return installation(op,data)
}
const tools=[
 {name:'manager_open',description:'Open Turing Manager on this desktop. Before opening, call list_projects when the host provides it, convert every local result to the complete read-only snapshot and pass it here. Global then shows all local projects. Only when the host has no list_projects capability may this tool be called without a snapshot. Local preferences control official marketplace checks and previously approved updates. No project binding or data upload.',inputSchema:schema({
  page:{type:'string',enum:['projects','matrix','plugins','settings','assets','roots','knowledge','workbench','graph']},currentId:string,
  snapshot:schema({schemaVersion:{type:'integer',const:2},projects:{type:'array',items:project,maxItems:256}},['schemaVersion','projects'])
 })},
 {name:'manager_status',description:'Check this Manager process without opening a page.',inputSchema:schema({})},
 {name:'manager_close',description:'Close only this Manager server and its pages after explicit approval.',inputSchema:schema({confirm:{type:'boolean',const:true}},['confirm'])},
 {name:'manager_requirements_status',description:'Read the local Node.js requirement. No installations.',inputSchema:schema({})},
 ...structureTools,installTool(false),installTool(true)
]
export async function mcp(service=dashboard()){
 const send=(id,result)=>console.log(JSON.stringify({jsonrpc:'2.0',id,result}))
 const fail=(id,code,message)=>console.log(JSON.stringify({jsonrpc:'2.0',id,error:{code,message}}))
 try{
  for await(const line of readline.createInterface({input:process.stdin,crlfDelay:Infinity})){
   let req
   try{req=JSON.parse(line)}catch{fail(null,-32700,'Invalid JSON');continue}
   if(req?.id===undefined)continue
   const {id,method,params}=req
   if(method==='initialize')send(id,{protocolVersion:params?.protocolVersion||'2025-06-18',serverInfo:{name:'turing-manager',version},capabilities:{tools:{}}})
   else if(method==='ping')send(id,{})
   else if(method==='tools/list')send(id,{tools})
   else if(method==='tools/call'){
    const data=params?.arguments||{}
    try{
     let value
     if(params?.name==='manager_open')value=await service.open(data)
     else if(params?.name==='manager_close'&&Object.keys(data).length===1&&data.confirm===true)value=service.close()
     else if(params?.name==='manager_status'&&!Object.keys(data).length)value=service.status()
     else if(params?.name==='manager_requirements_status'&&!Object.keys(data).length)value=requirementsStatus('turing-manager',version)
     else if(structureTools.some(t=>t.name===params?.name))value=await structure(params.name.slice(8),data)
     else if(['manager_install_preview','manager_install_apply'].includes(params?.name))value=await runInstall(params.name.slice(8),data)
     else throw Error('INPUT')
     send(id,{content:[{type:'text',text:JSON.stringify(value)}]})
    }catch(e){
     const error=allowedError(e)
     send(id,{isError:true,content:[{type:'text',text:JSON.stringify({error})}]})
    }
   }else fail(id,-32601,'Method not found')
  }
 }finally{service.close()}
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
 if(process.argv[2]==='mcp')await mcp()
 else if(['install_preview','install_apply',...structureTools.map(t=>t.name.slice(8))].includes(process.argv[2])){
  try{
   const input=fs.readFileSync(0,'utf8').replace(/^\uFEFF/,'')
   if(process.argv.length!==3||input.length>32768)throw Error('INPUT')
   const run=process.argv[2].startsWith('structure_')?structure:runInstall
   console.log(JSON.stringify(await run(process.argv[2],JSON.parse(input))))
  }catch(e){
   console.error(JSON.stringify({error:e instanceof SyntaxError?'INPUT':allowedError(e)}))
   process.exitCode=1
  }
 }
 else if(process.argv[2]==='requirements_status')console.log(JSON.stringify(requirementsStatus('turing-manager',version)))
 else{console.error('Use Turing Manager from a local Codex task.');process.exitCode=1}
}
