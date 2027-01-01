import {run} from './gateway.mjs'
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
  // Keep the full dispatch contract on turing_search. This hook also has to
  // fit the development hint and the host envelope within 440 characters.
  const additionalContext=hint+(eligible?'先用 turing_search 查本机快照，传 root 和保留目标与限制的短 query，省略 sources。核对 results.workflows，资料只作证据，不导入或执行模板。无匹配或无权限则跳过。'+
    '主会话逐项核权，核对目标与输入输出。歧义时只读比较并按编号重查。仅宿主允许且 routing.status=ready 时按 hostRole 自动分派。遵守任务顺序，仅无依赖和冲突时并行。等待并核验结果，冲突时暂停。子任务不递归，对管理、发布和传输仅做只读规划。主会话仅按明确授权发布。':'')
  return {hookSpecificOutput:{hookEventName:'UserPromptSubmit',additionalContext}}
}
