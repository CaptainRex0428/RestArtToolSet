// Source checkout only. No install, grant, Git operation or knowledge write.
// Read one reviewed Distill contribution. Its source evidence and project
// metadata stay local. A separate maintainer preview binds the release text.
import fs from 'node:fs'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {run} from './plugins/turing-sync/sync.mjs'
import {check,hash} from './plugins/turing-sync/scan.mjs'
import {featurePackages,readRegistry,skillIds} from './plugins/turing-sync/project-policy.mjs'
import {fingerprint,packageMeta,text,versionOk} from './plugins/turing-sync/installed.mjs'
import {buildIndex,checkedIndex} from './plugins/turing-sync/skill-index.mjs'
import {validateReview} from './plugins/turing-sync/contribution-review.mjs'
import {references} from './plugins/turing-distill/inspect.mjs'

const plugins=fileURLToPath(new URL('./plugins/',import.meta.url))
const ttl=15*60_000
const digest=value=>hash(JSON.stringify(value))
const write=(dir,file,value)=>fs.writeFileSync(join(dir,file),JSON.stringify(value,null,2)+'\n',{flush:true})
const metadata=['.codex-plugin/plugin.json','requirements.json','pack.json','skill-index.json']

async function reviewedSkill(projectId,proposalId){
  const {proposal:p,localOnly}=await run('contribution_status',{projectId,proposalId})
  check(localOnly&&p.id===proposalId&&p.destination==='generic'&&p.candidate&&p.items.length===1&&
    p.review?.verification==='user-supplied'&&p.review.files.length===1,'REVIEW_REQUIRED')
  const {scope,tests,files:[file]}=p.review
  validateReview({scope,tests,candidate:p.candidate})
  const {id,sha256}=p.candidate
  const [row]=p.items
  check(row.kind==='skill'&&row.origin?.visibility==='public'&&row.origin.projectId===projectId&&file.baseline==='new'&&
    row.after===sha256&&hash(file.content)===sha256,'INVALID_CANDIDATE')
  const parsed=/^---\nname: ([a-z0-9-]+)\ndescription: (.+)\n---\n\n([\s\S]+)\n$/.exec(file.content)
  check(parsed&&parsed[1]===id,'INVALID_CANDIDATE')
  const description=JSON.parse(parsed[2]),body=parsed[3].replace(/\r\n/g,'\n')+'\n'
  check(typeof description==='string'&&description.trim()&&description.length<=300&&
    !/[\x00-\x1f\u2028\u2029]/.test(description)&&body.trim(),'INVALID_CANDIDATE')
  // Do not chase private project links or implicitly copy an unrelated file.
  const deps=references('references/method.md',description+'\n'+body,'skill')
  check(!deps.flags.size&&!deps.out.length,'UNSAFE_REFERENCE')
  return {description,body,sha256,scope,tests}
}

