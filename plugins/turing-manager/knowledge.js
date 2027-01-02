'use strict'
// Suggestions use only the address text. Never inspect a share or contact a host here.
function suggestKnowledgeProvider(url){
 if(/^[/\\]{2}/.test(url))return 'smb'
 if(/^(?:[a-z]:[/\\]|\/)/i.test(url))return 'local'
 if(/^sftp:\/\//.test(url))return 'sftp'
 if(/^(?:https:\/\/|git@)github\.com[/:]/i.test(url))return 'github'
 if(/^(?:https:\/\/|(?:ssh:\/\/)?git@)gitlab\.com[/:]/i.test(url))return 'gitlab'
 if(/^(?:ssh:\/\/)?[A-Za-z_][\w.-]*@/.test(url))return 'ssh'
 return ''
}
function knowledgePanel({post,btn,chip,esc,msg,errors}){
 const at=id=>document.getElementById(id)
 const authLabel={keep:'沿用已指定的本机密钥',default:'本机认证',file:'指定本机密钥文件',dedicated:'本机专用密钥'}
 const labels={local:'本机或挂载目录',smb:'SMB 共享目录',sftp:'SFTP 目录',webdav:'WebDAV',api:'自建 HTTPS API',github:'GitHub',gitlab:'GitLab',ssh:'远程 Git SSH'}
 const examples={local:'D:\\Knowledge\\Hub',smb:'\\\\nas\\share\\Hub',sftp:'sftp://user@files.example.org/team/hub/',api:'https://kb.example.org/api/hub',github:'https://github.com/owner/notes.git',gitlab:'https://gitlab.com/group/team/notes.git',ssh:'ssh://git@git.example.org:2222/group/notes.git',webdav:'https://dav.example.org/项目资料/知识库/'}
 const aliasAuth=p=>p==='webdav'||p==='api'
 const folder=p=>['local','smb','sftp','webdav'].includes(p)
 const authName=v=>v.credentialRef?'凭据别名 '+v.credentialRef:v.provider==='api'?'匿名访问':
  ['local','smb'].includes(v.provider)?'系统访问权限':v.auth?authLabel[v.auth]:
  v.dedicated?authLabel.dedicated:v.hasKey?'已指定本机密钥':v.ssh?'请选择密钥':'HTTPS · 本机凭据管理器'
 const git=p=>['github','gitlab','ssh'].includes(p)
 const personal=v=>v.provider==='github'&&/^(?:https:\/\/github\.com\/|git@github\.com:)([a-z0-9][a-z0-9-]{0,38})\/\1\.github\.io(?:\.git)?$/i.test(v.url)
 const siteDefault=v=>personal(v)&&(!v.branch||v.branch==='HEAD'||v.branch===v.defaultBranch)
 const gitIndex=v=>!personal(v)?'hub/index.json':siteDefault(v)?'网站索引 /hub/index.json · 增补 public/hub/entries.json':'仅本地只读 · public/hub/entries.json 或 hub/index.json'
 function storageHint(v){
  if(!v.provider)return '先选连接方式，再查看初始化要求。'
  if(folder(v.provider))return '准备一个可访问的专用目录。已有知识库读取目录下的 hub.json。新库请先保存地址，再让 Turing Sync 初始化索引。'
  if(v.provider==='api')return '直接读取填写的接口地址。服务确认尚无索引时，先保存地址，再让 Turing Sync 初始化。'
  if(!personal(v))return '已有仓库读取所选分支的 hub/index.json。空仓库需在保存后另行确认初始化首个 main 分支。'
  if(!siteDefault(v))return '个人站点的非默认分支只读。刷新时从该分支读取 public/hub/entries.json 或 hub/index.json，不访问线上主站。'
  return '刷新时读取网站的 /hub/index.json。经批准的新增条目写入 public/hub/entries.json，由网站构建合并。'
 }
 function probeResult(provider,row){
  if(git(provider))return row.empty?'已连接空仓库，尚无分支或索引。请先保存地址，再核对初始化方式。':
   '仓库和分支可读。默认分支 '+row.defaultBranch+'，本次检查 '+row.branch+'。未检查索引。'
  if(row.hub)return provider==='api'?'接口已连接，知识库索引可读。':'目录已连接，hub.json 可读。'
  if(!row.empty)return errors.KNOWLEDGE_TEST
  const status=provider==='api'?'接口已连接，尚未创建索引。':provider==='webdav'?'WebDAV 目录可读，未找到 hub.json。':'已连接空目录，知识库尚未初始化。'
  return status+'保存地址后，可请 Turing Sync 初始化。'
 }
 const branchLabel=v=>v.branch==='HEAD'?'跟随默认分支'+(v.defaultBranch?'（上次核对为 '+v.defaultBranch+'）':''):'固定分支 · '+v.branch
 function setBranches(names=[],selected='',primary=''){
  const select=at('kBranch')
  select.replaceChildren(new Option('跟随默认分支'+(primary?' · '+primary:''),''))
  for(const name of new Set([...names,...selected?[selected]:[]]))select.add(new Option(name+(name===primary?'（默认）':''),name))
  select.value=selected
  select.disabled=!saved.branchSupport||select.options.length<2
  select.dataset.primary=primary
 }
 function branchHint(){
  const select=at('kBranch'),name=select.value
  at('kBranchHint').textContent=!saved.branchSupport?'请更新 Sync 到 0.10.0 或更高版本，再设置 Git 分支。':
   name?'固定使用 '+name+'。保存时会联网核对该分支。'+(name!==select.dataset.primary?personal(draft())?'个人站点的非默认分支仅供本地只读，不可写入。':'非默认分支不打开线上站点。':''):
   '自动跟随仓库默认分支。点「获取分支」后可改选已有分支。'
 }
 let saved,info,timer,seq=0
 async function render(){
  clearTimeout(timer)
  const request=++seq,status=await post('knowledge',{action:'status'})
  if(request!==seq)return
  saved=status
  if(saved.blocked){
   const help={UPGRADE:'请先将 Sync 更新到 0.9.0 或更高版本，再新开任务。',SYNC:'请先安装并启用 Sync 0.9.0 或更高版本。',MANAGED:'当前用户默认关闭了 Sync。请到「授权矩阵」核对插件开关。'}
   at('overview').innerHTML='<section class="panel"><h1>知识库</h1><p>'+help[saved.blocked]+'</p>'+btn('manageSync','查看插件管理')+'</section>'
   mountWorkflowRun(at('overview'),post,false)
   return
  }
  const {configured,url,hasKey,provider,dedicated}=saved
  if(saved.needsCorrection)msg('原地址指向插件市场，已停用。请填写自己的知识库地址。',true)
  at('overview').innerHTML='<section class="panel knowledge"><div class="between"><div class="line"><h1>知识库</h1>'+chip(configured?'已配置':'未配置',configured?'good':'')+'</div>'+btn('refresh','重新读取')+'</div>'+
   '<p>同一份 Sync 配置下的工程共用这个地址。保存地址不会上传内容，也不会更改插件市场或私有备份。</p>'+
   (saved.needsKey?'<p class="warn">已停止使用个人默认密钥。请选择或生成专用密钥，也可以手动指定本机密钥。保存后旧队列保留，需重新核对授权。请从项目原始记录重新核对待同步项，只将仍获准发布的条目加入新队列。</p>':'')+
   (!saved.extended?'<p class="warn">请更新 Sync 到 0.9.0 或更高版本，再使用文件夹或自建 API。</p>'+btn('manageSync','查看插件管理'):'')+
   '<div class="kGrid"><div><h2>1　填写存储地址</h2><div class="fields kLocation">'+
   '<label><span id="kUrlLabel"></span><input id="kUrl" aria-describedby="kExample" autocomplete="off" spellcheck="false" maxlength="2048" value="'+esc(url)+'"></label>'+
   '<label>连接方式<select id="kProvider"><option value="" id="kAuto">自动识别</option>'+
   Object.entries(labels).map(([id,name])=>'<option value="'+id+'" '+(configured&&provider===id?'selected':'')+'>'+name+'</option>').join('')+'</select></label></div>'+
   '<small id="kExample"></small><div class="line">'+btn('convert','一键转为 SSH','id="kConvert" hidden')+'</div>'+
   '<div id="kBranchRow" hidden><div class="fields kBranchFields"><label>仓库分支<select id="kBranch" aria-describedby="kBranchHint"></select></label>'+
   btn('probe','获取分支','id="kFetchBranches" disabled')+'</div><small id="kBranchHint"></small></div>'+
   '<h2>2　配置本机认证</h2><div id="kAuthRow" class="fields" hidden><label>SSH 认证方式<select id="kAuth">'+
   '<option value="dedicated">'+authLabel.dedicated+'</option>'+(hasKey&&!dedicated?'<option value="keep" selected>'+authLabel.keep+'</option>':'')+
   '<option value="file">'+authLabel.file+'</option></select></label><label id="kKeyRow" hidden>密钥文件的绝对路径<input id="kKey" autocomplete="off" spellcheck="false" maxlength="2048"></label></div>'+
   '<div class="fields" id="kDav" hidden><label>凭据别名<input id="kAlias" autocomplete="off" spellcheck="false" maxlength="32" placeholder="TEAM" value="'+esc(saved.credentialRef||'')+'"></label></div>'+
   '<div id="kAuthHelp"></div><div id="kLocal" aria-live="polite"></div>'+
   '<h2>3　测试连接并保存</h2><div class="line kButtons">'+btn('probe','测试连接','id="kProbe" disabled')+btn('knowledge','保存','id="kPreview" disabled',true)+'</div>'+
   '<small id="kTestHint"></small><p id="kResult" role="status"></p></div>'+
   '<aside class="kStatus"><h2>已保存的目标</h2><code>'+esc(url||'尚未保存地址')+'</code>'+
   '<small>'+(!configured?'请先配置地址。':esc(labels[provider])+' · '+esc(authName(saved)))+'</small>'+
   (configured?'<small>'+esc(folder(provider)?'索引文件 hub.json':provider==='api'?'远端 JSON 索引':branchLabel(saved)+' · '+gitIndex(saved))+'</small>':'')+
   '<div class="kOpen">'+btn('browse','打开本地知识库','id="kBrowse" title="在新标签页浏览本机镜像"'+(configured?'':' disabled'))+
   btn('online','打开线上知识库','id="kOnline"'+(canOpenOnline(saved)?'':' disabled'))+'</div>'+
   (configured?'<small>'+esc(canOpenOnline(saved)?'线上地址 '+saved.onlineUrl+' · 镜像读取 /hub/index.json':'此目标仅支持本地浏览。线上入口仅适用于 GitHub 个人站点仓库的默认分支。')+'</small>':'')+
   (canOpenOnline(saved)?'<label class="line"><input type="checkbox" id="kSite" checked>同时下载离线网页</label><small>优先打开与线上同版的本机副本。缺少匹配的网页时，仍可用简版阅读。</small>':'')+
   '<div class="line">'+btn('mirror','刷新本机镜像','id="kMirror" disabled')+'</div><small>只读取已保存的目标。切换目标不会迁移原队列。</small>'+
   '<h3>当前填写的目标</h3><p id="kInit"></p><small>初始化会写入目标，需要单独确认。知识默认留在项目，是否入库由你决定。</small></aside></div></section>'
  mountWorkflowRun(at('overview'),post,configured)
  setBranches([],configured&&saved.branchSupport&&git(provider)&&saved.branch!=='HEAD'?saved.branch:'',saved.defaultBranch)
  at('kBranch').onchange=()=>update(false)
  let original=configured
  at('kProvider').onchange=()=>{
   original=false;at('kAuth').value='dedicated';at('kAlias').value='';at('kKey').value=''
   update()
  }
  at('kUrl').oninput=()=>{
   if(original){at('kProvider').value='';original=false}
   at('kAlias').value='';at('kKey').value='';at('kAuth').value='dedicated'
   update()
  }
  for(const name of ['kAuth','kKey','kAlias'])at(name).oninput=update
  update(false)
 }
 function draft(generate=false){
  const url=at('kUrl').value.trim(),provider=at('kProvider').value||suggestKnowledgeProvider(url)
  const ssh=provider==='sftp'||!aliasAuth(provider)&&/^(ssh:\/\/)?[A-Za-z_][\w.-]*@/.test(url)
  const auth=generate?'generate':ssh?at('kAuth').value:'default'
  return {url,provider,revision:saved.revision,auth,...(git(provider)&&saved.branchSupport&&!generate?{branch:at('kBranch').value}:{}),...(auth==='file'?{keyPath:at('kKey').value.trim()}:{}),
   ...(aliasAuth(provider)?{credentialRef:at('kAlias').value.trim()}:{})}
 }
 function steps(a){
  const host=a.port===22?a.host:'['+a.host+']:'+a.port
  return (a.settings?'<p><a href="'+esc(a.settings)+'" target="_blank" rel="noopener noreferrer">打开 '+esc(labels[a.provider])+' 公钥设置 ↗</a></p><small>'+esc(a.settings)+'</small>'+
    (a.provider==='gitlab'?'<small>自托管站点的网页端口可能和 SSH 不同。若链接打不开，请在自己站点的个人设置中打开「SSH 密钥」。</small>':''):a.provider==='sftp'?'<p>将公钥交给 SFTP 管理员，请对方为该账号开通目录访问权限。</p>':'<p>请将公钥交给 Git 服务器管理员，为对应账号添加仓库访问权限。</p>')+
   (a.knownHosts?'<details open><summary>核对服务器指纹</summary><p>请管理员通过可信渠道提供服务器公钥和 SHA256 指纹。核对一致后，把以 <b>'+esc(host)+'</b> 开头的主机公钥记录加入下方文件，保留已有记录。</p><code>'+esc(a.knownHosts)+'</code><small>这里只放服务器主机公钥，不能用上面的个人公钥替代。不认识或指纹不符时请停止连接。</small></details>':
    '<small>官方 22 端口使用已核对的主机密钥。指纹不符时会停止连接。</small>')
 }
 function davGuide(a){
  if(!a.target)return '<small>'+(a.provider==='api'?'匿名访问可留空。':'')+'填写本机凭据别名。首位用大写字母，后面可用大写字母、数字或下划线，最多 32 位。</small>'
  return '<p>Windows 里打开「凭据管理器 → Windows 凭据 → 添加普通凭据」。把下方名称粘贴到「Internet 地址或网络地址」，在系统窗口中填写用户名和应用密码。</p>'+
   '<code id="kTarget">'+esc(a.target)+'</code>'+btn('copyTarget','复制凭据名称')+
   '<details><summary>其他系统或使用环境变量</summary><p>通过启动 Codex 的受控环境设置以下变量，重启后再测试。若宿主过滤变量，Windows 请使用普通凭据。</p>'+
   ['URL','USER','PASSWORD'].map(k=>'<code>'+(a.provider==='api'?'RTA_API_':'RTA_HUB_')+esc(draft().credentialRef)+'_'+k+'</code>').join('')+
   '<small>URL 必须与下方完整地址一致。用户名和密码只在本机设置，不要发到聊天里。</small></details><code>'+esc(a.url)+'</code>'
 }
 function update(reset=true){
  if(reset)setBranches()
  clearTimeout(timer)
  const n=++seq
  info=null
  const args=draft(),{provider,url,auth}=args
  at('kBranchRow').hidden=!git(provider)
  at('kFetchBranches').disabled=true
  branchHint()
  at('kAuto').textContent=!at('kProvider').value&&provider?'识别为 '+labels[provider]:'自动识别'
  at('kUrlLabel').textContent=({webdav:'已有目录或 hub.json 地址',api:'接口地址',sftp:'SFTP 目录地址',smb:'共享目录路径',local:'目录绝对路径'})[provider]||(provider?'仓库地址':'知识库地址')
  at('kUrl').placeholder=examples[provider]||'粘贴网址或文件夹路径'
  at('kExample').textContent=({
   local:'填写已有目录的绝对路径。可用本机目录、挂载盘或网盘同步目录。',
   smb:'在 Windows 中填写共享下的子目录。其他系统请先挂载，再选「本机或挂载目录」。',
   sftp:'填写账号、主机和已有目录的绝对路径。可在主机后指定端口。',
   api:'请填写兼容的 JSON 接口地址。服务需返回 X-RestArt-Hub: 1 并支持强 ETag。',
   webdav:'填写 HTTPS 目录地址，可包含中文和空格。Sync 会读取目录中的 hub.json。',
   github:'可粘贴 GitHub 的 HTTPS 或 SSH 克隆地址。',
   gitlab:'支持 GitLab.com、自托管站点和多级群组。',
   ssh:'填写 Git 仓库路径。若要连接服务器文件夹，请选「SFTP 目录」。'
  }[provider]||(!url?'只在本机识别地址格式，也可以手选连接方式。':/^https:/i.test(url)?'仅凭网址无法判断存储方式。请确认服务器支持哪种服务，再选 WebDAV、自建 HTTPS API 或 GitLab。普通网页不能直接同步。':'请检查路径或手选连接方式。'))+' 请勿填写密码、令牌或私钥。'
  const needsUpdate=git(provider)&&!saved.quickProbe
  at('kInit').textContent=storageHint({...args,defaultBranch:at('kBranch').dataset.primary})
  at('kTestHint').textContent=needsUpdate?errors.KNOWLEDGE_PROBE_UPDATE:
   (git(provider)?'只读取仓库分支，不下载仓库。保存后可刷新本机镜像，检查索引。':'只读检查目标和索引。')+'测试不保存设置，也不检查写入权限。'
  at('kDav').hidden=!aliasAuth(provider)
  at('kAuthRow').hidden=auth==='default'
  at('kKeyRow').hidden=auth!=='file'
  at('kConvert').hidden=true
  at('kPreview').disabled=at('kProbe').disabled=at('kMirror').disabled=true
  at('kLocal').replaceChildren()
  at('kResult').textContent=''
  at('kAuthHelp').textContent=!url?'请先填写地址。':!provider?'请先选择连接方式。':
   provider==='smb'?'测试时将使用 Windows 当前的网络身份。请先核对共享主机和路径。':
   provider==='local'?'使用本机账号已有的目录权限。':provider==='api'?'如需登录，请填写凭据别名。留空时匿名访问。':provider==='webdav'?'只填写别名，不在网页输入账号或密码。':
   auth==='default'?'HTTPS 使用本机凭据管理器。若需要专用密钥，请转为 SSH。':'SSH 不会自动使用个人默认密钥。'
  if(!url||!provider||git(provider)&&!saved.branchSupport)return
  if(!saved.extended&&['local','smb','sftp','api'].includes(provider)){at('kLocal').textContent=errors.KNOWLEDGE_UPDATE;return}
  timer=setTimeout(async()=>{
   try{
    const row=await post('knowledge',{action:'inspect',url,provider,auth,credentialRef:args.credentialRef})
    if(n!==seq||!at('kLocal'))return
    info=row
    const dav=aliasAuth(provider)
    at('kConvert').hidden=!['github','gitlab'].includes(provider)||row.ssh
    let valid=provider!=='webdav'||!!row.target
    if(dav)at('kLocal').innerHTML=davGuide(row)
    if(row.ssh){
     let html=''
     if(auth==='dedicated'){
      valid=!!row.pair
      html=valid?'<p>已核实并复用 '+esc(row.host)+':'+row.port+' 的专用密钥。</p><code id="kPublic">'+esc(row.pair.publicKey)+'</code><small>'+esc(row.pair.fingerprint)+'</small>'+
       btn('copyPublic','复制公钥')+'<small>首次使用时，将这行公钥添加到对应账号，再测试连接。</small>':
       '<p>这台电脑还没有该主机的专用密钥。</p>'+btn('knowledge','生成专用密钥','id="kGenerate"',true)
     }else if(auth==='keep'){
      valid=provider===saved.provider&&row.host===saved.host&&row.port===saved.port
      if(!valid)html='<p>目标主机或端口已变更，请选择专用密钥或另一个密钥文件。</p>'
     }else valid=!!args.keyPath
     at('kLocal').innerHTML=html+steps(row)
    }
    const primary=at('kBranch').dataset.primary
    const unchanged=(!git(provider)||!primary||primary===saved.defaultBranch)&&row.url===saved.url&&provider===saved.provider&&(!git(provider)||(args.branch||'HEAD')===saved.branch)&&(saved.credentialRef||'')===(args.credentialRef||'')&&
     auth===(saved.dedicated?'dedicated':saved.hasKey?'keep':'default')
    at('kProbe').disabled=needsUpdate||!valid||(!saved.modern&&(!unchanged||row.ssh))
    at('kFetchBranches').disabled=at('kProbe').disabled
    at('kPreview').disabled=!valid||unchanged||!saved.modern
    const published=canOpenOnline(saved)&&saved.branch==='HEAD'&&!args.branch&&row.url===saved.url&&provider===saved.provider
    at('kMirror').disabled=!published&&(!valid||!unchanged||!saved.configured||(!saved.modern&&row.ssh))
   }catch(e){if(n===seq&&at('kLocal'))at('kLocal').textContent=errors[e.message]||'请核对地址和认证方式。'}
  },250)
 }
 async function convert(){
  const args=draft(),n=seq
  const row=await post('knowledge',{action:'inspect',url:args.url,provider:args.provider,convert:true})
  if(n!==seq)return
  at('kProvider').value=args.provider;at('kUrl').value=row.url;at('kAuth').value='dedicated';update()
 }
 async function copy(id){
  const el=at(id)
  if(!el)return
  try{await navigator.clipboard.writeText(el.textContent);msg(id==='kPublic'?'已复制公钥。':'已复制凭据名称。')}
  catch{window.getSelection().selectAllChildren(el);msg('浏览器未允许自动复制。内容已选中，请手动复制。')}
 }
 async function probe(fetchBranches=false){
  if(at('kProbe').disabled||!info)return
  const n=seq,args=draft()
  const selected=args.branch
  if(fetchBranches&&git(args.provider))args.branch=''
  at('kProbe').disabled=at('kFetchBranches').disabled=true
  at('kResult').textContent=git(args.provider)?'正在读取仓库分支…':'正在检查目标和索引…'
  try{
   const row=await post('knowledge',{action:'probe',revision:saved.revision,confirm:true,...saved.modern?{args}:{}})
   if(n!==seq||!at('kResult'))return
   if(git(args.provider)){
    const lost=selected&&!row.branchNames.includes(selected)
    setBranches(row.branchNames,lost?'':selected,row.empty?'':row.defaultBranch)
    update(false)
    branchHint()
    at('kResult').textContent=lost?'原分支已不可用，请重新选择并核对。':probeResult(args.provider,row)
    return
   }
   at('kResult').textContent=probeResult(args.provider,row)
  }catch(e){if(n===seq&&at('kResult'))at('kResult').textContent=errors[e.message]||errors.KNOWLEDGE_TEST}
  finally{if(n===seq&&at('kProbe'))at('kProbe').disabled=at('kFetchBranches').disabled=false}
 }
 // A saved GitHub Pages repository is the only target with a known public route.
 function canOpenOnline(profile){
  if(!profile.configured||profile.provider!=='github'||!profile.onlineUrl||profile.branch!=='HEAD'&&profile.branch!==profile.defaultBranch)return false
  const repo=/^(?:https:\/\/github\.com\/|git@github\.com:)([a-z0-9][a-z0-9-]{0,38})\/\1\.github\.io(?:\.git)?$/i.exec(profile.url)
  return !!repo&&profile.onlineUrl==='https://'+repo[1].toLowerCase()+'.github.io/hub/'
 }
 async function online(){
  const target=saved,button=at('kOnline')
  if(!button||button.disabled||!canOpenOnline(target))return
  const row=await post('knowledge',{action:'online',revision:target.revision})
  if(target!==saved||!button.isConnected)return
  if(row.onlineUrl!==target.onlineUrl)throw Error('STALE')
  window.open(row.onlineUrl,'_blank','noopener,noreferrer')
 }
 function browse(){
  const button=at('kBrowse')
  if(!button||button.disabled||!saved.configured)return
  if(!/^[0-9a-f]{32}$/.test(saved.localTicket))throw Error('STALE')
  window.open('hub.html#'+saved.localTicket,'_blank','noopener,noreferrer')
 }
 async function mirror(){
  const source=canOpenOnline(saved)?saved.onlineUrl+'index.json':saved.url
  const includeSite=canOpenOnline(saved)&&at('kSite')?.checked===true
  const extra=includeSite?'还会检查网站发布的离线清单（最多 256 KiB）。如有新版，会下载网页包（最多 64 MiB）。':'只更新索引。'
  if(at('kMirror').disabled||!window.confirm('从 '+source+' 刷新本机索引？'+extra+'不会上传内容。'))return
  const n=seq
  at('kMirror').disabled=true
  at('kResult').textContent='正在刷新本机镜像…'
  try{
   at('runReview')?.closest('.runPanel')?.remove()
   mountWorkflowRun(at('overview'),post,saved.configured)
   const row=await post('knowledge',{action:'mirror',revision:saved.revision,confirm:true,...includeSite?{includeSite:true}:{}})
   if(n===seq&&at('kResult')){
    const outcome={updated:'已保存同版网页。',current:'本机网页已是最新版本。',NETWORK:'未能下载离线网页，请检查站点是否提供离线包。',SCRIPT:'网页脚本已变化，请先更新 Manager。',MISMATCH:'网站与索引的版本不一致，请等站点发布完成后再刷新。',INVALID:'离线包校验或保存失败。'}
    at('kResult').textContent='镜像已刷新，共 '+row.received+' 条记录。'+(row.resolvedBranch?'读取分支 '+row.resolvedBranch+'。':'')+
     (outcome[row.offline]||'')+(includeSite&&!['updated','current'].includes(row.offline)?'保留上次下载的网页。若与当前索引不匹配，将打开简版。':'')
   }
  }catch(e){if(n===seq&&at('kResult'))at('kResult').textContent=errors[e.message]||errors.KNOWLEDGE_REFRESH}
  finally{if(n===seq&&at('kMirror'))at('kMirror').disabled=false}
 }
 function describe(v){
  if(v.auth==='generate')return '<p>为 '+esc(v.host)+':'+v.port+' 在本机生成无口令专用 SSH 密钥（Ed25519）。请保护设备与账号，不要共享私钥。</p><p>只在本机用户的 .ssh/restart-toolset 目录新建密钥，不覆盖已有文件，不连接远端，也不保存连接配置。</p>'
  return '<p>当前目标</p><code>'+esc(v.before||'未配置')+(v.beforeBranch?' · '+esc(v.beforeBranch==='HEAD'?'跟随默认分支':v.beforeBranch):'')+'</code><p>保存为 '+esc(labels[v.provider])+'</p><code>'+esc(v.url)+'</code>'+
   '<p>'+esc(authName(v))+' · '+esc(git(v.provider)?branchLabel(v)+' · '+gitIndex(v):folder(v.provider)?'hub.json':v.branch)+'</p>'+
   (v.fingerprint?'<code>'+esc(v.fingerprint)+'</code>':'')+
   '<p>'+(v.recheck?'保存时会联网核对分支。':'保存时不会连接远端。')+'共用此配置的工程都会切换。不会初始化知识库或授予发布权限。</p>'+
   (v.before?'<p class="warn">原队列不会迁移。切回后，待发布内容需要重新审核。</p>':'')
 }
 return {render,draft,probe,describe,mirror,browse,online,convert,prepared:update,copyPublic:()=>copy('kPublic'),copyTarget:()=>copy('kTarget')}
}

// The dashboard never receives host credentials, raw instance records or the execution ticket.
function mountWorkflowRun(parent,post,configured){
 const area=document.createElement('div')
 area.className='panel knowledge runPanel'
 area.innerHTML='<div class="between"><h2>RestArt Workflow</h2><a class="accent" href="workflow.html#studio" target="_blank" rel="noopener noreferrer">打开工作流工作室 ↗</a></div>'+
  '<div class="line"><a href="workflow.html#templates" target="_blank" rel="noopener noreferrer">工作流模板 ↗</a><small>无需知识库索引。查看连线、复制 JSON，或编辑一份副本。</small></div>'+
  '<p>可以直接画流程、保存版本和导入文件。想试本机调度，点「新建」，选「RSS 去重示例」，再点「核对项目能力」。</p>'+
  '<small>点「保存」后，流程和版本会留在本机。重启后点「我的流程」继续编辑。</small>'
 const optional=document.createElement('details')
 area.append(optional)
 optional.innerHTML='<summary>可选扩展 · n8n 工作流</summary><div class="between"><h2>n8n 工作流</h2><button type="button" id="runList">读取本机清单</button></div>'+
  '<small>交接码用于核对 Hub 原版。运行的是你另选的 n8n 实例流程，画布和草稿不会上传。</small>'+
  '<details><summary>首次使用或找不到流程？</summary><ol>'+
  '<li>先保存知识库地址，刷新本机镜像。到「授权矩阵」核对项目的 MCP、Sync、功能包权限，启用 Turing MCP 0.10.1 及同系列后续补丁或 0.11.x、Sync 和 Development 的「流程自动化」。</li>'+
  '<li>在 n8n 开启实例级 MCP，开放指定流程。通过安全渠道向启动 Manager 的进程注入 TURING_N8N_TOKEN，再重开 Manager。不要把令牌填进网页或配置文件。</li>'+
  '<li>在本机维护 ~/.turing/toolset/n8n.json。下方仅供参考，请替换项目、真实根目录、实例和流程 ID，保留已有项目。</li></ol>'+
  '<code>[{"projectId":"demo","root":"/path/to/project","endpoint":"http://127.0.0.1:5678/mcp-server/http","workflows":[{"id":"exampleFlow"}]}]</code>'+
  '<p>只填 ID 可查版本。点击「查看草稿版本」后，核对实例里的实际步骤，再把对应项改成 {"id":"exampleFlow","manual":"核准的版本 ID"}，重新读取清单。仅支持手动运行，无额外输入。</p></details>'+
  '<fieldset hidden><div class="fields"><label>Hub 原版<select id="runRef"></select></label><label>执行项目<select id="runProject"></select></label></div>'+
  '<div class="fields"><label>或粘贴原版交接码<input id="runCode" maxlength="6200" autocomplete="off" spellcheck="false" placeholder="restart-workflow:v2:… 或 hub-n8n:v1:…"></label></div>'+
  '<button type="button" id="runTargets">核对原版和项目权限</button>'+
  '<div id="runAllowed" hidden><p id="runMatch"></p><div class="fields"><label>n8n 实例流程<select id="runWorkflow"></select></label></div>'+
  '<div class="line"><button type="button" id="runDetails">查看草稿版本</button><button type="button" id="runPreview">连接并核对版本</button></div></div>'+
  '<div id="runReview" hidden><h3>请核对本次运行</h3><code id="runScope"></code>'+
  '<p class="warn">手动运行也可能写入数据、发消息或产生费用。请在实例中核对流程，运行期间不要修改版本。</p>'+
  '<div class="line"><button type="button" id="runCancel">取消</button><button type="button" id="runExecute" class="accent">确认运行一次</button></div></div></fieldset>'+
  '<div role="status" id="runMessage"></div><button type="button" id="runStatus" hidden>查询执行状态</button>'
 parent.prepend(area)
 const at=id=>area.querySelector('#run'+id)
 const form=area.querySelector('fieldset')
 const say=text=>{at('Message').textContent=text}
 const issues={
  N8N_INSTALL:'请更新并启用 Turing MCP 0.10.1 及同系列后续补丁或 0.11.x，核对插件来源后重新打开 Manager。',
  N8N_ACCESS:'项目未通过授权核对。请检查目录关联、自动化技能和项目权限。',
  N8N_PROFILE:'未找到唯一有效的项目清单。请按首次使用说明核对 n8n.json。',
  N8N_TOKEN_REQUIRED:'启动 Manager 的进程缺少有效令牌。请按首次使用说明重新配置。',
  N8N_MIRROR:'请保存知识库地址，刷新本机镜像后重试。',
  N8N_MATCH:'没有找到唯一匹配的原版。请刷新镜像并重新复制交接码。',
  N8N_NOT_ALLOWED:'当前实例未开放该流程或禁止执行，请在 n8n 核对权限。',
  N8N_STALE:'确认已失效。请重新读取清单，核对项目、原版和版本。',
  N8N_VERSION_CHANGED:'草稿版本未获准或已变化。请查看当前版本，核准后再连接。',
  N8N_TRIGGER_REQUIRED:'该流程需要指定触发器。请改选只有一个手动触发器的流程。',
  N8N_TOOL_UNSUPPORTED:'实例不支持所需操作。请检查 n8n 的 MCP 版本和工具权限。',
  N8N_CONNECTION:'连接或版本检查失败。请检查实例地址、令牌和开放的工作流。',
  N8N_STATUS:'查不到执行状态。未保存的历史可能无法查询，请到 n8n 核对，不要重复运行。',
  N8N_EXECUTION_UNCERTAIN:'无法确认是否已启动。请到 n8n 查看执行记录，不要重复运行。',
  SESSION:'会话已过期。请重新打开 Manager。'
 }
 let busy=false,matched,preview,job,timer
 function reset(){
  clearTimeout(timer)
  at('Review').hidden=true
  preview=null
 }
 function clear(){
  reset()
  matched=null
  at('Allowed').hidden=true
 }
 function on(action,label,fn){
  at(action).onclick=async()=>{
   if(busy)return
   busy=true
   form.disabled=at('List').disabled=at('Status').disabled=true
   say(label)
   try{await fn()}catch(e){
    reset()
    const uncertain=action==='Execute'
    say(uncertain&&e.message==='SESSION'?issues.N8N_EXECUTION_UNCERTAIN:issues[e.message]||(uncertain?issues.N8N_EXECUTION_UNCERTAIN:'操作未完成。请核对本机配置并重新读取清单。'))
   }finally{busy=false;form.disabled=at('List').disabled=at('Status').disabled=false}
  }
 }
 function changed(){
  const pending=preview
  reset()
  if(pending)post('n8n',{action:'cancel'}).catch(()=>{})
  clear()
  say('选择已变化，请重新核对。')
 }
 at('Code').oninput=()=>{at('Ref').value='';changed()}
 at('Ref').onchange=()=>{at('Code').value='';changed()}
 at('Project').onchange=changed
 at('Workflow').onchange=()=>{
  if(preview){changed();return}
  const choice=matched?.workflows.find(w=>w.id===at('Workflow').value)
  at('Preview').disabled=!choice?.manual
  at('Details').disabled=!choice
  say(choice?.manual?'允许手动运行的版本 · '+choice.manual:choice?'该流程只允许查看。请先核对草稿版本。':'请选定实例流程。')
 }
 if(!configured){at('List').disabled=true;say(issues.N8N_MIRROR)}
 on('List','正在读取本机镜像和项目权限…',async()=>{
  clear()
  form.hidden=true
  const {references,projects}=await post('n8n',{action:'list'})
  at('Ref').replaceChildren(new Option('选择原版或粘贴交接码',''),...references.map(r=>new Option(r.title+' · '+r.version,r.code)))
  at('Project').replaceChildren(new Option('选择已授权项目',''),...projects.map(p=>new Option(p.projectId+' · 目录 '+p.number,p.key)))
  form.hidden=!references.length||!projects.length
  say(!references.length?'镜像里没有工作流，请核对知识库和目录。':!projects.length?issues.N8N_ACCESS:'已读取本机清单，尚未连接 n8n。')
 })
 on('Targets','正在本机核对项目和允许的流程…',async()=>{
  clear()
  const code=at('Code').value.trim()||at('Ref').value,project=at('Project').value
  if(!code||!project)return say('请选择 Hub 原版或粘贴交接码，再选择执行项目。')
  matched=await post('n8n',{action:'targets',code,project})
  at('Match').textContent='Hub 原版 · '+matched.title+' · '+matched.version+'　执行实例 · '+matched.origin
  at('Workflow').replaceChildren(new Option('选择实际要运行的流程',''),...matched.workflows.map(w=>new Option(w.id+(w.manual?' · '+w.manual:' · 只读'),w.id)))
  at('Allowed').hidden=false
  at('Workflow').onchange()
 })
 const request=action=>post('n8n',{action,handle:matched.handle,workflowId:at('Workflow').value})
 on('Details','正在连接选定的实例…',async()=>{
  reset()
  const result=await request('details')
  say('当前草稿版本 · '+(result.versionId||'未知')+(result.authorized?'，与本机允许的版本一致。':'，尚未获准。请核对后更新本机清单。'))
 })
 on('Preview','正在联网检查权限和版本，不会启动流程…',async()=>{
  reset()
  const v=preview=await request('preview')
  at('Scope').textContent=['Hub 原版　'+v.title+' · '+v.version,'执行项目　'+v.projectId+' · 目录 '+v.number,
   '执行实例　'+v.origin,'实例流程 ID　'+v.workflowId,'草稿版本　'+v.versionId,'执行方式　手动 · 无额外输入',
   '确认截止　'+new Date(v.expiresAt).toLocaleTimeString()].join('\n')
  at('Review').hidden=false
  timer=setTimeout(()=>{if(preview===v){reset();say(issues.N8N_STALE)}},Math.max(0,v.expiresAt-Date.now()))
  say('已核对实例版本，尚未运行。')
 })
 on('Cancel','正在取消…',async()=>{
  clear()
  await post('n8n',{action:'cancel'})
  say('已取消，未运行。需要时请重新核对。')
 })
 on('Execute','正在提交一次运行请求，请勿关闭页面或重复操作…',async()=>{
  const approval=preview.approval,handle=matched.handle,target=preview.workflowId+' · '+preview.versionId
  clear()
  at('Status').hidden=true
  const result=await post('n8n',{action:'execute',approval,handle,confirm:true})
  if(result.status!=='started')return say('实例拒绝启动，请检查 n8n 执行记录。')
  job={...result,target}
  at('Status').textContent='查询执行状态'
  at('Status').title=job.target+' · '+job.executionId
  at('Status').hidden=false
  say('实例流程 '+job.target+' 已启动，执行 ID 为 '+result.executionId+'。请查询状态确认结果。')
 })
 on('Status','正在查询执行记录…',async()=>{
  const result=await post('n8n',{action:'status',handle:job.handle})
  const labels={success:'成功',new:'排队中',running:'运行中',waiting:'等待中',canceled:'已取消',crashed:'意外中断',error:'失败'}
  say('实例流程 '+job.target+' · 执行 '+result.executionId+' · '+(labels[result.status]||'状态未知，请在 n8n 中核对。'))
 })
}
