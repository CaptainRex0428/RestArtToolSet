// Run network Git with a live event loop. A timeout on spawnSync alone can
// leave ssh and index-pack running, holding the temporary repository open.
import {spawn,spawnSync} from 'node:child_process'
import path from 'node:path'
import {fileURLToPath} from 'node:url'

function stopTree(proc){
  if(!Number.isSafeInteger(proc.pid)||proc.pid<2||proc.exitCode!==null||proc.signalCode!==null)return false
  if(process.platform==='win32'){
    // Keep the live direct-child handle until taskkill returns. Never select
    // processes by name, account, command line or inherited user settings.
    const tool=path.join(process.env.SystemRoot,'System32','taskkill.exe')
    const result=spawnSync(tool,['/PID',String(proc.pid),'/T','/F'],{
      shell:false,windowsHide:true,stdio:'ignore',timeout:5000})
    if(result.status===0)return true
    proc.kill('SIGKILL')
    return false
  }
  // detached creates a new POSIX process group for exactly this invocation.
  try{process.kill(-proc.pid,'SIGKILL');return true}
  catch{proc.kill('SIGKILL');return false}
}

export function supervised(file,args,timeout=30000){
  return new Promise((resolve,reject)=>{
    const cmd=spawn(file,args,{detached:process.platform!=='win32',windowsHide:true,
      shell:false,stdio:['ignore','pipe','pipe']})
    const out=[],err=[]
    let size=0,code
    function stop(reason){
      if(code!==undefined)return
      code=reason
      if(!stopTree(cmd))code=125
      cmd.stdout.destroy()
      cmd.stderr.destroy()
    }
    const clock=setTimeout(()=>stop(124),timeout)
    for(const [pipe,chunks] of [[cmd.stdout,out],[cmd.stderr,err]]){
      pipe.on('data',chunk=>{
        size+=chunk.length
        if(size>4*1024*1024+65536)stop(1)
        else chunks.push(chunk)
      })
      pipe.on('error',()=>stop(1))
    }
    cmd.once('error',()=>{clearTimeout(clock);reject(Error('GIT_FAILED'))})
    cmd.once('close',status=>{
      clearTimeout(clock)
      resolve({status:code??(status===0?0:1),stdout:Buffer.concat(out),stderr:Buffer.concat(err)})
    })
  })
}

if(process.argv[1]===fileURLToPath(import.meta.url)){
  const [file,...args]=process.argv.slice(2)
  if(!path.isAbsolute(file)||!/^git(?:\.exe)?$/i.test(path.basename(file))||
    !['ls-remote','fetch','push'].includes(args[0]))throw Error('GIT_FAILED')
  const result=await supervised(file,args)
  process.stdout.write(result.stdout)
  process.stderr.write(result.stderr)
  process.exitCode=result.status
}
