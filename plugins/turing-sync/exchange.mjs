import {rank,documentText} from './task-match.mjs'
import {assertKeeperSource} from './keeper-store.mjs'
import {projectScope} from './project-policy.mjs'
import {canonicalKnowledge,validKnowledge,latestKnowledge,contentId} from './knowledge-contract.mjs'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import {randomUUID} from 'node:crypto'
import {canonical, check, hash, inside} from './scan.mjs'

const digest = value => hash(JSON.stringify(value))
const namespace = 'restart-sync-v1'
const hex = /^[a-f0-9]{64}$/
const sensitive = /(?:password|passwd|api[-_ ]?key|authorization|secret|token|cookie|密码|密钥|令牌)\s*[:=：]|\bbearer\s+\S+|-----BEGIN |[A-Za-z]:|\\|(?:^|[\s"'(=：，。])\/|https?:|[\w.+-]+@[\w.-]+\.\w+|1[3-9]\d{9}|(?:sk-|gh[pousr]_|github_pat_)[\w-]{8,}|[\x00-\x1f\x7f]/i
const valid = s => typeof s === 'string' && !sensitive.test(s)
const identifier = s => valid(s) && /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/.test(s)
const assetId = s => valid(s) && /^[\p{L}\p{N}_][\p{L}\p{N}_.+ -]{0,179}$/u.test(s)
const kinds = ['skill','agent','plugin']
function safe(entry) {
  if (entry.type==='knowledge') return validKnowledge(entry) && entry.visibility!=='private' && entry.validation!=='obsolete'
  if (entry.type === 'asset') return kinds.includes(entry.kind) && assetId(entry.id)
    && (entry.version === null || (valid(entry.version) && /^[\w.+-]{1,64}$/.test(entry.version)))
    && typeof entry.digest === 'string' && hex.test(entry.digest)
  return entry.type === 'note' && identifier(entry.eventId)
    && ['decision','progress','fix','test','blocker'].includes(entry.kind)
    && valid(entry.summary) && !entry.summary.includes('/') && entry.summary.trim() && entry.summary.length <= 500
    && Array.isArray(entry.evidence) && entry.evidence.length >= 1 && entry.evidence.length <= 8
    && entry.evidence.every(ref => valid(ref) && ref.length <= 240 && !/[:*?"<>|]/.test(ref)
      && !/\.(pem|key|pfx|env)$/i.test(ref)
      && ref.split('/').every(p => p && !p.startsWith('.') && !/[. ]$/.test(p)))
}
function projectEntry(row) {
  if (row.type==='knowledge') return canonicalKnowledge(row,row.createdAt)
  return row.type === 'asset'
    ? {type:'asset',kind:row.kind,id:row.id,version:row.version,digest:row.digest}
    : {type:'note',eventId:row.eventId,kind:row.kind,summary:row.summary,evidence:row.evidence}
}
const envelope = (projectId,entry) => ({schema:1,projectId,entry})
const stat = p => fs.lstatSync(p,{throwIfNoEntry:false})

// No linked storage, even when an ancestor of a not-yet-created directory is a link.
function directory(p, create=false) {
  check(typeof p==='string' && path.isAbsolute(p) && !/^[\\/]{2}/.test(p), 'Absolute local path required')
  check(process.platform!=='win32' || /^[a-z]:[\\/]/i.test(p),'Drive-qualified path required')
  let current = path.parse(p).root
  for (const part of path.resolve(p).slice(current.length).split(path.sep).filter(Boolean)) {
    current = path.join(current,part)
    if (!stat(current) && create) fs.mkdirSync(current,{recursive:true,mode:0o700})
    const info = stat(current)
    check(!info || info.isDirectory(), 'Unsafe directory or link')
  }
  return current
}
function read(file, max=64*1024*1024) {
  const info = stat(file)
  check(info?.isFile() && info.nlink===1 && info.size<=max, 'Missing, linked or oversized data file')
  return fs.readFileSync(file,'utf8')
}
function readEntries(dir, projectId) {
  const entries = new Map()
  if (!stat(directory(dir))) return entries
  const files = fs.readdirSync(dir).filter(file=>!(/^[a-f0-9-]{36}\.tmp$/.test(file) && stat(path.join(dir,file))?.isFile())).sort()
  check(files.length<=10000,'Exchange limit reached')
  for (const file of files) {
    check(/^[a-f0-9]{64}\.json$/.test(file),'Unexpected exchange file. Review folder conflicts.')
    const raw = read(path.join(dir,file), 32*1024)
    const doc = JSON.parse(raw)
    check(doc?.schema===1 && doc.projectId===projectId && doc.entry && safe(doc.entry)
      && JSON.stringify(envelope(projectId,projectEntry(doc.entry)))===raw
      && hash(raw)+'.json'===file,'Invalid exchange record')
    entries.set(hash(raw),doc.entry)
  }
  return entries
}
function append(dir, projectId, id, entry) {
  directory(dir,true)
  const file = path.join(dir,id+'.json')
  const raw = JSON.stringify(envelope(projectId,entry))
  check(hash(raw)===id,'Record changed')
  if (!stat(file)) {
    const tmp = path.join(dir,randomUUID()+'.tmp')
    fs.writeFileSync(tmp,raw,{flag:'wx',mode:0o600,flush:true})
    try {
      if (!stat(file)) fs.renameSync(tmp,file)
    } finally { fs.rmSync(tmp,{force:true}) }
  }
  check(read(file)===raw,'Exchange verification failed')
}
export function approvedSource(o,publicOnly=true) {
  const {projectId} = o
  check(identifier(projectId),'Invalid project ID')
  const root = canonical(o.root)
  const sync = directory(process.env.TURING_SYNC_HOME || path.join(os.homedir(),'.turing/toolset/sync'))
  const keeper = directory(process.env.TURING_KEEPER_HOME || path.join(os.homedir(),'.turing/toolset/keeper'))
  check(!inside(root,sync) && !inside(root,keeper),'Local stores must be outside the project')
  const scope=projectScope(root,projectId,'knowledge')
  if(scope.managed)assertKeeperSource(keeper,root,scope)
  const file=path.join(keeper,scope.keeperKey+'.json')
  const virtual=scope.managed&&!stat(file)
  const binding=virtual?{schema:1,projectId,paused:false,revision:0,records:[]}:JSON.parse(read(file))
  check(binding.schema===1 && binding.projectId===projectId && binding.paused===false &&
    Array.isArray(binding.records) && Number.isSafeInteger(binding.revision) && (virtual||binding.revision>=1),'Need a matching, active Keeper binding')
  const local = new Map()
  const excludedEvents = new Set()
  let skipped = 0
  const add = entry => {
    if (!safe(entry)) {
      if (entry.type==='note') excludedEvents.add(entry.eventId)
      skipped++
      return
    }
    local.set(digest(envelope(projectId,entry)),entry)
  }
  for (const row of binding.records) add(projectEntry({...row,type:'note'}))
  const records=binding.knowledge??[]
  check(Array.isArray(records) && records.every(validKnowledge),'Invalid Keeper knowledge records')
  const knowledge=latestKnowledge(records.map(entry=>({id:contentId(projectId,entry),entry})))
  if (o.includeKnowledge===true) {
    for (const {entry} of knowledge.values()) {
      if (entry.visibility==='private' || entry.validation==='obsolete' || (publicOnly && entry.visibility!=='public')) continue
      add(entry)
    }
  }
  let revision = null
  if (o.includeAssets===true && stat(path.join(sync,scope.indexKey+'.json'))) {
    const index = JSON.parse(read(path.join(sync,scope.indexKey+'.json')))
    check(index.project===scope.indexKey && Array.isArray(index.current.rows),'Invalid approved index')
    revision = index.revision
    const prefix = 'workspace-0/'+path.basename(root)+'/'
    for (const row of index.current.rows) {
      if (kinds.includes(row.kind) && row.source.startsWith(prefix)
        && !row.source.slice(prefix.length).startsWith('projects/')) add(projectEntry({...row,type:'asset'}))
    }
  }
  return {root,sync,local,excludedEvents,skipped,revision,bindingRevision:binding.revision,knowledge,indexKey:scope.indexKey,epoch:scope.managed?digest([scope.epoch,binding.approvalEpoch]):(binding.approvalEpoch??'')}
}

export {directory,read,stat,safe,identifier,projectEntry,envelope,digest}

// Call only after selecting a single project. Never include local private rows in transfer output.
export function knowledgeView(local,rows) {
  const top=new Map(local)
  const conflicts=new Set()
  for (const row of rows) {
    const e=row.entry
    if (e.type!=='knowledge') continue
    const k=e.knowledgeId
    const old=top.get(k)
    if (!old || old.entry.version<e.version) {
      top.set(k,row)
      conflicts.delete(k)
    } else if (old.entry.version===e.version && old.id!==row.id) conflicts.add(k)
  }
  function verdict(id,entry) {
    if (entry.type!=='knowledge') return 'active'
    const latest=top.get(entry.knowledgeId)
    if (latest.entry.version>entry.version) return 'superseded'
    if (conflicts.has(entry.knowledgeId)) return 'conflict'
    if (entry.validation==='obsolete' || entry.visibility==='private') return 'superseded'
    return latest.id===id?'active':'conflict'
  }
  return {verdict,conflicts}
}

function inspect(o,query) {
  const {projectId} = o
  const {root,sync,local,excludedEvents,skipped,revision,bindingRevision,knowledge,epoch} = approvedSource(o,false)
  const keeper = directory(process.env.TURING_KEEPER_HOME || path.join(os.homedir(),'.turing/toolset/keeper'))
  const inbox = path.join(sync,namespace,hash(root),hash(projectId))
  const received = readEntries(inbox,projectId)
  let folder, outbox
  if (!query || o.folder!==undefined) {
    folder = canonical(directory(o.folder))
    for (const local of [root,sync,keeper]) {
      check(!inside(local,folder) && !inside(folder,local),'Use a separate private folder')
    }
    for (let d=folder;;d=path.dirname(d)) {
      check(!stat(path.join(d,'.git')),'Exchange folder must be outside Git')
      if (path.dirname(d)===d) break
    }
    outbox = path.join(folder,namespace,hash(projectId))
  }
  const shared = outbox ? readEntries(outbox,projectId) : new Map()
  const all = new Map([...local,...received,...shared])
  const view = knowledgeView(knowledge,Array.from(all,([id,entry])=>({id,entry})))
  const events = new Map()
  for (const [id,entry] of all) {
    if (entry.type!=='note') continue
    if (events.has(entry.eventId) || excludedEvents.has(entry.eventId)) events.set(entry.eventId,null)
    else events.set(entry.eventId,id)
  }
  const items = []
  for (const [id,entry] of all) {
    if (!query && entry.type==='asset' && !o.includeAssets) continue
    if (!query && entry.type==='knowledge' && !o.includeKnowledge) continue
    const verdict=view.verdict(id,entry)
    if (verdict==='superseded' && !(query && o.history)) continue
    const conflict = verdict==='conflict' || (entry.type==='note' && !events.get(entry.eventId))
    if (query) {
      if (received.has(id) && !conflict && (!folder || shared.has(id))
        && JSON.stringify(entry).toLowerCase().includes((o.query??'').toLowerCase())) items.push({id,entry})
      continue
    }
    if (conflict) items.push({id,entry,action:'conflict'})
    else if (local.has(id) && !shared.has(id)) items.push({id,entry,action:'push'})
    else if (shared.has(id) && !local.has(id) && !received.has(id)) items.push({id,entry,action:'pull'})
  }
  const stamp = digest([root,epoch,projectId,inbox,outbox,!!o.includeAssets,!!o.includeKnowledge,bindingRevision,revision,
    [...local.keys()],[...received.keys()],[...shared.keys()],[...excludedEvents],skipped])
  return {stamp,items,skipped,inbox,outbox,received:received.size,shared:shared.size,conflicts:view.conflicts.size+[...events.values()].filter(id=>!id).length}
}

export function exchange(op,o,page) {
  const query = op==='exchange_query'
  const apply = op==='exchange_apply'
  const allowed = ['root','projectId','folder',...(query?['query','terms','history']:['includeAssets','includeKnowledge','previewId']),
    ...(apply?['ids','confirm']:['offset','limit'])]
  check(Object.keys(o).every(k=>allowed.includes(k)),'Unexpected exchange field')
  check(o.includeAssets===undefined || typeof o.includeAssets==='boolean','Expected includeAssets boolean')
  check(o.includeKnowledge===undefined || typeof o.includeKnowledge==='boolean','Expected includeKnowledge boolean')
  check(o.history===undefined || typeof o.history==='boolean','Expected history boolean')
  check(o.query===undefined || typeof o.query==='string','Expected query string')
  const {projectId} = o
  const plan = inspect(o,query)
  const {items,skipped,conflicts,stamp} = plan
  if (query) return {projectId,conflicts,verified:false,folderChecked:!!plan.outbox,...page(o.terms?rank(items,o.terms,documentText):items,o)}
  const now = Date.now()
  const issued = o.previewId===undefined ? now : Number(String(o.previewId).split('.')[0])
  check(Number.isSafeInteger(issued) && issued<=now && issued+900000>now,'Expired exchange preview')
  const previewId = issued+'.'+digest([issued,stamp])
  if (apply || o.previewId!==undefined) check(o.previewId===previewId,'Exchange changed, preview again')
  if (!apply) return {projectId,previewId,expires:new Date(issued+900000).toISOString(),skipped,conflicts,...page(items,o)}
  check(o.confirm===true && Array.isArray(o.ids) && o.ids.length>=1 && o.ids.length<=100
    && new Set(o.ids).size===o.ids.length,'Confirm one to 100 distinct reviewed IDs')
  const byId = new Map(items.map(item=>[item.id,item]))
  const selected = o.ids.map(id=>byId.get(id))
  check(selected.every(item=>item && item.action!=='conflict'),'Unknown or conflicting selection')
  const pushes = selected.filter(item=>item.action==='push').length
  check(plan.shared+pushes<=10000 && plan.received+selected.length-pushes<=10000,'Exchange limit reached')
  // Each file is independently durable. Re-preview after partial failure, never undo a successful peer write.
  const receipt = {projectId,pushed:0,pulled:0}
  for (const {id,action,entry} of selected) {
    check(stat(directory(o.folder))?.isDirectory(),'Private folder offline')
    const push = action==='push'
    append(push?plan.outbox:plan.inbox,projectId,id,entry)
    if (push) receipt.pushed++
    else receipt.pulled++
  }
  if(selected.some(item=>item.action==='push'&&item.entry.type==='knowledge')){
    receipt.peerVerified=false
    receipt.nextAction='已写入私有文件夹，尚未核实其他设备是否收到。知识库回执需另查。'
  }
  return receipt
}
