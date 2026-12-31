'use strict'
const $=id=>document.getElementById(id)
const esc=s=>String(s??'').replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]))
const errors={
 INSTALL_PARTIAL:'部分插件可能已经安装。请重新读取本机状态，再核对剩余变更。',
 GIT:'无法启动 Git。请检查本机是否已安装 Git，并确认能在终端运行 git --version。',
 STORAGE:'无法读写更新缓存。请检查磁盘空间和目录权限。',
 REMOTE:'GitHub 或代理拒绝了请求。请核对仓库访问权限。如遇限流，请稍后再试。',
 TLS:'GitHub 安全连接失败。请检查系统时间、证书和代理设置。',
 KNOWLEDGE_URL:'请核对服务类型和仓库克隆地址，不要带登录凭据、查询参数或片段。',
 KNOWLEDGE_MARKET:'这是插件市场。请填写自己的知识库地址。',
 KNOWLEDGE_KEY:'请选择此主机的专用密钥，或填写本机另一把 SSH 密钥的绝对路径。不要跨主机沿用密钥。',
 KNOWLEDGE_MISSING:'未找到本机专用密钥。请生成密钥并上传公钥，或改用已有密钥文件。',
 KNOWLEDGE_OPENSSH:'未找到系统 OpenSSH。请安装系统的 OpenSSH 客户端，再打开管理器。',
 KNOWLEDGE_KEY_UNSAFE:'专用密钥缺失、权限异常或无法配对。请保留原文件，检查用户目录和密钥权限，也可以改选其他密钥文件。',
 KNOWLEDGE_UPDATE:'请安装并启用 Sync 0.10.0 或更高版本，再打开管理器。',
 KNOWLEDGE_READ:'无法读取知识库设置，请核对本机 Sync 配置。',
 KNOWLEDGE_SAVE:'未能确认保存结果。请重新读取，核对地址、密钥文件和本机权限。',
 KNOWLEDGE_TEST:'Sync 未返回有效的测试结果。请检查插件版本和本机运行环境。',
 KNOWLEDGE_PROBE_UPDATE:'请在「插件管理」中将 Sync 更新到 0.11.2 或更高版本，再测试 Git 连接或获取分支。',
 KNOWLEDGE_PROBE_TIMEOUT:'测试连接超时。请检查网络、目标服务和代理设置。',
 KNOWLEDGE_REFRESH_TIMEOUT:'刷新本机镜像超时。请检查网络和目标服务，再打开本地知识库核对内容。',
 KNOWLEDGE_REFRESH:'无法确认镜像刷新结果。请核对已保存的目标和本机镜像。',
 HUB_INDEX_MISSING:'目标可访问，但还没有索引。请核对保存的地址。新库需要请 Turing Sync 单独初始化。',
 GIT_PROBE_TIMEOUT:'读取远端分支超时。请检查 Git 服务、网络和代理设置。',
 GIT_FETCH_TIMEOUT:'已连接仓库，但下载分支超时。请检查传输速度和仓库大小。',
 GIT_TIMEOUT:'Git 操作超时。请核对网络和本机 Git 进程。',
 GIT_CLEANUP:'Git 临时文件清理失败。请检查文件占用情况和临时目录权限。',
 GIT_KEY_INVALID:'无法使用指定的 SSH 密钥。请核对文件路径和读取权限。',
 GIT_INDEX_INVALID:'分支上的知识库索引未通过校验。请检查文件格式、记录和版本。',
 GIT_SITE_NETWORK:'无法读取 GitHub Pages 网站。请检查网络和站点证书。',
 GIT_SITE_RESPONSE:'网站未返回有效的 /hub/index.json。请检查 Pages 部署和索引地址。',
 GIT_SITE_SIZE:'网站索引超过 4 MiB。请缩小索引后再刷新。',
 GIT_KEY_REQUIRED:'已停止使用个人默认密钥。请选择或生成专用密钥，也可以手动指定本机密钥。',
 GIT_AUTH:'访问被拒绝。请确认已把公钥添加到正确的账号，并检查仓库读取权限。使用 HTTPS 时，请检查本机凭据。',
 GIT_NETWORK:'无法连接 Git 服务。请核对主机名、端口、网络与代理。',
 GIT_HOST_KEY:'服务器指纹未核实或已经变化。请先向管理员核对，切勿跳过验证。',
 GIT_FAILED:'Git 操作未完成。请核对仓库地址、访问权限和 Git 安装。',
 GIT_TARGET:'请使用所选服务的仓库克隆地址。',
 GIT_SITE_READ_ONLY:'个人站点的非默认分支只供本地浏览。若要发布，请核对默认分支并重新授权。',
 GIT_DEFAULT_BRANCH:'无法确定仓库的默认分支，请先核对仓库设置。',
 GIT_BRANCH_CHANGED:'远端分支已变化。请重新获取并核对目标后再操作。',
 GIT_HUB_MISSING:'目标缺少知识库索引，请核对分支和索引位置。',
 GIT_BRANCH:'请点「获取分支」，从当前仓库的已有分支中重新选择。',
 GIT_FORMAT:'无法识别 Git 对象格式。请核对仓库和本机 Git 版本。',
 FOLDER_MISSING:'未找到目录。请检查路径和挂载状态，或先创建专用目录。',
 FOLDER_AUTH:'没有目录或索引的读取权限。请核对当前账号的访问权限。',
 FOLDER_TARGET:'请检查专用目录是否存在，填写绝对路径，避开链接和 hub.json 文件。',
 FOLDER_NETWORK:'无法读取目录。请检查路径、挂载状态和访问权限。',
 FOLDER_CONFLICT:'请检查索引是否正在更新。首次初始化需选择空目录。',
 FOLDER_FORMAT:'目录中的 hub.json 格式不符。请勿覆盖已有文件。',
 SFTP_TARGET:'请填写 sftp://账号@主机/目录/ 并指定 SSH 密钥。',
 SFTP_DIRECTORY:'未找到可用的 SFTP 目录。请核对服务器路径，或先创建专用目录。',
 SFTP_AUTH:'SFTP 访问被拒绝。请核对账号、公钥和目录权限。',
 SFTP_NETWORK:'无法访问 SFTP 目录。请检查系统 OpenSSH、主机指纹、密钥和目录权限。',
 API_TARGET:'请核对 HTTPS 接口地址。兼容服务须返回 X-RestArt-Hub: 1，网页地址可能不适用。',
 DAV_TARGET:'请核对 HTTPS 地址和凭据别名。服务不能要求跳转。',
 DAV_DIRECTORY:'未找到可用的 WebDAV 目录。请先创建目录，并确认服务器支持 PROPFIND 和目录读取。',
 DAV_AUTH:'凭据缺失或访问被拒绝。请核对凭据名称、应用密码和目录读取权限。',
 DAV_NETWORK:'HTTPS 连接失败。请核对地址、HTTPS 证书、网络与代理。',
 DAV_CONFLICT:'远端索引已变化，或服务未提供强 ETag。请先核对服务和最新索引。',
 DAV_FORMAT:'远端文件不是有效的知识库索引。请核对地址，不要覆盖原文件。',
 PINNED:'有工程指定了插件版本。请先核对工程分配。',RECOVERY:'上次更新未完成。请保留 CODEX_HOME 中的 .restart-toolset-update 目录，核对文件后再操作。',NETWORK:'暂时无法访问 GitHub。请检查网络和代理。',TIMEOUT:'操作超时。请先核对当前版本。',ROOTS_REQUIRED:'请先在「工具与开发目录」核对并设置两处有效目录。',ASSET_UNSAFE:'请使用不含凭据或参数的来源。安装与验证只填写文字说明。',ASSET_INVALID_PATH:'工具路径从 ${TOOLS_ROOT}/ 开始，工程路径从 ${DEV_ROOT}/ 开始。请用正斜杠。',ASSET_INVALID_INPUT:'请检查编号、类别、版本和必填项。',ASSET_DUPLICATE_ID:'该编号已经登记。',ASSET_DUPLICATE_LOCATION:'该逻辑路径已经登记。',ASSET_DUPLICATE_SOURCE:'同名同来源的资产已登记，请直接引用。',ASSET_UNAVAILABLE:'资产或授权已变化，请重新打开登记页。',ASSET_ALREADY_ATTACHED:'该工程已引用这项资产。',SYNC:'请在「插件管理」安装或启用 Sync。',BUSY:'请等本机当前操作结束后重试。',INPUT:'请重新选择要操作的项目。',STALE:'配置或操作范围已变化，请重新核对。',SOURCE:'市场来源或缓存不匹配。请在 Codex 核对来源和版本。',CLI:'未找到 Codex 命令。可回到插件目录点「＋」安装。',ACCESS:'当前权限或配置不允许这项操作，请先核对授权和配置冲突。'}
