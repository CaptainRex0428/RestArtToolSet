import {readFileSync} from 'node:fs'
import {createInterface} from 'node:readline'
import {pathToFileURL} from 'node:url'
import {preflight,requirementsStatus} from './requirements.mjs'
import {version} from './scope.mjs'
import {run} from './engine.mjs'
import {schema} from './direction-state.mjs'

const plugin='turing-distill'
const strings={type:'string'}
const properties={
  projectId:strings,root:{type:'string',description:'Absolute authorized project root.'},
  action:{enum:['record','candidate','extract','adapt','update','rollback','direction']},id:strings,
  directions:{type:'boolean'},direction:schema,groupId:strings,
  terms:{type:'array',minItems:1,maxItems:8,items:{type:'string',maxLength:100}},
  paths:{type:'array',minItems:1,maxItems:32,items:strings,description:'Selected project-relative text files or folders. For adaptation select exact entry files.'},
  select:{type:'object',required:['id','version','sha256'],additionalProperties:false,properties:{id:strings,version:{type:'integer'},sha256:strings}},
  purpose:{enum:['knowledge','contribution']},
  query:strings,offset:{type:'integer',minimum:0},limit:{type:'integer',minimum:1,maximum:32},history:{type:'boolean'},
  citations:{type:'array',items:{type:'object',required:['path','line'],properties:{path:strings,line:{type:'integer',minimum:1}}}},
  designRef:{type:'object',required:['designId','version','contentId'],properties:{designId:strings,version:{type:'integer'},contentId:strings}},
  record:{type:'object',description:'Method, architecture, standard or experience and supporting evidence. See the corresponding skill.'},
  candidate:{type:'object',required:['kind','description','body'],properties:{kind:{enum:['skill','agent']},description:strings,body:strings}},
  pack:{type:'object',required:['pluginId','skillId'],properties:{pluginId:strings,skillId:strings}},
  overlay:{type:'object',description:'Reviewed schema 1 organization and project rules.'},
  body:strings,previewId:strings,expiresAt:{type:'integer'},confirm:{const:true,type:'boolean'}
}
function tool(op,description,required,optional=[]){
  return {name:'distill_'+op,description,inputSchema:{type:'object',required,additionalProperties:false,
    properties:Object.fromEntries([...required,...optional].map(key=>[key,properties[key]]))},
    annotations:{readOnlyHint:op!=='apply',destructiveHint:op==='apply',openWorldHint:false}}
}
const scope=['projectId','root']
const common=[...scope,'id','action']
const options=['paths','citations','designRef','record','candidate','pack','overlay','body','direction']
const tools=[
  tool('status','Read the project index. Use directions=true to see scopes or direction to assess a proposal without saving it.',scope,['directions','direction']),
  tool('inspect','Inspect selected paths or recheck an existing groupId and resolve its original entries. No execution or changes.',scope,['paths','groupId']),
  tool('search','Search local records with query or terms. Only when explicitly selected for knowledge or contribution, provide select and purpose instead. No transmission or writes.',scope,['query','terms','history','offset','limit','select','purpose']),
  tool('preview','Preview a record, candidate, tool extraction, project direction, adaptation, update or rollback. Review structure and any local pending Catalog entries together. No writes.',common,options),
  tool('apply','Apply the exact preview only after explicit user approval, preserving scope and source hashes.',[...common,'previewId','expiresAt','confirm'],options)
]
const error=e=>/^[A-Z_]{3,50}$/.test(e?.message)?e.message:'CHECK_INPUT_OR_PATHS'
function call(op,input){
  if(op==='requirements_status')return requirementsStatus(plugin,version)
  preflight(plugin,version,op)
  return run(op,input)
}
function rpc(request){
  if(request.id===undefined)return
  const response={jsonrpc:'2.0',id:request.id}
  const {method,params}=request
  if(method==='initialize'){
    const versions=['2024-11-05','2025-03-26','2025-06-18','2025-11-25']
    response.result={protocolVersion:versions.includes(params?.protocolVersion)?params.protocolVersion:versions.at(-1),
      serverInfo:{name:plugin,version},capabilities:{tools:{}}}
  }else if(method==='ping')response.result={}
  else if(method==='tools/list')response.result={tools}
  else if(method==='tools/call'&&tools.some(t=>t.name===params?.name)){
    try{
      const value=call(params.name.slice(8),params.arguments)
      response.result={content:[{type:'text',text:JSON.stringify(value)}]}
    }catch(e){response.result={isError:true,content:[{type:'text',text:error(e)}]}}
  }else response.error={code:-32601,message:'Unknown operation'}
  return response
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  const op=process.argv[2]
  if(op==='mcp'){
    for await(const line of createInterface({input:process.stdin,crlfDelay:Infinity})){
      try{
        const response=rpc(JSON.parse(line))
        if(response)console.log(JSON.stringify(response))
      }catch{console.log(JSON.stringify({jsonrpc:'2.0',id:null,error:{code:-32700,message:'Invalid JSON'}}))}
    }
  }else if(!op||op==='--help')console.log('node distill.mjs status|inspect|search|preview|apply|requirements_status|mcp')
  else try{
    const input=op==='requirements_status'?{}:JSON.parse((process.argv[3]||readFileSync(0,'utf8')).replace(/^\uFEFF/,''))
    console.log(JSON.stringify(call(op,input)))
  }catch(e){console.error(JSON.stringify({error:error(e)}));process.exitCode=1}
}
export {run}
