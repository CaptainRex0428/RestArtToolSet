import {assertKeeperSource,assertKeeperHome} from './keeper-store.mjs'
import {projectScope,withinProject,readRegistry} from './project-policy.mjs'
import {catalog} from './knowledge-contract.mjs'
import {versioned} from './knowledge.mjs'
import {design} from './design.mjs'
import { createHash, randomUUID } from 'node:crypto'
import { homedir } from 'node:os'
import { isAbsolute, join, relative, resolve } from 'node:path'
import { readFileSync, realpathSync, statSync, mkdirSync, writeFileSync, renameSync, unlinkSync, openSync, closeSync } from 'node:fs'

function requireThat(test, message) {
  if (!test) throw new Error(message)
}
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex')
const identifier = value => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/.test(value)
const local = value => typeof value === 'string' && isAbsolute(value) && !/^[/\\]{2}/.test(value)
function resolveProject(root) {
  requireThat(local(root), 'Pass an absolute local project root.')
  const path = realpathSync.native(root)
  requireThat(local(path) && statSync(path).isDirectory(), 'Expected a project directory.')
  return process.platform === 'win32' ? path.toLowerCase() : path
}

const keeperHome=()=>process.env.TURING_KEEPER_HOME || join(homedir(), '.turing', 'toolset', 'keeper')
export function designAvailable(root,projectId){
  assertKeeperHome(keeperHome())
  const dir=resolveProject(root)
  return ['design_context','knowledge_query'].every(op=>projectScope(dir,projectId,'keeper',undefined,op).managed)
}

function readState(file) {
  try {
    const state = JSON.parse(readFileSync(file, 'utf8'))
    requireThat(state.schema === 1 && identifier(state.projectId) && Array.isArray(state.records)
      && Number.isSafeInteger(state.revision) && state.revision>=1, 'Invalid Keeper store.')
    return state
  } catch (err) {
    if (err.code === 'ENOENT') return null
    throw err
  }
}

// Never overwrite another client's in-flight transaction.
function exclusive(base, file, task) {
  mkdirSync(base, { recursive: true, mode: 0o700 })
  const lock = file + '.lock'
  const fd = openSync(lock, 'wx', 0o600)
  try {
    const save = state => {
      const tmp = file + '.' + randomUUID() + '.tmp'
      writeFileSync(tmp, JSON.stringify(state) + '\n', { flag: 'wx', mode: 0o600, flush: true })
      try { renameSync(tmp, file) } catch (err) { unlinkSync(tmp); throw err }
      const written = readState(file)
      requireThat(digest(written) === digest(state), 'Read-back failed. Check status before retrying.')
      return written
    }
    return task(readState(file), save)
  } finally {
    closeSync(fd)
    unlinkSync(lock)
  }
}

const sensitive = /(?:password|passwd|api[-_ ]?key|authorization|secret|token|cookie|密码|密钥|令牌)\s*[:=：]|\bbearer\s+\S+|-----BEGIN |[A-Za-z]:[\\/]|(?:^|\s)\/|https?:\/\/|[\w.+-]+@[\w.-]+\.\w+|\b1[3-9]\d{9}\b|(?:sk-|gh[pousr]_|github_pat_)[\w-]{8,}/i