const pluginNames={'turing-mcp':'Turing MCP','turing-keeper':'Keeper','turing-sync':'Sync','turing-manager':'Manager','turing-distill':'Distill','turing-catalog':'Catalog','turing-export':'Export','turing-design':'Design','turing-three-d':'3D','turing-gamer':'Gamer','turing-development':'Development','turing-media':'Media','turing-education':'Education','turing-operations':'Operations','turing-sales':'Sales','turing-career':'Career'}
const titles={launch:'核对启动会话设置',usage:'核对本机观察范围',knowledge:'核对知识库设置',register:'登记到本机',attach:'为此工程添加引用',detach:'解除此工程的引用',strict:'更改未授权工程的处理方式',project:'写入当前目录的插件开关',rollback:'回退当前目录的插件开关',defaultOff:'默认关闭用户层的受管插件',restoreDefaults:'恢复用户级插件开关',install:'安装所选插件',updateAll:'更新全部已装插件',newPlugin:'安装新插件',policy:'核对本机更新设置',add:'添加 RestArtToolSet 市场'}
const status={ready:'已启用',disabled:'已关闭',missing:'未安装',unverified:'待核对'}
const reason={SCOPE_OVERLAP:'多个工程共用或嵌套此目录，无法单独写入。',SCOPE_TOML_CONFLICT:'Codex 原生开关配置有冲突，请核对 config.toml 中的插件设置。项目关联和授权单独管理。',SCOPE_DRIFT:'范围设置已变化，请先核对手动修改。',SCOPE_UNSAFE_PATH:'目录或配置文件不符合安全要求。',SCOPE_NOT_INSTALLED:'请先安装并启用 Manager、Keeper 和 Sync。',SCOPE_STRICT_REQUIRED:'请先启用严格模式。'}
const flag=v=>v===true?'明确开启':v===false?'明确关闭':'沿用上级'
const chip=(name,cls='')=>'<span class="pill '+cls+'">'+esc(name)+'</span>'
const msg=(s,bad=false)=>{$('notice').textContent=s;$('notice').hidden=!s;$('notice').classList.toggle('warn',bad)}
const btn=(a,title,attrs='',primary=false)=>'<button type="button" data-act="'+a+'" '+attrs+' class="'+(primary?'accent':'')+'">'+esc(title)+'</button>'
let info,page,review,selected='',busy=false
async function post(op,data={}){
 const res=await fetch('api',{method:'POST',credentials:'same-origin',redirect:'error',headers:{'Content-Type':'application/json','X-Manager':'1'},body:JSON.stringify({op,data}),keepalive:data.op==='autoStop',signal:AbortSignal.timeout(op==='packages'&&data.op==='confirm'?900000:op==='knowledge'&&data.includeSite?300000:117000)})
 if(res.status===403||res.status===404)throw Error('SESSION')
 const out=await res.json()
 if(!res.ok)throw Error(out.error)
 return out
}
async function refresh(){info=await post('summary')}
async function act(fn){
 if(busy)return
 busy=true
 msg('')
 try{await fn()}catch(e){
  msg(errors[e.message]||'操作未完成。先核对当前状态。若会话已结束，请在 Codex 里说「打开管理器」。',true)
 }finally{busy=false}
}
const pluginLabel=id=>Object.hasOwn(pluginNames,id)?pluginNames[id]:id
// Every market package has the same top-level install affordance.  Feature
// bundles still need project assignment before their skills can be used, but
// that is a separate permission from installing the bundle itself.
const localInstall=id=>['turing-keeper','turing-mcp','turing-sync','turing-distill','turing-catalog','turing-export',
  'turing-design','turing-three-d','turing-gamer','turing-development','turing-media','turing-education',
  'turing-operations','turing-sales','turing-career'].includes(id)
