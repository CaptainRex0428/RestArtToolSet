import {validateCatalog,latestRows,buildCatalog} from './hub-taxonomy.mjs'
import fs from 'node:fs'
import {createHash} from 'node:crypto'
import os from 'node:os'
import path from 'node:path'
import {validKnowledge,identifier,contentId} from './knowledge-contract.mjs'

// Addresses reaching this function are canonical saved targets from hubAddress.
export function pagesUrl({provider,url}){
 if(provider!=='github')return ''
 const match=/^(?:https:\/\/github\.com\/|git@github\.com:)([a-z0-9][a-z0-9-]{0,38})\/([a-z0-9-]+)\.github\.io\.git$/i.exec(url)
 if(!match||match[1].endsWith('-')||match[1].toLowerCase()!==match[2].toLowerCase())return ''
 return 'https://'+match[1].toLowerCase()+'.github.io/hub/'
}

function check(value){if(!value)throw Error('KNOWLEDGE_READ')}
const limit=4*1024*1024
const snapshotTTL=86400000
function readSnapshot(profile){
 check(typeof profile==='string'&&/^(?:github-v1|(?:github|gitlab|ssh|webdav|sftp|local|smb|api)-[a-f0-9]{64})$/.test(profile))
 const base=process.env.TURING_SYNC_HOME||path.join(os.homedir(),'.turing/toolset/sync')
 check(path.isAbsolute(base)&&!/^[/\\]{2}/.test(base)&&(process.platform!=='win32'||/^[a-z]:[\\/]/i.test(base)))
 const dir=path.resolve(base,profile)
 let parent=path.parse(dir).root
 for(const part of dir.slice(parent.length).split(path.sep)){
  parent=path.join(parent,part)
  const info=fs.lstatSync(parent,{throwIfNoEntry:false})
  if(!info)return null
  check(info.isDirectory()&&!info.isSymbolicLink())
 }
 const file=path.join(dir,'hub.json')
 const info=fs.lstatSync(file,{throwIfNoEntry:false})
 if(!info)return null
 check(info.isFile()&&info.nlink===1&&info.size<=limit+1024&&path.relative(file,fs.realpathSync.native(file))==='')
 const fd=fs.openSync(file,fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW||0))
 try{
  const current=fs.fstatSync(fd)
  check(current.isFile()&&current.nlink===1&&current.size===info.size&&current.ino===info.ino&&current.dev===info.dev)
  const buf=Buffer.alloc(info.size+1)
  let offset=0,n
  while(offset<buf.length&&(n=fs.readSync(fd,buf,offset,buf.length-offset,null)))offset+=n
  check(offset===info.size)
  const parsed=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(buf.subarray(0,offset)))
  check(parsed&&typeof parsed==='object')
  return parsed
 }finally{fs.closeSync(fd)}
}

