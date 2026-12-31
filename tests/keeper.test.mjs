import { test } from 'node:test'
import assert from 'node:assert/strict'
import { copyFileSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync, existsSync, rmSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import { keeper } from '../plugins/turing-keeper/core.mjs'

const plugin = fileURLToPath(new URL('../plugins/turing-keeper/', import.meta.url))
const entry = join(plugin, 'keeper.mjs')
function fixture(t) {
  const temp = mkdtempSync(join(tmpdir(), 'turing-keeper-'))
  t.after(() => rmSync(temp, { recursive: true, force: true }))
  process.env.TURING_SYNC_HOME=join(temp,'sync')
  const base = join(temp, 'state')
  const root = join(temp, '示例 workspace')
  const other = join(temp, 'second project')
  for (const dir of [root, other]) {
    mkdirSync(dir)
    writeFileSync(join(dir, 'notes.md'), 'one')
  }
  const run = (action, fields = {}) => keeper(action, { root, ...fields }, base)
  const record = { eventId: 'test-04', kind: 'test', summary: 'Local checks passed', evidence: ['notes.md'] }
  const send = (args, input, env = {}) => {
    const result = spawnSync(process.execPath, args, {
      cwd: other, input, encoding: 'utf8', timeout: 5000,
      env: { ...process.env, TURING_KEEPER_HOME: base, ...env }
    })
    assert.equal(result.status, 0, result.stderr)
    return result.stdout.trim()
  }
  return { base, root, other, run, record, send }
}

test('Keeper: exact project binding, preview, explicit consent, search, deduplication and pause', t => {
  const { base, root, other, run, record } = fixture(t)
  assert.deepEqual(run('status'), { bound: false })
  assert.throws(() => run('preview', record))
  assert.equal(existsSync(base), false)
  run('bind', { projectId: 'A' })
  assert.throws(() => run('bind', { projectId: 'B' }))
  const { previewId, expiresAt } = run('preview', record)
  const apply = { ...record, previewId, expiresAt, confirm: true }
  assert.equal(run('status').count, 0)
  assert.throws(() => run('apply', { ...apply, confirm: false }))
  assert.throws(() => run('apply', { ...apply, summary: 'Different' }))
  assert.throws(() => run('apply', { ...apply, expiresAt: 1 }))
  run('bind', { root: other, projectId: 'A' })
  assert.throws(() => run('apply', { ...apply, root: other }))
  assert.equal(run('apply', apply).status, 'saved')
  assert.equal(run('apply', apply).status, 'unchanged')
  assert.equal(run('preview', record).status, 'unchanged')
  assert.throws(() => run('preview', { ...record, kind: 'fix' }))
  assert.equal(run('query', { query: 'checks' }).matches, 1)
  assert.equal(run('query', { root: other }).count, 0)
  assert.equal(run('pause').paused, true)
  assert.throws(() => run('query'))
  assert.throws(() => run('preview', record))
  assert.equal(run('resume').paused, false)
  assert.equal(run('query').count, 1)
  assert.deepEqual(readdirSync(root), ['notes.md'])
  for (const name of readdirSync(base)) assert.ok(!readFileSync(join(base, name), 'utf8').includes('workspace'))
})

test('Keeper: reject stale evidence, revision changes, missing evidence and sensitive summaries', t => {
  const { run, root, record } = fixture(t)
  run('bind', { projectId: 'T' })
  const approval = () => ({ ...record, ...run('preview', record), confirm: true })
  const old = approval()
  run('pause')
  run('resume')
  assert.throws(() => run('apply', old))
  const changed = approval()
  writeFileSync(join(root, 'notes.md'), 'longer')
  assert.throws(() => run('apply', changed))
  for (const reference of ['../second project/notes.md', '.env', 'missing.md']) {
    assert.throws(() => run('preview', { ...record, evidence: [reference] }))
  }
  for (const summary of ['token=placeholder', 'person@example.test', 'first\nsecond', 'http://example.test']) {
    assert.throws(() => run('preview', { ...record, summary }))
  }
  assert.equal(run('query').count, 0)
})

test('Keeper: standalone CLI, private read-only hooks and stdio MCP handshake', t => {
  const { root, run, send, base } = fixture(t)
  const hook = JSON.stringify({ hook_event_name: 'UserPromptSubmit', cwd: root, prompt: 'private-message' })
  assert.equal(send([entry, 'hook'], hook), '')
  assert.ok(!existsSync(base))
  const binding = send([entry, 'bind'], JSON.stringify({ root, projectId: 'Y' }))
  assert.equal(JSON.parse(binding).bound, true)
  const notice = send([entry, 'hook'], hook)
  assert.equal(JSON.parse(notice).hookSpecificOutput.hookEventName, 'UserPromptSubmit')
  assert.ok(!notice.includes('private-message'))
  const manifest = JSON.parse(readFileSync(join(plugin, 'hooks/hooks.json'), 'utf8'))
  const windows = manifest.hooks.UserPromptSubmit[0].hooks[0].commandWindows
  const code = windows.match(/^node -e "(.+)" hook$/)[1]
  const cache = join(base, '插件 cache')
  mkdirSync(cache)
  for (const file of ['core.mjs', 'keeper-store.mjs', 'design.mjs', 'project-policy.mjs', 'keeper.mjs', 'knowledge.mjs', 'intake.mjs', 'public-page.mjs', 'knowledge-contract.mjs', 'requirements.mjs', 'requirements.json']) copyFileSync(join(plugin, file), join(cache, file))
  assert.equal(send(['-e', code, 'hook'], hook, { PLUGIN_ROOT: cache }), notice)
  run('pause')
  assert.equal(send([entry, 'hook'], hook), '')
  const requests = [
    { id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } },
    { method: 'notifications/initialized' },
    { id: 2, method: 'tools/list' },
    { id: 3, method: 'tools/call', params: { name: 'keeper_status', arguments: { root } } },
    { id: 4, method: 'tools/call', params: { name: 'keeper_query', arguments: { root } } }
  ]
  const lines = requests.map(r => JSON.stringify({ jsonrpc: '2.0', ...r })).join('\n')
  const replies = send([entry, 'mcp'], lines + '\n').split('\n').map(line => JSON.parse(line))
  assert.equal(replies.length, 4)
  assert.equal(replies[0].result.protocolVersion, '2025-06-18')
  assert.equal(replies[0].result.serverInfo.version,'0.5.0')
  assert.match(replies[0].result.instructions,/辅助决策.*默认不收录聊天.*Sync.*公开另行批准.*回执/)
  assert.match(replies[1].result.tools.find(x=>x.name==='keeper_knowledge_apply').description,/本机.*回执/)
  assert.equal(replies[1].result.tools.length, 16)
  assert.equal(JSON.parse(replies[2].result.content[0].text).paused, true)
  assert.equal(replies[3].result.isError, true)
  for (const file of readdirSync(base).filter(x => x.endsWith('.json'))) {
    assert.ok(!readFileSync(join(base, file), 'utf8').includes('private-message'))
  }
})