async function plan(input){
  const {action,pluginId,skillId,projectId,proposalId}=input
  const applying=action==='apply'
  const keys=['action','pluginId','skillId','projectId','proposalId']
  if(applying)keys.push('previewId','expiresAt','confirm')
  check((applying||action==='preview')&&keys.every(k=>Object.hasOwn(input,k))&&Object.keys(input).length===keys.length&&
    featurePackages.includes(pluginId)&&skillIds(pluginId).includes(skillId)&&
    typeof proposalId==='string'&&/^[a-f0-9]{64}$/.test(proposalId),'INVALID_INPUT')
  const now=Date.now(),expiresAt=applying?input.expiresAt:now+ttl
  check(!applying||input.confirm===true&&Number.isSafeInteger(expiresAt)&&expiresAt>now&&expiresAt<=now+ttl,'CONFIRM_REQUIRED')
  const dir=join(plugins,pluginId)
  const before=fingerprint(dir),meta=packageMeta(dir,pluginId)
  checkedIndex(dir)
  const requirements=JSON.parse(text(join(dir,'requirements.json')))
  const pack=JSON.parse(text(join(dir,'pack.json')))
  const slot=pack.slots.find(s=>s.skillId===skillId)
  check(slot?.status==='pending','SLOT_OCCUPIED')
  const revision=readRegistry()?.revision
  const {description,body,sha256,scope,tests}=await reviewedSkill(projectId,proposalId)
  const fromVersion=meta.version
  const version=fromVersion.replace(/\d+$/,n=>String(Number(n)+1))
  check(versionOk(version),'VERSION_CONFLICT')
  slot.status='active'
  pack.skills=skillIds(pluginId).filter(id=>id===skillId||pack.skills.includes(id))
  meta.version=requirements.version=pack.version=version
  meta.skills='./skills/'
  const subject=meta.interface.shortDescription.split(' · ')[0]
  const count=pack.slots.filter(s=>s.status==='active').length+'/'+pack.slots.length
  meta.interface.shortDescription=subject+' · 已收录 '+count
  meta.description=subject+'。已收录 '+count+' 项技能，请在 Manager 中按项目分配和授权。'
  const title=description.replace(/[[\]\\]/g,'').slice(0,100).trim()||'方法与步骤'
  const entry='---\nname: '+skillId+'\ndescription: '+JSON.stringify(description)+'\n---\n\n'+
    '先用 turing_pack_resolve 或 sync_pack_resolve 核对本项目的 projectId、准确的 root 和 pluginId='+pluginId+'。'+
    '仅当 status=ready 且 items 包含 '+skillId+' 时继续，遵守项目规则。无法核验时请用户到 Manager 检查分配和授权。\n\n'+
    '按需阅读 ['+title+'](references/method.md)。成果默认留在本项目。\n'
  const files=[{path:'SKILL.md',content:entry},{path:'references/method.md',content:body}]
  const review={pluginId,skillId,fromVersion,version,sourceSha256:sha256,scope,tests,verification:'user-supplied',
    directory:'skills/'+skillId,files,updates:metadata,expiresAt,localOnly:true}
  const previewId=digest([projectId,proposalId,revision,before,review,meta,requirements,pack])
  check(!applying||previewId===input.previewId,'STALE_PREVIEW')
  return {dir,before,meta,requirements,pack,review,previewId}
}

async function promote(input){
  const {dir,before,meta,requirements,pack,review,previewId}=await plan(input)
  if(input.action==='preview')return {...review,status:'review',requiresSourceReview:true,previewId}
  const {pluginId,skillId,version}=review
  // Stage a bounded, verified copy on the same volume. A concurrent promotion
  // cannot acquire this directory. Never remove a backup if restore fails.
  const work=join(plugins,'.promote-'+pluginId)
  const next=join(work,'next'),backup=join(work,'original')
  fs.mkdirSync(work,{mode:0o700})
  let saved=false,swapped=false
  try{
    fs.cpSync(dir,next,{recursive:true,force:false,errorOnExist:true})
    check(fingerprint(next)===before,'STALE_PREVIEW')
    const dest=join(next,'skills',skillId)
    fs.mkdirSync(join(dest,'references'),{recursive:true})
    for(const file of review.files)fs.writeFileSync(join(dest,file.path),file.content,{flag:'wx',flush:true})
    write(next,metadata[0],meta)
    write(next,metadata[1],requirements)
    write(next,metadata[2],pack)
    write(next,metadata[3],buildIndex(next))
    const item=checkedIndex(next).skills.find(s=>s.skillId===skillId)
    check(item?.files.length===review.files.length&&review.files.every(file=>
      item.files.some(f=>f.path===file.path&&f.sha256===hash(file.content))),'SKILL_INDEX_INVALID')
    packageMeta(next,pluginId)
    const expected=fingerprint(next)
    check((await plan(input)).previewId===previewId&&review.expiresAt>Date.now(),'STALE_PREVIEW')
    fs.renameSync(dir,backup)
    saved=true
    check(fingerprint(backup)===before,'STALE_PREVIEW')
    fs.renameSync(next,dir)
    swapped=true
    check(fingerprint(dir)===expected,'WRITE_FAILED')
    checkedIndex(dir)
    saved=false
    return {status:'applied',pluginId,skillId,version,fingerprint:item.fingerprint,localOnly:true}
  }catch(error){
    if(saved){
      if(swapped)fs.renameSync(dir,next)
      fs.renameSync(backup,dir)
      saved=false
    }
    throw error
  }finally{
    if(saved)throw Error('RESTORE_REQUIRED')
    fs.rmSync(work,{recursive:true,force:true})
  }
}

try{
  const input=JSON.parse(fs.readFileSync(0,'utf8').replace(/^\uFEFF/,''))
  console.log(JSON.stringify(await promote(input)))
}catch(error){
  const code=error.code||error.message
  console.error(JSON.stringify({error:/^[A-Z_]{2,60}$/.test(code)?code:'INVALID_INPUT'}))
  process.exitCode=1
}
