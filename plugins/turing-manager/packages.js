'use strict'
// Workspace scoped. No request leaves the local Manager panel, no file path is
// accepted from a textbox, and every mutating action starts with a preview.
function packagePanel({post,context,review,refresh,button,select,tick,input,caption,block,value,values,format}){
 const request=(op,kind,index,input)=>{
  const {project,revision}=context()
  return post('packages',{op,kind,index,input,projectId:project.projectId,revision})
 }
 const tools={light:'轻量 · 仅插件',standard:'标准 · 插件和必需工具',full:'完整 · 含可选工具'}
 const jobs={install:'安装或补齐工具',detach:'解除工具引用',rollback:'回退上次工具变更'}
 const catalogJobs={collect:'收录工具',review:'标为已核验',attach:'关联到功能包',detach:'取消关联',rollback:'回退上次清单变更'}
 const outcomes={skip:'跳过',manual:'手动核对',download:'下载安装',reuse:'复用现有工具',compare:'下载比对',archive:'移入隔离目录',restore:'恢复引用',detach:'解除引用'}
 const states={unavailable:'暂时不可用',unchecked:'未检查',detected:'检测到文件',manual:'需手动处理',unsupported:'当前平台不支持',unbound:'目录未配置',conflict:'文件冲突',managed:'已由 Manager 管理',external:'用户已有',missing:'本机缺少'}
 const changes={install:'安装新插件',reuse:'复用已装插件',preserve:'保留原插件'}
 const catalogStates={associated:'已关联',reviewed:'已核验',collected:'待核验'}
 const text=(map,id)=>Object.hasOwn(map,id)?map[id]:id
 const code=s=>'<code>'+esc(s)+'</code>'
 const meta=(name,s)=>s===undefined||s===null||s===''?'':'<dt>'+esc(name)+'</dt><dd>'+esc(s)+'</dd>'
 const details=html=>'<dl class="ws-diff">'+html+'</dl>'
 const wrap=(name,html,open=false)=>'<details class="ws-panel ws-capability" '+(open?'open':'')+'><summary>'+esc(name)+'</summary>'+html+'</details>'
 const output=id=>'<div id="'+id+'" class="ws-reply" role="status" tabindex="-1"></div>'
 const version=v=>v==='manual'?'需手动核对':v
 const chooseRoot=(p,id)=>select(id,'项目目录',p.roots.map((r,i)=>[String(i),r]),'0')
 const granted=(p,role,op)=>p.grants.includes(role)&&!p.items.includes('exclude:'+role+'_'+op)&&
  (p.packages.includes('turing-'+role)||p.items.includes('plugin:turing-'+role)||p.items.includes('mcp:'+role+'_'+op))
 const choices=packs=>packs.map(k=>[k.id,k.name+' · '+({ready:'本机已启用',missing:'未安装',disabled:'本机已关闭'})[k.status]+(k.features.status==='pending'?' · 待蒸馏':'')])
 let preferred='',catalogList=[],next=null
 function render(p,packs){
  catalogList=[];next=null
  const features=packs.filter(k=>k.feature)
  const pack=features.find(k=>k.id===preferred)
  const install=p.grants.includes('install')
  const installBody=!features.length?caption('当前市场没有可核验的业务包。请在「插件管理」检查版本与来源。'):
   !install?caption('这个项目尚未授权安装。请在「本机授权」勾选「按项目安装工具与功能包」，保存并确认后再回来。')+button('goInstallGrant','查看本机授权'):
   chooseRoot(p,'wsInstallRoot')+
   select('wsInstallPack','功能包',[['','请选择功能包'],...choices(features)],pack?.id||'')+
   select('wsInstallAction','操作',Object.entries(jobs),'install')+
   select('wsInstallMode','安装范围',Object.entries(tools),'standard')+
   '<small id="wsPendingPack" role="status" hidden>技能待蒸馏。这里只装插件，不下载工具。</small>'+
   caption('只检查所选目录。装好后，其他项目可能看得到插件。使用哪些技能仍由各项目单独授权。')+
   button('planInstall','核对变更',true)+output('wsInstallResult')
  let html=wrap('功能包与配套工具',installBody,!!pack)
  if(granted(p,'sync','skill_find')){
   html+=wrap('查找已授权技能',chooseRoot(p,'wsFindRoot')+
    input('wsFindText','关键词','','例如材质、导出检查')+button('findSkills','查找入口')+
    caption('只查当前项目可用的技能索引，按需打开对应文件。')+output('wsFindResult'))
  }
  if(granted(p,'catalog','status')){
   if(packs.find(k=>k.id==='turing-catalog')?.status!=='ready')html+=wrap('项目工具清单',caption('请先在插件管理中安装并启用 Catalog。使用已发布的功能包不需要它。'))
   else{
    const form=granted(p,'catalog','preview')?'<details><summary>收录其他工具</summary>'+
     caption('记录原作者和用途。这里收录的链接只作为资料，不能直接下载安装。')+
     input('wsToolId','工具编号','','小写字母开头，可含数字和短横线')+
     input('wsToolName','原名')+input('wsToolAuthor','作者或组织')+input('wsToolSource','公开项目地址','','https://…')+
     input('wsToolLicense','许可')+input('wsToolVersion','版本')+input('wsToolPurpose','用途')+
     input('wsToolFeatures','特性','','多项用逗号分隔')+button('collectOwn','收录工具')+'</details>':''
    html+=wrap('项目工具清单',chooseRoot(p,'wsCatalogRoot')+
     caption('Catalog 收录的资料与关联只在这个项目目录生效。安装与解除工具引用请用上方的「功能包与配套工具」。')+
     form+input('wsCatalogText','查找工具','','按名称、作者或用途查找')+
     button('showCatalog','查看清单')+output('wsCatalogResult'))
   }
  }
  return html
 }
 function updateMode(){
  const mode=$('wsInstallMode')
  if(!mode)return
  const install=value('wsInstallAction')==='install'
  const pending=context().packs.find(k=>k.id===value('wsInstallPack'))?.features?.status==='pending'
  mode.closest('label').hidden=!install||pending
  $('wsPendingPack').hidden=!install||!pending
  if(pending)mode.value='light'
 }
 function change(el){
  if(['wsInstallPack','wsInstallAction'].includes(el.id))updateMode()
  if(el.id.startsWith('wsInstall')&&$('wsInstallResult'))$('wsInstallResult').replaceChildren()
  if(['wsCatalogRoot','wsCatalogText'].includes(el.id)){
   catalogList=[];next=null;$('wsCatalogResult').replaceChildren()
  }
  if(['wsFindRoot','wsFindText'].includes(el.id))$('wsFindResult').replaceChildren()
 }
 async function findSkills(){
  const query=value('wsFindText')
  const out=$('wsFindResult')
  if(!query||query.length>160){out.textContent='请输入 1 至 160 个字的关键词。';return}
  out.textContent='正在读取技能索引…'
  const result=await request('find','sync',Number(value('wsFindRoot')),{query})
  out.innerHTML=result.items.length?result.items.map(item=>
   '<details><summary>'+esc(item.label)+'</summary>'+details(meta('功能包',pluginLabel(item.pluginId)+' · v'+item.version)+
    meta('技能',item.skillId)+meta('入口',item.entry)+meta('匹配文件',item.path)+meta('文件大小',item.bytes+' 字节')+
    meta('SHA-256',item.sha256))+'</details>').join('')+(result.partial?caption('还有其他匹配项，缩小关键词范围可继续查找。'):''):
    caption('未找到匹配的已授权技能。请核对项目分配、版本或关键词。')
 }
 function toolInfo(x){
  return details(meta('编号',x.id)+meta('版本',version(x.version))+meta('用途',x.purpose)+meta('特性',x.features?.join('、'))+
   meta('原作者',x.author)+meta('原始来源',x.source)+meta('许可',x.license)+meta('操作说明',x.manual)+
   meta('文件状态',x.state&&text(states,x.state))+meta('当前引用数',x.owners)+
   meta(x.action==='reuse'?'原始发行地址':'下载地址',x.download)+meta('发行文件大小',x.bytes!==undefined?x.bytes+' 字节':x.download?'未提供':'')+
   meta('目标目录',x.destination)+meta('工具入口',x.entry)+meta('SHA-256',x.sha256))
 }
 function planView(v){
  const mode=v.action==='install'?text(tools,v.mode):''
  return details(meta('功能包',pluginLabel(v.pluginId)+' · '+v.pluginId)+
   meta('版本',v.version)+meta('安装范围',mode)+meta('插件处理',text(changes,v.pluginAction)))+
   v.blockers.map(x=>'<p class="ws-error">'+esc(x)+'</p>').join('')+
   v.warnings.map(caption).join('')+
   (v.tools.length?v.tools.map(x=>'<article class="ws-panel"><h3>'+esc(x.name)+' · '+esc(text(outcomes,x.action))+'</h3>'+
     caption((x.required===undefined?'':x.required?'必需 · ':'可选 · ')+x.detail)+toolInfo(x)+'</article>').join(''):
    caption('本次没有需要处理的工具。'))
 }
 async function planInstall(){
  const index=Number(value('wsInstallRoot'))
  const input={pluginId:value('wsInstallPack'),action:value('wsInstallAction')}
  const pack=context().packs.find(k=>k.id===input.pluginId&&k.feature)
  const out=$('wsInstallResult')
  if(!pack){out.textContent='请先选择一个功能包。';return}
  if(input.action==='install'){
   if(!['ready','missing'].includes(pack.status)){out.textContent='插件已关闭，请先核对 Codex 的插件开关。';return}
   input.mode=pack.features.status==='pending'?'light':value('wsInstallMode')
  }
  out.textContent='正在核对版本与工具引用…'
  await preview('install',index,input)
 }
 function rowInfo(row){
  if(!row)return caption('无记录')
  const entry=row.record
  return '<h4>'+esc(entry.name)+'</h4>'+toolInfo(entry)+
   details(meta('核验状态',row.reviewed?'已核验':'待核验')+meta('所属功能包',row.bindings.map(b=>pluginLabel(b.pluginId)+(b.required?'（必需）':'（可选）')).join('、')||'尚未关联'))+
   (entry.releases||[]).map(r=>details(meta('平台',r.platform)+meta('版本标记',r.tag)+meta('文件',r.asset)+meta('入口',r.entry)+meta('大小',r.bytes)+meta('SHA-256',r.sha256))).join('')
 }
 function catalogView(v){
  return caption('只更新本机清单，不下载或安装。')+v.changes.map(c=>
   '<article class="ws-panel"><h3>'+esc(c.id)+'</h3><details><summary>原记录</summary>'+rowInfo(c.before)+'</details>'+
   '<h4>保存后</h4>'+rowInfo(c.after)+(c.downloads||[]).map(u=>code(u)).join('')+'</article>').join('')
 }
 const outlet=kind=>$(kind==='install'?'wsInstallResult':'wsCatalogResult')
 async function preview(kind,index,input){
  const result=await request('preview',kind,index,input)
  const p=context().project,install=kind==='install'
  const out=outlet(kind)
  if(result.status==='unchanged'){out.textContent='当前清单已包含这项设置。';return}
  if(install)out.replaceChildren()
  const allowed=!!result.ticket&&(install||granted(p,'catalog','apply'))
  const heading=install?text(jobs,result.action):text(catalogJobs,result.action)
  const content=details(meta('项目',p.name+' · '+p.projectId)+meta('目录',result.root))+
   (install?planView(result):catalogView(result))+
   caption(allowed?'请在此时间前确认 · '+format(result.until)+'。':install?'请先处理上方问题，再核对变更。':'当前只有查看权限，无法应用变更。')
  review({kind,result,heading,content,allowed,index})
 }
 async function apply({kind,result,index}){
  if(!result.ticket||result.until<=Date.now())throw Error('STALE')
  const out=outlet(kind)
  const saved=await post('packages',{op:'confirm',ticket:result.ticket,confirm:true})
  if(kind==='install'){
   const notice=saved.status==='unchanged'?'本次无需更改。':saved.action==='detach'?'已解除本目录的工具引用，保留软件。':
    saved.action==='rollback'?'已回退上一次工具引用变更。':'已完成本次操作。项目分配和授权保持不变。'
   out.innerHTML=caption(notice)+
    (saved.pluginAction==='install'?caption('请新开 Codex 任务，再核对插件状态。'):'')+
    (saved.quarantined||[]).map(name=>caption('已隔离 · '+name)).join('')+
    (saved.warnings||[]).map(caption).join('')+
    (saved.tools||[]).map(row=>caption(row.name+' · '+text(outcomes,row.action)+' · '+row.detail)).join('')
   // Never suggest retrying a completed install if the follow-up status read fails.
   try{await refresh();refreshChoices()}catch{out.insertAdjacentHTML('beforeend',caption('请重新读取本机状态，勿重复安装。'))}
  }else{
   const message='清单已保存 · v'+saved.revision+'。未下载或安装。'
   out.textContent=message
   try{await showCatalog(0);out.insertAdjacentHTML('afterbegin',caption(message))}
   catch{out.textContent=message+'请重新查看清单。'}
  }
  out.focus()
 }
 function refreshChoices(){
  const old=value('wsInstallPack')
  const opts=choices(context().packs.filter(k=>k.feature))
  $('wsInstallPack').replaceChildren(new Option('请选择功能包',''),...opts.map(([id,name])=>new Option(name,id)))
  $('wsInstallPack').value=old
  updateMode()
 }
 function recordAction(key,title,index){
  return '<button type="button" data-ws="'+key+'" data-record="'+index+'">'+esc(title)+'</button>'
 }
 function rowEditor(row,i,allow,features){
  const x=row.record
  let edit=''
  if(allow){
   if(row.builtin)edit=recordAction('catalogCollect','收录工具',i)
   else if(!row.reviewed)edit=tick('wsVerified'+i,'yes','我已核对作者、许可、版本和文件摘要')+recordAction('catalogVerify','确认核验结果',i)
   else{
    const choices=features.map(k=>[k.id,k.name+(k.features.status==='pending'?' · 待蒸馏':'')])
    const ids=new Set(choices.map(([id])=>id))
    for(const b of row.bindings)if(!ids.has(b.pluginId))choices.push([b.pluginId,pluginLabel(b.pluginId)+' · 仅可解除'])
    if(choices.length)edit=select('wsBind'+i,'关联的功能包',[['','请选择'],...choices],'')+
     (x.releases?.length?tick('wsRequired'+i,'yes','作为必需工具，纳入标准模式'):'')+
     '<div class="ws-row">'+recordAction('catalogAttach','关联功能包',i)+(row.bindings.length?recordAction('catalogDetach','解除关联',i):'')+'</div>'
   }
  }
  return '<details><summary>'+esc(x.name)+' · '+esc(row.builtin?'内置参考':text(catalogStates,row.state))+'</summary>'+
   (row.builtin?toolInfo(x):rowInfo(row))+edit+'</details>'
 }
 async function showCatalog(offset=0){
  const out=$('wsCatalogResult'),{project,packs}=context()
  const allow=granted(project,'catalog','preview')
  out.textContent='正在查找工具…'
  const result=await request('status','catalog',Number(value('wsCatalogRoot')),{query:value('wsCatalogText'),offset})
  const known=new Set(result.items.map(i=>i.record.id))
  const portfolio=offset===0?result.builtins.filter(r=>!known.has(r.id)).map(record=>({record,builtin:true})):[]
  catalogList=[...result.items,...portfolio]
  next=result.next
  out.innerHTML=caption('当前清单 · 匹配 '+result.total+' 项 · v'+result.revision)+
   catalogList.map((row,i)=>rowEditor(row,i,allow,packs.filter(k=>k.feature))).join('')+
   '<div class="ws-row">'+(offset?button('catalogFirst','第一页'):'')+(next!==null?button('catalogNext','下一页'):'')+
   (allow&&result.canRollback?button('catalogUndo','回退清单'):'')+'</div>'
 }
 function changeCatalog(action,b){
  const index=Number(value('wsCatalogRoot')),i=Number(b?.dataset.record)
  const row=catalogList[i],body={action}
  if(action==='collect'&&!b){
   body.record={id:value('wsToolId'),kind:'tool',name:value('wsToolName'),author:value('wsToolAuthor'),source:value('wsToolSource'),
    license:value('wsToolLicense'),version:value('wsToolVersion'),purpose:value('wsToolPurpose'),
    features:value('wsToolFeatures').split(/[,，]/).map(x=>x.trim()).filter(Boolean)}
  }else if(action!=='rollback'){
   if(!row)throw Error('STALE')
   body.id=row.record.id
   if(action==='review'){
    if(!values('wsVerified'+i).length)throw Error('CATALOG_REVIEW')
    body.verified=true
   }
   if(action==='attach'||action==='detach'){
    body.pluginId=value('wsBind'+i)
    if(!body.pluginId)throw Error('INPUT')
    if(action==='attach'){
     if(!context().packs.some(k=>k.feature&&k.id===body.pluginId))throw Error('ACCESS')
     body.required=values('wsRequired'+i).length===1
    }
   }
  }
  return preview('catalog',index,body)
 }
 const actions={planInstall,findSkills,showCatalog:()=>showCatalog(),catalogNext:()=>showCatalog(next),catalogFirst:()=>showCatalog(),
  catalogVerify:b=>changeCatalog('review',b),catalogAttach:b=>changeCatalog('attach',b),catalogDetach:b=>changeCatalog('detach',b),
  collectOwn:()=>changeCatalog('collect'),catalogCollect:b=>changeCatalog('collect',b),catalogUndo:()=>changeCatalog('rollback'),
  goInstallGrant:()=>document.querySelector('[name=wsGrant][value=install]')?.focus()}
 return {render,change,actions,apply,updateMode,prefer:id=>{preferred=id},
  cancel:ticket=>post('packages',{op:'cancel',ticket}).catch(()=>{})}
}