function recordInput(input) {
  const { eventId, kind, summary, evidence = [] } = input
  requireThat(identifier(eventId), 'Use a stable eventId (letters, digits, dot, dash or underscore).')
  requireThat(['note','progress', 'decision', 'test', 'fix', 'blocker'].includes(kind), 'Unsupported kind.')
  requireThat(typeof summary === 'string' && summary.trim() && summary.length <= 500
    && !/[\x00-\x1f\x7f]/.test(summary) && !sensitive.test(summary), 'Supply one short, sanitized summary.')
  requireThat(Array.isArray(evidence) && (kind==='note'||evidence.length > 0) && evidence.length <= 8, 'Supply 1 to 8 evidence references.')
  const refs = evidence.map(value => {
    requireThat(typeof value === 'string' && value.length <= 240 && !sensitive.test(value)
      && !/[\x00-\x1f\\:*?"<>|]/.test(value)
      && !value.split('/').some(p => !p || p.startsWith('.') || /[. ]$/.test(p))
      && !/\.(pem|pfx|key|env)$/i.test(value), 'Use project-relative references with forward slashes.')
    return value
  })
  return { eventId, kind, summary: summary.trim(), evidence: [...new Set(refs)].sort() }
}

function inspect(root, projectId, refs) {
  return refs.map(ref => {
    const file = realpathSync.native(resolve(root, ref))
    const rel = relative(root, file)
    requireThat(!isAbsolute(rel) && !rel.split(/[/\\]/).some(p => p.startsWith('.')) &&
      withinProject(root,projectId,file), 'Evidence outside scope.')
    const info = statSync(file)
    requireThat(info.isFile(), 'Evidence must be a regular file.')
    // Do not read the evidence contents.
    return [ref, info.size, info.mtimeMs]
  })
}

function describe(state) {
  return state
    ? { bound: true, projectId: state.projectId, paused: state.paused, revision: state.revision, count: state.records.length+(state.notes?.length??0), knowledgeCount: state.knowledge?.length ?? 0 }
    : { bound: false }
}

// Only this explicit local tool can consume a suggestion. Hooks never modify
// the binding, store a transcript, prepare knowledge or authorize a transfer.
const normalized=s=>s.normalize('NFKC').toLowerCase().replace(/[\p{P}\p{Z}\s]+/gu,'')
function finish(input,state,root,base,scope){
  const quiet={target:'project',suggest:false}
  const {eventId,candidates}=input
  requireThat(input.projectId===state.projectId,'Select the exact project ID.')
  if(!identifier(eventId)||!Array.isArray(candidates)||candidates.length>8||
    (input.silent!==undefined&&input.silent!==false)||input.knowledgeRequested===true||process.env.TURING_KEEPER_SUGGESTIONS==='0')return quiet
  // A decline must not leak the presence of an entry to a caller whose
  // project excluded either lookup. Denial also suppresses recommendations.
  if(scope.managed)for(const op of ['query','knowledge_query']){
    try{if(projectScope(root,input.projectId,'keeper',base,op).epoch!==scope.epoch)return quiet}
    catch{return quiet}
  }
  const valid=new Map()
  for(const item of candidates){
    if(!item||item.original!==true||item.reusable!==true||item.validation!=='verified'||
      !['method','architecture','standard','fix'].includes(item.kind))continue
    const parts=[item.summary,item.verification,item.reuse]
    if(!parts.every(s=>typeof s==='string'&&s.length<=500&&normalized(s).length>=10&&
      !sensitive.test(s)&&!/[\x00-\x1f\x7f]|未验证|待验证|失败|待查|未通过|unverified|pending|failed/i.test(s))||
      new Set(parts.map(normalized)).size!==3||normalized(item.summary).length<18)continue
    try{
      const row=recordInput({kind:'fix',eventId,summary:item.summary,evidence:item.evidence})
      inspect(root,state.projectId,row.evidence)
    }catch{continue}
    const key=normalized(item.summary)
    if([...(state.knowledge??[]),...(state.notes??[]),...state.records].some(r=>normalized(r.summary)===key))continue
    const id=digest(key)
    if(!valid.has(id))valid.set(id,candidates.indexOf(item))
  }
  if(!valid.size)return quiet
  // Never put this ledger in records or knowledge. Managed roots of the same
  // project share a receipt. Unmanaged directories retain independent ledgers.
  const directory=join(base,'suggestions')
  const file=join(directory,digest(scope.managed?['sidebar',state.projectId]:['root',root])+'.json')
  return exclusive(directory,file,(ledger,save)=>{
    const seen=new Set(ledger?.records)
    const turn=digest(['finish',eventId])
    if(seen.has(turn))return quiet
    const indices=[...valid].filter(([key])=>!seen.has(key)).map(([,index])=>index)
    if(!indices.length)return quiet
    if(scope.managed)requireThat(projectScope(root,input.projectId,'keeper',base,'finish').epoch===scope.epoch,'Project authorization changed.')
    save({schema:1,projectId:state.projectId,revision:(ledger?.revision??0)+1,records:[...seen,turn,...valid.keys()]})
    return {target:'project',suggest:true,indices,knowledgeSaved:false}
  })
}

export function keeper(action, input, base = keeperHome()) {
  if (action === 'knowledge_catalog') return catalog
  requireThat(local(base), 'Keeper storage must be an absolute local directory.')
  assertKeeperHome(base)
  if(input.allRoots!==undefined){
    const {allRoots,projectId,...opts}=input
    requireThat(['query','knowledge_query'].includes(action) && typeof allRoots==='boolean','Only queries may span project roots.')
    if(!allRoots)return keeper(action,{...opts,projectId},base)
    requireThat(identifier(projectId) && local(opts.root),'Select a managed project and one listed root.')
    const anchor=process.platform==='win32'?resolve(opts.root).toLowerCase():resolve(opts.root)
    const scope=projectScope(anchor,projectId,'keeper',base,action)
    requireThat(scope.managed,'Multi-root queries require an authorized sidebar project.')
    const roots=scope.roots.map((root,rootIndex)=>{
      const item={root,rootIndex}
      try{
        if(resolveProject(root)!==root)return {...item,status:'unavailable'}
        const current=projectScope(root,projectId,'keeper',base,action)
        requireThat(current.epoch===scope.epoch,'Project authorization changed.')
        assertKeeperSource(base,root,current)
        const state=readState(join(base,current.keeperKey+'.json'))
        if(state&&state.projectId!==projectId)return {...item,status:'unavailable'}
        if(state?.paused)return {...item,status:'paused'}
        return {...item,status:'ok',result:keeper(action,{...opts,projectId,root},base)}
      }catch(e){return {...item,status:e.code==='ENOENT'?'missing':'unavailable'}}
    })
    requireThat(projectScope(anchor,projectId,'keeper',base,action).epoch===scope.epoch,'Project authorization changed.')
    return {projectId,allRoots,roots}
  }
  const root = resolveProject(input.root)
  const scope=projectScope(root,input.projectId,'keeper',base,action)
  assertKeeperSource(base,root,scope)
  const isDesign=action.startsWith('design_')
  function checkDesignScope(){
    requireThat(scope.managed && scope.projectId===input.projectId,'Select one authorized sidebar project and its ID.')
    const ops=['design_context','knowledge_query']
    if(action!=='design_context')ops.push('design_preview','knowledge_preview')
    if(action==='design_apply')ops.push('design_apply','knowledge_apply')
    for(const op of ops){
      const grant=projectScope(root,input.projectId,'keeper',base,op)
      requireThat(grant.managed && grant.epoch===scope.epoch && grant.keeperKey===scope.keeperKey,
        'Project authorization changed.')
    }
  }
  if(isDesign)checkDesignScope()
  const project=scope.managed?digest([scope.keeperKey,scope.epoch]):digest(root)
  const file=join(base,scope.keeperKey+'.json')
  const verify=state=>{
    if(state && !scope.managed && !input.projectId)projectScope(root,state.projectId,'keeper',base,action)
    requireThat(!state || !input.projectId || state.projectId===input.projectId,'Project ID mismatch.')
    requireThat(!state || !scope.managed || state.projectId===scope.projectId,'Project ID mismatch.')
    if(state)requireThat(typeof state.paused==='boolean','Invalid Keeper store.')
    return state??(scope.managed?{schema:1,projectId:scope.projectId,revision:0,paused:false,records:[]}:null)
  }
  const recheck=()=>{
    if(!scope.managed)return
    const current=projectScope(root,input.projectId,'keeper',base,action)
    requireThat(current.managed && current.epoch===scope.epoch && current.keeperKey===scope.keeperKey,'Project authorization changed.')
    assertKeeperSource(base,root,current)
  }
  if(action==='status'){
    const saved=readState(file)
    const result=describe(verify(saved))
    if(!scope.managed)return result
    const registry=readRegistry()
    const sharedRoot=registry.projects.filter(p=>p.linked&&p.roots.includes(root)).length>1
    const availableRoots=scope.roots.filter(r=>{try{return resolveProject(r)===r}catch{return false}}).length
    recheck()
    return {...result,managed:true,initialized:!!saved,sharedRoot,availableRoots,rootCount:scope.roots.length,
      source:scope.keeperKey===digest(root)?'legacy':'manager'}
  }

  function execute(raw, persist) {
    const state=action==='bind'&&!scope.managed?raw:verify(raw)
    recheck()
    const save=next=>{
      recheck()
      return persist(next)
    }
    if (action === 'bind') {
      requireThat(identifier(input.projectId), 'Invalid projectId.')
      requireThat(!state || state.projectId === input.projectId, 'Directory already bound. No changes made.')
      return describe(state || save({ schema: 1, projectId: input.projectId, paused: false, revision: 1, records: [] }))
    }
    requireThat(state, 'Bind the exact project directory first.')
    if (action === 'pause' || action === 'resume') {
      const paused = action === 'pause'
      return describe(paused === state.paused ? state : save({ ...state, paused, approvalEpoch: randomUUID(), revision: state.revision + 1 }))
    }
    requireThat(!state.paused, 'Keeper is paused for this project.')
    if(action==='finish')return finish(input,state,root,base,scope)
    if(isDesign){
      const result=design(action,input,state,project,root,next=>{
        checkDesignScope()
        return save(next)
      })
      checkDesignScope()
      return result
    }
    if (action.startsWith('knowledge_')) return versioned(action,input,state,project,save)
    if (action === 'query') {
      const q = String(input.query || '').trim().toLowerCase()
      const matches = [...state.records,...(state.notes??[])].sort((a,b)=>a.savedAt.localeCompare(b.savedAt)).filter(row => [row.eventId, row.kind, row.summary, ...row.evidence]
        .some(s => s.toLowerCase().includes(q)))
      return { ...describe(state), matches: matches.length, records: matches.slice(-20).reverse() }
    }

    requireThat(action === 'preview' || action === 'apply', 'Unknown operation.')
    const record = recordInput(input)
    const previous = [...state.records,...(state.notes??[])].find(r => r.eventId === record.eventId)
    if (previous) {
      const { savedAt, ...original } = previous
      requireThat(digest(original) === digest(record), 'eventId already used for a different record.')
      return { ...describe(state), target:'project', transfer:false, status: 'unchanged', eventId: record.eventId, savedAt }
    }

    const now = Date.now()
    const expiresAt = action === 'preview' ? now + 15 * 60_000 : input.expiresAt
    const previewId = digest([project, state.projectId, state.revision, record, inspect(root, state.projectId, record.evidence), expiresAt])
    if (action === 'preview') return { ...describe(state), target:'project', transfer:false, status: 'preview', record, previewId, expiresAt }
    requireThat(input.confirm === true && Number.isSafeInteger(expiresAt) && expiresAt > now
      && input.previewId === previewId, 'Missing, stale or changed confirmation. Run preview again.')
    const savedAt = new Date(now).toISOString()
    const collection=record.kind==='note'?'notes':'records'
    const next = save({ ...state, revision: state.revision + 1, [collection]: [...(state[collection]??[]), { ...record, savedAt }] })
    return { ...describe(next), target:'project', transfer:false, status: 'saved', eventId: record.eventId, savedAt }
  }
  if(action==='bind'&&scope.managed)return execute(readState(file))
  return ['bind', 'pause', 'resume', 'apply', 'knowledge_apply', 'design_apply','finish'].includes(action)
    ? exclusive(base, file, execute) : execute(readState(file))
}
