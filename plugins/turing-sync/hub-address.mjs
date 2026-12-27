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
export function credentialTarget(url,alias){
  const target=hubAddress(url,'webdav').url
  return 'RestArtToolSet/WebDAV/'+credentialAlias(alias)+'/'+createHash('sha256').update(target).digest('hex')
}
export function hubAddress(url,provider='github'){
  const dav=provider==='webdav'
  const check=valid=>requireValid(valid,dav?'DAV_TARGET':'GIT_TARGET')
  check(['github','gitlab','ssh','webdav'].includes(provider)&&typeof url==='string'&&url.length<=2048&&!/[\\?#\x00-\x1f\x7f]/.test(url))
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
    if(pieces.at(-1)!=='hub.json'||raw.endsWith('/'))pieces.push('hub.json')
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
