'use strict'
function rootsPanel({post,msg,btn,esc,chip}){
 const api=(action,params={})=>post('roots',{action,...params})
 const names={TOOLS_ROOT:'工具目录 Tool Root',DEV_ROOT:'开发目录 Dev Root'}
 const origin={environment:'环境变量',file:'本机绑定',unbound:'尚未绑定'}
 const phases={scan:'核对文件与引用',copy:'转移文件',verify:'校验文件',references:'更新引用',switch:'切换绑定',done:'已结束',rollback:'回退中',idle:'等待操作'}
 const status={idle:'暂无迁移',running:'进行中',completed:'已完成',failed:'未完成',recovery:'需要恢复',cancelled:'已取消'}
 const errors={TEMP_INPUT:'请填写本机绝对路径，或选择恢复默认。',TEMP_UNSAFE:'路径不可用。请确认上级目录已存在，避开目录链接、Git 项目、同步盘、开发目录和工具目录。',TEMP_STALE:'确认已过期或目录已变化，请刷新状态后重试。',TEMP_PICK:'无法打开文件夹选择器，请手动填写路径。',FOLDER_OPEN:'无法启动文件管理器。请复制当前路径，手动打开文件夹。',SYNC:'Sync 不可用。请在插件管理中检查是否已安装并启用。',ACCESS:'当前权限不允许操作目录。请检查 Sync 的管理设置。',MOVE_BUSY:'本机已有迁移任务。',MOVE_INVALID:'请填写两个不同的本机绝对路径。',MOVE_UNSAFE:'路径不可用。请避开受保护目录、同步目录和目录链接。',MOVE_OVERRIDE:'环境变量优先。请先核对本机的环境变量，再重开 Codex。',MOVE_OVERLAP:'两个目录不能相同，也不能互相包含。',MOVE_STALE:'目录状态已变化或确认已过期。请重新核对。',MOVE_BLOCKED:'存在阻塞项，请逐项核对。',MOVE_CANCELLED:'已请求取消。',MOVE_RECOVERY:'上次迁移需要处理，请核对状态和保留位置。',MOVE_NO_SPACE:'目标磁盘空间不足。',MOVE_CONFIRM:'请重新核对迁移内容。',MOVE_LOCKED:'文件正在使用或其他迁移未结束。'}
 const why=e=>errors[e]||'未能核实操作结果。请重新读取本机状态，避免重复提交。'
 const location=v=>esc(v||'未设置')
 const bytes=n=>Number.isSafeInteger(n)?n.toLocaleString('zh-CN')+' 字节':'待统计'
 const count=n=>Number.isSafeInteger(n)?n.toLocaleString('zh-CN'):'待统计'
 const notes={...errors,EXTERNAL_LINKS:'包含外部链接',SOURCE_BACKUP:'保留原盘备份',ALL_FILES_IN_ROOT:'将移动目录内的全部内容，包括隐藏文件和未提交的修改。',EXTERNAL_REFERENCES:'请另行核对外部软件中的路径。',REVIEW_SIDEBAR_AND_GRANTS:'迁移后请重新打开侧栏工程，核对目录并重新授权。',REBUILD_LOCAL_INDEX:'迁移后请重新生成本机索引。',MOVE_PRIVATE_FOLDER:'与私有同步目录重叠',MOVE_ROLLBACK_NATIVE:'请先回退工程开关',MOVE_PROJECT_OVERLAP:'与工程目录重叠',MOVE_MISSING_ROOT:'工程目录缺失',MOVE_LINK:'链接不支持迁移',MOVE_MOUNT:'目录下有挂载点',MOVE_LINK_OR_SPECIAL:'存在链接或特殊文件',MOVE_DESTINATION_NOT_EMPTY:'目标目录非空'}
 const lines=arr=>(arr||[]).map(x=>{
  const [key,...rest]=x.split(' · ')
  return '<p>'+esc([Object.hasOwn(notes,key)?notes[key]:key,...rest].join(' · '))+'</p>'
 }).join('')
 let timer,epoch=0,pending=false,review,job
 function leave(){epoch++;clearTimeout(timer);review=null;tempStatus=tempReview=null}
 function watch(fn,e){
  clearTimeout(timer)
  timer=setTimeout(async()=>{
   if(epoch!==e)return
   try{await fn(e)}catch(err){if(epoch===e)msg(why(err.message),true)}
  },1000)
 }
 function drawReview(r){
  review=r
  const v=r.view
  const blocked=v.blockers.length>0||!r.ticket
  const steps={bind:'初次绑定',rename:'同盘移动',copy:'复制并校验'}
  $('moveReview').innerHTML='<h2>确认目录与引用</h2>'+
   Object.entries(names).map(([key,title])=>'<div class="root"><b>'+title+'</b><small>当前　'+location(v.before[key].effective)+'</small><small>目标　'+location(v.after[key].effective)+'</small></div>').join('')+
   '<p>共 '+count(v.totals.totalFiles)+' 个文件，'+bytes(v.totals.totalBytes)+'</p>'+
   v.moves.map(x=>'<p>'+esc(names[x.key])+' · '+esc(steps[x.mode]||x.mode)+' · '+count(x.totalFiles)+' 个文件，'+bytes(x.totalBytes)+'</p>').join('')+
   '<h3>涉及的工程引用 · '+v.projects.length+'</h3>'+
   v.projects.map(x=>'<div class="root">'+esc(x.projectId)+(x.memory?' · 含本机项目记录':'')+'<small>'+location(x.from)+' → '+location(x.to)+'</small></div>').join('')+
   lines(v.warnings)+'<div class="warn">'+lines(v.blockers)+'</div>'+
   '<p>请关闭占用目录的程序，核对现有备份。只有确认后才会移动文件、更新受支持的引用并保存绑定。外部软件中的路径需要另外核对。</p>'+
   '<div class="line">'+btn('dropMove','返回修改')+(blocked?'':btn('applyMove','确认并执行','',true))+'</div>'
  $('moveReview').hidden=false
  $('moveReview').scrollIntoView({block:'center'})
 }
 async function pollPreview(e){
  const r=await api('poll')
  if(e!==epoch)return
  if(r.waiting){watch(pollPreview,e);return}
  pending=false
  if(r.error){msg(why(r.error),true);await render();return}
  drawReview(r)
 }
 function summary(j,notice,pendingPhase){
  const busy=pendingPhase==='apply'||j.status==='running'
  const n=j.totalBytes>0?j.totalBytes:j.totalFiles
  const done=j.totalBytes>0?j.doneBytes:j.doneFiles
  const progress=busy&&j.status!=='running'?'<progress></progress>':n>0&&Number.isSafeInteger(done)&&Number.isSafeInteger(n)?'<progress value="'+Math.min(n,Math.max(0,done))+'" max="'+n+'"></progress>':busy?'<progress></progress>':''
  const intro=busy&&j.status!=='running'?'正在启动或核对任务结果':(status[j.status]||'状态待确认')+' · '+(phases[j.stage]||'等待进度')
  return '<div class="between"><h2>迁移进度</h2>'+chip(intro,busy?'warn':j.status==='completed'?'good':'')+'</div>'+progress+
   (j.status!=='idle'?'<p>文件 '+count(j.doneFiles)+' / '+count(j.totalFiles)+'　'+bytes(j.doneBytes)+' / '+bytes(j.totalBytes)+'</p>':'')+
   (j.current?'<small>当前项　'+esc(j.current)+'</small>':'')+
   (j.error||notice==='failed'?'<p class="warn">'+esc(why(j.error))+'</p>':'')+
   lines(j.warnings)+(j.backups?.length?'<h3>保留位置</h3>'+lines(j.backups):'')+
   '<div class="line">'+(j.canCancel?btn('cancelMove','请求取消'):'')+(j.canResume&&!busy?btn('resumeMove','核对并恢复'):'')+btn('readMove','重新读取')+'</div>'
 }
 const reasons={missing:'找不到这个文件夹。请检查路径和磁盘。',unbound:'尚未绑定。请填写目标绝对路径。',incomplete:'请先补齐或修正另一个目录，再打开文件夹。',invalid:'目录未通过校验。请检查路径、权限及两个目录是否重叠。',busy:'请等检查或迁移结束，或先处理未完成的迁移。'}
 const keyFor={Tools:'TOOLS_ROOT',Dev:'DEV_ROOT'}
 let displayed
 function cards(res,unavailable){
  return Object.entries(names).map(([k,label])=>{
   const p=res?.roots[k],locked=p?.source==='environment',folder=res?.folders[k]
   const id=k==='TOOLS_ROOT'?'Tools':'Dev'
   const hint=unavailable||reasons[folder?.reason]
   const tag=unavailable?'无法读取':origin[p.source]
   const purpose=id==='Tools'?'存放共享工具、模型和运行环境。':'存放开发项目和 Git 工作副本。'
   return '<article class="card rootCard"><div class="between"><h3>'+label+'</h3>'+chip(tag,folder?.ticket?'good':'warn')+'</div>'+
    '<code>'+k+'</code><p>'+purpose+'</p><small>当前生效路径</small><code class="rootPath" dir="auto">'+(unavailable?'无法读取':location(p.effective))+'</code>'+
    '<div class="line rootActions">'+btn('open'+id+'Move','打开文件夹','aria-label="打开'+label+'文件夹" '+(folder?.ticket?'':'disabled'))+
    btn('copy'+id+'Move','复制路径','aria-label="复制'+label+'当前路径" '+(p?.effective?'':'disabled'))+'</div>'+
    (hint?'<small class="warn">'+esc(hint)+'</small>':'')+
    (p?.overridden?'<small>环境变量已覆盖本机绑定</small><code class="rootPath">'+location(p.stored)+'</code>':'')+
    '<label>目标绝对路径<input id="root'+k+'" value="'+esc(p?.effective??'')+'" autocomplete="off" '+(unavailable?'disabled':locked?'readonly':'')+'></label>'+
    (locked?'<small>路径由环境变量决定。要更改，请修改 '+k+' 后重启 Codex。</small>':'')+'</article>'
  }).join('')
 }
 const tempApi=(action,data={})=>post('temp',{action,...data})
 let tempStatus,tempReview
 const tempSource={default:'默认目录',environment:'环境变量',file:'本机绑定'}
 function tempCard(state){
  const p=state.TURING_TEMP_ROOT
  const env=p.source==='environment'
  const note=!state.valid?errors.TEMP_UNSAFE:state.exists?'':'目录将在首次使用时创建。'
  const help='蒸馏时这里只暂存操作清单，不含正文。候选草稿、经验和回退记录另存于本机。更改路径不会移动文件、修改系统临时目录或同步到知识库。'
  return '<div class="between"><h2>插件临时目录</h2>'+chip(tempSource[p.source]||'待核对',state.valid?'good':'warn')+'</div>'+
   '<code>TURING_TEMP_ROOT</code><p>'+help+'</p><small>当前生效路径</small><code class="rootPath" dir="auto">'+location(p.effective)+'</code>'+
   '<div class="line">'+btn('openTempMove','打开文件夹','aria-label="打开插件临时目录" '+(state.openTicket?'':'disabled'))+
   btn('copyTempMove','复制路径')+btn('readTempMove','刷新状态')+'</div>'+
   (note?'<small class="'+(!state.valid?'warn':'')+'">'+esc(note)+'</small>':'')+
   (env?'<small>本机会优先使用环境变量。清除已保存的路径后，环境变量仍然生效。</small>'+(p.stored?'<code class="rootPath">'+location(p.stored)+'</code>':''):
    '<label>自定义临时目录<input id="tempPath" autocomplete="off" placeholder="填写本机绝对路径" value="'+esc(p.stored||'')+'"></label>'+
    '<small>只在这台电脑生效。请选择独立的本机目录，避开 Git 项目、同步盘、开发目录和工具目录。</small>')+
   '<div class="line">'+(!env&&state.canPick?btn('pickTempMove','选择文件夹'):'')+(!env?btn('previewTempMove','保存临时目录','',true):'')+
   (p.stored?btn('defaultTempMove',env?'清除已保存的路径':'恢复默认'):'')+'</div>'+
   '<div id="tempReview" hidden></div><div id="tempNotice" role="status" tabindex="-1"></div>'
 }
 function tempMessage(s,bad=false){
  const out=$('tempNotice')
  if(!out)return msg(s,bad)
  out.className=bad?'warn':''
  out.textContent=s
 }
 function forgetTemp(){
  tempReview=null
  const review=$('tempReview')
  if(review){review.hidden=true;review.replaceChildren()}
 }
 async function readTemp(e){
  forgetTemp()
  tempStatus=null
  const host=$('tempSection')
  if(!host)return
  try{
   const state=await tempApi('status')
   if(e!==epoch||host!==$('tempSection'))return
   tempStatus=state
   host.innerHTML=tempCard(state)
   if($('tempPath'))$('tempPath').oninput=()=>{forgetTemp();tempMessage('')}
  }catch{
   if(e===epoch)host.innerHTML='<h2>插件临时目录</h2><small>未能读取临时目录。请核对 Sync 版本和本机绑定。</small>'+btn('readTempMove','重新读取')
  }
 }
 async function tempClick(action){
  const e=epoch
  tempMessage('')
  try{
   if(action==='readTempMove')return await readTemp(e)
   if(!tempStatus)return
   const active=tempStatus.TURING_TEMP_ROOT.effective
   if(action==='openTempMove'){
    await tempApi('open',{ticket:tempStatus.openTicket})
    return tempMessage('已请求文件管理器打开当前临时目录。')
   }
   if(action==='copyTempMove'){
    try{await navigator.clipboard.writeText(active);tempMessage('已复制当前路径。')}
    catch{tempMessage('请选中当前路径，手动复制。',true)}
    return
   }
   if(action==='pickTempMove'){
    forgetTemp()
    const choice=await tempApi('pick')
    if(e===epoch&&choice.path){$('tempPath').value=choice.path;tempMessage('已选文件夹。请核对后保存。')}
    return
   }
   if(action==='discardTempMove'){
    const id=tempReview?.ticket
    forgetTemp()
    if(id)await tempApi('discard',{ticket:id})
    return
   }
   if(action==='applyTempMove'){
    if(!tempReview?.ticket)return
    const {ticket,path}=tempReview
    forgetTemp()
    if(path!==null&&path!==$('tempPath').value.trim())throw Error('TEMP_STALE')
    await tempApi('apply',{ticket,confirm:true})
    await readTemp(e)
    if(e===epoch&&tempStatus)tempMessage('已保存。当前生效路径已刷新。')
    return
   }
   if(!['previewTempMove','defaultTempMove'].includes(action))return
   forgetTemp()
   const path=action==='defaultTempMove'?null:$('tempPath').value.trim()
   if(path==='')throw Error('TEMP_INPUT')
   const result=await tempApi('preview',{path})
   if(e!==epoch)return
   if(!result.changed)return tempMessage('当前设置与目标一致，无需更改。')
   if(path!==null&&path!==$('tempPath').value.trim())throw Error('TEMP_STALE')
   const after=result.after.TURING_TEMP_ROOT
   tempReview={ticket:result.ticket,path}
   const host=$('tempReview')
   host.hidden=false
   host.innerHTML='<h3>核对临时目录</h3><small>当前路径</small><code class="rootPath">'+location(result.before.TURING_TEMP_ROOT.effective)+'</code>'+
    '<small>确认后 · '+esc(tempSource[after.source])+'</small><code class="rootPath">'+location(after.effective)+'</code>'+
    (path===null?'<small>清除本机保存的自定义路径。原文件保留。</small>':'')+
    '<div class="line">'+btn('discardTempMove','取消')+btn('applyTempMove','确认保存','',true)+'</div>'
   host.querySelector('button').focus()
  }catch(err){if(e===epoch)tempMessage(why(err.message),true)}
 }
 async function render({available=true,managed=false}={}){
  leave()
  displayed=null
  const e=epoch
  let res,unavailable
  try{
   if(managed)throw Error('ACCESS')
   if(!available)throw Error('SYNC')
   res=await api('status')
  }catch(err){
   unavailable=err.message==='ACCESS'?'Sync 由工程权限管理。当前会话无法读取或更改目录。':err.message==='SYNC'?errors.SYNC:'无法读取本机目录。请检查 Sync 和本机绑定，然后重新读取。'
  }
  if(e!==epoch)return
  const title='<section class="panel"><h1>工具与开发目录</h1>'
  const form='<div class="fields rootCards">'+cards(res,unavailable)+'</div>'
  if(unavailable){
   $('overview').innerHTML=title+'<div class="line">'+btn('manageSync','插件管理')+btn('readMove','重新读取')+'</div></section>'+form
   return
  }
  displayed=res
  const {roots,job:j,notice,pending:phase}=res
  job=j
  const running=j.status==='running'||phase==='apply'
  pending=phase==='preview'
  const missing=roots.valid!==true
  $('overview').innerHTML=title+'<p>'+(missing?'请核对两个目录，填好路径后点「保存目录设置」。':'打开和复制使用当前生效的路径。新路径需先核对，确认执行后才会生效。')+'</p></section>'+
   '<fieldset id="moveInputs" '+(running||pending||j.canResume?'disabled':'')+'>'+form+
   '<small>请选择两个互不包含的本机目录，确保上级目录已存在。请避开同步盘、系统目录和盘符根目录。绑定目录不会授予扫描、安装或同步权限。</small>'+btn('previewMove','保存目录设置',Object.keys(names).every(key=>roots[key].source==='environment')?'disabled':'',true)+'</fieldset>'+
   '<section class="panel" id="moveReview" hidden></section>'+
   '<fieldset class="card rootCard" id="tempSection" '+(running||pending||j.canResume?'disabled':'')+'><h2>插件临时目录</h2><small>正在核对本机设置…</small></fieldset>'+
   '<section class="panel" id="moveStatus" role="status">'+summary(j,notice,phase)+'</section>'
  if(!running&&!pending&&!j.canResume)await readTemp(e)
  else $('tempSection').innerHTML='<h2>插件临时目录</h2><small>请先完成或取消目录迁移。</small>'
  if(running)watch(render,e)
  if(pending)scan(e)
 }
 function scan(e){
  if($('tempSection'))$('tempSection').disabled=true
  $('moveInputs').disabled=true
  $('moveReview').hidden=false
  $('moveReview').innerHTML='<h3>正在核对文件和项目引用</h3><progress></progress><small>检查时不会搬动文件。文件较多时需要更久。</small>'+btn('dropMove','取消检查')
  watch(pollPreview,e)
 }
 async function click(action){
  if(action.endsWith('TempMove'))return tempClick(action)
  try{
   const command=/^(open|copy)(Tools|Dev)Move$/.exec(action)
   if(command){
    const key=keyFor[command[2]],path=displayed?.roots[key].effective
    if(!path)return
    if(command[1]==='copy'){
     try{await navigator.clipboard.writeText(path);msg('已复制当前路径。')}
     catch{msg('无法复制。请选中当前路径，手动复制。',true)}
     return
    }
    const ticket=displayed.folders[key].ticket
    if(!ticket)return
    try{await api('open',{key,ticket});msg('已请求文件管理器打开'+names[key]+'。')}
    catch(err){msg(err.message==='MOVE_STALE'?'目录或迁移状态已变化。请重新读取，核对当前路径。':why(err.message),true)}
    return
   }
   if(action==='previewMove'){
    const args=Object.fromEntries(Object.keys(names).map(k=>[k,$('root'+k).value.trim()]))
    if(!args.DEV_ROOT||!args.TOOLS_ROOT)return msg('请分别填写开发目录和工具目录。',true)
    await api('preview',args)
    pending=true;scan(epoch);return
   }
   if(action==='dropMove'){leave();await api('discard')}
   if(action==='applyMove'){
    if(!review?.ticket)return
    const ticket=review.ticket
    review=null
    document.dispatchEvent(new Event('managementchange'))
    $('moveReview').hidden=true
    $('moveStatus').innerHTML='<h2>正在提交迁移任务</h2><progress></progress>'
    try{await api('apply',{ticket,confirm:true})}catch(err){await render();throw err}
   }
   if(action==='resumeMove'||action==='cancelMove'){
    if(!confirm((action==='resumeMove'?'继续处理未完成的迁移？':'请求停止迁移？请等待回退结果。')+'\n'+job.id+'\n'+(job.current||'')))return
    document.dispatchEvent(new Event('managementchange'))
    await api(action==='resumeMove'?'resume':'cancel',{id:job.id,confirm:true})
   }
   await render()
  }catch(e){msg(why(e.message),true)}
 }
 return {render,click,leave}
}