test('Keeper hooks: only verified successful local binding, no writes or chat disclosure', t => {
  const { root, other, run, send, base, record } = fixture(t)
  const { hooks } = JSON.parse(readFileSync(join(plugin, 'hooks/hooks.json'), 'utf8'))
  const meta = { cwd: root, session_id: 'private-id', turn_id: 'private-turn', transcript_path: 'private-file' }
  const prompt = { ...meta, hook_event_name: 'UserPromptSubmit', prompt: 'private-text' }
  const stop = { ...meta, hook_event_name: 'Stop', last_assistant_message: '已修复 private-bug', stop_hook_active: false }
  const invoke = payload => send([entry, 'hook'], JSON.stringify(payload))
  assert.equal(invoke(stop), '')
  assert.equal(existsSync(base), false)
  const args = { root, projectId: 'sample' }
  const rpc = { id: 1, method: 'tools/call', params: { name: 'keeper_bind', arguments: args } }
  const result = JSON.parse(send([entry, 'mcp'], JSON.stringify(rpc) + '\n')).result
  assert.match(invoke(prompt),/keeper_finish/)
  for(const text of ['仅项目','仅留项目','只留在项目','仅保留在本项目','只存当前项目','这次不建议','不需要提醒','这次不要保存','project only']){
    assert.doesNotMatch(invoke({...prompt,prompt:text}),/keeper_finish/)
  }
  assert.doesNotMatch(send([entry,'hook'],JSON.stringify(prompt),{TURING_KEEPER_SUGGESTIONS:'0'}),/keeper_finish/)
  const post = {
    ...meta, hook_event_name: 'PostToolUse', tool_name: 'mcp__turing_keeper__keeper_bind',
    tool_input: args, tool_response: result
  }
  assert.equal(hooks.PostToolUse[0].matcher, '^mcp__turing_keeper__keeper_bind$')
  for (const patch of [
    { tool_name: 'other' }, { tool_input: { ...args, root: other } },
    { tool_input: { ...args, projectId: 'B' } }, { tool_response: { ...result, isError: true } },
    { tool_response: {} }, { tool_response: { content: [{ type: 'text', text: '{}' }] } }
  ]) assert.equal(invoke({ ...post, ...patch }), '')
  const snapshot = () => readdirSync(base).map(file => readFileSync(join(base, file), 'utf8'))
  const before = snapshot()
  const cache = join(other, '插件 cache')
  mkdirSync(cache)
  for (const file of ['core.mjs', 'keeper-store.mjs', 'design.mjs', 'project-policy.mjs', 'keeper.mjs', 'knowledge.mjs', 'intake.mjs', 'public-page.mjs', 'knowledge-contract.mjs', 'requirements.mjs', 'requirements.json']) copyFileSync(join(plugin, file), join(cache, file))
  assert.equal(hooks.Stop,undefined)
  assert.equal(invoke(stop),'')
  const notices = [prompt, post].map(payload => {
    const name = payload.hook_event_name
    const command = hooks[name][0].hooks[0]
    assert.equal(command.command, 'node "$PLUGIN_ROOT/keeper.mjs" hook')
    const code = command.commandWindows.match(/^node -e "(.+)" hook$/)[1]
    const output = invoke(payload)
    assert.equal(send(['-e', code, 'hook'], JSON.stringify(payload), { PLUGIN_ROOT: cache }), output)
    assert.ok(!output.includes('private-'))
    const notice = JSON.parse(output)
    assert.equal(notice.hookSpecificOutput.hookEventName, name)
    assert.match(notice.hookSpecificOutput.additionalContext,/辅助决策.*用户明确指定.*Sync.*成功回执/)
    return output.match(/turn-[a-f0-9]{64}/)[0]
  })
  assert.equal(new Set(notices).size, 1)
  assert.deepEqual(snapshot(), before)
  for (const last_assistant_message of ['下一步将修复', '测试失败', '未完成', '已修复，等待预览', '已完成，已入库', 'hello', null]) {
    assert.equal(invoke({ ...stop, last_assistant_message }), '')
  }
  assert.equal(invoke({ ...stop, stop_hook_active: true }), '')
  assert.equal(invoke({ ...stop, cwd: other }), '')
  assert.equal(invoke({ ...stop, turn_id: undefined }), '')
  assert.equal(send([entry, 'hook'], '{broken'), '')
  const event = { ...record, eventId: notices[0] }
  run('apply', { ...event, ...run('preview', event), confirm: true })
  assert.equal(invoke(stop), '')
  assert.equal(invoke({ ...stop, turn_id: 'next' }),'')
  run('pause')
  for (const payload of [prompt, post, { ...stop, turn_id: 'next' }]) assert.equal(invoke(payload), '')
})

