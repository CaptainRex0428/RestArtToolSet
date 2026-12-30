import path from 'node:path'
import os from 'node:os'
import {check,hash} from './scan.mjs'
import {directory,stat,read} from './exchange.mjs'
import {hubAddress,credentialAlias,knownHostsPath} from './hub-address.mjs'
import {validBranch,siteFor} from './hub-branch.mjs'
export const branch='HEAD'

const isMarket=url=>typeof url==='string' && /^(?:git@github\.com:|https:\/\/github\.com\/)CaptainRex0428\/RestArtToolSet(?:\.git)*$/i.test(url)

export function profileFor(base,url,keyPath='',provider='github',credentialRef='',selectedBranch='',defaultBranch='') {
  check(typeof url==='string' && typeof keyPath==='string','GIT_TARGET')
  check(!isMarket(url),'The plugin marketplace is not a knowledge repository')
  const address=hubAddress(url,provider)
  const normalized=address.url
  if(provider==='sftp')check(keyPath,'SFTP_TARGET')
  if(provider==='webdav'||provider==='api'&&credentialRef)credentialAlias(credentialRef)
  else check(credentialRef==='','GIT_TARGET')
  if (keyPath) {
    const parent=path.basename(path.dirname(keyPath))
    if(/^host-[a-f0-9]{64}$/i.test(parent)||keyPath.split(/[\\/]/).some(s=>s.toLowerCase()==='restart-toolset')){
      const hostKey='host-'+hash(address.host+':'+address.port)
      check(path.relative(path.join(os.homedir(),'.ssh','restart-toolset',hostKey,'id_ed25519'),keyPath)==='','GIT_HOST_KEY')
    }
    check(address.ssh && path.isAbsolute(keyPath) && !/^[\\/]{2}/.test(keyPath)
      && /^[\p{L}\p{N} ._+:/\\-]+$/u.test(keyPath) && !keyPath.split(/[\\/]/).includes('..')
      && (process.platform!=='win32' || /^[A-Za-z]:[\\/][^:]+$/.test(keyPath)),'Invalid SSH key path')
  }
  const git=['github','gitlab','ssh'].includes(provider)
  check(selectedBranch===''||git&&validBranch(selectedBranch),'GIT_BRANCH')
  check(defaultBranch===''||git&&validBranch(defaultBranch),'GIT_BRANCH')
  const profile=provider+'-'+hash(JSON.stringify(git?['default-v2',normalized,keyPath,selectedBranch||branch]:[normalized,credentialRef||keyPath]))
  const mirror=path.join(base,profile,'hub.json')
  return {profile,url:normalized,provider,keyPath,credentialRef,branch:({webdav:'WebDAV',api:'HTTPS API',sftp:'SFTP',local:'Local',smb:'SMB'})[provider]||selectedBranch||branch,
    ...(git?{defaultBranch,siteUrl:!selectedBranch||selectedBranch===defaultBranch?siteFor(normalized,provider):''}:{}),
    knownHostsPath:knownHostsPath(address,base),mirror}
}
export function checkKey(keyPath) {
  if (!keyPath) return
  try{
    directory(path.dirname(keyPath))
    const info=stat(keyPath)
    check(info?.isFile() && info.nlink===1 && info.size<1024*1024,'GIT_KEY_INVALID')
  }catch{throw Error('GIT_KEY_INVALID: Missing or linked SSH key')}
}
export function currentProfile() {
  const base=directory(process.env.TURING_SYNC_HOME || path.join(os.homedir(),'.turing/toolset/sync'))
  const file=path.join(base,'hub-profile.json')
  if (!stat(file)) return {base,file,epoch:'',config:null}
  const obj=JSON.parse(read(file,16384))
  // Older versions could save the marketplace by mistake. Leave it untouched until corrected.
  if (isMarket(obj.url)) return {base,file,epoch:'',config:null,needsCorrection:true}
  return {base,file,epoch:obj.epoch??'',config:profileFor(base,obj.url,obj.keyPath,obj.provider,obj.credentialRef,obj.branch,obj.defaultBranch)}
}
