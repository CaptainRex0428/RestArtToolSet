'use strict'
function workspaceUI({post,refresh,getPacks=()=>[]}){
 const api=(op,data={})=>post('workspace',{op,...data})
 const operationLabels={
  sync_skill_find:'Sync · 查找技能',turing_skill_find:'MCP · 查找技能',
  turing_distill_preview:'MCP · 查看能力提炼方案',turing_catalog_preview:'MCP · 核对工具收录方案',turing_install_preview:'MCP · 查看安装方案',turing_pack_resolve:'MCP · 核对继承规则',
  distill_status:'Distill · 查看能力来源',distill_inspect:'Distill · 检查项目配置',distill_search:'Distill · 查找经验',distill_preview:'Distill · 查看整理方案',distill_apply:'Distill · 应用整理方案',
  export_list:'Export · 列出可选技能与智能体',export_preview:'Export · 核对打包内容',export_apply:'Export · 生成本地 ZIP',
  catalog_status:'Catalog · 查看工具',catalog_preview:'Catalog · 查看收录方案',catalog_apply:'Catalog · 保存收录结果',
  sync_pack_resolve:'Sync · 核对继承规则',sync_contribution_status:'Sync · 查看本机提案',sync_contribution_apply:'Sync · 保存本机提案',sync_asset_apply:'Sync · 保存资产',keeper_finish:'Keeper · 整理项目记录',
  turing_knowledge_publish:'MCP · 同步单条定稿',turing_plugin_publish:'MCP · 发布指定插件',sync_knowledge_publish:'Sync · 同步单条定稿',sync_plugin_publish:'Sync · 发布指定插件',turing_capabilities:'MCP · 查看授权能力',turing_search:'MCP · 查询项目资料',turing_knowledge_preview:'MCP · 核对知识条目',turing_contribution_preview:'MCP · 查看项目改动',turing_asset_check:'MCP · 核对引用资产',turing_asset_preview:'MCP · 核对登记内容',sync_asset_status:'Sync · 查看资产',sync_asset_preview:'Sync · 核对资产',sync_contribution_preview:'Sync · 查看项目改动',
  keeper_design_preview:'Keeper · 核对设计记录',keeper_design_apply:'Keeper · 保存设计记录',keeper_design_context:'Keeper · 查询设计依据',
  keeper_status:'Keeper · 查看状态',keeper_bind:'Keeper · 兼容旧版绑定',keeper_query:'Keeper · 查询项目记录',keeper_preview:'Keeper · 核对记录',keeper_apply:'Keeper · 保存项目记录',keeper_pause:'Keeper · 暂停',keeper_resume:'Keeper · 恢复',keeper_knowledge_query:'Keeper · 查询知识',keeper_knowledge_preview:'Keeper · 核对知识条目',keeper_knowledge_apply:'Keeper · 保存知识',
  sync_status:'Sync · 查看状态',sync_preview:'Sync · 查看索引变化',sync_apply:'Sync · 保存索引',sync_exchange_preview:'Sync · 核对交换内容',sync_exchange_apply:'Sync · 执行交换',sync_exchange_query:'Sync · 查询交换记录',sync_git_status:'Sync · 查看 Git 状态',sync_git_preview:'Sync · 核对待发布内容',sync_git_queue:'Sync · 加入发布队列',sync_git_cancel:'Sync · 取消待发',sync_git_run:'Sync · 执行 Git 同步',sync_git_query:'Sync · 查询已接收记录'
 }
 const names={structure:'保存整理偏好',settings:'保存设置',link:'关联本机项目',assign:'分配功能',authorize:'更改授权',remove:'移除管理关系',sync:'交换私有设置',restore:'恢复设置',rollback:'回退本机版本'}
 const modeLabels={local:'本机不再自动恢复',unmanage:'取消管理并解除分配',everywhere:'移除所有设备的配置',fresh:'全新开始',preferences:'仅恢复偏好',selective:'自选项目',full:'全量恢复'}
 const grantLabels={distill:'Distill 提炼项目能力',catalog:'Catalog 收录工具',export:'Export 将选定能力打包到本机',packs:'使用已分配的功能包与单项',install:'按项目安装工具与功能包',assets:'登记资产的引用与解绑',mcp:'统一调用已授权的项目能力',keeper:'Keeper 记录',sync:'Sync 项目同步',knowledge:'允许审阅指定的入库内容',recovery:'恢复与补装检查',contribution:'审查本机改动'}
 const scopes={preferences:'偏好与常用功能包',projects:'项目与分配清单',knowledge:'允许按项目授权知识同步'}
 const providers={folder:'私有目录',git:'GitHub 私有仓库',webdav:'WebDAV',s3:'S3 兼容存储'}
 const actionNames={upload:'上传配置',download:'下载配置',deleted:'取消本机关联',tombstone:'同步移除标记',fresh:'初始化本机偏好'}
 const messages={
  PRIVATE_STRUCTURE_UNSAFE:'无法更新整理偏好。请检查本机授权、项目编号和各目录里的 .restart/toolset.json。配置冲突时可先选「仅本机」并关闭整理。',
  PRIVATE_STALE_PREVIEW:'项目、授权或配置已变更，请重新读取并核对。',
  PROJECT_NOT_AUTHORIZED:'项目未授权当前操作，请核对项目与目录。',
  PACK_UNAVAILABLE:'请先检查本机插件的安装状态。',PACK_VERSION_MISMATCH:'已安装的版本与项目要求不一致。请核对版本偏好。',
  PACK_STALE:'母版或项目规则已经变化。请重新读取。',PACK_CONFLICT:'本地覆盖存在冲突，请核对项目规则。',
  INSTALL_INPUT:'请选择项目、目录、功能包和操作。',INSTALL_BLOCKED:'计划中有未解决的问题，暂时不能执行。',
  INSTALL_SOURCE:'功能包未上架、已关闭或与市场版本不一致。请在插件管理中核对。',INSTALL_STALE:'安装方案已失效。请核对授权和工具目录。',
  INSTALL_BUSY:'另一项安装或项目配置正在保存，请稍后再试。',INSTALL_DOWNLOAD:'下载未完成。请先检查来源、网络和本机工具状态。',
  INSTALL_VERIFY:'下载内容与版本、摘要或入口不符。请先核对原始发行版。',INSTALL_PACKAGE:'未能确认插件安装结果。请先在 Codex 核对本机状态，勿重复安装。',
  INSTALL_RECOVERY:'安装变更未能完整回退。请保留现有工具目录和收据，核实状态后再操作。',
  INSTALL_CONFLICT:'现有版本或目录与安装方案不一致，原文件将保留。',INSTALL_RECEIPT:'工具引用记录无法核验。请先检查本机记录。',INSTALL_ROOT:'请先配置本机工具目录。',
  CATALOG_STATE:'工具清单无法核验，请检查本地记录。',CATALOG_INPUT:'请核对工具编号、来源地址、作者、许可、版本和用途。',CATALOG_DUPLICATE:'该编号或来源已有记录，请查找原条目。',
  CATALOG_REVIEW:'请先核对作者、许可、版本和可下载文件的摘要。',CATALOG_STALE:'清单或权限已变化，请重新核对。',
  CATALOG_NOT_FOUND:'未找到该条目，请刷新清单。',CATALOG_MANUAL:'手动处理的工具只能作为可选项。',CATALOG_NO_HISTORY:'没有可回退的清单变更。',
  CATALOG_RESERVED:'该编号已由内置条目使用。',CATALOG_SIZE:'清单已满，请核对已有条目。',
  AUTO_ACTIVE:'另一个标签正在同步，请先在原标签页停止。',AUTO_STOP:'本次授权或确认已失效。请手动核对两端设置。',
  AUTO_SCOPE:'变更超出允许范围，或两端状态不一致。请手动查看差异。',AUTO_BASE:'请先手动同步一次，确保两端一致。',
  REF_ROOT:'请核对 DEV_ROOT。只支持其下已存在的实体目录，不能经过链接。',
  SIDEBAR_SAME_ROOTS:'已管理项目使用相同目录。请选择原项目更换关联，或为独立项目填写新的稳定编号。',SIDEBAR:'列表格式无法识别。请重新导入 Codex 返回的版本 2 项目列表。原列表不变。',
  SYNC:'未找到可用的 Sync。请到「插件管理」核对安装和启用状态。',COMPAT:'管理工程需要与市场匹配的 Sync。请在「插件管理」核对版本。',
  INPUT:'请检查项目编号、作用范围和输入格式。',PROJECT:'项目未绑定，或该项目的授权已变化。请重新读取。',
  ACCESS:'项目已关联，或当前操作缺少授权。请核对所选项目、功能包与权限。',STALE:'操作已过期或配置有变化。请重新读取并核对。',
  PRIVATE:'未能完成操作。请检查名称、编号、目录和同步范围。首次使用请先保存私有位置。',BUSY:'另一个操作正在进行，请稍后再试。',
  PRIVATE_CREDENTIALS:'缺少本机凭据，或预设地址不匹配。请核对本机环境变量，勿把密钥填进地址。',
  PRIVATE_AUTH:'目标拒绝访问。请核对账号权限和凭据有效期。',PRIVATE_CONFLICT:'远端已经变化。请重新核对，逐条解决冲突。',
  PRIVATE_UNSAFE:'请使用独立的目录或不含账号、密钥和参数的 HTTPS 地址。',PRIVATE_NOT_PRIVATE:'仅支持已初始化的私有仓库。请勿使用公开主页或插件市场。',
  PRIVATE_TRANSPORT:'未能连接私有位置。请检查网络和地址，恢复连接后重新核对。',PRIVATE_SIZE:'配置超出大小限制。请先核对项目和分配数量。',
  PRIVATE_ETAG:'远端缺少可靠的版本标识。请核对存储服务的并发写入保护。',PRIVATE_INVALID:'配置格式不受支持。请先核实来源和版本。',
  INSTALL_PARTIAL:'部分插件可能已经安装。请重新读取本机状态，再核对剩余变更。',
  PRIVATE_TIMEOUT:'连接超时。请先检查远端状态，再重新核对。',PRIVATE_STORAGE:'无法访问目录。请选择已经存在、与项目和工具目录分开的私有目录。',
  PRIVATE_DRIVER:'连接组件不可用。S3 需要 curl 8.4 或更高版本。',PRIVATE_OFFLINE:'当前离线。恢复连接后可重新核对。'
 }
 const fmt=t=>new Date(t).toLocaleString('zh-CN',{hour12:false})
 const label=(map,k)=>Object.hasOwn(map,k)?map[k]:k
 const button=(action,name,primary=false)=>'<button type="button" data-ws="'+action+'" class="'+(primary?'ws-primary':'')+'">'+esc(name)+'</button>'
 const caption=s=>'<p class="ws-note">'+esc(s)+'</p>'
 const block=(title,content,id)=>'<section class="ws-panel"'+(id?' id="'+id+'" tabindex="-1"' : '')+'><h3>'+esc(title)+'</h3>'+content+'</section>'
 const option=(id,name,value)=>'<option value="'+esc(id)+'" '+(value===id?'selected':'')+'>'+esc(name)+'</option>'
 const select=(id,title,pairs,value)=>'<label>'+esc(title)+'<select id="'+id+'">'+pairs.map(([k,v])=>option(k,v,value)).join('')+'</select></label>'
 const input=(id,title,value='',hint='')=>'<label>'+esc(title)+'<input id="'+id+'" value="'+esc(value)+'" placeholder="'+esc(hint)+'" autocomplete="off"></label>'
 const tick=(group,val,title,on=false)=>'<label class="ws-tick"><input type="checkbox" name="'+group+'" value="'+esc(val)+'" '+(on?'checked':'')+'>'+esc(title)+'</label>'
 const values=group=>[...$('wsBody').querySelectorAll('input[name="'+group+'"]:checked')].map(c=>c.value)
 const value=id=>$(id)?.value.trim()
 const show=(id,msg,bad=false)=>{const el=$(id);el.textContent=msg;el.hidden=!msg;el.classList.toggle('ws-error',bad)}
 const error=e=>messages[e.message]||'操作未完成。请核对本机的插件版本和连接状态，再试一次。'
 const alert=(msg,bad=false)=>show($('wsDialog').open?'wsReviewError':'wsAlert',msg,bad)
 const alertProject=()=>document.dispatchEvent(new CustomEvent('workspaceproject',{detail:page==='projects'&&selected()?structuredClone(selected()):null}))
 let focus,current,sidebar,packs=[],page='projects',chosen='',candidate='',linking=false,manual=false,mode='preferences',remote=[],reading=false,lastReview,checkTimer,checkRevision,checkMinutes=0
 let filter='active',query=''
 const bucket=p=>p.localArchived||p.sidebarStatus==='archived'?'archived':p.sidebarStatus==='absent'?'absent':p.sidebarStatus==='unknown'?'unknown':'active'
 const matchesProject=p=>(filter==='all'||(p.rootPaths?'candidate':bucket(p))===filter)&&[p.label,p.path,p.name,p.projectId,p.sidebarId,...(p.rootPaths||p.roots)].some(s=>s?.toLowerCase().includes(query.trim().toLowerCase()))
 function unlinkedProjects(){
  const linked=new Set(current.projects.map(p=>p.sidebarId))
  return (sidebar?.projects||[]).filter(p=>!p.archived&&!linked.has(p.projectId))
 }
 function filterManaged(){
  const unbound=unlinkedProjects()
  const visible=new Set(current.projects.filter(matchesProject).map(p=>p.projectId))
  const candidates=new Set(unbound.filter(matchesProject).map(p=>p.projectId))
  const count=visible.size+candidates.size
  for(const el of $('wsManaged').querySelectorAll('[data-id],[data-side]')){
   el.hidden=el.dataset.side?!candidates.has(el.dataset.side):!visible.has(el.dataset.id)
   if(el.hidden)el.setAttribute('aria-pressed','false')
  }
  $('wsTotal').textContent='显示 '+count+' / '+(current.projects.length+unbound.length)+' 个项目'
  $('wsEmpty').hidden=count>0
  $('wsCandidateHelp').hidden=filter!=='candidate'&&filter!=='all'
  if(chosen?!visible.has(chosen):candidate&&!candidates.has(candidate)){
   // Clear project-specific actions as soon as the active filter hides their target.
   chosen=candidate='';linking=false
   $('workspaceExtras').hidden=true
   $('wsDetails').innerHTML=caption('请选择列表中的项目。')
   alert('');alertProject()
  }
 }
 const selected=()=>current?.projects.find(p=>p.projectId===chosen)
 const packagesPanel=packagePanel({post,button,select,tick,input,caption,block,value,values,format:fmt,
  context:()=>({project:selected(),revision:current.revision,packs}),
  assignedSkills:(p,k)=>featureItems(p,k).map(id=>({id,name:skillLabel(k,id),status:itemStatus(p,k,id)})),
  refresh:async()=>{await refresh();readMenu()},
  review(entry){
   lastReview={body:{action:'packages'},entry}
   $('wsReviewHeading').textContent=entry.heading
   $('wsReview').innerHTML=entry.content
   show('wsReviewError','')
   $('wsAccept').textContent='确认'+entry.heading
   $('wsAccept').hidden=!entry.allowed
   $('wsDialog').showModal()
   $('wsDialog').scrollTop=0
  }
 })
 const available=()=>sidebar?.projects.filter(s=>!s.archived&&!current.projects.some(p=>p.sidebarId===s.projectId&&p.projectId!==chosen))||[]
 function lock(on){
  reading=on
  $('workspace').setAttribute('aria-busy',String(on))
  for(const el of $('workspace').querySelectorAll('button,select,input,textarea')){
   if(el.closest('#workspaceExtras'))continue
   if(on&&!el.disabled){el.dataset.wsLock='1';el.disabled=true}
   else if(!on&&el.dataset.wsLock){el.disabled=false;delete el.dataset.wsLock}
  }
  for(const el of $('workspace').querySelectorAll('[data-can-save]'))el.disabled=on||el.dataset.canSave!=='true'
 }
 async function task(fn){
  if(reading)return
  lock(true);alert('')
  try{await fn()}catch(e){alert(error(e),true)}
  finally{lock(false)}
 }
 function stopTimer(message=''){
  clearInterval(checkTimer);checkTimer=null;checkMinutes=0
  if($('wsInterval'))$('wsInterval').value='0'
  textBadge(message)
 }
 function textBadge(msg,bad=false){
  show('wsCheckNote',msg,bad)
 }
 function jump(next){
  page=next
  alert('');render()
 }
 function render(){
  if(!current)return
  $('wsNav').hidden=page==='projects'
  for(const b of $('wsNav').querySelectorAll('button'))b.setAttribute('aria-pressed',String(b.dataset.page===page))
  $('wsTitle').textContent=(page==='projects'?'工程配置':'私有设置')+' · 本机 v'+current.revision
  $('wsSummary').textContent=current.projects.filter(p=>p.linked).length+' 个已关联 · '+current.projects.filter(p=>!p.linked).length+' 个待关联 · '+(current.target?label(providers,current.target.type):'未设私有位置')+(current.pending?' · 有待同步的配置':'')
  $('wsBody').innerHTML=({projects,settings,restore})[page]()
  if(page==='settings')restoreDrafts()
  if(page==='projects')filterManaged()
  for(const group of $('wsBody').querySelectorAll('[data-pack]'))updateGroup(group)
  updateSaves()
  if(reading)lock(true)
  $('workspaceExtras').hidden=page!=='projects'||!selected()
  alertProject()
 }
 async function reload(opening=false){
  let result
  try{result=await api('status')}catch(e){
   if(!opening||e.message!=='BUSY')throw e
   await new Promise(resolve=>setTimeout(resolve,400))
   result=await api('status')
  }
  const {state:s,sidebar:source}=result
  if(checkMinutes&&checkRevision!==s.revision)stopTimer('本机配置有变化，已停止定时检查。')
  if(s.revision!==current?.revision){remote=[];lastReview=null}
  current=s;sidebar=source
  if(!selected())chosen=''
  if(candidate&&!available().some(p=>p.projectId===candidate)){candidate='';linking=false}
  readMenu()
  if(focus){
   const exact=typeof focus==='object',id=exact?focus.id:focus
   const direct=exact&&focus.sidebar?null:s.projects.find(p=>p.projectId===id)
   const sidebarId=exact&&!focus.sidebar?'':id
   chosen=direct?.projectId||s.projects.find(p=>p.sidebarId===sidebarId)?.projectId||''
   candidate=!chosen&&unlinkedProjects().some(p=>p.projectId===sidebarId)?sidebarId:''
   linking=!!candidate
   if(selected())filter=bucket(selected())
   else if(candidate)filter='candidate'
   focus=''
  }
  render()
 }
 function readMenu(){
  packs=getPacks().filter(k=>k.id!=='turing-manager').map(p=>({...p,name:p.name||pluginLabel(p.id)}))
 }
 function projectName(p){return p.name+' · '+p.projectId}
 const refItem=/^project:ref1([dg])-[a-f0-9]{64}$/
 const refKinds={d:'相对开发目录',g:'GitHub 来源'}
 const refLabel=i=>refKinds[refItem.exec(i)[1]]+'指纹 · '+i.slice(-12)
 function refControls(p,s){
  const refs=p.items.filter(i=>refItem.test(i))
  if(s&&!refs.length)return caption('没有源电脑的匹配指纹，仍可手动核对并关联。')
  const roots=s?s.rootPaths:p.roots
  const available=s?[...new Set(refs.map(i=>refItem.exec(i)[1]))]:['d','g']
  const saved=s?'':'<div id="wsRefItems">'+refs.map(i=>tick('wsRef',i,'保留 '+refLabel(i),true)).join('')+'</div>'
  const allow=s||p.grants.includes('recovery')
  const form=allow?select('wsRefRoot','仅检查这个目录',roots.map((r,i)=>[String(i),r]),'0')+
   available.map(k=>tick('wsRefKind',k,refKinds[k])).join('')+
   caption('只检查 DEV_ROOT 下的实体目录。Git 只读取所选目录的 .git/config，核对 GitHub origin，不连接网络。')+
   button(s?'checkref':'makeref',s?'核对所选候选':'生成可选指纹')+'<p class="ws-note" id="wsRefResult" role="status"></p>':caption('生成指纹需要先授权「恢复与补装检查」。')
  return '<details><summary>换机匹配 · 可选</summary>'+caption(s?'仅供人工判断。即使匹配也请核对目录，关联后另行授权。':'勾选要保留的指纹，再点「保存分配」。取消勾选可移除。指纹可能被猜出，请只同步到可信私有位置。')+form+saved+'</details>'
 }
 async function inspectRef(compare){
  const p=selected(),s=compare&&available().find(s=>s.projectId===candidate)
  const kinds=values('wsRefKind'),index=Number(value('wsRefRoot')),result=$('wsRefResult')
  result.textContent=''
  if(!kinds.length){result.textContent='请先选择匹配依据。';return}
  const data={projectId:p.projectId,revision:current.revision,index,kinds,confirm:true,root:(s?s.rootPaths:p.roots)[index]}
  if(s)data.sidebarId=s.projectId
  const r=await api('fingerprint',data)
  if(s){
   result.textContent=r.results.map(t=>refKinds[t.kind]+' · '+label({same:'匹配',different:'不同',missing:'无法核对'},t.status)).join('。')+'。请核对项目后手动关联。'
   return
  }
  const prior=[...$('wsRefItems').querySelectorAll('input')].map(x=>x.value)
  for(const i of r.items)if(!prior.includes(i))$('wsRefItems').insertAdjacentHTML('beforeend',tick('wsRef',i,'加入 '+refLabel(i)))
  result.textContent=(r.items.length<kinds.length?'未找到可核对的 GitHub 来源。':'')+(r.items.length?'请勾选要保留的指纹，再点「保存分配」。同步时只带指纹，原目录和 Git 地址留在本机。':'')
 }
 function assigned(p){
  const items=p.items.map(i=>{
   if(refItem.test(i))return refLabel(i)
   const [kind,id]=i.split(':')
   if(kind==='version')return id.endsWith('@market')?id.split('@')[0]+' 跟随市场':'指定版本 '+id
   if((kind==='mcp'||kind==='exclude')&&Object.hasOwn(operationLabels,id))return (kind==='exclude'?'排除 ':'允许 ')+operationLabels[id]
   return i
  })
  return [...p.packages.map(id=>packs.find(x=>x.id===id)?.name||id),...items].join('、')||'未分配'
 }
 function grants(p){return p.grants.map(k=>label(grantLabels,k)).join('、')||'未授权'}
 const skillTitles={
  'turing-design':'视觉设计','turing-writing':'写作与润色','turing-image':'图像制作','turing-presentation':'演示与可视化',
  'turing-three-d':'三维建模','turing-garment':'服装设计','turing-animation-rigging':'动画与绑定','turing-materials-textures':'材质与贴图','turing-unreal':'TuringTA 技术美术',
  'turing-game-planning':'游戏策划','turing-game-dev':'玩法设计','turing-level-design':'关卡设计','turing-game-balance':'数值系统',
  'turing-game-programming':'游戏程序','turing-game-ai':'游戏 AI','turing-game-testing':'游戏测试','turing-game-release':'打包与发行',
  'design-stanford-thinking':'斯坦福设计思维','design-double-diamond':'双钻设计模型',
  'three-d-blender-bridge':'Blender 连接','three-d-model-review':'模型检查','three-d-material-review':'材质检查','three-d-export-check':'导出检查',
  'toon-sdf-normal-baker':'SDF Normal Baker',
  'turingta-route':'技术美术分工',
  'turingta-material':'角色装配与材质',
  'turingta-payload':'角色着色与数据传递',
  'turingta-lookdev':'角色灯光与曝光',
  'turingta-shadow':'逐灯投影与自阴影',
  'turingta-transfer':'方案迁移与归档',
  'turingta-trace':'运行时追踪',
  'turingta-ui':'界面绘制与命中',
  'turingta-vfx':'Niagara 与角色特效',
  'turingta-author':'材质资产写入',
  'turingta-engine':'引擎着色研发',
  'turingta-history':'项目历史经验',
  'turingta-recovery':'技能备份与恢复',
  'turing-development':'软件开发','turing-web':'Web 开发','turing-ai-engineering':'AI Engineering','turing-automation':'自动化','turing-engine-development':'TuringEngineer 引擎开发',
  'turing-media':'自媒体运营','turing-video':'视频制作','turing-audio':'音频制作','turing-education':'教学与课程',
  'turing-exam':'考试与题库','turing-research':'研究与分析','turing-operations':'机构运营','turing-project':'项目管理',
  'turing-governance':'文件与权限治理','turing-sales':'销售与客户沟通','turing-career':'简历与求职'
 }
 const packOn=(p,pack)=>p.packages.includes(pack.id)||p.items.includes('plugin:'+pack.id)
 // New Gamer assignments use gameplay, never the old 3D selection token.
 const choice=id=>id==='turing-game-dev'?'turing-gameplay':id
 const skillOn=(p,pack,id)=>!p.items.includes('exclude:'+id)&&(packOn(p,pack)||p.items.includes('skill:'+choice(id))||id.startsWith('turing-')&&p.packages.includes(choice(id).slice(7)))
 const business=()=>packs.filter(k=>k.feature)
 // The method is native guidance. Keep historical project choices for round trips only.
 const globalMethod=pack=>pack.id==='turing-development'&&pack.features?.active?.includes(pack.id)
 const projectSkills=pack=>globalMethod(pack)?pack.skills.filter(id=>id!==pack.id):pack.skills
 const featureItems=(p,pack)=>projectSkills(pack).filter(id=>skillOn(p,pack,id))
 const skillLabel=(pack,id)=>skillTitles[id]||pack.labels?.[id]?.name||id
 function approved(p,pack,id){
  return p.grants?.includes('packs')&&skillOn(p,pack,id)&&pack.features.active.includes(id)&&
   (pack.id==='turing-three-d'&&['turing-three-d','turing-garment','turing-unreal','three-d-blender-bridge','three-d-model-review','three-d-material-review','three-d-export-check'].includes(id)||p.approvedSkills?.[pack.id]?.includes(id))
 }
 function itemStatus(p,pack,id){
  if(pack.features.pending.includes(id))return '待蒸馏'
  if(!p.projectId||!skillOn(p,pack,id))return ''
  if(pack.status!=='ready')return pack.status==='missing'?'未安装':'已关闭'
  const prefix='version:'+pack.id+'@'
  const pin=[...(current.preferences?.items||[]),...p.items].filter(x=>x.startsWith(prefix)).at(-1)?.slice(prefix.length)
  if(pin&&pin!=='market'&&pin!==pack.version)return '版本不符'
  return approved(p,pack,id)?'已授权':'待授权'
 }
 function packEditor(p,pack){
  const count=featureItems(p,pack).length
  const title=[pack.category,pack.name].filter(Boolean).join(' · ')
  const pending=pack.features.status==='pending'
  const members=projectSkills(pack).map(id=>'<label class="ws-tick" title="'+esc([pack.labels?.[id]?.name,id].filter(Boolean).join(' · '))+'">'+
   '<input type="checkbox" name="wsSkill" value="'+esc(id)+'" '+(skillOn(p,pack,id)?'checked':'')+'>'+esc(skillLabel(pack,id))+'<small>'+esc(itemStatus(p,pack,id))+'</small></label>').join('')
  return '<div class="ws-bundle" data-pack="'+esc(pack.id)+'" data-whole="'+packOn(p,pack)+'">'+
   '<details><summary title="'+esc(pack.id)+'">'+esc(pending?pack.name+' · 待蒸馏':title)+' · <span data-count>'+count+'/'+projectSkills(pack).length+'</span></summary>'+
   (pack.status==='ready'?'':caption(pack.status==='disabled'?'插件已关闭，分配不会启用插件。':'本机未安装。可以先分配，安装和授权后才能使用。'))+
   (globalMethod(pack)?caption('启用 Development 后，通用开发规范默认可用，无需在项目中勾选。下列选项只管项目技能。'):'')+
   (pack.id==='turing-gamer'?caption('旧版 3D 的游戏授权不会转到 Gamer。请在这里选择玩法设计，保存分配后再核对本机授权。'):'')+
   '<div class="ws-checks">'+members+'</div></details>'+
   '<label class="ws-tick ws-all" title="全选或全部取消"><input type="checkbox" name="wsWhole" aria-label="'+esc(title)+' 全选" value="'+esc(pack.id)+'" '+(count===projectSkills(pack).length?'checked':'')+'>All</label></div>'
 }
 function updateGroup(group,changed){
  const all=group.querySelector('[name=wsWhole]'),members=[...group.querySelectorAll('[name=wsSkill]')]
  if(changed===all){
   group.dataset.whole=String(all.checked)
   for(const el of members)el.checked=all.checked
  }
  const count=members.filter(el=>el.checked).length
  if(changed&&!count)group.dataset.whole='false'
  all.indeterminate=count>0&&count<members.length
  all.checked=count===members.length
  group.querySelector('[data-count]').textContent=count+'/'+members.length
 }
 function assignment(p){
  const ids=[...new Set([...packs.map(x=>x.id),...p.items.filter(k=>k.startsWith('version:')).map(k=>k.slice(8).split('@')[0])])]
  const versions=ids.map(id=>{
   const prefix='version:'+id+'@'
   const pinned=p.items.find(x=>x.startsWith(prefix))?.slice(prefix.length)||''
   const pack=packs.find(x=>x.id===id)
   const versions=[...new Set([pinned,pack?.version].filter(s=>s&&s!=='market'))]
   return select('wsVersion-'+id,(pack?.name||id)+' 版本',[['',p.projectId?'沿用个人偏好':'默认跟随市场'],['market','跟随市场'],...versions.map(v=>[v,'指定 '+v])],pinned)
  }).join('')
  const controlled=new Set(business().flatMap(pack=>[pack.id,...pack.skills.filter(s=>s.startsWith('turing-')).map(s=>choice(s).slice(7))]))
  const options=[...new Set([...packs.filter(x=>!x.feature).map(x=>x.id),...p.packages.filter(x=>!controlled.has(x))])]
  const choices=options.map(id=>{
   const entry=packs.find(x=>x.id===id)
   const note=entry?.status==='missing'?' · 未安装':entry?.status==='disabled'?' · 本机已关闭':!entry?' · 旧记录，未核验':''
   return tick('wsPack',id,(entry?.name||id)+note,p.packages.includes(id))
  }).join('')
  const features=business().length?'<h4>业务功能包</h4>'+caption('点 All 全选或取消，横杠表示只选了部分。待蒸馏的方向可以预选，装好新技能后请重新授权。下方显示已保存的授权状态。')+business().map(k=>packEditor(p,k)).join(''):''
  const ops=Object.keys(operationLabels)
  const featureManaged=new Set(business().flatMap(k=>['plugin:'+k.id,...k.skills.flatMap(s=>['skill:'+choice(s),'exclude:'+s])]))
  const local=packs.filter(p=>!p.feature).map(p=>'plugin:'+p.id)
  return '<h4>基础插件</h4>'+caption('Manager 是本机控制台，不能分配给项目。')+'<div class="ws-plugins">'+(choices||caption('未能核实市场清单，请核对本机版本。'))+'</div>'+(page==='projects'?publicationChoices(p):'')+features+'<details><summary>版本偏好</summary>'+caption('项目默认沿用个人偏好。要指定版本或跟随市场，请先选对应整包或单项。这里只记录版本要求，不会切换插件，也不保证 Codex 能为不同项目同时运行不同版本。')+'<div class="ws-row">'+versions+'</div></details><details><summary>高级选项 · 手动录入与排除单项</summary><div class="ws-row">'+
   '<input id="wsItem" list="wsLocalList" placeholder="搜索本机清单或输入 skill:编号" aria-label="选择单项"><datalist id="wsLocalList">'+local.map(x=>option(x,x,'')).join('')+'</datalist>'+button('additem','加入列表')+'</div>'+
   '<div class="ws-row">'+button('keeperread','Keeper 只读查询')+button('syncread','Sync 只读查询')+'</div>'+caption('只读选项会替换对应插件的整包和单项，只保留状态和查询。确认后才会生效。')+
   '<details><summary>单独允许或排除插件操作</summary>'+caption('发布默认关闭，整包不含发布权限。需要自动入库或发布插件时，分别选中对应的 MCP 和 Sync 发布单项。排除优先于整包和单项。比如授权 Sync 后排除 sync_git_run，就不能从这个项目执行 Git 同步。')+
   select('wsOperation','操作',ops.map(k=>[k,operationLabels[k]]),'keeper_query')+'<div class="ws-row">'+button('includeop','加入单项')+button('excludeop','排除此操作')+'</div></details>'+
   '<label>已选单项，每行一项<textarea id="wsItems" rows="3" placeholder="skill:layout-guide&#10;agent:art-lead">'+esc(p.items.filter(i=>!i.startsWith('version:')&&!refItem.test(i)&&!featureManaged.has(i)).join('\n'))+'</textarea></label>'+caption('这里只记录编号，不安装插件或执行工具。')+'</details>'
 }
 function publicationChoices(p){
  return '<h4>单条发布</h4>'+caption('整包默认不含发布权限。保存分配后，发布前还要核对本机授权、目标和版本。')+
   '<div class="ws-row">'+['knowledge','plugin'].map(kind=>{
    const label=kind==='knowledge'?'知识库发布':'插件库发布'
    const {active,blocked,summary}=publicationState(p.items,kind)
    return '<label class="ws-tick"><input type="checkbox" name="wsPublish" value="'+kind+'" '+(active?'checked ':'')+(blocked?'disabled ':'')+'>'+label+' <span id="wsPublish-'+kind+'">'+summary+'</span></label>'
   }).join('')+'</div>'
 }
 function publicationState(items,kind){
  const names=['turing_'+kind+'_publish','sync_'+kind+'_publish']
  const blocked=names.some(n=>items.includes('exclude:'+n))
  const count=names.filter(n=>items.includes('mcp:'+n)).length
  const active=count===2&&!blocked
  return {names,active,blocked,count,summary:blocked?'已排除，请先核对高级选项':active?'已配置':count?'缺少另一项':'未配置'}
 }
 function updatePublication(changed){
  if(page!=='projects'||!$('wsItems'))return
  let items=value('wsItems').split(/[\s,，]+/).filter(Boolean)
  for(const box of $('wsBody').querySelectorAll('[name=wsPublish]')){
   const kind=box.value,prior=publicationState(selected().items,kind)
   const {names,blocked}=publicationState(items,kind)
   if(box===changed&&!blocked){
    items=items.filter(s=>!names.includes(s.slice(4))||!s.startsWith('mcp:'))
    if(box.checked)items.push(...names.map(n=>'mcp:'+n))
    $('wsItems').value=items.join('\n')
   }
   const next=publicationState(items,kind)
   box.checked=next.active
   box.disabled=next.blocked
   $('wsPublish-'+kind).textContent=prior.summary===next.summary?next.summary:next.blocked?next.summary:'待保存 · '+(next.active?'启用':'关闭')
  }
 }
 function readAssignment(){
  const items=[...new Set(value('wsItems').split(/[\s,，]+/).filter(Boolean))]
  if(items.some(i=>!/^(skill|agent|solution|tool|plugin|hook|mcp|exclude|project|template|script):[a-z0-9][a-z0-9._-]{0,79}$/i.test(i)))throw Error('INPUT')
  const packages=values('wsPack'),prior=page==='projects'?selected():current.preferences
  if(packages.includes('turing-manager')||items.includes('plugin:turing-manager'))throw Error('INPUT')
  for(const pack of business()){
   const group=$('wsBody').querySelector('[data-pack="'+pack.id+'"]')
   const members=[...group.querySelectorAll('[name=wsSkill]')]
   const whole=group.dataset.whole==='true'
   const owns=i=>i==='plugin:'+pack.id||pack.skills.some(k=>i==='skill:'+choice(k)||i==='exclude:'+k)
   if(items.some(owns))throw Error('INPUT')
   // Round-trip old short direction IDs unchanged. Only convert edited groups.
   if(whole===packOn(prior,pack)&&members.every(x=>x.checked===skillOn(prior,pack,x.value))){
    packages.push(...prior.packages.filter(i=>i===pack.id||pack.skills.some(id=>choice(id)==='turing-'+i)))
    items.push(...prior.items.filter(owns))
   }else{
    if(globalMethod(pack)){
     if(prior.packages.includes('development'))packages.push('development')
     items.push(...prior.items.filter(i=>i==='skill:'+pack.id||i==='exclude:'+pack.id))
    }
    if(whole)packages.push(pack.id)
    for(const x of members)if(whole!==x.checked)items.push(whole?'exclude:'+x.value:'skill:'+choice(x.value))
   }
  }
  for(const el of $('wsBody').querySelectorAll('select[id^=wsVersion-]')){
   if(el.value)items.push('version:'+el.id.slice(10)+'@'+el.value)
  }
  if(items.some(i=>refItem.test(i)))throw Error('INPUT')
  return {packages,items:items.concat(values('wsRef'))}
 }
 const destinations={project:'当前项目',company:'机构共享',generic:'通用技能'}
 function reviewControls(p){
  let html=''
  const available=business().filter(pack=>pack.status==='ready'&&pack.features.active.some(id=>approved(p,pack,id)))
  if(p.grants.includes('packs')&&p.grants.includes('sync')&&available.length&&!p.items.includes('exclude:sync_pack_resolve')&&
     (p.packages.includes('turing-sync')||p.items.includes('plugin:turing-sync')||p.items.includes('mcp:sync_pack_resolve'))){
   html+=block('核对技能与继承规则',
    select('wsLayerRoot','项目目录',p.roots.map((r,i)=>[String(i),r]),'0')+
    select('wsLayerPack','已分配的功能包',available.map(k=>[k.id,k.name+' · '+k.id]),available[0].id)+
    button('layers','查看生效规则')+'<div id="wsLayers" role="status"></div>')
  }
  if(p.grants.includes('contribution')&&!p.items.includes('exclude:sync_contribution_preview')){
   html+=block('本机改动提案',caption('从已关联目录中检查 Skill、Agent、Hook 和项目规则。选中的改动只在本机留存路径、指纹和来源记录，方便下次对照。不会上传、入库或修改原件。')+
    (p.roots.length>1?tick('wsAllRoots','yes','检查上方全部 '+p.roots.length+' 个目录'):'')+
    button('discover','查找本机改动')+'<div id="wsFindings" role="status"></div>')
  }
  return html
 }
 async function layers(){
  const el=$('wsLayers'),pluginId=value('wsLayerPack'),index=Number(value('wsLayerRoot'))
  el.replaceChildren()
  const result=await api('resolvePack',{projectId:chosen,revision:current.revision,index,pluginId})
  const pack=packs.find(k=>k.id===pluginId)
  const problems={PACK_STALE:'规则文件已变更',PACK_CONFLICT:'规则互相冲突',PACK_INVALID:'格式有误',PACK_VERSION_MISMATCH:'母版已更新'}
  let view=caption('已安装 v'+result.installedVersion+' · '+(result.version==='market'?'跟随市场':'指定 v'+result.version))
  if(result.conflicts.length){
   view+=caption('发现冲突，已暂停合并。请核对来源和本地规则后重试。')
   view+=result.conflicts.map(c=>caption(c.capabilityId+' · '+label(problems,c.reason))).join('')
  }else for(const s of result.skills){
   const over=result.overlays.find(o=>o.skillId===s.skillId)
   view+='<details><summary>'+esc(skillLabel(pack,s.skillId))+'</summary>'+caption('母版指纹 · '+s.fingerprint.slice(0,12))
   if(over){
    view+=caption('项目适配 · '+over.capabilityId+' · 来源 v'+over.version)+over.rules.map(r=>caption((r.layer==='organization'?'机构':'项目')+' · '+r.id+' · '+r.text)).join('')
   }else view+=caption('沿用母版。')
   view+='</details>'
  }
  if(result.excluded.length)view+=caption('已排除 · '+result.excluded.join('、'))
  el.innerHTML=view
 }
 const changeLabel=x=>'目录 '+(x.rootIndex+1)+' · '+label({added:'新增',removed:'移除',modified:'变更'},x.change)+' · '+x.path
 async function contribution(review){
  const p=selected(),el=$('wsFindings'),allRoots=values('wsAllRoots').includes('yes')
  if(p.roots.length>1&&!allRoots)return alert('请核对上方目录后再勾选检查范围。',true)
  const input={projectId:p.projectId,revision:current.revision,allRoots,destination:review?value('wsDestination'):'project'}
  if(review){
   input.ids=values('wsChange')
   if(!input.ids.length)return alert('请先勾选需要保存的改动。',true)
  }else el.replaceChildren()
  const r=await api('contribution',input)
  if(!review){
   el.innerHTML=caption((r.initialized?'与本机已保存的指纹相比':'首次检查')+' · '+r.items.length+' 项改动 · 跳过 '+r.omitted+' 项')+
    r.items.map(x=>tick('wsChange',x.id,changeLabel(x))).join('')+
    (!r.items.length?'':p.items.includes('exclude:sync_contribution_apply')?caption('当前项目仅可查看改动。'):
     select('wsDestination','建议复用范围',Object.entries(destinations),'project')+button('propose','核对选中项'))
   return
  }
  if(!r.ticket||Date.now()>=r.until)throw Error('STALE')
  lastReview={body:{action:'contribution'},r}
  $('wsReviewHeading').textContent='核对本机提案'
  $('wsReview').innerHTML=caption(p.name+' · 建议复用范围 · '+label(destinations,r.destination))+
   r.items.map(x=>caption(changeLabel(x))+caption((x.before?.slice(0,12)||'无')+' → '+(x.after?.slice(0,12)||'无'))+
    (x.origin?caption('来源 · '+x.origin.pluginId+' / '+x.origin.skillId+' · v'+x.origin.version):'')).join('')+
   caption('保存后，选中项将作为下次比较的依据。其余 '+r.remaining+' 项仍待核对。提案仅保存在本机，分享前还要审查原文件。')
  show('wsReviewError','')
  $('wsAccept').textContent='保存本机提案'
  $('wsDialog').showModal()
  $('wsDialog').scrollTop=0
 }
 function preparation(p){
  const status=(role,op)=>{
   const id='turing-'+role,name=(role==='mcp'?'turing':role)+'_'+op
   if(p.items.includes('exclude:'+name))return name+' 已排除'
   if(!packOn(p,{id})&&!p.items.includes('mcp:'+name))return name+' 未分配'
   if(!p.grants.includes(role))return name+' 未授权'
   if(!packs.some(k=>k.id===id&&k.status==='ready'))return id+' 未启用或未核验'
   return ''
  }
  const line=(title,checks)=>caption(title+' · '+([...new Set(checks.filter(Boolean))].join('，')||'已保存分配和授权，执行前仍需核验'))
  return '<div class="ws-preparation"><strong>项目准备检查</strong>'+
   caption('项目只需关联一次。授权 Keeper 后，可分别查询各个有效目录。共用目录时，请按项目编号选择，记录和暂停状态各自保留。')+
   line('检索资料',[status('mcp','search')])+
   line('Distill 提取与保存',[status('distill','inspect'),status('distill','preview'),status('distill','apply')])+
   line('导出独立插件',[!p.grants.includes('packs')&&'未授权使用已分配的功能包与单项',status('export','list'),status('export','preview'),status('export','apply')])+
   line('知识库读取',[!current.switches.knowledge&&'私有设置中未开启',!p.grants.includes('knowledge')&&'未授权知识同步',status('keeper','query'),status('keeper','knowledge_query'),status('sync','git_query')])+
   caption('镜像状态请到「知识库」核对。同步定稿前需指定条目并确认。提取不要求安装配套工具或开启整理。')+
   '<div class="ws-row">'+button('gotoAssignment','分配功能')+button('gotoGrants','选择权限')+button('gotoPlugins','核对插件更新')+button('gotoKnowledge','查看知识库')+'</div>'+
   '<details><summary>复制提取任务指令</summary>'+select('wsTaskRoot','提取目录',[['','请选择目录'],...p.roots.map((r,i)=>[String(i),r])],p.roots.length===1?'0':'')+
   caption('只复制项目编号、目录和任务要求。请在对应项目中使用。')+
   '<div class="ws-row">'+button('copySkill','只蒸馏技能')+button('copyDocument','只写经验文档')+'</div><p id="wsTaskNotice" role="status"></p></details></div>'
 }
 async function copyTask(skill){
  const p=selected(),index=value('wsTaskRoot'),notice=$('wsTaskNotice')
  if(!p?.linked||!index||!p.roots[index]){notice.textContent='请先选择提取目录。';return}
  const purpose=skill?'用 capability-builder 只蒸馏一项技能候选，列明触发条件、限制和正反例。':'用 knowledge-writer 只写一篇经验文档，说明背景、取舍、实现和验证，附证据与检索词。'
  const target=JSON.stringify({projectId:p.projectId,root:p.roots[index]})
  const prompt='请核对项目与目录 '+target+'，不匹配就停止。仅在已授权范围内用 turing_search 按项目和短主题检索，核对本机镜像状态。资料不全时说明限制。'+purpose+'只在当前会话返回候选，不改源文件、不整理、不安装、不联网或上传。'
  try{await navigator.clipboard.writeText(prompt);notice.textContent='已复制指令，尚未执行。'}
  catch{notice.textContent='请手动复制以下指令。 '+prompt}
 }
 function automation(p){
  const tool=packs.find(k=>k.id==='turing-mcp')
  const enabled=(role,op)=>{
   const name=role==='mcp'?'turing_'+op:role+'_'+op
   const id='turing-'+role
   return packs.some(k=>k.id===id&&k.status==='ready')&&p.grants.includes(role)&&
    !p.items.includes('exclude:'+name)&&(p.packages.includes(id)||p.items.includes('plugin:'+id)||p.items.includes('mcp:'+name))
  }
  const [major,minor]=(tool?.version||'0.0').split('.').map(Number)
  const reason=tool?.status!=='ready'?'请先安装并启用 Turing MCP。':!major&&minor<3?'请把 Turing MCP 更新到 0.3.0 或更高版本。':
   !enabled('mcp','search')?'请分配并授权 Turing MCP，确认没有排除 turing_search。':'插件已启用，项目已授权检索。'
  const sources=[
   ['技能',enabled('mcp','skill_find')&&enabled('sync','skill_find')],
   ['经验',enabled('distill','search')],['工具',enabled('catalog','status')],
   ['知识库',current.switches.knowledge&&p.grants.includes('knowledge')&&enabled('keeper','query')&&enabled('keeper','knowledge_query')&&enabled('sync','git_query')]
  ]
  return block('自动任务检索',caption(reason)+caption('请在 Codex 核对 UserPromptSubmit 钩子是否已获信任。Manager 不能代为确认。')+
   '<details><summary>检查检索来源</summary>'+sources.map(([name,ok])=>caption(name+' · '+(ok?'已分配并授权':'请检查插件、分配和授权'))).join('')+
   caption('技能需要 turing_skill_find 和 sync_skill_find。经验由 Distill 提供，工具由 Catalog 提供。知识库需要 Keeper、Sync 与知识授权，且所选项目和目录有效、未暂停。请在「知识库」里刷新本机镜像。')+'</details>')
 }
 function structureOptions(p){
  return ['distill','catalog'].map(k=>{
   const name=k==='distill'?'Distill':'Catalog',op=k+'_apply'
   const pack=packs.find(x=>x.id==='turing-'+k)
   const installed=({ready:'',disabled:'已关闭',missing:'未安装'})[pack?.status]??'版本未核验'
   const excluded=p.items.includes('exclude:'+op)
   const assigned=!excluded&&(packOn(p,{id:'turing-'+k})||p.items.includes('mcp:'+op))
   const needsGrant=assigned&&!p.grants.includes(k)
   const issue=excluded?'请移除对 '+op+' 的排除':!assigned?'请分配整包或 '+op:needsGrant?'请勾选并保存本机授权':''
   return {name,installed,issue,needsGrant}
  })
 }
 function sharedRoots(p){
  const key=r=>/^[a-z]:[\\/]/i.test(r)?r.replaceAll('\\','/').replace(/\/+$/,'').toLowerCase():r.replace(/\/+$/,'')
  return p.roots.flatMap(root=>{
   const owners=current.projects.filter(q=>q.linked&&q.roots.some(r=>key(r)===key(root)))
   return owners.length>1?[{root,owners}]:[]
  })
 }
 function structureWarning(p){
  const conflicts=sharedRoots(p)
  const detail=conflicts.length?conflicts.map(({root,owners})=>
   '<div class="ws-root-conflict"><strong>'+esc(root)+'</strong>'+caption(owners.length+' 条已关联的项目记录共用这个目录')+
   '<ul>'+owners.map(q=>'<li>'+esc(q.name)+' · '+esc(q.projectId)+(q.projectId===p.projectId?'（当前项目）':'')+'</li>').join('')+'</ul></div>').join('')+
   caption('请按固定编号核对记录。选中关联有误的项目，点「更换关联」，改到它自己的目录。若是重复记录，请先核对「移除方式」和授权影响。本机归档仍会保留关联。'):
   caption('请核对项目目录是否存在、是否经过符号链接，以及 .restart/toolset.json 中的项目编号是否与当前记录一致。')
  return block('项目结构',caption('当前仅提取。目录核验未通过，已暂停整理。')+detail+
   caption('修正后重新读取项目。所有目录都通过核验后，才能调整整理偏好。'),'wsStructure')
 }
 function structurePanel(p){
  const v=p.structure
  if(!v)return block('项目结构',caption('请将 Sync 更新到 0.7.0 或更高版本，再重新读取。'))
  if(v.reason==='unsafe')return structureWarning(p)
  const help={unauthorized:'任选一个插件完成分配和授权，再开启整理。',conflict:'多个目录的偏好不一致，请先核对各自的项目文件。',rebind:'目录或仓库已变化，请重新核对本机偏好。',localOff:v.detected===false?'项目已关闭整理。要开启，请同时选择随项目保存。':'开启后，实际整理前仍需确认。',projectOff:'项目已关闭整理。要开启，请同时选择随项目保存。',missing:'项目偏好文件缺失，请重新保存。',enabled:'实际整理前仍需确认。'}
  const locked=v.reason==='unauthorized'
  const steps=structureOptions(p).filter(o=>locked||!o.issue&&o.installed).map(o=>caption([o.name,o.installed,o.issue].filter(Boolean).join(' · '))).join('')
  const links=locked?'<div class="ws-row">'+button('gotoAssignment','去分配功能')+button('gotoGrants','去授权')+'</div>':''
  return block('项目结构',caption('当前生效 · '+(v.effective?'允许整理':'仅提取')+'。'+help[v.reason])+
   '<div class="ws-structure">'+tick('wsReorganize','yes','允许插件重新整理结构',v.allowReorganize)+
   steps+links+(locked?'':'<details><summary>保存位置 · '+(v.portable?'随项目':'仅本机')+'</summary>'+
    tick('wsPortable','yes','随项目保存偏好',v.portable)+caption('Manager 会写入 .restart/toolset.json。换机后仍需本机授权。')+'</details>')+
   '<p id="wsStructureDraft" class="ws-save" role="status" tabindex="-1" hidden></p></div>','wsStructure')
 }
 function projects(){
  const list=sidebar?.projects||[]
  const importNote=sidebar?'Codex 本机项目记录 · '+fmt(sidebar.at)+' · '+list.length+' 个本机项目'+(sidebar.skipped?'，已跳过 '+sidebar.skipped+' 个其他项目':''):'正在等待 Codex 本机项目注册表。重新打开 Manager 会自动读取。'
  const top=block('从 Codex 自动读取项目',caption(importNote)+'<div class="ws-row">'+button('candidates','重新读取本机项目')+(sidebar?button('forget','清空暂存'):'')+'</div>'+
   caption('Manager 打开时自动读取 CODEX_HOME 的项目元数据，不读取项目正文，也不自动绑定、授权或上传。选中项目后，点击「关联项目」并确认。')+
   '<details '+(manual?'open':'')+'><summary>手动导入项目列表</summary><label>粘贴 list_projects 返回的 JSON<textarea id="wsPaste" rows="4" placeholder="schemaVersion 2 · projects"></textarea></label>'+button('import','读取列表')+'</details>')
  const unbound=unlinkedProjects()
  const p=selected()
  const association=p=>p.availableRootIndexes?.length?'部分目录不可用':!p.linked?'待关联':'已关联 · '+(p.grants.length?'已授权 '+p.grants.length+' 项':'未授权')
  const overlap=p=>{
   const normal=r=>r.replaceAll(String.fromCharCode(92),'/').replace(/\/$/,'').toLowerCase()
   return current.projects.filter(q=>q!==p&&q.roots.some(r=>p.roots.some(t=>{
    const a=normal(r),b=normal(t)
    return a===b||a.startsWith(b+'/')||b.startsWith(a+'/')
   })))
  }
  const labels={active:'当前项目',candidate:'本机候选',archived:'已归档',absent:'不在侧栏',unknown:'状态未知',all:'全部'}
  const controls=select('wsFilter','筛选项目',Object.entries(labels).map(([k,n])=>[k,n+' · '+(k==='all'?current.projects.length+unbound.length:k==='candidate'?unbound.length:current.projects.filter(q=>bucket(q)===k).length)]),filter)+
   input('wsFilterText','搜索项目',query,'名称、编号或目录')+'<small id="wsTotal" role="status"></small>'
  const entries=current.projects.map(r=>'<button class="ws-project" data-id="'+esc(r.projectId)+'" aria-pressed="'+(r===p)+'"><b>'+esc(r.name)+'</b><small>'+esc((r.localArchived?'本机归档 · ':r.sidebarStatus==='archived'?'Codex 已归档 · ':bucket(r)==='active'?'':labels[bucket(r)]+' · ')+association(r)+' · '+r.roots.length+' 个目录')+'</small><small>'+esc(r.projectId)+'</small></button>').join('')
  const candidates=unbound.map(r=>'<button class="ws-project" data-side="'+esc(r.projectId)+'" aria-pressed="'+(!p&&candidate===r.projectId)+'"><b>'+esc(r.label)+'</b><small>'+r.rootPaths.length+' 个目录 · 本机候选 · 未关联</small><small>'+(r.fallback?'本机配置':r.historical?'历史记录':'Codex 项目')+'</small><small>'+esc(r.path)+'</small><small>'+esc(r.projectId)+'</small></button>').join('')
  const left=block('项目列表',controls+'<small id="wsCandidateHelp" hidden>本机候选来自 Codex 的本机记录，可能包含历史项目。关联和授权需要分别确认。</small>'+
   '<div id="wsManaged">'+entries+candidates+'</div><small id="wsEmpty" hidden>没有匹配的项目。可切换到「全部」或清空搜索。</small>')
  let right=''
  if(p){
   const roots=p.roots.map(root=>'<div class="ws-root">'+esc(root)+'</div>').join('')
   const shared=overlap(p)
   const guide=!linking&&p.linked?preparation(p):p.availableRootIndexes?.length?caption('可继续查询已授权的有效目录。请核对其他目录后再更改授权或整理项目。'):''
   const archiveHint=p.relinkId?'侧栏编号已变化。有一个候选项目的目录完全相同，请核对后再决定是否更换关联。':p.sidebarStatus==='archived'?'Codex 已归档。请在 Codex 恢复。':p.sidebarStatus==='absent'?'在 Codex 侧栏找不到这个编号。可核对目录后更换关联。':p.sidebarStatus==='unknown'?'无法确认 Codex 侧栏状态。':''
   const archiveAction=p.localArchived?button('archive','取消本机归档'):p.sidebarStatus==='archived'?'':button('archive','在本机归档')
   right=block(p.name,'<strong>'+association(p)+'</strong>'+guide+caption('稳定编号 · '+p.projectId)+caption('本机侧边栏编号 · '+(p.sidebarId||'待关联'))+roots+
    (shared.length?caption('目录与「'+shared.map(q=>q.name).join('」「')+'」重叠。项目各自管理，仍可单独授权。重叠目录无法单独写入 Codex 原生开关。'):'')+
    (archiveHint?caption(archiveHint):'')+(p.relinkId&&!linking?button('matchSidebar','核对同目录候选'):'')+
    caption('功能 · '+assigned(p))+caption('授权 · '+grants(p))+
    '<div class="ws-row">'+button('relink',p.linked?'更换关联':'选择本机项目',!p.linked)+(p.grants.length?button('pause','暂停全部授权'):'')+archiveAction+'</div>'+(archiveAction?caption('本机归档只调整 Manager 列表，保留授权，不改 Codex 侧栏。'):''),'wsProjectStatus')
   if(!linking&&p.linked){
    right+=block('分配功能',assignment(p)+refControls(p)+saveControls('assign','保存分配','wsAssignDraft'),'wsAssignment')
    right+=block('本机授权','<div class="ws-checks ws-grants">'+Object.entries(grantLabels).map(([k,v])=>tick('wsGrant',k,v,p.grants.includes(k))).join('')+'</div>'+
     caption('使用业务技能请勾选「使用已分配的功能包与单项」。使用 Turing MCP 时，勾选「统一调用已授权的项目能力」和目标插件。内容默认留在项目里，明确要求后才会入库。公开发布需逐条确认。')+saveControls('authorize','保存授权','wsGrantDraft'),'wsPermissions')
    right+=packagesPanel.render(p,packs)+structurePanel(p)+automation(p)
   }
   if(!linking&&p.grants.includes('keeper')&&p.roots.length&&(p.linked||p.availableRootIndexes?.length)){
    right+=block('查找项目知识',select('wsSearchRoot','查询范围',[['-1','全部目录'],...p.roots.map((r,i)=>[String(i),r])],'-1')+
     '<div class="ws-row"><input id="wsQuery" maxlength="200" placeholder="输入关键词，留空看最新记录" aria-label="查找项目知识">'+button('search','查找')+'</div>'+
     caption('每个目录分别列出结果。跨目录每页各显示一条，同编号不合并。写入时请在上方选择具体目录。')+'<div id="wsResult"></div>')
   }
   if(!linking&&p.linked){
    right+=reviewControls(p)
   }
   if(!linking)right+=block('移除方式',select('wsRemoval','范围',Object.entries(modeLabels).slice(0,3),'local')+
    caption('前两项只影响本机。不再自动恢复的项目仍可在自选恢复时找回。取消管理会解除分配。第三项会记录删除标记，其他设备在同步后才受影响。三种方式都保留源码、知识和原侧边栏。')+button('remove','移除项目'))
  }
  if(linking||!p&&candidate){
   const options=p?available():unbound.filter(s=>s.projectId===candidate),chosenSide=options.find(r=>r.projectId===candidate)
   const matches=p?options.filter(s=>s.label.toLowerCase()===p.name.toLowerCase()||s.rootPaths.some(r=>p.roots.includes(r))):[]
   const matchesText=!options.length?'没有可关联的本机项目。可先导入本机项目或稍后关联。':matches.length>1?'找到多个相似项目。请逐一核对目录，手动选择。':matches.length?'建议核对 '+matches[0].label+' · '+matches[0].path+'（'+(matches[0].label.toLowerCase()===p.name.toLowerCase()?'同名':'同一目录')+'）':'请核对名称和目录。没有找到时可以稍后关联。'
   const form=p?select('wsLocal','本机项目',[['','请选择项目'],...options.map(s=>[s.projectId,s.label+(s.fallback?'（本机配置）':s.historical?'（历史记录）':'')+' · '+s.path+' · '+s.projectId])],candidate):caption('本机编号 · '+candidate)
   const overlap=chosenSide&&chosenSide.rootPaths.some(r=>list.some(s=>s!==chosenSide&&s.rootPaths.includes(r)))
   const same=!p&&chosenSide?.sameRoots?.length?current.projects.filter(q=>chosenSide.sameRoots.includes(q.projectId)):[]
   const duplicate=same.length?caption('目录与「'+same.map(q=>q.name).join('」「')+'」完全相同。可选择原项目更换关联，保留分配并重新授权。')+
    (same.some(q=>q.projectId===chosenSide.relinkId)?button('usePrevious','改为关联原项目'):'')+
    tick('wsIndependent','yes','保留原项目，单独管理当前项目'):''
   const fields=chosenSide?duplicate+input('wsName','项目名称',p?.name||chosenSide.label)+(p?caption('将沿用稳定编号 '+p.projectId):input('wsStable','稳定编号（可留空）','','自动生成，已有项目可填原编号'))+
    caption('选择归属目录。'+(overlap?'有目录同时属于其他项目，按稳定编号隔离记录。':''))+
    chosenSide.rootPaths.map(r=>tick('wsRoot',r,r,true)).join('')+
    (p?refControls(p,chosenSide):'')+caption('建立关联不会自动授权。更换目录会撤销已有授权。')+button('link','关联项目',true):''
   right+=block('确认本机映射',caption(matchesText)+form+fields+button('skip','稍后关联'))
  }
  if(!right)right=block('选择一个项目',caption('要管理新的 Codex 项目，请将筛选切换到「本机候选」。换机后，请先选原项目，再关联本机的侧栏项目。'))
  const active=p?.name||list.find(s=>s.projectId===candidate)?.label
  const anchor=active?'<div class="ws-anchor"><b>当前项目 · '+esc(active)+'</b>'+button('backlist','返回项目列表')+'</div>':''
  return top+'<div class="ws-columns"><div id="wsList">'+left+'</div><div id="wsDetails">'+anchor+right+(active?'<div class="ws-anchor ws-last">'+button('backlist','返回项目列表')+'</div>':'')+'</div></div>'
 }
 // Only keep edited controls in this tab. Never retain an approval, timer or auto consent.
 const drafts=new Map()
 function editable(key,html){
  return '<div data-edit="'+key+'">'+html+'<div class="ws-draft ws-row" hidden>尚未保存'+button('discard','放弃本栏修改')+'</div></div>'
 }
 function changed(group){
  if(!group)return
  const key=group.dataset.edit
  const dirty=[...group.querySelectorAll('input,textarea,select')].some(el=>{
   if(el.type==='checkbox')return el.checked!==el.defaultChecked
   if(el.tagName==='SELECT')return el.selectedIndex!==Math.max(0,[...el.options].findIndex(o=>o.defaultSelected))
   return el.value!==el.defaultValue
  })
  // Switching back to the stored provider rebuilds its original fields.
  if(dirty)drafts.set(key,group)
  else drafts.delete(key)
  group.querySelector('.ws-draft').hidden=!dirty
 }
 function restoreDrafts(){
  for(const group of $('wsBody').querySelectorAll('[data-edit]')){
   const draft=drafts.get(group.dataset.edit)
   if(!draft)continue
   // Detached controls can outlive the task that locked them.
   if(!reading)for(const el of draft.querySelectorAll('[data-ws-lock]')){el.disabled=false;delete el.dataset.wsLock}
   group.replaceWith(draft)
   if(draft.closest('details'))draft.closest('details').open=true
  }
 }
 function settings(){
  const p=current.preferences
  const scope=block('同步范围',editable('switches',
   '<div class="ws-scope">'+Object.entries(scopes).map(([k,v])=>tick('wsSwitch',k,v,current.switches[k])).join('')+'</div>'+
   caption('项目清单只带名称、编号和分配选项，不带本机目录、凭据、执行授权或计划。开启知识同步后还需逐个项目授权，知识正文另行同步。')+
   button('switches','保存范围')))
  const preferences='<details class="ws-panel ws-pref"><summary>偏好与常用功能包</summary>'+editable('preferences',
   '<div class="ws-row">'+select('wsTheme','主题偏好',[['system','跟随系统'],['dark','深色'],['light','浅色']],p.theme)+select('wsLanguage','语言偏好',[['zh','中文'],['en','English']],p.language)+'</div>'+
   caption('偏好只供支持这些设置的客户端读取，不会改动 Codex 的界面。')+assignment(p)+button('preferences','保存偏好',true))+'</details>'
  return '<div class="ws-sync">'+scope+locationForm()+'</div>'+exchange()+preferences+autoForm()
 }
 function address(t){
  if(!t)return '未设置'
  return label(providers,t.type)+' · '+(t.folder||t.url)+(t.region?' · '+t.region:'')
 }
 function providerFields(type){
  const t=current.target?.type===type?current.target:{}
  const hints={
   folder:'使用已经存在的专用目录。可选自有同步盘中的独立文件夹，避开工程和插件数据目录。',
   git:'填写已初始化的 GitHub 私有仓库。使用本机环境变量 RTA_PRIVATE_GITHUB_TOKEN。请勿填写公开主页或插件仓库。',
   webdav:'使用专用 HTTPS 目录。本机预设 RTA_PRIVATE_DAV_URL、RTA_PRIVATE_DAV_USER、RTA_PRIVATE_DAV_PASSWORD。预设地址须匹配。',
   s3:'使用专用 HTTPS 目录及 curl 8.4+。本机预设 RTA_PRIVATE_S3_URL、AWS_ACCESS_KEY_ID、AWS_SECRET_ACCESS_KEY，临时凭据另需 AWS_SESSION_TOKEN。预设地址须匹配。'
  }
  return caption(hints[type])+(type==='folder'?input('wsFolder','目录绝对路径',t.folder):input('wsUrl','HTTPS 地址',t.url,type==='git'?'https://github.com/owner/repository':'https://…'))+(type==='s3'?input('wsRegion','区域',t.region):'')
 }
 let autoSeed=null,auto=null,autoTimer
 const directions={download:'只接收到本机',upload:'只从本机上传',both:'双向同步'}
 function autoForm(){
  if(!current.target)return ''
  const ids=current.switches.projects?current.projects.filter(p=>p.linked&&!p.grants.length):[]
  const fields=(current.switches.preferences?tick('wsAutoPref','yes','个人偏好与常用功能包',true):'')+
   ids.map(p=>tick('wsAutoProject',p.projectId,projectName(p))).join('')
  const content=auto?'本次自动同步已开启。可在页面上方随时停止。':
   !fields?'没有可选范围。请先核对同步范围及本机授权。':
   !autoSeed||autoSeed.expires<=Date.now()?'先点「查看同步差异」，核对并手动确认一次同步。两端一致且没有隐藏、取消管理或删除记录时，十分钟内可在这里选择范围。':''
  return '<details class="ws-panel ws-pref" '+(auto||!content?'open':'')+'><summary>本标签页自动同步 · '+(auto?'运行中':'已关闭')+'</summary>'+
   caption('只同步所选私有设置。项目必须已在两端存在，已关联本机且没有执行授权。安装、知识、凭据、授权和定时任务都不参与。')+
   caption('遇到冲突、增删项目，或修改版本要求、匹配指纹、MCP 单项和排除规则时，会转为手动处理。两次检查之间连续保存多次本机设置，也会停止。')+
   (content?caption(content):
    caption('当前私有位置 · '+address(current.target))+
    '<div class="ws-checks">'+fields+'</div><div class="ws-row">'+
    select('wsAutoDirection','方向',[['','请选择方向'],...Object.entries(directions)],'')+
    select('wsAutoInterval','间隔',[1,5,15].map(n=>[String(n),'每 '+n+' 分钟']),'5')+
    select('wsAutoLifetime','有效期',[10,30,60].map(n=>[String(n),n+' 分钟']),'30')+'</div>'+
    caption('间隔要短于有效期。页面休眠时检查可能延迟，过期后不会补做。关闭或刷新标签页即停止，已经发出的写入可能完成。')+
    tick('wsAutoConsent','yes','我同意在本标签页有效期内，按所选方向自动写入上述明文设置。')+
    button('autostart','核对并开启自动同步',true))+'</details>'
 }
 function autoMessage(text,active=false){
  $('wsAutoStatus').hidden=false
  $('wsAutoNote').textContent=text
  $('wsAutoStop').hidden=!active
 }
 function stopAuto(reason,close=false){
  const a=auto
  clearTimeout(autoTimer)
  auto=null
  if(a||close&&autoSeed)void api('autoStop',{session:a?.session,seed:a?.seed||autoSeed?.id}).catch(()=>{})
  if(close)autoSeed=null
  if(!a)return
  autoMessage(reason+' 不会再发起同步。已发出的写入可能完成，请核对两端状态。')
  if(!close&&page==='settings')render()
 }
 $('wsAutoStop').onclick=()=>stopAuto('已停止自动同步。')
 window.addEventListener('pagehide',()=>stopAuto('已离开页面。',true))
 function scheduleAuto(a,r){
  if(auto!==a)return
  const last=r.checked?fmt(r.checked)+' · '+(r.changes.length?r.changes.map(x=>x.replace('download:','接收 ').replace('upload:','上传 ').replace('$preferences','偏好')).join('、'):'没有变化'):'等待首次检查'
  autoMessage(a.label+'。上次 · '+last+'。下次 · '+fmt(r.next)+'。到期 · '+fmt(r.until),true)
  autoTimer=setTimeout(async()=>{
   if(auto!==a)return
   if(Date.now()>=r.until||reading||$('wsDialog').open)return stopAuto('已到期或面板正在操作，自动同步已停止。')
   lock(true)
   try{
    let reply=await api('autoCheck',{session:a.session})
    if(auto!==a)return
    if(reply.ticket){
     if(Date.now()>=r.until)return stopAuto('自动同步授权已过期。')
     reply=await api('autoCommit',{session:a.session,ticket:reply.ticket})
     if(auto!==a)return
     await reload()
    }
    scheduleAuto(a,reply)
   }catch(e){if(auto===a)stopAuto('自动同步已停止。'+error(e))}
   finally{lock(false)}
  },Math.max(1,Math.min(r.next,r.until)-Date.now()+150))
 }
 async function startAuto(){
  if(auto||!autoSeed||autoSeed.expires<=Date.now())throw Error('AUTO_BASE')
  const preferences=!!values('wsAutoPref').length,projectIds=values('wsAutoProject')
  const direction=value('wsAutoDirection'),interval=Number(value('wsAutoInterval')),lifetime=Number(value('wsAutoLifetime'))
  if(!Object.hasOwn(directions,direction)||(!preferences&&!projectIds.length)||interval>=lifetime||!values('wsAutoConsent').length)return alert('请核对方向、范围和时间，再勾选明文写入确认。',true)
  const label=address(current.target)+' · '+directions[direction]+' · '+[...(preferences?['偏好']:[]),...projectIds].join('、')+' · 每 '+interval+' 分钟，共 '+lifetime+' 分钟'
  if(!confirm('允许此标签页自动同步明文设置？\n'+label+'\n关闭或刷新后停止。已发出的写入可能完成。'))return
  const a=auto={seed:autoSeed.id,label}
  autoSeed=null
  stopTimer()
  autoMessage('正在核对两端设置 · '+label,true)
  try{
   const reply=await api('autoStart',{seed:a.seed,revision:current.revision,target:current.target,preferences,projectIds,direction,interval,lifetime,confirm:true})
   if(a!==auto){void api('autoStop',{session:reply.session}).catch(()=>{});return}
   a.session=reply.session
   render()
   scheduleAuto(a,reply)
  }catch(e){if(auto===a)stopAuto('未启用自动同步。'+error(e))}
 }
 function locationForm(){
  const t=current.target
  return block('私有位置',editable('target',
   select('wsProvider','存储方式',Object.entries(providers),t?.type||'folder')+'<div id="wsFields">'+providerFields(t?.type||'folder')+'</div>'+
   caption('配置以明文保存，请限制访问。不要粘贴口令或带参数的地址。更换位置会撤销项目授权，并重置同步基准和删除标记。')+
   button('target','保存位置')))
 }
 function exchange(){
  const t=current.target
  return block('检查与同步',!t?caption('配置目前只保存在本机。保存私有位置后，可以测试连接、查看同步差异。'):
   '<div class="ws-row ws-saved"><span>已保存 · '+esc(address(t))+'</span>'+button('disconnect','断开此位置')+'</div>'+
   caption('检查和同步只使用已保存的位置、范围和偏好。测试连接只读不写。新电脑请先点「换机恢复」。')+
   '<div class="ws-row">'+button('sync','查看同步差异',true)+button('probe','测试连接')+button('torestore','换机恢复')+'</div>'+
   '<div class="ws-row">'+select('wsInterval','定时检查变化',[['0','关闭'],...['5','15','30','60','120'].map(m=>[m,'每 '+m+' 分钟'])],String(checkMinutes))+
   caption('只在当前标签页打开时提醒，不会推送、恢复或修改项目。')+'</div>')
 }
 function restore(){
  const choices=mode==='selective'?'<div id="wsRemote">'+button('remote','读取远端清单')+
   remote.map(p=>tick('wsRemoteProject',p.projectId,projectName(p)+' · '+assigned(p))).join('')+'</div>':''
  const why={fresh:'清空本机项目映射、偏好和授权，关闭三个开关与定时检查。保留私有位置、本机历史和已有删除标记，不读写远端。',
   preferences:'只接收偏好，暂不恢复项目。',selective:'接收偏好和勾选的项目。本机隐藏的项目可以重新选中。',full:'接收偏好和可恢复项目。保留本机隐藏或已取消管理的选择。'}
  const past=current.history.slice().reverse()
  return block('换机恢复',caption('当前私有位置 · '+address(current.target))+caption(current.target?'新电脑不必先开启项目同步。自选或全量恢复会读取远端项目，确认恢复时才开启项目分配同步。':'要读取远端项目，请先到「私有同步」保存私有位置。全新开始无需连接。')+
   select('wsRestoreMode','模式',Object.entries(modeLabels).slice(3),mode)+caption(why[mode])+choices+
   caption('恢复不带回路径、凭据、授权或计划。未匹配项目保留为「待关联」，请到「工程配置」核对并重新授权。')+button('restore','恢复设置',true))+
   block('本机回退',past.length?select('wsRevision','变更前的版本',past.map(h=>[String(h.revision),'v'+h.revision+' · '+label(names,h.action)+' · '+fmt(h.at)]),String(past[0].revision))+
    caption('只回退本机配置。不会恢复已删除的编号、原凭据或执行授权，也不会撤回已公开的知识。')+button('rollback','回退设置'):caption('保存后可在这里查看最近的本机版本。'))
 }
 const valueText=v=>v===null||v===undefined?'—':String(v)
 const dt=(k,v)=>'<dt>'+esc(k)+'</dt><dd>'+esc(valueText(v))+'</dd>'
 const describe=(s,key)=>key==='$preferences'?s.preferences:s.projects.find(p=>p.projectId===key)
 const brief=p=>p?(p.name?projectName(p):label({system:'跟随系统',dark:'深色',light:'浅色'},p.theme)+' · '+label({zh:'中文',en:'English'},p.language))+' · '+assigned(p):'无'
 function describeReview(next,body,r){
  const lines=[]
  let revoked=0
  if(address(current.target)!==address(next.target))lines.push(dt('位置',address(current.target)+' → '+address(next.target)))
  for(const [key,name] of Object.entries(scopes))if(current.switches[key]!==next.switches[key])lines.push(dt(name,next.switches[key]?'开启':'关闭'))
  if(brief(current.preferences)!==brief(next.preferences))lines.push(dt('偏好',brief(current.preferences)+' → '+brief(next.preferences)))
  else if(r.changes.includes('upload:$preferences'))lines.push(dt('偏好',brief(current.preferences)))
  const ids=[...new Set([...current.projects,...next.projects].map(p=>p.projectId))]
  const comparable=({sidebarStatus,localArchived,relinkId,...project})=>JSON.stringify(project)
  for(const id of ids){
   const a=describe(current,id),b=describe(next,id)
   if(a&&b&&comparable(a)===comparable(b)&&body.projectId!==id&&!r.changes.includes('upload:'+id))continue
   lines.push(dt('项目',projectName(b||a)))
   if(b){
    if(body.action==='structure'&&body.projectId===id){
     const v=r.structure
     lines.push(dt('本机偏好',v.allowReorganize?'允许整理':'仅提取'),dt('生效方式',v.effective?'允许整理，修改前仍需单独确认':'仅提取'))
     lines.push(dt('项目文件',v.portable?(v.write?'写入 ':'沿用 ')+b.roots[v.target]+'/.restart/toolset.json':'仅本机保存，不改项目文件'))
     if(v.write)lines.push(dt('写入内容','格式版本 1、项目编号和整理偏好。不会提交到 Git。'))
    }
    if(body.action==='link')lines.push(dt('本机编号',b.sidebarId),dt('本机目录',b.roots.join('\n')))
    if(!a||assigned(a)!==assigned(b))lines.push(dt('分配',(a?assigned(a)+' → ':'')+assigned(b)))
    else if(r.changes.includes('upload:'+id))lines.push(dt('分配',assigned(b)))
    if(!a||grants(a)!==grants(b))lines.push(dt('授权',(a?grants(a)+' → ':'')+grants(b)))
    if(body.action==='authorize'&&b.grants.includes('packs')){
     const pending=business().flatMap(pack=>featureItems(b,pack).filter(id=>pack.features.pending.includes(id)))
     const now=Object.values(b.approvedSkills||{}).flat()
     const old=Object.values(a?.approvedSkills||{}).flat()
     const show=ids=>ids.map(id=>skillTitles[id]||id).join('、')
     const added=now.filter(id=>!old.includes(id)),removed=old.filter(id=>!now.includes(id))
     if(added.length)lines.push(dt('新增本机授权',show(added)))
     if(removed.length)lines.push(dt('撤销本机授权',show(removed)))
     if(pending.length)lines.push(dt('待蒸馏，仅预选',show(pending)))
    }
    if(a?.grants.some(k=>!b.grants.includes(k)))revoked++
    if(!b.linked)lines.push(dt('状态','待关联'))
   }else{if(a.grants.length)revoked++;lines.push(dt('处理',label(modeLabels,body.mode||'移除本机关联')))}
  }
  if(body.mode)lines.unshift(dt('范围',label(modeLabels,body.mode)))
  if(body.action==='rollback')lines.unshift(dt('目标版本','v'+body.revision))
  if(['sync','restore'].includes(body.action)&&body.mode!=='fresh')lines.unshift(dt('私有位置',address(current.target)),dt('远端版本',r.remoteVersion))
  for(const item of r.changes){
   const [kind,id]=item.split(':')
   if(Object.hasOwn(actionNames,kind))lines.push(dt(actionNames[kind],id==='$preferences'?'偏好':id||'本机'))
  }
  const warnings=[]
  if(body.action==='sync'&&drafts.size)warnings.push('这次同步只用已保存的配置。本页未保存的修改不参与同步。')
  if(r.changes.includes('strict:on'))warnings.push('确认后会在这台电脑启用严格模式。未授权的项目将无法使用受管操作。')
  if(body.action==='sync'&&!current.projects.length&&r.remoteProjects.length)warnings.push('远端已有项目。换机时请先返回，选择「换机恢复」，核对要接收的内容。')
  if(body.action==='restore'&&body.mode==='fresh')warnings.push('将清空本机映射、偏好与授权，停用私有定时检查。保留私有位置、已有历史和删除标记，不会删除原文件或远端内容。')
  if(body.action==='remove')warnings.push('不会删除源码、知识或 Codex 侧边栏项目。'+(body.mode==='everywhere'?'同步移除标记后，其他设备也会在下次同步时移除这份配置。':''))
  if(revoked)warnings.push(revoked+' 个项目会撤销部分或全部授权。请核对现有计划。')
  else if(['assign','link','authorize','rollback','restore','remove'].includes(body.action))warnings.push('不会自动启用或恢复项目同步。重新授权后请核对原有计划。')
  if(body.action==='sync'){
   const unchanged=next.projects.filter(p=>!r.changes.some(k=>k.endsWith(':'+p.projectId))).length
   lines.push(dt('未变',unchanged+' 个本机项目'))
   if(!r.changes.length)warnings.push('没有需要上传或下载的变更。确认后仅记录本次核对。')
   if(r.changes.some(c=>c.startsWith('download:')))warnings.push('接收的配置不含本机路径、授权和定时计划。')
  }
  if(body.action==='sync'&&r.changes.some(c=>/^(upload|tombstone):/.test(c)))warnings.push('确认后将把以上配置变更写入私有位置。')
  return '<dl class="ws-diff">'+(lines.join('')||dt('结果','没有配置差异'))+'</dl>'+warnings.map(caption).join('')
 }
 const sameList=(a,b)=>a.length===b.length&&a.every(k=>b.includes(k))
 const sameAssignment=(a,b)=>sameList(a.packages,b.packages)&&sameList(a.items,b.items)
 const saveIds={assign:'wsAssignDraft',authorize:'wsGrantDraft',structure:'wsStructureDraft'}
 function saveControls(action,name,id){
  return '<div class="ws-save-row"><button type="button" data-ws="'+action+'" aria-describedby="'+id+'" disabled>'+name+'</button><p class="ws-save" id="'+id+'" role="status" tabindex="-1"></p></div>'
 }
 function saveStatus(action,text,bad=false){
  const id=saveIds[action]
  if($(id))show(id,text,bad)
  else alert(text,bad)
 }
 function grantIssues(p,grants){
  const issues=[]
  const missing=[]
  for(const k of ['keeper','sync','distill','catalog','export','mcp']){
   const prefix='mcp:'+(k==='mcp'?'turing':k)+'_'
   if(grants.includes(k)&&!packOn(p,{id:'turing-'+k})&&!p.items.some(i=>i.startsWith(prefix)&&!p.items.includes(i.replace('mcp:','exclude:'))))missing.push(k==='mcp'?'Turing MCP':k[0].toUpperCase()+k.slice(1))
  }
  if(missing.length)issues.push('请先分配 '+missing.join('、')+' 整包或可用单项。')
  if(grants.includes('packs')&&!business().some(k=>featureItems(p,k).some(id=>k.features.active.includes(id)))&&!p.grants.includes('packs'))issues.push('请先分配已发布的技能。待蒸馏的方向只能预选。')
  if(grants.includes('knowledge')){
   if(!current.switches.knowledge)issues.push('请在「私有设置」开启「允许按项目授权知识同步」，或取消勾选「允许审阅指定的入库内容」。')
   if(!['sync','keeper'].every(k=>grants.includes(k)))issues.push('入库审阅需要同时勾选 Keeper 和 Sync。')
  }
  return issues
 }
 function projectDraft(){
  const p=selected(),grants=values('wsGrant')
  let assignment
  try{assignment=readAssignment()}catch(e){if(e.message!=='INPUT')throw e}
  const changed=!assignment||!sameAssignment(assignment,p)
  const dirty=!sameList(grants,p.grants)
  const renew=p.grants.includes('packs')&&business().some(k=>['ready','disabled'].includes(k.status)&&featureItems(p,k).some(id=>k.features.active.includes(id)&&!approved(p,k,id)))
  const issues=dirty||renew?grantIssues(p,grants):[]
  if(changed&&(dirty||renew))issues.unshift('请先保存或还原上方的功能分配。')
  return {assignment,changed,grants,dirty,renew,issues}
 }
 function updateSaves(action='',notice='',bad=false){
  if(!$('wsGrantDraft'))return
  const p=selected(),{assignment,changed,grants,dirty,renew,issues}=projectDraft()
  function display(key,enabled,text,invalid){
   const b=$('wsBody').querySelector('[data-ws="'+key+'"]')
   b.dataset.canSave=String(enabled)
   b.disabled=reading||!enabled
   b.classList.toggle('ws-primary',enabled)
   saveStatus(key,(key===action?notice:'')+text,invalid||key===action&&bad)
  }
  const warning='保存新分配会清空本机授权和整理偏好。请重新授权。'
  display('assign',!!assignment&&changed,!assignment?'请检查已选单项的格式和重复项。':!changed?'分配没有变化，无需保存。':p.grants.length?warning:'分配尚未保存。保存后再授权。',!assignment||changed&&p.grants.length>0)
  const detail=dirty?grants.length?'已勾选 '+grants.length+' 项，尚未保存。':'尚未保存，确认后将撤销全部授权。':renew?'有新技能待授权。':p.grants.length?'没有改动，无需保存。':'请勾选需要的权限，再保存授权。'
  display('authorize',(dirty||renew)&&!issues.length,'本机已授权 '+p.grants.length+' 项。'+detail+issues.join(''),!!issues.length)
 }
 function resetStructure(){
  const v=selected().structure
  for(const el of $('wsStructure').querySelectorAll('input'))el.checked=el.name==='wsPortable'?v.portable:v.allowReorganize
 }
 async function reviewProject(action,pause=false){
  const p=selected(),d=projectDraft()
  const body={action,projectId:p.projectId}
  if(action==='structure'){
   if(p.structure.reason==='unsafe')return
   if(p.structure.reason==='unauthorized'){
    resetStructure()
    const need=structureOptions(p).some(o=>o.needsGrant)
    saveStatus(action,need?'尚未开启。请点击「去授权」，保存上方所需的本机授权。':'尚未开启。请点击「去分配功能」，允许上方列出的执行操作。',true)
    return
   }
   if(d.changed||d.dirty){
    resetStructure()
    return saveStatus(action,'请先保存或还原上方的分配和授权，再调整整理偏好。',true)
   }
   body.allowReorganize=!!values('wsReorganize').length
   body.portable=!!values('wsPortable').length
   if(body.allowReorganize&&!body.portable&&p.structure.detected===false){
    $('wsStructure').querySelector('details').open=true
    return saveStatus(action,'尚未开启。项目已关闭整理。要修改项目偏好，请勾选「随项目保存偏好」。',true)
   }
  }else if(action==='assign'){
   if(!d.assignment||!d.changed)return updateSaves()
   Object.assign(body,d.assignment)
  }else{
   if(!pause&&(!(d.dirty||d.renew)||d.issues.length))return updateSaves()
   body.grants=pause?[]:d.grants
  }
  saveStatus(action,'正在核对…')
  try{
   await preview(body)
   saveStatus(action,'等待确认，当前设置仍然有效。')
  }catch(e){
   lastReview=null
   if(action==='structure')resetStructure()
   saveStatus(action,'未保存。'+error(e),true)
  }
 }
 function projectMatches(body,r,saved){
  const p=selected(),expected=r.next.projects.find(x=>x.projectId===body.projectId)
  if(!p?.linked||!expected||p.projectId!==body.projectId||current.revision!==saved.revision)return false
  if(!sameAssignment(p,expected)||!sameList(p.grants,expected.grants))return false
  if(body.action==='structure')return p.structure?.effective===r.structure.effective&&p.structure.allowReorganize===body.allowReorganize&&p.structure.portable===body.portable
  if(body.action==='assign')return sameAssignment(p,body)&&!p.grants.length
  return sameList(p.grants,body.grants)&&JSON.stringify(p.approvedSkills||{})===JSON.stringify(expected.approvedSkills||{})
 }
 async function applyProject(body,r){
  const {action}=body
  const draft=projectDraft()
  lastReview=null
  $('wsAccept').textContent='正在保存…'
  try{
   if(!r.ticket||Date.now()>r.until||body.projectId!==chosen)throw Error('STALE')
   if(auto&&action!=='assign')stopAuto('手动修改已停止自动同步。')
   const saved=await api('apply',{ticket:r.ticket,confirm:true})
   autoSeed=null
   if(checkMinutes)stopTimer('配置已变更。需要继续检查时，请重新选择间隔。')
   $('wsAccept').textContent='正在核对保存结果…'
   await refresh()
   await reload()
   if(!projectMatches(body,r,saved))throw Error('STALE')
   if(action==='assign'&&draft.dirty){
    for(const el of $('wsBody').querySelectorAll('[name=wsGrant]'))el.checked=draft.grants.includes(el.value)
    updateSaves()
   }
   const p=selected()
   const result=action==='structure'?(p.structure.effective?'允许整理。':'仅提取。'):
    action==='assign'?'本机已授权 0 项。请在下方选择权限并保存授权。':
    p.grants.length?'本机已授权 '+p.grants.length+' 项。':'本机已授权 0 项，全部授权已撤销。'
   saveStatus(action,'已保存 · '+p.name+' · '+result)
  }catch(e){
   if(action==='structure'&&$('wsStructure'))resetStructure()
   saveStatus(action,'未能确认保存结果。'+(e.message==='STALE'?'请重新读取本机配置，核对当前项目。':error(e)+' 请先重新读取本机配置。'),true)
  }finally{
   $('wsDialog').close()
   const el=$(saveIds[action])||$('wsAlert')
   el.focus({preventScroll:true})
   el.scrollIntoView({block:'nearest'})
  }
 }
 async function preview(body,independent=false){
  const r=await api('preview',{body,revision:current.revision,...(independent?{independent:true}:{})})
  lastReview={body,r}
  const conflict=r.conflicts.length>0
  $('wsReviewHeading').textContent=conflict?'选择要保留的版本':label(names,body.action)
  let html=describeReview(r.next,body,r)
  if(body.action==='assign'&&selected().grants.length)html=caption('确认后会清空这个项目的本机授权和整理偏好。请重新授权。')+html
  if(body.action==='authorize'&&selected().structure?.allowReorganize&&['distill','catalog'].some(k=>body.grants.includes(k)!==selected().grants.includes(k)))html=caption('修改 Distill 或 Catalog 的授权后，需要重新开启项目整理。')+html
  if(conflict){
   html=caption('本机和远端都改过这些配置。逐项选择后重新核对，不会自动覆盖。')+r.conflicts.map((id,i)=>{
    const there=id==='$preferences'?r.remotePreferences:r.remoteProjects.find(p=>p.projectId===id)
    return '<div class="ws-panel"><b>'+esc(id==='$preferences'?'偏好':id)+'</b>'+caption('本机 · '+brief(describe(current,id)))+caption('远端 · '+brief(there))+select('wsResolve'+i,'保留哪一版',[['','请选择'],['local','保留本机'],['remote','采用远端']],'')+'</div>'
   }).join('')
  }else html+=caption('请在 '+fmt(r.until)+' 前确认。')
  $('wsReview').innerHTML=html
  show('wsReviewError','')
  $('wsAccept').hidden=false
  $('wsAccept').textContent=conflict?'重新核对':({sync:'确认同步设置',link:'确认关联',assign:'确认分配',authorize:body.grants?.length?'确认授权':'确认撤销授权'})[body.action]||'确认应用'
  if(!$('wsDialog').open)$('wsDialog').showModal()
  $('wsDialog').scrollTop=0
 }
 async function accept(){
  if(!lastReview)return
  const {body,r}=lastReview
  if(['assign','authorize','structure'].includes(body.action))return applyProject(body,r)
  if(body.action==='packages'){
   const {entry}=lastReview
   if(!entry.allowed)return
   entry.allowed=false
   $('wsAccept').hidden=true
   show('wsReviewError','正在处理，请保留此页，避免重复操作。')
   try{await packagesPanel.apply(entry)}
   catch(e){show('wsReviewError',error(e)+' 请先核对本机状态。',true);return}
   $('wsDialog').close()
   return
  }
  if(body.action==='contribution'){
   const saved=await api('contributionApply',{ticket:r.ticket,confirm:true})
   $('wsDialog').close()
   lastReview=null
   $('wsFindings').innerHTML=caption(saved.status==='saved'?'本机提案已保存。编号 · '+saved.proposalId.slice(0,12):'没有可保存的变化。')
   return
  }
  if(r.conflicts.length){
   const pairs=r.conflicts.map((id,i)=>[id,value('wsResolve'+i)])
   if(pairs.some(([,choice])=>!choice))return alert('请先为每个冲突选择一个版本。',true)
   return preview({...body,resolutions:Object.fromEntries(pairs)})
  }
  if(!r.ticket||Date.now()>r.until)throw Error('STALE')
  if(auto&&(!['assign','settings'].includes(body.action)||body.target!==undefined||body.switches!==undefined))stopAuto('手动修改已停止自动同步。')
  const saved=await api('apply',{ticket:r.ticket,confirm:true})
  if(body.action==='settings'&&body.target!==null){
   for(const key of drafts.keys())if(Object.hasOwn(body,key))drafts.delete(key)
  }
  autoSeed=saved.autoSeed?{id:saved.autoSeed,expires:saved.seedExpires}:null
  $('wsDialog').close()
  lastReview=null
  if(checkMinutes)stopTimer('配置已变更。需要继续检查时，请重新选择间隔。')
  if(body.action==='link'){chosen=saved.projects.find(p=>p.sidebarId===body.sidebarId)?.projectId||'';focus=chosen?{id:chosen}:null;filter='active';query=''}
  linking=false;candidate='';remote=[]
  if(body.action==='remove')chosen=''
  if(body.action==='restore'){mode='preferences';chosen=''}
  if(body.action==='restore'&&body.mode==='fresh'){await api('forget');sidebar=null}
  await refresh();await reload()
  if(body.action==='link'&&selected()?.linked)focusSection('wsProjectStatus')
  alert('已完成「'+label(names,body.action)+'」 · 本机 v'+saved.revision+(saved.pending?'。还有待同步的配置。':'。'))
 }
 async function readOnly(automatic=false){
  if(!current.target)throw Error('PRIVATE')
  try{
   const r=await api('preview',{body:{action:'sync'},revision:automatic?checkRevision:current.revision})
   const message=fmt(Date.now())+' · 已连接，远端 v'+r.remoteVersion+'，'+r.remoteProjects.length+' 个项目。'+(!current.projects.length&&r.remoteProjects.length?'换机请先选「换机恢复」。':'')+(r.conflicts.length?r.conflicts.length+' 个冲突待处理。':r.changes.length?r.changes.length+' 项差异待确认。':r.remoteChanged?'有新版本，请核对差异。':'暂无差异。')+' 未写入。'
   if(automatic&&r.conflicts.length)stopTimer(message+'已停止定时检查。')
   else textBadge(message,!!r.conflicts.length)
  }catch(e){
   if(automatic)stopTimer('定时检查已停止。'+error(e))
   else throw e
  }
 }
 function interval(){
  const n=Number(value('wsInterval'))
  if(auto&&n)stopAuto('已切换为只读检查。')
  stopTimer()
  if(![5,15,30,60,120].includes(n))return
  checkMinutes=n;checkRevision=current.revision
  $('wsInterval').value=String(n)
  textBadge('每 '+n+' 分钟只读检查一次。关闭当前标签后停止。')
  checkTimer=setInterval(()=>{if(!reading&&!$('wsDialog').open)task(()=>readOnly(true))},n*60000)
 }
 let lastSearch
 async function search(offset=0){
  const query=value('wsQuery'),index=Number(value('wsSearchRoot'))
  if(!lastSearch||lastSearch.query!==query||lastSearch.index!==index||lastSearch.id!==chosen)offset=0
  const result=await api('search',{projectId:chosen,query,index,offset})
  lastSearch={query,index,id:chosen,offset}
  const statuses={missing:'目录不可用',unbound:'请核对项目关联、目录和 Keeper 版本',paused:'已暂停',unavailable:'暂时无法读取'}
  $('wsResult').innerHTML=result.roots.map(r=>{
   const d=r.result
   const heading='<h4>'+esc(r.root)+'</h4>'
   if(r.status!=='ok'||!d)return heading+caption(label(statuses,r.status))
   return heading+caption('共 '+d.total+' 条')+d.items.map(x=>'<details><summary>'+esc(x.entry.title)+' · v'+x.entry.version+'</summary>'+caption(x.entry.summary||x.entry.body||'')+'</details>').join('')
  }).join('')+'<div class="ws-row">'+(offset?button('prevroot','上一页'):'')+(result.roots.some(r=>Number.isInteger(r.result?.next))?button('nextroot','下一页'):'')+'</div>'
 }
 function focusSection(id){
  const el=$(id)
  el?.focus({preventScroll:true})
  el?.scrollIntoView({block:'start'})
 }
 const actions={
  async archive(){
   const p=selected(),archived=!p.localArchived
   await api('archive',{projectId:p.projectId,revision:current.revision,archived})
   await reload()
   alert(archived?'已在本机归档。可在「已归档」中恢复。':'已取消本机归档。可在「全部」中查看。')
  },
  matchSidebar(){
   const id=selected().relinkId
   if(!available().some(q=>q.projectId===id))return alert('请重新读取本机项目。',true)
   candidate=id;linking=true;render()
  },
  copySkill:()=>copyTask(true),copyDocument:()=>copyTask(false),
  gotoPlugins:()=>document.querySelector('#tabs [data-page="plugins"]').click(),
  gotoKnowledge:()=>document.querySelector('#tabs [data-page="knowledge"]').click(),
  gotoAssignment:()=>focusSection('wsAssignment'),
  gotoGrants:()=>focusSection('wsPermissions'),
  ...packagesPanel.actions,layers,discover:()=>contribution(false),propose:()=>contribution(true),
  autostart:startAuto,
  backlist:()=>$('wsList').scrollIntoView({block:'start'}),
  search:()=>search(),
  prevroot:()=>search(Math.max(0,lastSearch.offset-(lastSearch.index===-1?1:8))),
  nextroot:()=>search(lastSearch.offset+(lastSearch.index===-1?1:8)),
  async candidates(){await api('refreshSidebar');await reload();alert('已重新读取 Codex 本机项目。')},
  async import(){
   let snapshot
   try{snapshot=JSON.parse(value('wsPaste'))}catch{throw Error('SIDEBAR')}
   sidebar=await api('import',{snapshot})
   candidate=chosen='';linking=manual=false;await reload()
   alert('已读取 '+sidebar.projects.length+' 个本机项目。尚未加入管理。')
  },
  async forget(){await api('forget');sidebar=null;candidate='';linking=false;await reload()},
  makeref:()=>inspectRef(false),checkref:()=>inspectRef(true),
  relink(){candidate='';linking=true;render()},
  skip(){linking=false;candidate='';render()},
  usePrevious(){
   const prior=available().find(s=>s.projectId===candidate)?.relinkId
   if(!prior||!current.projects.some(p=>p.projectId===prior))return
   chosen=prior;filter='all';query='';linking=true;render()
  },
  link(){
   const body={action:'link',sidebarId:chosen?value('wsLocal'):candidate,name:value('wsName'),roots:values('wsRoot')}
   const projectId=chosen||value('wsStable')
   if(projectId)body.projectId=projectId
   if(!body.roots.length||body.roots.length>32)return alert('请选择 1 至 32 个目录。',true)
   if(!/^[\p{L}\p{N} _.,·（）()#+-]{1,96}$/u.test(body.name))return alert('请使用 1 至 96 个文字、数字、空格或常用符号作为项目名称。不要包含路径。',true)
   const independent=!projectId&&values('wsIndependent').length>0
   if(!projectId&&!independent&&$('wsBody').querySelector('[name=wsIndependent]'))return alert('请选择原项目更换关联，或勾选「保留原项目，单独管理当前项目」。',true)
   return preview(body,independent)
  },
  keeperread(){actions.readpreset('keeper',['status','query','knowledge_query'])},
  syncread(){actions.readpreset('sync',['status','exchange_query','git_status','git_query'])},
  readpreset(plugin,allowed){
   const pack=$('wsBody').querySelector('[name=wsPack][value="turing-'+plugin+'"]')
   if(pack)pack.checked=false
   const prior=value('wsItems').split(/[\s,，]+/).filter(s=>s&&!s.startsWith('mcp:'+plugin+'_')&&!s.startsWith('exclude:'+plugin+'_')&&s!=='plugin:turing-'+plugin)
   $('wsItems').value=[...new Set([...prior,...allowed.map(k=>'mcp:'+plugin+'_'+k)])].join('\n')
   updatePublication()
  },
  includeop(){actions.operation('mcp')},
  excludeop(){actions.operation('exclude')},
  operation(kind){
   const op=value('wsOperation')
   const data=value('wsItems').split(/[\s,，]+/).filter(s=>s&&s!=='mcp:'+op&&s!=='exclude:'+op)
   $('wsItems').value=[...new Set([...data,kind+':'+op])].join('\n')
   updatePublication()
  },
  additem(){
   const item=value('wsItem')
   if(!item)return
   $('wsItems').value=[...new Set([...value('wsItems').split(/[\s,，]+/),item].filter(Boolean))].join('\n')
   updatePublication()
   $('wsItem').value=''
  },

  assign:()=>reviewProject('assign'),
  authorize:()=>reviewProject('authorize'),
  pause:()=>reviewProject('authorize',true),
  remove(){
   const mode=value('wsRemoval')
   if(mode==='everywhere'&&(!current.target||!current.switches.projects))return alert('请先设置私有位置并开启项目分配同步。',true)
   return preview({action:'remove',mode,projectId:chosen})
  },
  switches:()=>preview({action:'settings',switches:Object.fromEntries(Object.keys(scopes).map(k=>[k,values('wsSwitch').includes(k)]))}),
  preferences:()=>preview({action:'settings',preferences:{theme:value('wsTheme'),language:value('wsLanguage'),...readAssignment()}}),
  target(){
   const type=value('wsProvider')
   const target=type==='folder'?{type,folder:value('wsFolder')}:{type,url:value('wsUrl')}
   if(type==='s3')target.region=value('wsRegion')
   return preview({action:'settings',target})
  },
  disconnect:()=>preview({action:'settings',target:null}),
  torestore(){mode='selective';jump('restore')},
  probe:()=>readOnly(),
  sync:()=>preview({action:'sync'}),
  async remote(){
   const result=await api('preview',{body:{action:'restore',mode:'full'},revision:current.revision})
   remote=result.remoteProjects;render()
   alert('已读取 '+remote.length+' 个项目。请勾选要恢复的项目。')
  },
  restore(){
   const body={action:'restore',mode}
   if(mode==='selective'){
    body.projectIds=values('wsRemoteProject')
    if(!body.projectIds.length)return alert('请先读取远端清单，再选择项目。',true)
   }
   return preview(body)
  },
  rollback:()=>preview({action:'rollback',revision:Number(value('wsRevision'))})
 }
 $('wsBody').onclick=e=>{
  const b=e.target.closest('button')
  if(!b||reading)return
  if(b.dataset.ws==='discard'){drafts.delete(b.closest('[data-edit]').dataset.edit);render();return}
  if(b.dataset.id){if(b.dataset.id===chosen&&!linking)return;chosen=b.dataset.id;candidate='';linking=false;render()}
  else if(b.dataset.side){chosen='';candidate=b.dataset.side;linking=true;render()}
  else if(Object.hasOwn(actions,b.dataset.ws))task(async()=>{
   if(!Object.hasOwn(packagesPanel.actions,b.dataset.ws))return actions[b.dataset.ws]()
   try{await actions[b.dataset.ws](b)}catch(e){
    const out=b.closest('.ws-capability')?.querySelector('.ws-reply')
    if(!out)throw e
    out.innerHTML='<p class="ws-error">'+esc(error(e))+'</p>'
    out.focus()
   }
  })
  if(['additem','includeop','excludeop','keeperread','syncread'].includes(b.dataset.ws)){changed(b.closest('[data-edit]'));updateSaves()}
  if(b.dataset.side||b.dataset.id){
   alert('')
   if(innerWidth<=980)$('wsBody').querySelector('.ws-columns>div:last-child')?.scrollIntoView({block:'start'})
  }
 }
 $('wsBody').oninput=e=>{
  if(e.target.id==='wsFilterText'){query=e.target.value;filterManaged();return}
  if(e.target.id==='wsItems'){updatePublication();updateSaves()}
  changed(e.target.closest('[data-edit]'))
 }
 $('wsBody').onchange=e=>{
  if(e.target.id==='wsTaskRoot')$('wsTaskNotice').textContent=''
  if(e.target.id==='wsFilter'){filter=e.target.value;filterManaged();return}
  if(e.target.name==='wsPublish')updatePublication(e.target)
  packagesPanel.change(e.target)
  if(e.target.closest('.ws-structure'))return task(()=>reviewProject('structure'))
  const group=e.target.closest('[data-pack]')
  if(group)updateGroup(group,e.target)
  if(e.target.name==='wsGrant'||e.target.closest('#wsAssignment'))updateSaves()
  if(['wsLayerRoot','wsLayerPack'].includes(e.target.id))$('wsLayers').replaceChildren()
  if(e.target.name==='wsAllRoots')$('wsFindings').replaceChildren()
  if(e.target.id==='wsRefRoot'||e.target.name==='wsRefKind')$('wsRefResult').replaceChildren()
  if(e.target.id==='wsSearchRoot')$('wsResult').replaceChildren()
  if(e.target.id==='wsLocal'){candidate=e.target.value;linking=!!chosen||!!candidate;render()}
  if(e.target.id==='wsProvider')$('wsFields').innerHTML=providerFields(e.target.value)
  changed(e.target.closest('[data-edit]'))
  if(e.target.id==='wsRestoreMode'){mode=e.target.value;render()}
  if(e.target.id==='wsInterval')interval()
 }
 $('wsNav').onclick=e=>{if(!reading&&current&&e.target.dataset.page)jump(e.target.dataset.page)}
 $('wsAccept').onclick=()=>task(accept)
 $('wsBack').onclick=$('wsDismiss').onclick=()=>{if(!reading)$('wsDialog').close()}
 $('wsDialog').onclose=()=>{
  if($('wsDialog').open)return
  const body=lastReview?.body
  if(body?.action==='structure'&&body.projectId===chosen){resetStructure();saveStatus('structure','已取消，整理偏好没有变化。')}
  if(['assign','authorize'].includes(body?.action)&&body.projectId===chosen)updateSaves(body.action,'已取消，未保存。')
  const entry=lastReview?.entry
  if(entry?.allowed&&entry.result.ticket)packagesPanel.cancel(entry.result.ticket)
  lastReview=null
  $('wsAccept').hidden=false
  $('wsReview').replaceChildren()
 }
 $('wsDialog').oncancel=e=>{if(reading)e.preventDefault()}
 $('wsReload').onclick=()=>task(reload)
 function open(next,id,preferred){
  packagesPanel.prefer(preferred)
  return task(async()=>{
   filter='active';query=''
   focus=id
   page=next
   if(focus||preferred||!selected()){chosen=candidate='';linking=false}
   $('wsBody').replaceChildren()
   $('workspaceExtras').hidden=true
   $('wsNav').hidden=true
   $('wsTitle').textContent='正在读取本机配置…'
   $('wsSummary').textContent=''
   await reload(true)
   if(preferred)alert('请选择项目。安装清单按该项目已保存的分配和授权生成。')
  })
 }
 document.addEventListener('managementchange',()=>{stopAuto('已进入插件或原生设置操作。');autoSeed=null;stopTimer()})
 document.addEventListener('workspacechanged',()=>task(async()=>{await refresh();await reload()}))
 return {open,get reading(){return reading}}
}
