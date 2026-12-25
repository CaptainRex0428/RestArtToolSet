import path from 'node:path'
import os from 'node:os'
import {check,hash} from './scan.mjs'
import {directory,stat,read} from './exchange.mjs'
export const branch='codex/knowledge'
// Only preserve the profile ID of explicitly saved legacy targets.
const legacyUrl='git@github.com:CaptainRex0428/CaptainRex0428.github.io.git'

const isMarket=url=>typeof url==='string' && /^(?:git@github\.com:|https:\/\/github\.com\/)CaptainRex0428\/RestArtToolSet(?:\.git)*$/i.test(url)

export function profileFor(base,url,keyPath='') {
  check(typeof url==='string' && typeof keyPath==='string','Expect GitHub URL and local key path')
  const match=/^(git@github\.com:|https:\/\/github\.com\/)([A-Za-z0-9][A-Za-z0-9-]{0,38})\/([A-Za-z0-9_][A-Za-z0-9_.-]{0,99}?)(?:\.git)?$/.exec(url)
  check(match && !match[3].endsWith('.') && !match[3].endsWith('.git') && !match[2].endsWith('-'),'Use a plain GitHub SSH or HTTPS repository URL')
  check(!isMarket(url),'The plugin marketplace is not a knowledge repository')
  const normalized=match[1]+match[2]+'/'+match[3]+'.git'
  if (keyPath) {
    check(match[1]==='git@github.com:' && path.isAbsolute(keyPath) && !/^[\\/]{2}/.test(keyPath)
      && /^[\p{L}\p{N} ._+:/\\-]+$/u.test(keyPath) && !keyPath.split(/[\\/]/).includes('..')
      && (process.platform!=='win32' || /^[A-Za-z]:[\\/][^:]+$/.test(keyPath)),'Invalid SSH key path')
  }
  const profile=normalized===legacyUrl && !keyPath?'github-v1':'github-'+hash(JSON.stringify([normalized,keyPath]))
  const mirror=path.join(base,profile,'hub.json')
  return {profile,url:normalized,keyPath,branch,mirror}
}
export function checkKey(keyPath) {
  if (!keyPath) return
  directory(path.dirname(keyPath))
  const info=stat(keyPath)
  check(info?.isFile() && info.nlink===1 && info.size<1024*1024,'Missing or linked SSH key')
}
export function currentProfile() {
  const base=directory(process.env.TURING_SYNC_HOME || path.join(os.homedir(),'.turing/toolset/sync'))
  const file=path.join(base,'hub-profile.json')
  if (!stat(file)) return {base,file,epoch:'',config:null}
  const obj=JSON.parse(read(file,16384))
  // Older versions could save the marketplace by mistake. Leave it untouched until corrected.
  if (isMarket(obj.url)) return {base,file,epoch:'',config:null,needsCorrection:true}
  return {base,file,epoch:obj.epoch??'',config:profileFor(base,obj.url,obj.keyPath)}
}
