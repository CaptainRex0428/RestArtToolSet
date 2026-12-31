import {encodeHub} from '../plugins/turing-sync/hub-git.mjs'
import {test} from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {PassThrough} from 'node:stream'
import {EventEmitter} from 'node:events'
import child from 'node:child_process'
import {hubAddress} from '../plugins/turing-sync/hub-address.mjs'
import {profileFor} from '../plugins/turing-sync/hub-profile.mjs'
import {bootstrapFolder,probeFolder,withFolder} from '../plugins/turing-sync/hub-folder.mjs'

test('SFTP bounds the canonical URL before a profile can become unreadable',()=>{
  const base=os.tmpdir(),key=path.join(base,'key')
  const profile=url=>profileFor(base,url,key,'sftp')
  const prefix='sftp://u@example.org/'
  assert.throws(()=>profile(prefix+'笔'.repeat(144)+'/'+'录'.repeat(144)),/SFTP_TARGET/)
  const url=prefix+'笔'.repeat(74)+'/'+'录'.repeat(74)+'/'+'库'.repeat(74)
  const exact=url+'x'.repeat(2048-encodeURI(url+'/').length)
  const saved=profile(exact)
  assert.equal(saved.url.length,2048)
  assert.deepEqual(profile(saved.url),saved)
  assert.throws(()=>profile(exact+'x'),/SFTP_TARGET/)
})

const u=n=>{const b=Buffer.alloc(4);b.writeUInt32BE(n);return b}
const str=s=>Buffer.concat([u(Buffer.byteLength(s)),Buffer.from(s)])
const attr=(isDir,size=0)=>Buffer.concat([u(5),u(0),u(size),u(isDir?0x4000:0x8000)])
function fake(t){
  const files=new Map(),dir='/notes',state={files,starts:0,renames:0}
  t.mock.method(child,'spawn',(cmd,args,opts)=>{
    state.starts++
    assert.ok(args.includes('StrictHostKeyChecking=yes')&&args.includes('IdentityAgent=none'))
    assert.deepEqual(args.slice(-3),['-s','writer@nas.invalid','sftp'])
    assert.ok(!opts.shell)
    assert.equal(fs.readFileSync(path.join(opts.cwd,'known_hosts'),'utf8'),'[nas.invalid]:2222 ssh-ed25519 '+'a'.repeat(44)+'\n')
    const stdin=new PassThrough(),stdout=new PassThrough()
    stdin.on('data',p=>{
      const type=p[4],id=p.subarray(5,9)
      const send=(kind,...parts)=>{
        const payload=Buffer.concat([Buffer.from([kind]),id,...parts])
        stdout.write(u(payload.length))
        stdout.write(payload)
      }
      const status=code=>send(101,u(code))
      if(type===1)return state.unsupported?send(2):send(2,str('posix-rename@openssh.com'),str('1'))
      let i=9
      const num=()=>{i+=4;return p.readUInt32BE(i-4)}
      const string=()=>{const size=num();i+=size;return p.subarray(i-size,i).toString()}
      const name=string()
      if(type===16)return send(104,u(1),str(state.redirect?'/other':name))
      if(type===7){
        if(name===dir&&state.failed)return status(state.failed)
        if(name===dir)return send(105,attr(!state.link))
        if(!files.has(name))return status(2)
        return send(105,attr(false,files.get(name).length))
      }
      if(type===11)return send(102,str(dir))
      if(type===12){
        const entries=[...files].map(([file,b])=>Buffer.concat([str(path.posix.basename(file)),str(''),attr(b===null,b?.length)]))
        if(!entries.length||state.listed){state.listed=false;return status(1)}
        state.listed=true
        return send(104,u(entries.length),...entries)
      }
      if(type===4)return status(0)
      if(type===14){if(files.has(name))return status(4);files.set(name,null);return status(0)}
      if(type===15||type===13){files.delete(name);return status(0)}
      if(type===3){
        const flags=num()
        if(flags!==1){assert.equal(flags,42);assert.ok(!files.has(name));files.set(name,Buffer.alloc(0))}
        return send(102,str(name))
      }
      if(type===6){
        const b=files.get(name)
        assert.equal(num(),0);assert.equal(num(),b.length)
        files.set(name,Buffer.concat([b,Buffer.from(string())]))
        return status(0)
      }
      if(type===5){
        const b=files.get(name)
        assert.equal(num(),0)
        const start=num(),len=num()
        return start>=b.length?status(1):send(103,str(b.subarray(start,start+len)))
      }
      if(type===18||type===200){
        const from=type===18?name:string(),to=string()
        if(type===200)assert.equal(name,'posix-rename@openssh.com')
        assert.equal(to,'/notes/hub.json')
        assert.ok(files.has(dir+'/.restart-hub.lock'))
        assert.equal(files.has(to),type===200)
        state.renames++
        files.set(to,files.get(from));files.delete(from)
        return status(0)
      }
      assert.fail('unexpected packet '+type)
    })
    return Object.assign(new EventEmitter(),{stdin,stdout,kill(){stdin.destroy();stdout.destroy()}})
  })
  return state
}

test('SFTP accepts only pinned subsystem sessions and verifies directory, exclusion, atomic rename and readback',async t=>{
  const base=fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()),'mock-hub-'))
  t.after(()=>fs.rmSync(base,{recursive:true,force:true}))
  const config={url:'sftp://writer@nas.invalid:2222/notes/',profile:'test',provider:'sftp',
    knownHostsPath:path.join(base,'hosts'),keyPath:path.join(base,'identity'),guard(){}}
  const state=fake(t)
  fs.writeFileSync(config.keyPath,'fixture')
  for(const bad of ['../bad','%2e%2e','dir%2fescape','a;bad','a\nb','dir/../test','*','hub.json'])
    assert.throws(()=>hubAddress(config.url+bad,'sftp'),/SFTP_TARGET/)
  await assert.rejects(probeFolder(config),/GIT_HOST_KEY/)
  assert.equal(state.starts,0)
  fs.writeFileSync(config.knownHostsPath,'[nas.invalid]:2222 ssh-ed25519 '+'a'.repeat(44)+'\n')
  for(const key of ['unsupported','link','redirect']){
    state[key]=true
    await assert.rejects(probeFolder(config),/SFTP_TARGET/)
    state[key]=false
  }
  state.failed=2
  await assert.rejects(probeFolder(config),/SFTP_DIRECTORY/)
  state.failed=3
  await assert.rejects(probeFolder(config),/SFTP_AUTH/)
  state.failed=0
  assert.equal((await probeFolder(config)).empty,true)
  state.files.set('/notes/unrelated',Buffer.from('preserve'))
  await assert.rejects(bootstrapFolder(config),/FOLDER_CONFLICT/)
  state.files.clear()
  await bootstrapFolder(config)
  assert.ok((await probeFolder(config)).hub)
  assert.equal(state.files.get('/notes/hub.json').toString(),encodeHub([]))
  await withFolder(config,async(head,items,push)=>{
    assert.equal((await push(items,config.guard)).head,head)
  })
  assert.equal(state.renames,2)
  assert.deepEqual([...state.files.keys()],['/notes/hub.json'])
})