const sensitive=/(?:password|passwd|api[-_ ]?key|authorization|secret|token|cookie|密码|密钥|令牌)\s*[:=：]|\bbearer\s+\S+|-----BEGIN |[A-Za-z]:|\\|(?:^|[\s"'(=：，。])\/|https?:|[\w.+-]+@[\w.-]+\.\w+|1[3-9]\d{9}|(?:sk-|gh[pousr]_|github_pat_)[\w-]{8,}|[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/i
const text=value=>typeof value==='string'&&!sensitive.test(value)
const evidence=value=>text(value)&&value.length<=240&&!/[:*?"<>|]/.test(value)&&!/\.(pem|key|pfx|env)$/i.test(value)
 &&value.split('/').every(part=>part&&!part.startsWith('.')&&!/[. ]$/.test(part))

// Match the public Hub envelope. Never return source URLs, evidence paths,
// local receipts, configuration, or any unrecognized field to the browser.
function summary(row,events){
 const {id,projectId,entry:e}=row
 check(identifier(projectId)&&e&&typeof e==='object'&&typeof id==='string'&&id===contentId(projectId,e))
 const item={id,projectId,type:e.type,title:'',summary:'',body:'',version:0,section:'',scenario:'',assetType:''}
 if(e.type==='knowledge'){
  check(validKnowledge(e)&&e.visibility==='public')
  const key=projectId+'/'+e.knowledgeId+'/'+e.version
  check(!events.has(key))
  events.add(key)
  for(const field of ['title','summary','body','version','section','scenario','assetType'])item[field]=e[field]
 }else if(e.type==='note'){
  check(Object.keys(e).join(',')==='type,eventId,kind,summary,evidence'&&identifier(e.eventId)&&
   ['decision','progress','fix','test','blocker'].includes(e.kind)&&Array.isArray(e.evidence)&&
   e.evidence.length>0&&e.evidence.length<=8&&e.evidence.every(evidence)&&
   text(e.summary)&&e.summary.trim()&&e.summary.length<=500&&!e.summary.includes('/'))
  const key=projectId+'/'+e.eventId
  check(!events.has(key))
  events.add(key)
  item.title=e.kind
  item.summary=e.summary
 }else{
  check(e.type==='asset'&&Object.keys(e).join(',')==='type,kind,id,version,digest'&&
   ['skill','agent','plugin'].includes(e.kind)&&text(e.id)&&/^[\p{L}\p{N}_][\p{L}\p{N}_.+ -]{0,179}$/u.test(e.id)&&
   (e.version===null||text(e.version)&&/^[\w.+-]{1,64}$/.test(e.version))&&
   typeof e.digest==='string'&&/^[a-f0-9]{64}$/.test(e.digest))
  item.title=e.id
  item.summary=[e.kind,e.version].filter(Boolean).join(' · ')
 }
 return item
}

// A mirror may contain only part of the history. Validate every available
// predecessor in both directions, never infer links across projects or gaps.
function validateHistory(items){
 const byId=new Map(items.map(item=>[item.id,item]))
 const versions=new Map()
 const key=(item,v)=>item.projectId+'/'+item.knowledgeId+'/'+v
 for(const item of items)if(item.type==='knowledge')versions.set(key(item,item.version),item.id)
 for(const item of items)if(item.type==='knowledge'){
  const prev=versions.get(key(item,item.version-1))
  const actual=byId.get(item.supersedes)
  check(!prev||item.supersedes===prev)
  check(!actual||actual.type==='knowledge'&&actual.projectId===item.projectId&&
   actual.knowledgeId===item.knowledgeId&&actual.version+1===item.version)
 }
}

export function readMirror(profile,{graph=false,page=false,site=false}={}){
 try{
  const state=readSnapshot(profile)
  if(state===null)return {status:'missing',checkedAt:null,items:[],partial:false}
  check(Object.keys(state).every(k=>['head','pending','items','catalog','checkedAt'].includes(k))&&
   typeof state.head==='string'&&/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(state.head)&&
   Array.isArray(state.pending)&&!state.pending.length&&Array.isArray(state.items)&&state.items.length<=5000&&
   Buffer.byteLength(JSON.stringify({schema:1,items:state.items}))<=limit)
  const events=new Set(),latest=new Map(),items=[]
  let prior=''
  for(const row of state.items){
   check(row.id>prior&&Object.keys(row).join(',')==='id,projectId,entry')
   prior=row.id
   const item=summary(row,events)
   if(page){
    const e=row.entry
    const detail={knowledgeId:'',related:[],capabilities:[],supersedes:'',createdAt:'',validation:'',level:'',kind:''}
    if(e.type==='knowledge'){
     for(const field of ['knowledgeId','related','capabilities','supersedes','createdAt','validation','level'])detail[field]=e[field]
    }else detail.kind=e.kind
    items.push({...item,...detail})
    continue
   }
   if(item.type!=='knowledge'){if(!graph)items.push(item);continue}
   const key=item.projectId+'/'+row.entry.knowledgeId
   if((latest.get(key)?.version??0)<item.version){
    const {knowledgeId,related,capabilities}=row.entry
    const {projectId,title,section,version}=item
    latest.set(key,graph?{projectId,title,section,version,knowledgeId,related,capabilities}:item)
   }
  }
  if(page)validateHistory(items)
  items.push(...latest.values())
  const checkedAt=state.checkedAt??null
  check(checkedAt===null||Number.isSafeInteger(checkedAt)&&checkedAt>0&&checkedAt<=8640000000000000)
  const age=Date.now()-checkedAt
  const status=!checkedAt||age<0||age>snapshotTTL?'stale':items.length?'ready':'empty'
  const legacy=JSON.stringify({schema:1,items:state.items})
 const indexHash=createHash('sha256').update(legacy).digest('hex')
 const rows=latestRows(state.items)
 const catalog=state.catalog===undefined?(page?buildCatalog(rows,indexHash):null):validateCatalog(state.catalog,indexHash,rows)
 const raw=state.catalog===undefined?legacy:JSON.stringify({schema:2,items:state.items,catalog})
 check(Buffer.byteLength(raw)<=limit)
 const digest=site?createHash('sha256').update(raw).digest('hex'):null
  return {status,checkedAt,items,partial:false,...page?{catalog}:{},...site&&state.head===digest?{siteHead:digest}:{}}
 }catch{throw Error('KNOWLEDGE_READ')}
}
