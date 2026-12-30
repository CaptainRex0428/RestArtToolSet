// Keeper and Sync share this check. Authorization belongs to projectScope.
// An old directory store is never a fallback for another project ID.
import fs from 'node:fs'
import path from 'node:path'
import {createHash} from 'node:crypto'

const key=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex')
const stat=p=>fs.lstatSync(p,{throwIfNoEntry:false})
function checkFile(file){
  const info=stat(file)
  if(info&&(!info.isFile()||info.nlink!==1||info.size>64*1024*1024))throw Error('KEEPER_STORE_INVALID')
  return info
}
export function assertKeeperHome(base){
  const absolute=path.resolve(base)
  let dir=path.parse(absolute).root
  for(const part of absolute.slice(dir.length).split(path.sep)){
    dir=path.join(dir,part)
    const info=stat(dir)
    if(info&&!info.isDirectory())throw Error('KEEPER_STORE_INVALID')
  }
}
export function assertKeeperSource(base,root,scope){
  assertKeeperHome(base)
  const legacy=key(root)
  const current=scope.managed?key(['sidebar',scope.projectId,root]):legacy
  const scoped=checkFile(path.join(base,current+'.json'))
  if(!scope.managed)return
  const old=path.join(base,legacy+'.json')
  if(checkFile(old)){
    const data=JSON.parse(fs.readFileSync(old,'utf8'))
    if(data?.schema!==1||typeof data.projectId!=='string'||!data.projectId||!Array.isArray(data.records)||
      !Number.isSafeInteger(data.revision)||data.revision<1||typeof data.paused!=='boolean')throw Error('KEEPER_STORE_INVALID')
    if(data.projectId===scope.projectId&&(scoped||scope.keeperKey!==legacy))throw Error('KEEPER_STORE_CONFLICT')
  }
  if(scope.keeperKey===legacy&&!checkFile(old))throw Error('KEEPER_STORE_CONFLICT')
}
