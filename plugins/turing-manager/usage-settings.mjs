import fs from 'node:fs'
import path from 'node:path'
import {randomUUID} from 'node:crypto'
import {readRegistry,privateHome,assigned} from './project-policy.mjs'
import {text} from './installed.mjs'

const contains=(dir,file)=>{
 const rel=path.relative(dir,file)
 return !path.isAbsolute(rel)&&rel!=='..'&&!rel.startsWith('..'+path.sep)
}
const check=(ok,code='ACCESS')=>{if(!ok)throw Error(code)}
export function mayObserve(p){
 return p?.linked&&p.roots.length&&p.grants.includes('mcp')&&assigned(p,'mcp')&&typeof p.epoch==='string'&&!!p.epoch
}
export function usagePlan({projectId,enabled}){
 check(typeof projectId==='string'&&typeof enabled==='boolean','INPUT')
 const state=readRegistry(),p=state?.projects.find(p=>p.projectId===projectId)
 check(p&&(!enabled||mayObserve(p)))
 const dir=privateHome()
 if(enabled){
  for(let d=dir;path.dirname(d)!==d;d=path.dirname(d)){
   check(!/^(?:BaiduSync.*|OneDrive.*|Dropbox|iCloud Drive|Google Drive)$/i.test(path.basename(d))&&!fs.lstatSync(path.join(d,'.git'),{throwIfNoEntry:false}))
  }
  check(!state.protectedRoots.some(r=>contains(r,dir)||contains(dir,r)))
  check(p.roots.some(root=>!state.ambiguousRoots.includes(root)&&state.projects.filter(q=>q.roots.includes(root)).length===1&&
   !state.protectedRoots.some(r=>r!==root&&(contains(root,r)||contains(r,root)))))
 }
 const file=path.join(dir,'usage-optin.json')
 const before=fs.lstatSync(file,{throwIfNoEntry:false})?JSON.parse(text(file,262144)):{schema:1,enabled:[]}
 check(before.schema===1&&Array.isArray(before.enabled)&&Object.keys(before).length===2&&
  before.enabled.every(e=>typeof e.projectId==='string'&&typeof e.epoch==='string'&&Object.keys(e).length===2))
 check(before.enabled.some(e=>e.projectId===projectId&&e.epoch===p.epoch)!==enabled,'STALE')
 const rows=before.enabled.filter(e=>e.projectId!==projectId)
 if(enabled)rows.push({projectId,epoch:p.epoch})
 return {name:p.name,roots:p.roots,revision:state.revision,file,before,after:{schema:1,enabled:rows}}
}
export function saveUsage(args,plan){
 const lock=path.join(privateHome(),'state.lock')
 let handle
 try{handle=fs.openSync(lock,'wx',0o600)}catch{throw Error('BUSY')}
 try{
  check(JSON.stringify(usagePlan(args))===JSON.stringify(plan),'STALE')
  const tmp=plan.file+'.'+randomUUID()+'.tmp'
  fs.writeFileSync(tmp,JSON.stringify(plan.after),{flag:'wx',mode:0o600})
  try{fs.renameSync(tmp,plan.file)}finally{if(fs.existsSync(tmp))fs.unlinkSync(tmp)}
  return {saved:true}
 }finally{fs.closeSync(handle);fs.unlinkSync(lock)}
}
