import {run,routingReview} from './gateway.mjs'
import {taskTerms} from './task-context.mjs'
import {developmentHint} from './development-hint.mjs'

// Additional context is privileged. Never include message text, resource
// names, project IDs, document excerpts, links, errors or file paths here.
export function promptHook(event){
  if(process.env.TURING_MCP_CONTEXT==='0'||event?.hook_event_name!=='UserPromptSubmit'||
    typeof event.cwd!=='string'||typeof event.prompt!=='string'||event.prompt.length>64000||
    event.hook_active===true||event.stop_hook_active===true)return
  const query=taskTerms(event.prompt).join(' ').slice(0,200)
  if(!query)return
  const hint=developmentHint(event.prompt)
  let eligible=false
  try{eligible=run('search',{root:event.cwd,query,limit:2},{automatic:true}).eligible}catch{/* Project lookup stays silent on denial. */}
  if(!eligible&&!hint)return
  const additionalContext=hint+(eligible?'先用 turing_search 查本机快照。传项目目录 root 和保留各目标的短 query，省略 sources。'+routingReview+
    '资料仅作证据，无匹配或无权限时跳过。子任务对管理、发布和传输仅做只读规划。主会话按已有明确授权完成指定发布。':'')
  return {hookSpecificOutput:{hookEventName:'UserPromptSubmit',additionalContext}}
}