const featurePack=id=>info?.packs?.find(k=>k.id===id&&k.feature)
const flags=v=>Object.keys(v).map(k=>pluginLabel('turing-'+k)+' · '+flag(v[k]))
function inventory(){
 const text={verified:'已识别 Git 市场 · main',absent:'未找到市场',unknown:'需核对市场来源与版本'}
 const features=(info.packs||[]).filter(k=>k.feature).map(k=>info.rows.find(r=>r.id===k.id)).filter(Boolean)
 const cards=info.rows.filter(r=>!featurePack(r.id)).map(r=>'<article class="card"><div class="between"><h2>'+esc(pluginLabel(r.id))+'</h2>'+chip(status[r.status],r.status==='ready'?'good':'warn')+'</div><small>'+esc(r.version?'市场版本 '+r.version:'本版本无法核验')+'</small><p>'+({'turing-mcp':'在授权范围内统一查找资料、核对变更，仍需安装并启用目标插件。','turing-keeper':'在已授权目录里记录经验、核对设计依据。','turing-sync':'管理分配、原生范围、私有设置与恢复。','turing-distill':'从已授权项目的配置中提炼可复用的方法和经验。','turing-catalog':'记录工具的来源、用途和版本，按业务功能包复用。','turing-export':'按选择打包技能与智能体，生成独立插件 ZIP，保留原文件。','turing-manager':'本机管理面板，可单独使用。'}[r.id]||'已在市场登记的插件。')+'</p>'+
  (r.status==='missing'&&localInstall(r.id)?'<label><input type="checkbox" name="install" value="'+r.id+'"> 选装 '+pluginNames[r.id]+'</label>':'')+'</article>').join('')
 const bundles=features.length?'<details open class="panel"><summary>业务功能包 · '+features.length+'</summary><p>先选择项目，再查看插件版本、配套工具和安装范围。已安装的功能包也可以补齐工具或回退引用。</p><div class="grid">'+features.map(r=>{
  const pack=featurePack(r.id)
  const {active,pending}=pack.features
  const list=(title,ids)=>ids.length?'<details><summary>'+title+' · '+ids.length+'</summary>'+ids.map(id=>'<small>'+esc([pack.labels?.[id]?.name,pack.labels?.[id]?.description,id].filter(Boolean).join(' · '))+'</small>').join('')+'</details>':''
  const state=r.status==='missing'?'可安装':status[r.status]
  const action=r.status==='missing'?'选择安装项目':active.length?'管理项目工具':'查看项目预选'
  return '<article class="card"><div class="between"><h2>'+esc(pluginLabel(r.id))+'</h2>'+chip(state,r.status==='ready'?'good':'warn')+'</div>'+
   '<small>'+esc([pack.category,pack.id,'v'+r.version].filter(Boolean).join(' · '))+'</small>'+
   (r.id==='turing-gamer'?'<p>旧版 3D 的玩法技能已迁到 Gamer。请在工程配置中重新分配并授权。</p>':'')+
   (!active.length?'<p>可以先装框架。包内技能待蒸馏，暂时无法调用。</p>':'')+
   (r.status==='missing'&&localInstall(r.id)?'<label><input type="checkbox" name="install" value="'+esc(r.id)+'"> 选装 '+esc(pluginLabel(r.id))+'</label>':'')+
   (info.available?btn('setupPack',action,'data-id="'+esc(r.id)+'"'): '<small>请先启用 Sync，再选择项目。</small>')+
   list('包内技能',active)+list('待蒸馏方向',pending)+'</article>'
 }).join('')+'</div></details>':''
 const installable=info.rows.some(r=>r.status==='missing'&&localInstall(r.id))
 return '<section class="panel"><div class="between"><h1>本机插件</h1>'+chip(text[info.market])+'</div><small>仅信任 CaptainRex0428/RestArtToolSet 的 Git 市场。缓存与市场不一致时，请核对版本，更新后新开任务。</small></section><div class="grid">'+cards+'</div>'+bundles+'<section class="panel"><div class="line">'+
  (info.market==='absent'?btn('add','添加市场'):info.market==='verified'&&!info.managed?((installable?btn('install','安装所选插件','',true):'')):'')+btn('refresh','重新检查')+'</div><small>安装和更新会使用网络，影响这台电脑上的其他工程。也可在 Codex 的 RestArtToolSet 市场点「＋」。'+(info.managed?'当前启用了用户级默认关闭。更新前请先到授权矩阵恢复用户设置。':'手动关闭的插件由你在 Codex 里重新启用。')+'</small></section><section class="panel"><div class="between"><h2>工具检查</h2>'+btn('requirements','重新检测')+'</div><small>只检查 Manager 和已验证启用的插件。不会安装软件。</small><div id="toolRows" class="grid"></div></section>'
}
async function checkTools(){
 const {reports}=await post('requirements')
 const state={ready:'可用',missing:'未找到',outdated:'版本过低',unknown:'待核对',unbound:'未设置工具目录',mismatch:'文件指纹不符'}
 $('toolRows').innerHTML=reports.map(r=>'<article class="root"><h3>'+esc(pluginLabel(r.plugin))+'</h3>'+
   r.items.map(x=>'<div class="between">'+esc(({node:'Node.js',git:'Git'})[x.id]||x.id)+' '+esc(x.actual||'')+'　'+esc(x.minVersion?'要求 ≥ '+x.minVersion:x.version)+chip(state[x.status],x.status==='ready'?'good':'warn')+'</div>'+
    (x.message?'<small>'+esc(x.message)+'</small>':'')).join('')+'</article>').join('')
}
function targets(s){
 return s.targets.map((t,i)=>'<div class="root"><strong>'+esc(t.root)+'</strong><small>原生配置　'+esc(flags(t.native).join('　'))+'</small>'+
  (t.blocked?'<small>'+esc(reason[t.reason]||'此目录暂时无法写入，请核对现有配置。')+'</small>':'')+
  '<div class="line">'+(info.bound===false?'<small>请先设置有效的工具与开发目录。</small>':!t.blocked?btn('project','保存工程开关','data-idx="'+i+'"'):'')+(t.canRollback?btn('rollback','回退工程开关','data-idx="'+i+'"'):'')+'</div></div>').join('')
}
let matrixData
async function matrix(){
 const {state,scope,sidebar}=matrixData=await post('matrix',{user:true,...(selected?{projectId:selected}:{})})
 const unbound=(sidebar?.projects||[]).filter(x=>!state.projects.some(p=>p.sidebarId===x.projectId))
 const mode=scope.strict?'严格模式 · 未授权的受管操作会被拒绝':'兼容模式 · 未纳管工程可能沿用旧行为'
 let out='<section class="panel"><div class="between"><h1>工程授权矩阵</h1>'+chip(mode,scope.strict?'good':'warn')+'</div><p>项目授权决定插件能做什么。Codex 的原生开关决定是否加载插件。修改其中一项不会替你写入另一项。</p><div class="line">'+btn('strict',scope.strict?'切换为兼容模式':'启用严格模式')+btn('refresh','重新读取')+'</div></section>'
 const u=scope.user
 out+='<section class="panel"><h2>用户默认设置</h2><div class="line">'+flags(u.native).map(x=>chip(x)).join('')+'</div><small>'+esc(u.blocked?reason[u.reason]||'配置有冲突，请先核对。':'默认关闭后，已授权的工程还需单独确认工程开关。Manager 保持可用。')+'</small><div class="line">'+(u.canRollback?btn('restoreDefaults','恢复默认设置'):!u.blocked&&scope.strict?btn('defaultOff','默认关闭'):'')+'</div></section>'
 const candidates=[...state.projects.map(p=>({name:p.name,roots:p.roots,projectId:p.projectId,id:p.projectId,linked:p.linked,managed:true})),...unbound.map(p=>({name:p.label,roots:p.rootPaths,id:p.projectId}))]
 out+='<section class="panel"><h2>已管理 '+state.projects.length+'　未纳管 '+unbound.length+'</h2>'
 if(!sidebar)out+='<small>本次没有侧边栏列表。可在工程配置中导入，或在 Codex 里说「查看已授权工程」。</small>'
 for(const p of candidates){
  const item=scope.projects.find(n=>n.projectId===p.projectId)
  const norm=r=>r.replaceAll(String.fromCharCode(92),'/').replace(/\/$/,'').toLowerCase()
  const overlap=candidates.some(x=>x!==p&&x.roots.some(r=>p.roots.some(q=>norm(r)===norm(q)||norm(r).startsWith(norm(q)+'/')||norm(q).startsWith(norm(r)+'/'))))
  const extra=item?Object.keys(item).filter(k=>!['keeper','sync','mcp','linked'].includes(k)&&item[k]===true).map(k=>pluginLabel('turing-'+k)):[]
  const permission=k=>'<div><small>'+k+'</small>'+chip(!item?'未纳管':!item.linked?'待关联':item[k.toLowerCase()]?'已授权':'未授权',item?.[k.toLowerCase()]?'good':'')+'</div>'
  out+='<div class="scope"><div><strong>'+esc(p.name)+'</strong> '+chip(p.linked?'已关联':p.managed?'待关联':'未纳管')+' '+chip(p.roots.length+' 个目录')+(overlap?' '+chip('目录重叠','warn'):'')+'<small>'+esc(p.id)+'</small>'+(extra.length?'<small>其他授权 · '+esc(extra.join('、'))+'</small>':'')+p.roots.map(root=>'<small>'+esc(root)+'</small>').join('')+'</div>'+permission('Keeper')+permission('Sync')+permission('MCP')+
   btn(p.linked?'inspect':'configure',p.linked?'核对范围':p.managed?'关联目录':'加入管理','data-id="'+esc(p.id)+'"')+'</div>'
  if(p.managed&&selected===p.projectId)out+='<div class="line">'+btn('configure','配置与授权','data-id="'+esc(p.id)+'"')+'</div>'+targets(scope)
 }
 for(const [i,x] of (scope.orphaned||[]).entries())out+='<div class="root">已解除关联 · '+esc(x.projectId)+'<small>'+esc(x.root)+'</small>'+btn('orphan','撤回遗留开关','data-idx="'+i+'"')+'</div>'
 $('overview').innerHTML=out+'</section>'
}
let assetProject='',assets=[]
const kinds={tool:'工具',project:'工程',skill:'Skill',agent:'Agent',solution:'方案',hook:'Hook',data:'资料',plugin:'插件',mcp:'MCP',template:'模板',script:'脚本'}
const fields={id:'资产编号',name:'名称',path:'逻辑路径',source:'来源',version:'版本',install:'安装方法',verify:'验证方法'}
const metadata=a=>'<div class="root">'+Object.entries(fields).map(([k,title])=>'<small>'+title+'　'+esc(a[k])+'</small>').join('')+'<small>类别　'+esc(kinds[a.kind])+'</small></div>'
function cards(){
 const words=$('assetFilter').value.trim().toLowerCase()
 const list=assets.assets.filter(a=>[a.id,a.name,a.path].some(s=>s.toLowerCase().includes(words)))
 $('assetRows').innerHTML=list.map(a=>{
  const ids=assets.references.find(x=>x.id===a.id)?.projectIds||[]
  const attached=ids.includes(assetProject)
  const label=id=>{const p=assets.projects.find(p=>p.projectId===id);return p?p.name+' · '+id:id}
  const linked=ids.length?'引用工程　'+ids.map(label).join('，'):'尚未关联工程'
  return '<article class="root"><div class="between"><h3>'+esc(a.name)+'</h3>'+chip(kinds[a.kind])+'</div><small>'+esc(a.id)+'　'+esc(a.version)+'</small><small>'+esc(linked)+'</small><details><summary>查看登记信息</summary>'+metadata(a)+'</details>'+
  (assetProject?btn(attached?'detach':'attach',attached?'解除引用':'添加引用','data-id="'+esc(a.id)+'"'):'')+'</article>'
 }).join('')||'<small>没有匹配的登记项。</small>'
}
async function assetsPage(){
 assets=await post('assets',assetProject?{projectId:assetProject,management:true}:{management:true})
 const pick=assets.projects.map(p=>'<option value="'+esc(p.projectId)+'" '+(p.projectId===assetProject?'selected':'')+'>'+esc(p.name)+' · '+esc(p.projectId)+'</option>').join('')
 const form=Object.entries(fields).map(([k,v])=>'<label>'+v+'<input name="'+k+'" required autocomplete="off"></label>').join('')
 $('overview').innerHTML='<section class="panel"><div class="between"><h1>本机资产登记</h1>'+chip(assets.assets.length+' 项')+'</div><p>先在本机登记，再为每个已授权工程单独确认引用。这里不安装工具，也不会执行登记中的命令。</p><details id="newAsset"><summary>登记新资产</summary><p class="sub">逻辑路径使用 ${TOOLS_ROOT}/、${DEV_ROOT}/、${PROJECT_ROOT}/ 或 ${DATA_ROOT}/ 开头。不填写本机绝对路径、私密资料或凭据。</p><div class="fields"><label>类别<select name="kind">'+Object.entries(kinds).map(([k,v])=>'<option value="'+k+'">'+esc(v)+'</option>').join('')+'</select></label>'+form+'</div><div class="line">'+btn('register','查重并登记','',true)+'</div></details></section>'+
 '<section class="panel"><div class="fields"><label>要修改的工程<select id="assetProject"><option value="">只查看登记信息</option>'+pick+'</select></label><label>按编号、名称或路径查重<input type="search" id="assetFilter"></label></div><small>此处只列出已关联且授予资产权限的工程。解绑只移除引用，保留登记和源文件。</small><div id="assetRows" class="grid"></div></section>'
 $('assetFilter').oninput=cards
 $('assetProject').onchange=e=>act(async()=>{assetProject=e.target.value;await assetsPage()})
 cards()
}
const localPages=localWorkbench({post,act,showPage})
const knowledge=knowledgePanel({post,btn,chip,esc,msg,errors})
const roots=rootsPanel({post,msg,btn,esc,chip})
$('firstRoots').onclick=()=>act(()=>showPage('roots'))
async function showPage(next,focus='',preferred){
 if(workspace.reading)return msg('正在读取或保存配置，请稍后再切换。')
 roots.leave()
 localPages.leave(next)
 page=next==='workbench'?'graph':next
 $('backHome').hidden=page==='graph'
 $('crumb').textContent=document.querySelector('#tabs [data-page="'+page+'"]')?.firstChild.textContent||'本地可视化'
 $('updates').hidden=next!=='plugins'
 document.querySelectorAll('#tabs button').forEach(b=>b.setAttribute('aria-current',String(b.dataset.page===page)))
 $('workspace').hidden=true
 $('overview').replaceChildren()
 if(page==='launch'){
  $('guide').hidden=true
  return launchSettings()
 }
 if(page==='graph'){
  if(latest)drawUpdates(latest)
  $('guide').hidden=true
  return localPages.open()
 }
 await refresh()
 if(latest)drawUpdates(latest)
 $('guide').hidden=info.bound!==false||page==='roots'||page==='knowledge'
 if(page==='knowledge')return knowledge.render()
 if(page==='roots')return roots.render({available:info.available,managed:info.managed})
 if(page==='plugins'||!info.available){
  $('overview').innerHTML=(page==='plugins'?'':'<section class="panel"><h1>先准备 Sync</h1><p>项目授权和设置恢复需要启用匹配的 Sync。管理器已能独立运行，不需要开发目录。</p></section>')+inventory()
  return
 }
 if(page==='matrix')return matrix()
 if(page==='assets'){
  if(info.managed){$('overview').innerHTML='<section class="panel">用户层默认关闭时，资产登记不可用。请先核对授权矩阵。</section>';return}
  return assetsPage()
 }
 $('workspace').hidden=false
 await workspace.open(page,focus,preferred)
}
const launchLabels={archive:'自动归档',keep:'保留会话',delete:'永久删除'}
let launchState
function launchHostNote(host){
 if(host==='local')return '已连接 Codex 默认本机控制通道。处理前仍要核对会话状态和写入权限。'
 if(host==='independent')return '当前使用独立服务。若 Codex 仍占用会话写入权，管理器会保留会话，不会强行接管。'
 return '未能确认本机控制通道。只有连接到 Codex 默认本机控制通道，或原服务已释放会话写入权，才可能自动处理。'
}
async function launchSettings(){
 const s=launchState=await post('launch')
 const host=$('overview')
 const unavailable=s.reason==='missingCli'?'未找到受支持的 Codex 命令行程序。':'未能核实 Codex 版本或钩子信任状态。'
 const status=s.mode==='keep'?'本机将保留启动会话。':s[s.mode]?'本次钩子检查通过。下次启动时还要核验会话和写入权限，符合条件才会'+launchLabels[s.mode]+'。':unavailable+'本机会保留会话。'
 host.innerHTML='<section class="panel"><div class="between"><h1>启动会话</h1>'+chip('仅本机')+'</div>'+
  '<p>新建对话，只说「打开管理器」。等星图加载完成、本轮结束后，Manager 才会核对这条会话。</p>'+
  '<p>打开前可以依次读取本包技能、查询项目，打开后可以检查面板状态，每项限一次。有其他消息、任务、附件或子会话，或无法核实条件时，会话都会保留。已有对话不受影响。</p>'+
  '<div class="updateOptions"><label>处理方式<select id="launchMode">'+Object.entries(launchLabels).map(([id,title])=>
   '<option value="'+id+'" '+(id===s.mode?'selected':'')+'>'+title+(id==='archive'?'（默认）':'')+'</option>').join('')+
  '</select></label>'+btn('launch','保存设置','disabled',true)+'</div>'+
  '<p role="status" id="launchStatus">'+(s.valid?status:'无法核实本机设置，会话将保留。请检查本机设置文件后重新打开管理器。')+'</p>'+
  '<p id="launchHost" class="'+(s.host==='independent'?'warn':'sub')+'">'+launchHostNote(s.host)+'</p>'+
  '<p class="warn" id="launchRisk" hidden>永久删除后无法恢复。即使本机暂不支持，保存后也会在满足条件时生效。</p>'+
  '<details class="launchHooks"><summary>如何核对 Codex 钩子</summary><p>在 Codex 插件中打开 Turing Manager，查看「钩子」，下列六项都必须启用并受信任。升级后，Codex 可能要求重新确认 PostToolUse。请先核对变更，管理器不会替你授权。</p>'+
  '<ul>'+['SessionStart','UserPromptSubmit','PostToolUse','SubagentStart','Interrupt','Stop'].map(name=>'<li>'+name+' · 必需</li>').join('')+
  '</ul><p>确认后请另开新对话。未能核实启动条件时，会话会保留。</p></details></section>'
 const select=$('launchMode')
 select.disabled=!s.valid
 select.onchange=()=>{
  host.querySelector('[data-act="launch"]').disabled=!s.valid||select.value===s.mode
  $('launchRisk').hidden=select.value!=='delete'
  $('launchStatus').textContent=select.value===s.mode||!s.valid?status:
   select.value!=='keep'&&!s[select.value]?unavailable+'可以保存偏好，会话暂时保留。':'确认保存后，从下次新建对话起生效。'
 }
 if(s.valid)select.onchange()
}
function describe(v){
 if(v.action==='launch')return '<p>'+launchLabels[v.before]+' → '+launchLabels[v.mode]+'</p>'+
  '<p>只影响这台电脑上以后新建、仅发送「打开管理器」的对话。现有对话不变。无法核验或不支持时保留会话。</p>'+
  (v.mode==='delete'?'<label class="deleteConsent warn"><input type="checkbox" id="deleteConsent"><span>我确认永久删除符合条件的新会话，删除后无法恢复。确认后会先归档，再次核验通过后才删除。暂不支持时，偏好会在支持后生效。</span></label>':'')
 if(v.action==='usage')return '<p>'+esc(v.name)+' · '+esc(v.projectId)+'</p>'+v.roots.map(root=>'<code>'+esc(root)+'</code>').join('')+
  (v.enabled?'<p>仅在这台电脑上，记录以上目录中能核实来源的入口读取、技能脚本执行和 MCP 调用。记录包含资源标识、版本、时间和结果，不保存提示词、命令原文、文件内容或绝对路径。</p><small>须在 Codex 中信任 Turing MCP 的 PostToolUse。关闭后停止记录并隐藏历史，已有记录仍保存在本机。</small>':
  '<p>停止为此项目记录新事件并隐藏历史。已有记录仍保存在本机。</p>')
 if(v.action==='knowledge')return knowledge.describe(v)
 if(v.action==='policy')return '<p>自动检查　'+frequency(v.before.intervalHours)+' → '+frequency(v.after.intervalHours)+'</p><p>自动更新已装插件　'+onOff(v.before.autoUpdate)+' → '+onOff(v.after.autoUpdate)+'</p><p>'+(v.after.autoUpdate?'允许 Manager 运行时自动下载并更新已安装的 RestArtToolSet 插件。这会影响本机使用它们的工程。新上架的插件仍需手动选择。':'Manager 不会自动安装更新。')+'</p><small>仅保存在这台电脑。可随时关闭，不影响 Codex 自身的更新设置。</small>'
 if(v.targets)return '<p>来源　CaptainRex0428/RestArtToolSet · main</p><code>'+esc(v.revision)+'</code>'+v.targets.map(x=>'<div class="root">'+esc(pluginLabel(x.id))+'　'+esc(x.installed||'未安装')+' → '+esc(x.version)+'</div>').join('')+'<p>确认后将下载以上版本，并影响本机使用这些插件的工程。不会为工程分配新权限。完成后请新开任务。</p>'
 if(v.asset)return '<p>'+esc(v.projectId?'目标工程 · '+v.projectId:'只登记在本机。请核对来源和路径。')+'</p>'+metadata(v.asset)+'<p>不运行命令，不上传，也不移动文件。</p>'
 if(v.commands)return '<p>来源 · '+esc(v.source)+'</p>'+v.commands.map(c=>'<code>'+esc(c)+'</code>').join('')+'<p>确认后将连接市场。更新会影响其他工程和已安装插件，不能保证继续使用固定版本。请先核对各工程的版本要求。</p>'
 const details=v.action==='strict'?'严格模式 · '+(v.before.strict?'开启':'关闭')+' → '+(v.after.strict?'开启':'关闭'):[...new Set([...Object.keys(v.before),...Object.keys(v.after)])].map(k=>esc(pluginLabel('turing-'+k)+' · '+flag(v.before[k])+' → '+flag(v.after[k]))).join('<br>')
 return (v.projectId?'<p>工程 · '+esc(v.projectId)+'</p>':'')+(v.file||v.root?'<code>'+esc(v.file||v.root)+'</code>':'')+'<p>'+details+'</p><p>'+(!v.changes.length?'已经一致，无需写入。':v.action==='strict'?'切回兼容模式后，未纳管工程可能可用。已撤销的目录仍受保护。':'只更改本机的插件开关。请在新任务里检查结果。'+(v.changes.includes('remove-created-file')?'会移除由本次管理创建、没有其他设置的文件。':''))+'</p>'
}
async function click(b){
 const action=b.dataset.act,i=Number(b.dataset.idx)
 if(page==='knowledge'&&['probe','mirror','browse','online','convert','copyTarget','copyPublic'].includes(action))return knowledge[action](action==='probe'&&b.id==='kFetchBranches')
 if(['knowledge','roots'].includes(page)&&action==='manageSync')return showPage('plugins')
 if(page==='roots'&&action.endsWith('Move'))return roots.click(action)
 if(action==='setupPack')return showPage('projects','',b.dataset.id)
 if(action==='configure'){selected='';return showPage('projects',b.dataset.id)}
 if(action==='inspect'){selected=b.dataset.id;await matrix();$('overview').querySelector('.root')?.scrollIntoView({block:'center'});return}
 if(action==='requirements')return checkTools()
 if(action==='refresh'){selected='';return showPage(page)}
 const type=action==='launch'?'launch':action==='usage'?'usage':action==='knowledge'?'knowledge':['register','attach','detach'].includes(action)?'asset':['add','install'].includes(action)?'market':['policy','newPlugin','updateAll'].includes(action)?'updates':'scope'
 const args=action==='knowledge'?knowledge.draft(b.id==='kGenerate'):{action}
 if(action==='launch'){delete args.action;args.mode=$('launchMode').value;args.revision=launchState.revision}
 if(action==='usage'){delete args.action;args.projectId=b.dataset.id;args.enabled=b.dataset.enable==='true'}
 if(action==='policy'){
  args.intervalHours=Number($('updateInterval').value)
  args.autoUpdate=$('autoUpdate').checked
 }
 if(action==='newPlugin'||action==='updateAll'){
  args.revision=latest.revision
  args.ids=action==='newPlugin'?[b.dataset.id]:latest.updates.map(x=>x.id)
 }
 if(type==='asset')args.management=true
 if(action==='register'){
  const asset=Object.fromEntries([...$('newAsset').querySelectorAll('[name]')].map(x=>[x.name,x.value.trim()]))
  if(Object.values(asset).some(v=>!v))return msg('请填写完整登记信息。',true)
  const duplicate=assets.assets.find(a=>['id','path'].some(k=>a[k].toLowerCase()===asset[k].toLowerCase())||['name','source','kind'].every(k=>a[k].toLowerCase()===asset[k].toLowerCase()))
  if(duplicate)return msg('已有相同编号、路径或同名来源 · '+duplicate.id+'，请核对已有资产。',true)
  args.asset=asset
 }
 if(action==='attach'||action==='detach'){args.id=b.dataset.id;args.projectId=assetProject}
 if(action==='install'){
  args.ids=[...document.querySelectorAll('[name=install]:checked')].map(x=>x.value)
  if(!args.ids.length)return msg('请先勾选需要安装的插件。',true)
 }
 if(action==='strict')args.enabled=!matrixData.scope.strict
 if(action==='project'||action==='rollback')Object.assign(args,{projectId:selected,root:matrixData.scope.targets[i].root})
 if(action==='orphan')Object.assign(args,{action:'rollback',...matrixData.scope.orphaned[i]})
 review=await post('preview',{type,args})
 if(type==='knowledge')review.draft=JSON.stringify(args)
 $('prompt').textContent=args.auth==='generate'?'确认生成专用密钥':titles[action]
 $('change').innerHTML=describe(review.view)
 $('approve').disabled=review.view.changes?.length===0
 if(action==='launch'&&args.mode==='delete'){
  $('approve').disabled=true
  $('deleteConsent').onchange=()=>{$('approve').disabled=!$('deleteConsent').checked}
 }
 $('review').showModal()
}
function cancelKnowledge(){
 if(review?.draft)post('knowledge',{action:'cancel',ticket:review.ticket}).catch(()=>{})
}
$('review').onclose=()=>{cancelKnowledge();review=null}
$('cancel').onclick=()=>$('review').close()
$('approve').onclick=()=>act(async()=>{
 const ticket=review?.ticket,action=review?.view?.action
 if(review?.draft&&review.draft!==JSON.stringify(knowledge.draft(review.view.auth==='generate'))){
  $('review').close()
  throw Error('STALE')
 }
 const consent={}
 if(action==='launch'&&review.view.mode==='delete'){
  if(!$('deleteConsent').checked)return
  consent.confirmDelete=true
 }
 review=null
 $('review').close()
 document.dispatchEvent(new Event('managementchange'))
 const result=await post('confirm',{ticket,confirm:true,...consent})
 if(action==='knowledge'&&result.prepared){knowledge.prepared();return msg('已生成专用密钥。请复制公钥并添加到对应账号。')}
 if(action==='usage'){await localPages.open();return msg('已保存本机观察设置。')}
 selected=''
 await showPage(page,page==='projects'?info.currentId:'')
 if(action==='launch')return msg('已保存本机偏好。现有对话不受影响。')
 if(result.updates){
  policyDirty=false
  drawUpdates(result.updates)
  scheduleUpdates(500)
  if(action==='policy')msg('已保存这台电脑的更新设置。')
  return
 }
 if(result.saved&&action==='knowledge')return msg('已保存知识库设置。已有索引可点「刷新本机镜像」。如需新建索引，请让 Turing Sync 单独初始化。')
 if(result.saved&&page==='assets')return msg({
  register:'已在本机登记。请选择工程并确认引用。',
  attach:'已完成引用。可在资产卡片上查看关联工程。',
  detach:'已完成解绑。登记信息和源文件已保留。'
 }[action])
 msg(result.failed?'未全部完成。请先核对已安装的插件和版本，不会自动重试。':'已完成。请核对结果，插件变化请在新任务中检查。',!!result.failed)
})
function managerNavigation(visit){
 const root=$('navShell'),toggle=$('settingsToggle'),menu=$('tabs')
 const options=[...menu.querySelectorAll('button')]
 function reveal(open,focus=false){
  menu.hidden=!open
  toggle.setAttribute('aria-expanded',String(open))
  if(focus)(open?menu.querySelector('[aria-current=true]')||options[0]:toggle).focus()
 }
 toggle.onclick=()=>reveal(menu.hidden,true)
 root.onkeydown=e=>{
  if(e.key==='Escape'&&!menu.hidden){e.preventDefault();reveal(false,true);return}
  if(!['ArrowDown','ArrowUp','Home','End'].includes(e.key))return
  e.preventDefault()
  reveal(true)
  const i=options.indexOf(e.target)
  const next=e.key==='Home'?0:e.key==='End'?options.length-1:e.key==='ArrowDown'?i+1:i<0?-1:i-1
  options[(next+options.length)%options.length].focus()
 }
 document.addEventListener('pointerdown',e=>{if(!root.contains(e.target))reveal(false)})
 root.onfocusout=e=>{if(!root.contains(e.relatedTarget))reveal(false)}
 menu.onclick=e=>{
  const b=e.target.closest('button')
  if(b){reveal(false,true);visit(b.dataset.page)}
 }
 $('home').onclick=$('backHome').onclick=()=>visit('graph')
}
managerNavigation(next=>act(()=>{selected='';assetProject='';return showPage(next)}))
$('overview').onclick=e=>{const b=e.target.closest('button[data-act]');if(b)act(()=>click(b))}
const workspace=workspaceUI({post,refresh,getPacks:()=>info?.packs||[]})
let latest,watchTimer,policyDirty=false,reading=false
const frequency=n=>n?'每 '+Number(n)+' 小时':'关闭'
const onOff=v=>v?'开启':'关闭'
const localTime=n=>Number.isFinite(n)?new Date(n).toLocaleString('zh-CN',{hour12:false}):'暂无记录'
function drawUpdates(s){
 const {busy:job,updates,lastChecked,lastError,blocked,intervalHours,autoUpdate,restart}=s
 const newPlugins=s.newPlugins.filter(x=>!x.localVersion)
 const optional=s.newPlugins.filter(x=>x.localVersion&&(!localInstall(x.id)||x.version!==x.localVersion))
 const count=updates.length+newPlugins.length
 for(const badge of [$('updateCount'),$('settingsCount')]){
  badge.hidden=!count||!!lastError
  badge.textContent=String(count)
 }
 const label=job==='check'?'正在检查市场…':job?'正在处理插件…':restart?'插件有变化，请新开任务':lastError?'操作未完成':blocked?'请先核对提示':!s.revision?'尚未检查':count?'可更新 '+updates.length+' 项 · 新上架 '+newPlugins.length+' 项':optional.length?'已有可选装的插件':'已检查，暂无更新'
 $('updateBrief').textContent=label
 $('updateNotice').hidden=page==='plugins'||!(restart||count||job&&job!=='check')
 $('updateState').textContent=label
 $('checkUpdates').disabled=!!job
 $('checkedAt').textContent='上次成功检查　'+localTime(lastChecked)+(s.checkedAt&&lastError?'　最近尝试　'+localTime(s.checkedAt):'')
 if(!policyDirty){
  $('updateInterval').value=String(intervalHours)
  $('autoUpdate').checked=!!autoUpdate
 }
 $('autoUpdate').disabled=$('updateInterval').value==='0'
 $('saveUpdates').disabled=!!job||!policyDirty
 const err=lastError||blocked
 const reason={SOURCE:'请核对 Git 市场来源、插件版本和授权矩阵中的默认开关。',FAILED:'操作未完成。请核对已装版本，再重试。',STALE:'市场或已装版本已改变。请先重新检查。'}
 const warning=err?'<p class="warn">'+esc(reason[err]||errors[err]||'更新状态待核对。请重新检查。')+(lastChecked?' 下方保留上次检查的结果。':'')+'</p>':''
 const disabled=!!(job||err||restart)
 const row=(x,install)=>'<article class="root"><div class="between"><strong>'+esc(pluginLabel(x.id))+'</strong>'+chip((x.installed?x.installed+' → ':'')+x.version)+'</div>'+
  (install&&x.localVersion?'<small>本地市场 '+esc(x.localVersion)+' · 未安装</small>':'')+
  (x.description?'<small>'+esc(x.description)+'</small>':'')+
  (install&&info?.featureIds?.includes(x.id)?(featurePack(x.id)?btn('newPlugin','＋ 安装 '+esc(pluginLabel(x.id)),'data-id="'+esc(x.id)+'" '+(disabled||updates.length?'disabled':'') ):'<small>请先更新本机市场，核验来源后再到工程配置中选择。</small>'):install?btn('newPlugin','＋ 安装 '+esc(pluginLabel(x.id)),'data-id="'+esc(x.id)+'" '+(disabled||updates.length?'disabled':'')):'')+'</article>'
 const section=(title,list,install)=>'<div class="updateGroup"><div class="between"><h3>'+title+' · '+list.length+'</h3>'+
  (!install&&list.length?btn('updateAll','更新全部已装插件',disabled?'disabled':'',true):'')+'</div>'+
  (list.length?'<div class="grid">'+list.map(x=>row(x,install)).join('')+'</div>':'<small>暂无</small>')+'</div>'
 const html=warning+(restart?'<p class="warn">请新开 Codex 任务，再打开管理器。如仍显示旧版本，请重启 Codex。</p>':'')+
  (count?section('可更新',updates,false)+section('新上架',newPlugins,true):'')+
  (optional.length?section('本地市场已有 · 可选装',optional,true):'')+
  (updates.length&&(newPlugins.length||optional.length)?'<small>请先更新已装插件，再安装新插件。</small>':'')
 const signature=JSON.stringify({...s,newPlugins})
 if($('updateReport').dataset.signature!==signature){
  $('updateReport').innerHTML=html
  $('updateReport').dataset.signature=signature
 }
 latest=s
}
function scheduleUpdates(delay){
 clearTimeout(watchTimer)
 watchTimer=setTimeout(readUpdates,delay)
}
async function readUpdates(){
 if(reading||busy){scheduleUpdates(800);return}
 reading=true
 try{
  const s=await post('updates',{action:'status'})
  if(!busy&&s.restart&&!latest?.restart&&page==='plugins'){
   await refresh()
   if(!busy&&page==='plugins')$('overview').innerHTML=inventory()
  }
  if(!busy)drawUpdates(s)
  scheduleUpdates(s.busy?1000:30000)
 }catch(e){
  $('updateState').textContent=e.message==='SESSION'?'会话已结束，请重新打开管理器。':'暂时无法读取更新状态。'
  if(e.message!=='SESSION')scheduleUpdates(5000)
 }finally{reading=false}
}
$('openUpdates').onclick=()=>act(()=>showPage('plugins'))
$('checkUpdates').onclick=()=>act(async()=>{
 const state=await post('updates',{action:'check'})
 drawUpdates(state)
 scheduleUpdates(500)
})
$('saveUpdates').onclick=()=>act(()=>click({dataset:{act:'policy'}}))
$('updateInterval').onchange=$('autoUpdate').onchange=()=>{
 policyDirty=true
 if($('updateInterval').value==='0')$('autoUpdate').checked=false
 if(latest)drawUpdates(latest)
}
$('updateReport').onclick=e=>{const b=e.target.closest('button');if(b)act(()=>click(b))}
act(async()=>{
 await refresh()
 await showPage(info.page,info.currentId)
 if(info.page==='graph')requestAnimationFrame(()=>requestAnimationFrame(()=>{
  if(page==='graph'&&document.visibilityState==='visible'&&$('benchContent')?.getClientRects().length)post('pageReady').catch(()=>{})
 }))
}).finally(()=>readUpdates())
