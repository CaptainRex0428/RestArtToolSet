'use strict'
function rootsPanel({post,msg,btn,esc,chip}){
 const api=(action,params={})=>post('roots',{action,...params})
 const names={DEV_ROOT:'开发目录',TOOLS_ROOT:'工具目录'}
 const origin={environment:'环境变量',file:'本机绑定',unbound:'尚未绑定'}
 const phases={scan:'核对文件与引用',copy:'转移文件',verify:'校验文件',references:'更新引用',switch:'切换绑定',done:'已结束',rollback:'回退中',idle:'等待操作'}
 const status={idle:'暂无迁移',running:'进行中',completed:'已完成',failed:'未完成',recovery:'需要恢复',cancelled:'已取消'}
 const errors={MOVE_BUSY:'本机已有迁移任务。',MOVE_INVALID:'请填写两个不同的本机绝对路径。',MOVE_UNSAFE:'路径不可用。请避开受保护目录、同步目录和目录链接。',MOVE_OVERRIDE:'环境变量优先。请先核对本机的环境变量，再重开 Codex。',MOVE_OVERLAP:'两个目录不能相同，也不能互相包含。',MOVE_STALE:'预览已过期或现场有变化。请重新预览。',MOVE_BLOCKED:'存在阻塞项，请逐项核对。',MOVE_CANCELLED:'已请求取消。',MOVE_RECOVERY:'上次迁移需要处理，请核对状态和保留位置。',MOVE_NO_SPACE:'目标磁盘空间不足。',MOVE_CONFIRM:'请重新核对迁移预览。',MOVE_LOCKED:'文件正在使用或其他迁移未结束。'}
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
 function leave(){epoch++;clearTimeout(timer);review=null}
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
 async function render(){
  leave()
  const e=epoch
  const res=await api('status')
  if(e!==epoch)return
  const {roots,job:j,notice,pending:phase}=res
  job=j
  const running=j.status==='running'||phase==='apply'
  pending=phase==='preview'
  const missing=roots.valid!==true
  const form=Object.entries(names).map(([k,label])=>{
   const p=roots[k],locked=p.source==='environment'
   return '<article class="card"><div class="between"><h3>'+label+'</h3>'+chip(origin[p.source],p.effective?'good':'warn')+'</div><small>'+k+'　'+location(p.effective)+'</small>'+
    (p.overridden?'<small>被覆盖的本机绑定　'+location(p.stored)+'</small>':'')+
    '<label>目标绝对路径<input id="root'+k+'" value="'+esc(p.effective)+'" autocomplete="off" '+(locked?'readonly':'')+'></label>'+
    '<small>'+(locked?'由环境变量决定，面板不会修改环境变量。':k==='DEV_ROOT'?'放开发项目及 Git 工作副本。':'放共享工具、模型与运行环境。')+'</small></article>'
  }).join('')
  $('overview').innerHTML='<section class="panel"><h1>工具与开发目录</h1><p>'+(missing?'这台电脑需要两处目录。请分别指定绝对路径，再点预览。':'调整已有路径时，请先查看要移动的文件和工程引用。')+'</p><small>不要使用同步盘、系统目录或盘符根目录。目标的父目录需要已存在。两个目录不能相互包含。绑定不代表授权扫描、安装或同步。</small></section>'+
   '<section class="panel" id="moveStatus" role="status">'+summary(j,notice,phase)+'</section>'+
   '<fieldset id="moveInputs" '+(running||pending||j.canResume?'disabled':'')+'><div class="fields">'+form+'</div>'+btn('previewMove','预览目录变更','',true)+'</fieldset>'+
   '<section class="panel" id="moveReview" hidden></section>'
  if(running)watch(render,e)
  if(pending)scan(e)
 }
 function scan(e){
  $('moveInputs').disabled=true
  $('moveReview').hidden=false
  $('moveReview').innerHTML='<h3>正在核对文件和项目引用</h3><progress></progress><small>预览不会搬动文件。文件较多时需要更久。</small>'+btn('dropMove','取消预览')
  watch(pollPreview,e)
 }
 async function click(action){
  try{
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