test('a file-free note stays in the project and out of all exchange inputs',t=>{
  const {base,root,run}=fixture(t)
  run('bind',{projectId:'project'})
  const note={eventId:'sketch',kind:'note',summary:'走廊里先试试一组可移动展板'}
  const preview=run('preview',note)
  assert.equal(preview.target,'project')
  assert.throws(()=>run('apply',{...note,...preview}))
  assert.equal(run('apply',{...note,...preview,confirm:true}).status,'saved')
  assert.equal(run('query',{query:'走廊'}).matches,1)
  assert.equal(run('knowledge_query').total,0)
  const state=JSON.parse(readFileSync(join(base,readdirSync(base)[0]),'utf8'))
  assert.equal(state.notes.length,1)
  assert.deepEqual(state.records,[])
  assert.equal(state.knowledge,undefined)
  assert.deepEqual(readdirSync(root),['notes.md'])
  assert.throws(()=>run('preview',{...note,kind:'test'}))
})

test('wrap-up suggestions require specific original verified reuse and persist only project-scoped receipts',t=>{
  const {base,root,other,run,send}=fixture(t)
  const candidate={kind:'fix',summary:'用分段快照保持多视图筛选时的原始节点和连线方向',original:true,reusable:true,
    validation:'verified',verification:'三组有向图回归用例全部通过',reuse:'在另一套多视图数据分析工具复用',evidence:['notes.md']}
  const args={eventId:'task-1',projectId:'demo',candidates:[candidate]}
  run('bind',{projectId:'demo'})
  const second={...candidate,kind:'architecture',summary:'将快照元数据与临时布局分开，保持多视图节点标识稳定'}
  for(const change of [{original:false},{reusable:false},{validation:'unverified'},{verification:''},
    {summary:'日常任务已完成'},{reuse:'已复用'},{evidence:['missing']},{evidence:['../other']},{kind:'progress'}]){
    assert.equal(run('finish',{...args,candidates:[{...candidate,...change}]}).suggest,false)
  }
  for(const option of [{silent:true},{knowledgeRequested:true}]){
    assert.equal(run('finish',{...args,...option}).suggest,false)
  }
  const finish=(data,env={})=>JSON.parse(send([entry,'finish'],JSON.stringify({root,...data}),env))
  assert.equal(finish(args,{TURING_KEEPER_SUGGESTIONS:'0'}).suggest,false)
  assert.equal(existsSync(join(base,'suggestions')),false)
  const first=finish({...args,candidates:[candidate,candidate,second]})
  assert.equal(first.suggest,true)
  assert.equal(first.indices.length,2)
  assert.equal(first.knowledgeSaved,false)
  assert.equal(finish({...args,eventId:'another-session',candidates:[{...candidate,summary:candidate.summary+'。'}]}).suggest,false)
  assert.equal(finish({...args,candidates:[{...candidate,summary:candidate.summary+'且新的跨域测试完全通过'}]}).suggest,false)
  assert.equal(run('status').revision,1)
  assert.equal(run('knowledge_query').total,0)
  const receipts=join(base,'suggestions')
  const data=readFileSync(join(receipts,readdirSync(receipts)[0]),'utf8')
  for(const plain of [candidate.summary,candidate.verification,candidate.reuse,args.eventId,'notes.md'])assert.ok(!data.includes(plain))
  run('bind',{root:other,projectId:'second-project'})
  assert.equal(finish({...args,root:other,projectId:'second-project'}).suggest,true)
  run('pause')
  assert.throws(()=>run('finish',args))
})

