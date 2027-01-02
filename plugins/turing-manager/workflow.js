'use strict'
// Loaded by workflow.html only. The reader and exported templates have no host.
window.RestArtWorkflowHost=(()=>{
 const issues={
  FLOW_READ_INSTALL:'请在 Manager 安装或更新 Turing MCP 和 Distill，再打开项目流程。',
  FLOW_INSTALL:'请在 Manager 更新并启用 Turing MCP 0.11.x，然后重新打开工作室。',
  FLOW_ACCESS:'请检查项目授权和功能包分配。若授权刚有变化，请重新核对项目能力。',
  FLOW_STALE:'本次核对已失效。请重新选择项目，核对后再运行。',
  FLOW_INPUT:'请检查流程和输入。RSS 数组限 1 到 100 条，每条需有 title 和公开的 http 或 https 网址 url。',
  FLOW_PAUSED:'项目已暂停。请核对 Keeper 状态。',
  BUSY:'Manager 正在处理另一项操作。请稍后重新核对。'
 }
 const labels={planned:'已核对',waiting:'等待操作',completed:'已完成',pending:'等待上游',blocked:'未能分派',failed:'失败',skipped:'已跳过'}
 const reasons={NOT_AVAILABLE:'当前项目没有匹配项。请核对步骤类型、能力 ID 和项目授权。',AMBIGUOUS:'有多个匹配项。请在步骤设置中填写唯一的能力 ID。',REJECTED:'未通过',BRANCH:'条件不符',NO_ACTIVE_INPUT:'上游已跳过',INVALID_INPUT:'请检查输入格式。',REPORTED_FAILURE:'已报告失败'}
 const buttons={
  DECISION_REQUIRED:[['是','yes'],['否','no']],
  REVIEW_REQUIRED:[['复核通过','approve'],['退回复核','reject']],
  APPROVAL_REQUIRED:[['同意继续','approve'],['拒绝','reject']],
  MANUAL_REQUIRED:[['已完成这一步','done'],['报告失败','failed']],
  HOST_REQUIRED:[['已在宿主中完成','done'],['报告失败','failed']]
 }
 const sample=[{title:'本周简报',url:'https://example.org/news'},{title:'本周简报',url:'https://example.org/news?utm_source=feed'},{title:'课程更新',url:'https://example.com/course'}]
 const el=(tag,text='')=>{const item=document.createElement(tag);item.textContent=text;return item}
 const describe=a=>[a.kind,a.ref,a.pluginId,a.version].filter(Boolean).join(' · ')
  async function post(data){
   const res=await fetch('api',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json','X-Manager':'1'},
    body:JSON.stringify({op:'workflow',data})})
   const result=await res.json()
   if(!res.ok)throw Error(result.error)
   return result
  }
 function projectFlows(area,open){
  const select=el('select'),info=el('p'),list=el('div'),pages=el('div')
  area.closest('dialog').classList.add('wf-gallery')
  const kinds={method:'方法文档',skill:'技能',agent:'智能体',solution:'解决方案',experience:'经验记录'}
  info.className='wf-summary'
  select.setAttribute('aria-label','项目与目录')
  info.setAttribute('role','status')
  list.className='wf-template-grid'
  pages.className='wf-transfer-line'
  select.append(new Option('请选择项目与目录',''))
  select.disabled=true
  area.append(select,info,list,pages)
  let request=0
  function button(label,fn){
   const b=el('button',label)
   b.type='button'
   b.onclick=fn
   return b
  }
  async function load(data,show){
   const serial=++request
   const active=()=>request===serial&&area.isConnected&&area.closest('dialog')?.open
   if(data.action!=='read'){list.replaceChildren();pages.replaceChildren()}
   if(data.project===''){info.textContent='请选择项目与目录。';return}
   info.textContent='正在读取项目流程…'
   try{
    const result=await post(data)
    if(!active())return
    info.textContent=''
    show(result)
   }catch(error){
    if(!active())return
    list.replaceChildren()
    pages.replaceChildren()
    info.textContent=issues[error.message]||'读取失败，请从 Manager 重新打开工作室。'
    pages.append(button('重新读取',()=>{area.replaceChildren();projectFlows(area,open)}))
   }
  }
  function page(offset){
   const project=select.value
   load({action:'page',project,offset},({items,total,next})=>{
    info.textContent=total?'共 '+total+' 份 · 在本页编辑副本，离开前请导出草稿。':'这个目录还没有可查看的流程。'
    for(const {title,type,origin,stepCount,visibility,patternSha256,select:ref} of items){
     const card=el('article')
     card.className='wf-template-card'
     const similar=patternSha256&&items.some(item=>item.select.id!==ref.id&&item.patternSha256===patternSha256)
     const label=el('div'),actions=el('div')
     label.className='wf-template-label'
     actions.className='wf-template-actions'
     label.append(el('b',kinds[type]||'项目记录'),el('span',(visibility==='private'?'私有 · ':'')+'第 '+ref.version+' 版'))
     const view=edit=>load({action:'read',project,select:ref},row=>open(row,edit))
     const edit=button('编辑副本',()=>view(true))
     edit.className='wf-primary'
     actions.append(button('查看画布',()=>view(false)),edit)
     const name=el('strong',title)
     name.title=ref.id
     const info=el('small',[origin==='explicit'?'原文流程':'自动整理',stepCount+' 步',similar?'本页有相同步骤，来源独立':''].filter(Boolean).join(' · '))
     card.append(label,name,info,actions)
     list.append(card)
    }
    if(offset)pages.append(button('上一页',()=>page(Math.max(0,offset-8))))
    if(next!==null)pages.append(button('下一页',()=>page(next)))
   })
  }
  select.onchange=()=>page(0)
  load({action:'sources'},({projects})=>{
   if(!projects.length){info.textContent='请在工程配置中为项目分配并授权 Turing MCP 和 Distill 的检索功能。';return}
   for(const p of projects){
    const duplicate=projects.some(o=>o.projectId!==p.projectId&&o.name===p.name)
    const multiple=projects.some(o=>o.projectId===p.projectId&&o.key!==p.key)
    const folder=multiple?[(p.folder||'目录'),p.number].join(' #'):''
    select.append(new Option([p.name||p.projectId,duplicate&&p.projectId,folder].filter(Boolean).join(' · '),p.key))
   }
   select.disabled=false
   if(projects.length===1){select.value=projects[0].key;page(0)}
   else info.textContent='请选择项目与目录。'
  })
 }
 function dispatch(flow,area){
  const group=el('fieldset'),select=el('select'),info=el('p'),report=el('div')
  area.replaceChildren(group)
  select.setAttribute('aria-label','运行项目')
  info.setAttribute('role','status')
  let busy=false
  async function run(fn){
   if(busy||!area.isConnected)return
   group.disabled=busy=true
   info.textContent='正在核对本机授权和步骤…'
   try{await fn()}catch(e){
    report.replaceChildren()
    info.textContent=issues[e.message]||'无法完成核对。请从 Manager 重新打开工作室。'
   }finally{group.disabled=busy=false}
  }
  function button(title,fn){
   const b=el('button',title)
   b.type='button'
   b.onclick=()=>run(fn)
   return b
  }
  function show(data){
   const {handle,steps,progress,status,rss,actions}=data
   report.replaceChildren()
   const planned=status==='planned'
   info.textContent=planned?'核对完成，尚未运行。':labels[status]+' · 完成 '+progress.completed+'/'+progress.total+' · 跳过 '+progress.skipped
   if(planned){
    const list=el('details')
    list.append(el('summary','查看项目能力和 ID（'+actions.length+'）'))
    for(const a of actions)list.append(el('div',describe(a)))
    report.append(list)
   }
   for(const [i,step] of steps.entries()){
    const row=el('section'),spec=flow.steps[i]
    row.append(el('strong','第 '+step.wave+' 组 · '+spec.name+' · '+labels[step.status]))
    if(step.assignment)row.append(el('div',describe(step.assignment)))
    if(reasons[step.reason])row.append(el('div',reasons[step.reason]))
    for(const c of step.candidates||[])row.append(el('div','候选 '+describe(c)))
    if(step.status==='waiting'&&handle){
     row.append(el('p',spec.detail))
     if(step.reason==='HOST_REQUIRED')row.append(el('p','请先在宿主中核对并执行此项。这里仅记录你的回报。'))
     for(const [label,answer] of buttons[step.reason]||[])
      row.append(button(label,async()=>show(await post({action:'reply',handle,step:step.id,answer}))))
    }
    if(step.status==='failed'||step.status==='blocked')row.append(el('p','处理建议 · '+spec.failure))
    if(step.via==='reported')row.append(el('small','人工回报 · '+({yes:'是',no:'否',approve:'通过',reject:'拒绝',done:'完成',failed:'失败'})[step.answer]))
    const result=step.result
    if(result?.groups){
     row.append(el('p','收到 '+result.received+' 条，去掉 '+result.duplicateCount+' 条重复记录，剩余 '+result.reviewCount+' 条待审。尚未发布。'))
     for(const {items} of result.groups)for(const item of items)row.append(el('div',item.title+' · '+item.url))
    }
    if(result?.knowledgeId)row.append(el('p','已核对知识条目 '+result.knowledgeId+' · '+result.version))
    report.append(row)
   }
   if(!planned)return
   if(!handle)return
   report.append(el('p','请逐步核对上方计划。确认后仅运行当前副本，原流程和草稿保持不变。'))
   const input=el('textarea')
   if(rss){
    input.setAttribute('aria-label','RSS 条目')
    input.rows=6
    input.value=JSON.stringify(sample,null,2)
    report.append(el('p','已填入 3 条虚构样本，预计剩 2 条。也可以粘贴自己的公开条目数组。不要填写密钥或私密链接。'),input,
     button('重新填入 3 条样本',()=>{input.value=JSON.stringify(sample,null,2);info.textContent='已填入样本，尚未运行。'}))
   }
   report.append(button(rss?'确认用以上条目在本机去重并运行副本':'确认在本机运行副本',async()=>{
    let items=null
    if(rss)try{items=JSON.parse(input.value)}catch{info.textContent=issues.FLOW_INPUT;return}
    show(await post({action:'start',handle,confirm:true,items}))
   }))
  }
  const plan=button('核对步骤与授权',async()=>show(await post({action:'plan',project:select.value,flow})))
  plan.disabled=true
  select.onchange=()=>{plan.disabled=!select.value;report.replaceChildren();info.textContent=''}
  group.append(el('legend','本机调度 · '+flow.title+' '+flow.version),
   el('p','在「工程配置」中关联项目、分配功能，并在「本机授权」允许 MCP、Sync 和功能包。试用 RSS 还需要 Development 的「流程自动化」。'),
   el('p','本机只做 RSS 去重、条目核对和流程判断。其他能力由宿主执行后手动回报。不会联网、发消息或写入项目。'),
   select,plan,info,report)
  run(async()=>{
   const {projects}=await post({action:'projects'})
   select.append(new Option('选择运行项目',''))
   for(const p of projects)select.append(new Option(p.projectId+' · 根目录 '+p.number,p.key))
   info.textContent=projects.length?'请选择项目，核对后再决定是否运行。':'暂无可选项目。请先关联项目并分配权限。'
  })
 }
 async function open(){
  async function transfer(data){
   const res=await fetch('api',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json','X-Manager':'1','X-Workflow-Store':'1'},
    body:JSON.stringify({op:'workflowStore',data})})
   const result=await res.json()
   if(!res.ok)throw Error(result.error)
   return result
  }
  let state,busy=false
  for(let attempt=0;attempt<3;attempt++){
   try{state=await transfer({action:'read'});break}catch(error){
    if(error.message!=='BUSY'||attempt===2)break
    await new Promise(resolve=>setTimeout(resolve,300*(attempt+1)))
   }
  }
  const store={
   read(){if(!state)throw Error('FLOW_STORAGE');return state.text},
   async write(text,expectedText){
    if(!state||busy||expectedText!==state.text)throw Error('FLOW_CONFLICT')
    busy=true
    try{
     const {revision}=await transfer({action:'save',text,revision:state.revision})
     state={text,revision}
    }finally{busy=false}
   }
  }
  return {dispatch,projectFlows,store,available:!!state}
 }
 return {open}
})()
