'use strict'
function knowledgePanel({post,btn,chip,esc,msg}){
 const at=id=>document.getElementById(id)
 const authLabel={keep:'沿用已指定的密钥',default:'使用本机认证',file:'指定本机密钥文件'}
 let saved
 async function render(){
  saved=await post('knowledge',{action:'status'})
  if(saved.blocked){
   const help={UPGRADE:'请先将 Sync 更新到 0.5.4 或更高版本，再新开任务。',SYNC:'请先安装并启用 Sync 0.5.4 或更高版本。',MANAGED:'当前用户默认关闭了 Sync。请到「授权矩阵」核对插件开关。'}
   at('overview').innerHTML='<section class="panel"><h1>知识库</h1><p>'+help[saved.blocked]+'</p>'+btn('manageSync','查看插件管理')+'</section>'
   return
  }
  const {configured,url,hasKey,branch}=saved
  if(saved.needsCorrection)msg('原地址指向插件市场，已停用。请填写自己的知识库仓库地址。',true)
  at('overview').innerHTML='<section class="panel knowledge"><div class="between"><div class="line"><h1>知识库</h1>'+chip(configured?'已配置':'未配置',configured?'good':'')+'</div><span class="kBranch">'+esc(branch)+'</span></div>'+
   '<p>整理出的内容默认留在项目里。只有你明确要求入库时才会写入知识库，公开发布还需另行确认。</p><small>使用同一份 Sync 配置的工程共用一个 GitHub 仓库。改地址不影响插件市场或私有备份。</small>'+
   '<div class="kGrid"><div><div class="fields"><label>GitHub 仓库地址<input id="kUrl" autocomplete="off" spellcheck="false" maxlength="180" value="'+esc(url)+'" placeholder="https://github.com/owner/repo.git"></label></div>'+
   '<small>也支持 git@github.com:owner/repo.git。请勿填写密码、令牌或密钥内容。</small>'+
   '<div id="kAuthRow" class="fields"><label>SSH 认证方式<select id="kAuth">'+(hasKey?'<option value="keep">'+authLabel.keep+'</option>':'')+'<option value="default">'+authLabel.default+'</option><option value="file">'+authLabel.file+'</option></select></label>'+
   '<label id="kKeyRow" hidden>密钥文件的绝对路径<input id="kKey" autocomplete="off" spellcheck="false" maxlength="2048"></label></div>'+
   '<div class="line kButtons">'+btn('knowledge','预览更改','id="kPreview"',true)+btn('refresh','重新读取')+'</div>'+
   '<small>设置只保存在本机。切换仓库或密钥后，待发布的内容留在原配置下，切回后要重新审核。</small></div>'+
   '<aside class="kStatus"><h2>当前仓库</h2><code>'+esc(url||'尚未保存地址')+'</code>'+
   '<small>'+(!configured?'保存后才可以测试连接。':hasKey?'SSH · 已指定本机密钥文件':url.startsWith('git@')?'SSH · 本机认证':'HTTPS · 本机凭据管理器')+'</small>'+
   '<div class="line">'+btn('probe','测试连接','id="kProbe"')+btn('mirror','刷新本机镜像','id="kMirror"')+'</div>'+
   '<small>测试只读取分支和标签。刷新镜像只拉取索引，不上传内容。</small><p id="kResult" role="status"></p></aside></div></section>'
  for(const name of ['kUrl','kAuth','kKey'])at(name).oninput=update
  update()
 }
 function draft(){
  const url=at('kUrl').value.trim()
  const auth=url.startsWith('git@')?at('kAuth').value:'default'
  return {url,revision:saved.revision,auth,...(auth==='file'?{keyPath:at('kKey').value.trim()}:{})}
 }
 function update(){
  const args=draft()
  const dirty=args.url!==saved.url||args.auth!==(saved.hasKey?'keep':'default')
  at('kAuthRow').hidden=!args.url.startsWith('git@')
  at('kKeyRow').hidden=args.auth!=='file'
  at('kPreview').disabled=!args.url||!dirty||args.auth==='file'&&!args.keyPath
  at('kMirror').disabled=at('kProbe').disabled=!saved.configured||dirty
  at('kResult').textContent=dirty&&saved.configured?'地址或认证方式有改动，请先保存或重新读取。':''
 }
 async function probe(){
  if(at('kProbe').disabled)return
  const snapshot=JSON.stringify(draft())
  at('kResult').textContent='正在读取分支和标签…'
  try{
   const info=await post('knowledge',{action:'probe',revision:saved.revision,confirm:true})
   if(JSON.stringify(draft())===snapshot)at('kResult').textContent=info.empty?'连接成功。仓库还是空的。':info.hub?'连接成功。已找到知识库分支。':'连接成功。还没有知识库分支。'
  }catch(e){at('kResult').textContent='';throw e}
 }
 async function mirror(){
  if(at('kMirror').disabled||!window.confirm('从 '+saved.url+' 的 '+saved.branch+' 分支拉取索引，刷新本机镜像？不会上传内容。'))return
  const snapshot=JSON.stringify(draft())
  at('kResult').textContent='正在刷新本机镜像…'
  try{
   const info=await post('knowledge',{action:'mirror',revision:saved.revision,confirm:true})
   if(at('kResult')&&JSON.stringify(draft())===snapshot)at('kResult').textContent='镜像已刷新，共 '+info.received+' 条记录。'
  }catch(e){if(at('kResult'))at('kResult').textContent='';throw e}
 }
 function describe(v){
  return '<p>当前仓库</p><code>'+esc(v.before||'未配置')+'</code><p>保存为</p><code>'+esc(v.url)+'</code>'+
   '<p>'+esc(authLabel[v.auth])+' · '+esc(v.branch)+'</p>'+
   '<p>仅保存到本机。共用此配置的工程都会切换。不会连接 GitHub、初始化仓库或授予发布权限。</p>'+
   (v.before?'<p class="warn">原队列不会迁移。切回后，待发布内容需要重新审核。</p>':'')
 }
 return {render,draft,probe,describe,mirror}
}