test('knowledge uses an identical portable contract, private defaults and explicit version approval',t=>{
  const {run,root,other,send}=fixture(t)
  assert.equal(readFileSync(join(plugin,'knowledge-contract.mjs'),'utf8'),readFileSync(join(plugin,'../turing-sync/knowledge-contract.mjs'),'utf8'))
  const catalog=JSON.parse(send([entry,'knowledge_catalog'],''))
  assert.deepEqual([catalog.sections.length,catalog.scenarios.length,catalog.assetTypes.length],[10,8,7])
  const idea={knowledgeRequested:true,knowledgeId:'demo',version:1,section:'灵感库',scenario:'设计与创作',assetType:'知识与规范',
    title:'交互草图',summary:'手绘地图',body:'试一次手绘导览。\n第二行。',related:['one'],capabilities:['brush']}
  assert.throws(()=>run('knowledge_preview',idea))
  run('bind',{projectId:'demo'})
  run('bind',{projectId:'demo',root:other})
  for(const knowledgeRequested of [undefined,false,'yes'])assert.throws(()=>run('knowledge_preview',{...idea,knowledgeRequested}),/explicit user request/)
  const plan=run('knowledge_preview',idea)
  assert.equal(plan.record.visibility,'private')
  assert.equal(plan.record.level,'draft')
  const approve=(record,p)=>({...record,previewId:p.previewId,expiresAt:p.expiresAt,confirm:true})
  const save=approve(idea,plan)
  assert.equal(run('knowledge_query').total,0)
  for(const patch of [{root:other},{confirm:false},{knowledgeRequested:undefined},{knowledgeRequested:false},{body:'edited'},{expiresAt:1},{visibility:'public'}]) {
    assert.throws(()=>run('knowledge_apply',{...save,...patch}))
  }
  assert.equal(run('knowledge_apply',save).contentId,plan.contentId)
  assert.equal(run('knowledge_apply',save).status,'unchanged')
  assert.equal(run('knowledge_query',{query:'第二行',scenario:'设计与创作'}).total,1)
  assert.equal(run('knowledge_query',{root:other}).total,0)
  assert.equal(run('query').total,undefined)
  assert.equal(run('query').count,0)
  const revision={...idea,version:2,supersedes:plan.contentId,body:'',source:'https://example.org/guide',validation:'obsolete'}
  assert.throws(()=>run('knowledge_preview',{...revision,supersedes:'a'.repeat(64)}))
  const v2=run('knowledge_preview',revision)
  run('pause')
  assert.throws(()=>run('knowledge_query'))
  assert.throws(()=>run('knowledge_apply',approve(revision,v2)))
  run('resume')
  assert.throws(()=>run('knowledge_apply',approve(revision,v2)))
  run('knowledge_apply',approve(revision,run('knowledge_preview',revision)))
  assert.equal(run('knowledge_query').total,0)
  assert.equal(run('knowledge_query',{history:true,limit:1}).next,1)
  assert.equal(run('knowledge_query',{history:true,offset:1}).items[0].id,plan.contentId)
  for(const patch of [{body:''},{source:'https://user@example.org/secret'},{source:'file:///secret'},
    {source:'https://example.org/path?auth=test'},{body:'token=hidden'},{related:['demo']},{body:'路径为/home/user'},
    {visibility:'public',level:'reviewed'},{level:'reusable'},{section:'unknown'},{related:['..']},{body:'x'.repeat(6001)}]) {
    assert.throws(()=>run('knowledge_preview',{...idea,...patch,knowledgeId:'sample',...(patch.related?.[0]==='demo'?{related:['sample']}:{})}))
  }
  const cli=(op,input)=>JSON.parse(send([entry,'knowledge_'+op],JSON.stringify({root,...input})))
  const extra={...idea,knowledgeId:'idea-2'}
  const p=cli('preview',extra)
  const rpc=(name,args)=>JSON.parse(send([entry,'mcp'],JSON.stringify({jsonrpc:'2.0',method:'tools/call',id:1,params:{name:'keeper_knowledge_'+name,arguments:args}})+'\n')).result
  assert.equal(JSON.parse(rpc('apply',{...approve(extra,p),root}).content[0].text).status,'saved')
  assert.equal(JSON.parse(rpc('query',{root}).content[0].text).total,1)
  assert.equal(cli('query',{history:true}).total,3)
})

