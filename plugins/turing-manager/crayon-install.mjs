// This installer accepts no repository, destination, command, or revision from the request.
import fs from 'node:fs'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import {execFile} from 'node:child_process'
import {createHash,randomUUID} from 'node:crypto'
import {crayon,verifyCrayon,crayonStatus} from './crayon-source.mjs'
import {folder,stat,lock,check} from './tool-store.mjs'
import {toolRoot} from './installation-state.mjs'
import {fold} from './installed.mjs'
import {gitPath} from './update-source.mjs'

const valid=ok=>check(ok,'INSTALL_VERIFY')
const {join}=path
// A digest of the pinned source identity, not a fabricated archive hash.
export const crayonPin=Object.freeze({entry:'package.json',format:'git-tree',bytes:crayon.bytes,
 sha256:createHash('sha256').update([crayon.source,crayon.commit,crayon.tree].join('\n')).digest('hex')})

export function crayonFiles(list){
 const rows=list.toString('utf8').split('\0')
 valid(rows.pop()===''&&rows.length===crayon.files)
 const names=new Set()
 let total=0
 const files=rows.map(line=>{
  const m=/^100644 blob ([a-f0-9]{40}) +(\d+)\t(.+)$/.exec(line)
  valid(m&&m[3].length<=230&&m[3].split('/').every(p=>p&&!/^(?:\.{1,2}|\.git|con|prn|aux|nul|com\d|lpt\d)$/i.test(p)&&
   !/[. ]$|[\x00-\x1f\x7f<>:"\\|?*]/.test(p)))
  const size=Number(m[2]),name=m[3].normalize('NFC').toLowerCase()
  valid(size<=crayon.maxFile&&!names.has(name))
  names.add(name)
  total+=size
  return {file:m[3],oid:m[1],size}
 })
 valid(total===crayon.bytes)
 return files
}

export async function stageCrayon(dest){
 const base=toolRoot()
 valid(path.dirname(dest)===base&&/^\.restart-stage-[a-f0-9-]{36}$/.test(path.basename(dest))&&!stat(dest))
 const exe=gitPath()
 const temp=fs.mkdtempSync(join(base,'.restart-crayon-'))
 const repo=join(temp,'objects.git'),empty=join(temp,'empty')
 const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>/^(PATH|SystemRoot|WINDIR|TMP|TEMP|TMPDIR)$/i.test(k)))
 Object.assign(env,{HOME:empty,USERPROFILE:empty,GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:join(empty,'gitconfig'),
   GIT_ALLOW_PROTOCOL:'https',GIT_TERMINAL_PROMPT:'0',GCM_INTERACTIVE:'never',GIT_LFS_SKIP_SMUDGE:'1',LC_ALL:'C'})
 const git=(args,input)=>new Promise((resolve,reject)=>{
  const child=execFile(exe,['-c','core.hooksPath='+empty,'-c','credential.helper=','-c','http.followRedirects=false',
    '-c','fetch.fsckObjects=true','-c','gc.auto=0',...args],{cwd:repo,env,encoding:'buffer',timeout:300000,
    maxBuffer:40_000_000,windowsHide:true},(e,out)=>e?reject(Error(args[0]==='fetch'?'INSTALL_DOWNLOAD':'INSTALL_VERIFY')):resolve(out))
  child.stdin.on('error',()=>reject(Error('INSTALL_VERIFY')))
  child.stdin.end(input)
 })
 try{
  fs.mkdirSync(empty)
  fs.mkdirSync(repo)
  await git(['init','--bare','--object-format=sha1','--template='+empty,'.'])
  await git(['fetch','--no-tags','--no-recurse-submodules','--depth=1',crayon.source+'.git',crayon.commit])
  valid((await git(['rev-parse','FETCH_HEAD','FETCH_HEAD^{tree}'])).toString().trim()===crayon.commit+'\n'+crayon.tree)
  const files=crayonFiles(await git(['ls-tree','-r','-l','-z',crayon.tree]))
  valid(toolRoot()===base)
  fs.mkdirSync(dest,{mode:0o700})
  for(let i=0;i<files.length;){
   const batch=[]
   let sum=0
   while(i<files.length&&sum+files[i].size<32_000_000){
    sum+=files[i].size
    batch.push(files[i++])
   }
   const data=await git(['cat-file','--batch'],batch.map(r=>r.oid+'\n').join(''))
   let offset=0
   for(const {file,oid,size} of batch){
    const header=Buffer.from(oid+' blob '+size+'\n')
    valid(data.subarray(offset,offset+header.length).equals(header))
    offset+=header.length
    const body=data.subarray(offset,offset+size)
    offset+=size
    valid(body.length===size&&data[offset++]===10)
    const target=join(dest,file)
    fs.mkdirSync(path.dirname(target),{recursive:true,mode:0o700})
    folder(path.dirname(target))
    fs.writeFileSync(target,body,{flag:'wx',mode:0o600})
   }
   valid(offset===data.length)
  }
  verifyCrayon(dest)
 }finally{
  if(path.dirname(temp)===base&&folder(temp)&&/^\.restart-crayon-[a-z0-9]{6}$/i.test(path.basename(temp)))fs.rmSync(temp,{recursive:true})
 }
}

async function main(args){
 if(args.length===1&&args[0]==='verify'){
  const {status}=crayonStatus()
  if(status!=='ready')process.exitCode=1
  return {status,id:crayon.id,version:crayon.version,tree:crayon.tree}
 }
 valid(args.length===2&&args[0]==='install'&&args[1]==='--confirm='+crayon.commit)
 const base=toolRoot(),dir=join(base,crayon.id),stage=join(base,'.restart-stage-'+randomUUID())
 const release=lock(join(base,'.restart-crayon.lock'))
 try{
  if(stat(dir))return {status:'reused',tree:verifyCrayon(dir)}
  await stageCrayon(stage)
  valid(toolRoot()===base&&!stat(dir))
  fs.renameSync(stage,dir)
  return {status:'installed',tree:verifyCrayon(dir)}
 }finally{
  try{if(stat(stage)&&path.dirname(stage)===base&&folder(stage))fs.rmSync(stage,{recursive:true})}
  finally{release()}
 }
}
if(process.argv[1]&&fold(path.resolve(process.argv[1]))===fold(fileURLToPath(import.meta.url))){
 main(process.argv.slice(2)).then(out=>console.log(JSON.stringify(out))).catch(e=>{
  console.error(JSON.stringify({error:/^(INSTALL_[A-Z_]+|CRAYON_UNVERIFIED|GIT|UNSAFE_DIRECTORY)$/.test(e.message)?e.message:'INSTALL_FAILED'}))
  process.exitCode=1
 })
}
