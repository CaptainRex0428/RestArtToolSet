// Shared with the MCP host. Verify the plain pinned Git tree, not repository metadata.
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import {createHash} from 'node:crypto'
import {fold,text} from './installed.mjs'

export const crayon=Object.freeze({
 id:'crayon-humans',version:'0.1.0',source:'https://github.com/hyp3rclaw/crayon-humans',
 commit:'ecaa46b1ecac1da9aa24472ba515ad17c90b91c9',tree:'34be0662d46aa4f1f069293b1feb8f4228bb9846',
 files:737,dirs:49,bytes:297114176,maxFile:13793942
})
const stat=p=>fs.lstatSync(p,{throwIfNoEntry:false})
const valid=ok=>{if(!ok)throw Error('CRAYON_UNVERIFIED')}
export function toolPath(input){
 if(typeof input!=='string')return input
 const dir=process.platform==='win32'?input.replaceAll('/',path.sep):input
 const base=dir.endsWith(path.sep)?dir.slice(0,-1):dir
 valid(path.isAbsolute(base)&&path.parse(base).root!==base&&fold(path.resolve(base))===fold(base)&&!/^[/\\]{2}/.test(base))
 return base
}
function directory(dir){
 valid(typeof dir==='string'&&path.isAbsolute(dir)&&!/^[/\\]{2}/.test(dir)&&
   path.parse(dir).root!==dir&&fold(path.resolve(dir))===fold(dir))
 for(let p=dir;path.dirname(p)!==p;p=path.dirname(p))valid(stat(p)?.isDirectory())
 valid(fold(fs.realpathSync.native(dir))===fold(dir))
}
function gitObject(type,body){
 return createHash('sha1').update(type+' '+body.length+'\0').update(body).digest()
}
export function verifyCrayon(dir){
 directory(dir)
 let files=0,dirs=0,bytes=0
 function visit(parent,depth){
  valid(depth<=20)
  const names=fs.readdirSync(parent)
  valid(names.length>0&&names.length<=crayon.files+crayon.dirs)
  const rows=[]
  for(const name of names){
   valid(name.toLowerCase()!=='.git'&&!/[\x00-\x1f\\/:]/.test(name))
   const file=path.join(parent,name),s=fs.lstatSync(file)
   if(s.isDirectory()){
    valid(++dirs<=crayon.dirs)
    rows.push([Buffer.from(name+'/'),'40000 '+name,visit(file,depth+1)])
   }else{
    valid(s.isFile()&&s.nlink===1&&s.size<=crayon.maxFile&&++files<=crayon.files&&(bytes+=s.size)<=crayon.bytes)
    const data=fs.readFileSync(file)
    valid(data.length===s.size)
    rows.push([Buffer.from(name),'100644 '+name,gitObject('blob',data)])
   }
  }
  rows.sort((a,b)=>Buffer.compare(a[0],b[0]))
  return gitObject('tree',Buffer.concat(rows.flatMap(([,header,id])=>[Buffer.from(header+'\0'),id])))
 }
 valid(visit(dir,0).toString('hex')===crayon.tree&&files===crayon.files&&dirs===crayon.dirs&&bytes===crayon.bytes)
 const meta=JSON.parse(text(path.join(dir,'package.json'),65536))
 valid(meta.name===crayon.id&&meta.version===crayon.version)
 return crayon.tree
}
export function crayonStatus(projectRoot){
 try{
  const cfg=path.join(os.homedir(),'.turing')
  if(stat(cfg))directory(cfg)
  valid(!stat(path.join(cfg,'root-move.lock')))
  const binding=path.join(cfg,'bindings.json')
  const raw=process.env.TOOLS_ROOT||(stat(binding)&&JSON.parse(text(binding,65536)).TOOLS_ROOT)
  const base=toolPath(raw)
  if(!base)return {status:'unbound'}
  directory(base)
  const dir=path.join(base,crayon.id)
  if(projectRoot)for(const [a,b] of [[dir,projectRoot],[projectRoot,dir]]){
   const rel=path.relative(a,b)
   valid(path.isAbsolute(rel)||rel==='..'||rel.startsWith('..'+path.sep))
  }
  if(!stat(dir))return {status:'missing'}
  verifyCrayon(dir)
  return {status:'ready',dir}
 }catch{return {status:'unverified'}}
}