test('Keeper separates local approval, reviewed handoff, private exchange and remote proof without persisting routing hints',t=>{
  const {base,run}=fixture(t)
  const projectId='studio'
  run('bind',{projectId})
  const item={projectId,knowledgeRequested:true,knowledgeId:'signs',version:1,title:'标牌字号',summary:'优先可读性',
    body:'按最远观看距离核定字号。',section:'项目库',scenario:'设计与创作',assetType:'知识与规范'}
  function save(input){
    const preview=run('knowledge_preview',input)
    assert.equal(preview.handoff.status,'preview')
    assert.equal(preview.handoff.onlineSynced,false)
    assert.equal(preview.handoff.nextTool,'keeper_knowledge_apply')
    assert.equal(preview.transfer,false)
    const applied=run('knowledge_apply',{...input,previewId:preview.previewId,expiresAt:preview.expiresAt,confirm:true})
    const duplicate=run('knowledge_preview',input)
    assert.equal(duplicate.status,'unchanged')
    assert.deepEqual(duplicate.handoff,applied.handoff)
    for(const r of [applied,duplicate]){
      assert.equal(r.transfer,false)
      assert.equal(r.handoff.status,'local_only')
      assert.equal(r.handoff.pushed,false)
      assert.equal(r.handoff.verified,false)
      assert.equal(r.handoff.onlineSynced,false)
      assert.equal(r.handoff.projectId,projectId)
      assert.equal(r.handoff.knowledgeId,input.knowledgeId)
      assert.equal(r.handoff.version,input.version)
      assert.equal(r.handoff.contentId,preview.contentId)
    }
    return applied.handoff
  }
  const draft=save(item)
  assert.equal(draft.nextTool,undefined)
  assert.deepEqual(draft.revision,{tool:'keeper_knowledge_preview',supersedes:draft.contentId,version:2})
  assert.doesNotMatch(JSON.stringify(draft),/sync_git_|sync_exchange_/)
  const shared=save({...item,visibility:'shared',level:'reviewed',validation:'verified',version:2,supersedes:draft.contentId})
  assert.equal(shared.nextTool,'sync_exchange_preview')
  assert.doesNotMatch(JSON.stringify(shared),/sync_git_/)
  const released=save({...item,visibility:'public',level:'reviewed',validation:'adopted',version:3,supersedes:shared.contentId})
  assert.equal(released.nextTool,'sync_git_profile')
  assert.match(released.nextAction,/turing_knowledge_publish.*用户批准.*Git 推送成功.*不要重发/)
  const expired=save({...item,validation:'obsolete',version:4,supersedes:released.contentId})
  assert.equal(expired.nextTool,undefined)
  assert.equal(expired.revision,undefined)
  assert.equal(run('query').count,0)
  assert.equal(run('knowledge_query',{history:true}).total,4)
  assert.equal(existsSync(process.env.TURING_SYNC_HOME),false)
  assert.doesNotMatch(readFileSync(join(base,readdirSync(base)[0]),'utf8'),/handoff|verified":true|nextTool|pushed/)
})
