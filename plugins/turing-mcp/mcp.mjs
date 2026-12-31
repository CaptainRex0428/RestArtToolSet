import {reconcileAgents} from './agent-projection.mjs'
import {readFileSync} from 'node:fs'
import {createInterface} from 'node:readline'
import {preflight,requirementsStatus} from './requirements.mjs'
import {reason,check} from './access.mjs'
import {promptHook} from './prompt-hook.mjs'
import {run,tools} from './gateway.mjs'

const name='turing-mcp',version='0.7.4'
const instructions='用户指定定稿公开入库时，处理本机结果后自动交给 turing_knowledge_publish 预览。已有该目标与版本的明确批准时连续执行一次 apply 和同票据 verify。结果不明仅复验，不重发。即使没有 Hook，主会话接到项目任务后先用 turing_search，省略 sources。宿主允许委派且 routing.status=ready 时，核对目标后按 tasks 的 hostRole 自动分派，无需再次确认。等待全部结果并核对证据，子任务禁止递归。routing.guidance 只提示可参考的方法，不表示已执行或已授权。子任务对敏感操作仅做只读规划，主会话按已有明确授权连续完成提取和发布。先检索当前项目获授权的技能、智能体、内置方案、工具、经验和知识库资料。蒸馏、收录和知识预览会单独查询本机镜像，核对 hubLookup，跳过或过期不代表没有资料。Keeper 辅助决策、整理定稿。'+
  '用户明确要求该条入库后，才协调本机预览和 Sync 回执核对。私有内容不外传，公开另批。'+
  '原有检索与预览只读。只有独立获准的 turing_knowledge_publish 与 turing_plugin_publish 能执行单条发布。默认公开候选，明确私有的内容不上传。用户批准具体目标和版本后自动同步。Git 推送成功即完成，不回查远端，不等部署。结果不明时不重发。只在目标、项目、编号、版本和内容标识匹配且有效回执显示 onlineSynced=true 时报告已入库。保存、排队和镜像命中不算入库。'
function call(key,data){
  preflight(name,version,key)
  return run(key,data)
}
function message(req){
  if(req?.id===undefined)return
  const reply={id:req.id,jsonrpc:'2.0'}
  switch(req.method){
    case 'initialize': {
      const protocols=['2024-11-05','2025-03-26','2025-06-18','2025-11-25']
      const requested=req.params?.protocolVersion
      reply.result={protocolVersion:protocols.includes(requested)?requested:protocols.at(-1),
        serverInfo:{name,version},capabilities:{tools:{}},instructions}
      break
    }
    case 'ping':reply.result={};break
    case 'tools/list':reply.result={tools};break
    case 'tools/call':{
      const tool=tools.find(t=>t.name===req.params?.name)
      if(!tool)return {...reply,error:{code:-32602,message:'Unknown tool.'}}
      try{
        const value=call(tool.name.slice(7),req.params.arguments??{})
        reply.result={content:[{type:'text',text:JSON.stringify(value)}]}
      }catch(e){
        reply.result={isError:true,content:[{type:'text',text:reason(e)}]}
      }
      break
    }
    default:reply.error={code:-32601,message:'Method not found.'}
  }
  return reply
}
const key=process.argv[1]==='hook'?'hook':process.argv[2]
if(key==='hook'){
  try{
    const bytes=readFileSync(0)
    check(bytes.length<=256*1024)
    preflight(name,version,'search')
    const output=promptHook(JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/,'')))
    if(output)console.log(JSON.stringify(output))
  }catch{/* A hook failure must never block a task or disclose the event. */}
}else if(key==='mcp'){
  reconcileAgents()
  for await(const line of createInterface({input:process.stdin,crlfDelay:Infinity})){
    try{
      check(line.length<=128_000)
      const reply=message(JSON.parse(line))
      if(reply)console.log(JSON.stringify(reply))
    }catch{
      console.log(JSON.stringify({id:null,jsonrpc:'2.0',error:{code:-32700,message:'Parse error.'}}))
    }
  }
}else if(!key||key==='--help'){
  console.log('node mcp.mjs mcp|requirements_status|'+tools.map(t=>t.name.slice(7)).join('|')+'\nPass JSON on stdin.')
}else{
  try{
    const input=key==='requirements_status'?'':readFileSync(0,'utf8').replace(/^\uFEFF/,'').trim()
    check(input.length<=128_000)
    console.log(JSON.stringify(key==='requirements_status'?requirementsStatus(name,version):call(key,JSON.parse(input||'{}'))))
  }catch(e){
    console.error(JSON.stringify({error:e instanceof SyntaxError?'INVALID_INPUT':reason(e)}))
    process.exitCode=1
  }
}
