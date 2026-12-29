import {createHash} from 'node:crypto'
import path from 'node:path'
import os from 'node:os'

export function knownHostsPath(address,base=process.env.TURING_SYNC_HOME||path.join(os.homedir(),'.turing/toolset/sync')){
  if(!address.ssh||address.port===22&&['github.com','gitlab.com'].includes(address.host))return ''
  return path.join(base,'known_hosts')
}

function requireValid(valid,code='GIT_TARGET'){
  if(!valid)throw Error(code)
}
export function credentialAlias(name){
  requireValid(typeof name==='string'&&/^[A-Z][A-Z0-9_]{0,31}$/.test(name),'DAV_TARGET')
  return name
}
export function credentialTarget(url,alias,provider='webdav'){
  const target=hubAddress(url,provider).url
  return (provider==='api'?'RestArtToolSet/API/':'RestArtToolSet/WebDAV/')+credentialAlias(alias)+'/'+createHash('sha256').update(target).digest('hex')
}
export function hubAddress(url,provider='github'){
  if(provider==='local'||provider==='smb')return folderAddress(url,provider)
  if(provider==='sftp')return sftpAddress(url)
  const api=provider==='api',dav=provider==='webdav'||api
  const check=valid=>requireValid(valid,api?'API_TARGET':dav?'DAV_TARGET':'GIT_TARGET')
  check(['github','gitlab','ssh','webdav','api'].includes(provider)&&typeof url==='string'&&url.length<=2048&&!/[\\?#\x00-\x1f\x7f]/.test(url))
  const match=/^(?:(https):\/\/|(?:(ssh):\/\/)?([A-Za-z_][A-Za-z0-9._-]{0,63})@)([a-zA-Z0-9.-]+)(?::([1-9][0-9]{0,4}))?([/:])(.*)$/u.exec(url)
  check(match)
  const [,https,prefix,user,server,portText,separator,raw]=match
  const host=server.toLowerCase(),ssh=!https,port=Number(portText||(ssh?22:443))
  check(port<=65535&&(https||prefix?separator==='/':separator===':'&&!portText))
  check(host.length<=253&&host.split('.').every(s=>/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(s)))
  let parsed
  try{parsed=new URL('https://'+host)}catch{check(false)}
  check(parsed.hostname===host&&!/(?:^|\.)localhost$|^127\.|^0\.|^169\.254\./i.test(host))
  const authority=host+(portText?':'+portText:'')
  if(dav){
    check(https&&!/(^|\.)(github\.com|github\.io|githubusercontent\.com)$/.test(host))
    const pieces=raw?raw.replace(/\/$/,'').split('/').map(piece=>{
      let s
      try{s=decodeURIComponent(piece)}catch{check(false)}
      check(s&&!/^(?:\.|\.\.)$|[\\/%\x00-\x1f\x7f?#]/.test(s))
      try{return encodeURIComponent(s)}catch{check(false)}
    }):[]
    if(api){if(raw.endsWith('/'))pieces.push('')}
    else if(pieces.at(-1)!=='hub.json'||raw.endsWith('/'))pieces.push('hub.json')
    const target='https://'+host+(port===443?'':':'+port)+'/'+pieces.join('/')
    check(target.length<=2048)
    return {url:target,provider,host,port,ssh}
  }
  check((provider!=='ssh'||ssh)&&(provider!=='gitlab'||!ssh||user==='git'))
  check((host!=='github.com'||provider==='github')&&(host!=='gitlab.com'||provider==='gitlab'))
  // GitHub legacy profiles stripped only the lowercase transport suffix.
  const parts=(provider==='ssh'?raw:raw.replace(provider==='github'?/\.git$/:/\.git$/i,'')).split('/')
  check(parts.length>=(provider==='ssh'?1:2)&&parts.length<=32&&parts.every(s=>
    /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,127}$/.test(s)&&!s.endsWith('.')&&(provider==='ssh'||!s.endsWith('.git'))))
  if(provider==='github'){
    check(server==='github.com'&&!portText&&!prefix&&(!ssh||user==='git')&&parts.length===2&&
      /^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/.test(parts[0])&&!parts[0].endsWith('-')&&parts[1].length<=100)
  }
  requireValid(!(host==='github.com'&&/^captainrex0428\/restarttoolset$/i.test(parts.join('/'))),'The plugin marketplace is not a knowledge repository')
  const base=https?'https://'+authority+'/':prefix?'ssh://'+user+'@'+authority+'/':user+'@'+host+':'
  return {url:base+parts.join('/')+(provider==='ssh'?'':'.git'),provider,host,port,ssh}
}

function folderAddress(url,provider){
  const smb=provider==='smb',windows=process.platform==='win32'
  const check=ok=>requireValid(ok,'FOLDER_TARGET')
  check(typeof url==='string'&&url.length<=2048&&!/[\0-\x1f\x7f"*<>?|]/.test(url))
  const raw=windows?url.replaceAll('/','\\'):url
  if(smb)check(windows&&/^\\\\[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?\\[^\\$@]+\\/i.test(raw))
  else check(windows?/^[a-z]:\\/i.test(raw):/^\/(?!\/)/.test(raw)&&!raw.includes('\\'))
  const parts=raw.slice(smb?2:windows?3:1).replace(/[\\/]$/,'').split(path.sep)
  check(parts.length>=(smb?3:1)&&parts.every(part=>part&&part===part.trim()&&
    !/[.:]$|:|^\.{1,2}$|^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)|^(?:\.ssh|\.codex|\.turing|\.git|\.agents|hub\.json)$/i.test(part)))
  const normalized=path.normalize(raw).replace(/[\\/]$/,'')
  const protectedRoots=[os.homedir(),process.env.CODEX_HOME,process.env.TURING_SYNC_HOME,process.env.TURING_KEEPER_HOME]
  check(protectedRoots.every((p,i)=>!p||path.relative(p,normalized)!==''&&
    (i===0||path.relative(p,normalized).split(path.sep)[0]==='..'||path.isAbsolute(path.relative(p,normalized)))))
  return {provider,url:normalized,ssh:false,host:smb?parts[0]:'',port:0}
}
function sftpAddress(url){
  const check=ok=>requireValid(ok,'SFTP_TARGET')
  check(typeof url==='string'&&url.length<=2048&&!/[\\?#\x00-\x1f\x7f]/.test(url))
  const match=/^sftp:\/\/([a-zA-Z_][a-zA-Z0-9._-]{0,63})@([a-zA-Z0-9.-]+)(?::([1-9][0-9]{0,4}))?\/(.+)$/.exec(url)
  check(match)
  const [,user,name,p,tail]=match,host=name.toLowerCase(),port=Number(p||22)
  check(port<=65535&&!['github.com','gitlab.com'].includes(host))
  try{hubAddress('ssh://'+user+'@'+host+':'+port+'/test','ssh')}catch{check(false)}
  const parts=tail.replace(/\/$/,'').split('/').map(part=>{
    let s
    try{s=decodeURIComponent(part)}catch{check(false)}
    check(/^[\p{L}\p{N}_][\p{L}\p{N}_. -]{0,200}$/u.test(s)&&!/[. ]$/.test(s)&&s.toLowerCase()!=='hub.json')
    return s
  })
  const normalized='sftp://'+user+'@'+host+(port===22?'':':'+port)+'/'+parts.map(encodeURIComponent).join('/')+'/'
  check(normalized.length<=2048)
  return {provider:'sftp',url:normalized,user,host,port,ssh:true,folder:'/'+parts.join('/')}
}
