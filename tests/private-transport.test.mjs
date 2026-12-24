import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {createPrivateTransport,readPrivate,writePrivate,validateTarget} from '../plugins/turing-sync/private-transport.mjs'

const file='restart-settings-v1.json'
const doc=(version=1)=>({schema:1,version,preferences:{theme:'light',language:'zh',packages:['turing-keeper'],items:[]},
  projects:[{projectId:'demo',name:'Studio',packages:['turing-sync'],items:[]}],tombstones:[]})
const target={type:'git',url:'https://github.com/example-workspace/isolated-settings.git'}
const dav={type:'webdav',url:'https://storage.example.net/vault/'}
const s3={type:'s3',url:'https://test-bucket.example.net/team/',region:'us-west-1'}
function temp(t){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'private-mirror-'))
  t.after(()=>{
    assert.equal(path.dirname(dir),path.resolve(os.tmpdir()))
    assert.ok(path.basename(dir).startsWith('private-mirror-'))
    fs.rmSync(dir,{recursive:true,force:true})
  })
  return dir
}
test('Local folder: empty read is inert, stale writer and mirrored conflict files are blocked',async t=>{
  const dir=temp(t), folder=path.join(dir,'a'), peer=path.join(dir,'b')
  fs.mkdirSync(folder)
  fs.mkdirSync(peer)
  const a={type:'folder',folder}, b={type:'folder',folder:peer}
  assert.deepEqual(await readPrivate(a),{etag:null,data:null})
  assert.deepEqual(fs.readdirSync(folder),[])
  const first=await writePrivate(a,{etag:null,data:doc()})
  assert.deepEqual(fs.readdirSync(folder),[file])
  assert.deepEqual(await readPrivate(a),{...first,data:doc()})
  fs.copyFileSync(path.join(folder,file),path.join(peer,file))
  const snap=await readPrivate(b)
  assert.equal(snap.etag,first.etag)
  const changed=await writePrivate(b,{etag:snap.etag,data:doc(2)})
  assert.notEqual(changed.etag,snap.etag)
  fs.copyFileSync(path.join(peer,file),path.join(folder,file))
  await assert.rejects(writePrivate(a,{etag:first.etag,data:doc(3)}),/PRIVATE_CONFLICT/)
  assert.equal((await readPrivate(a)).data.version,2)
  fs.writeFileSync(path.join(folder,file+'.lock'),'')
  await assert.rejects(writePrivate(a,{etag:changed.etag,data:doc(3)}),/PRIVATE_CONFLICT/)
  fs.unlinkSync(path.join(folder,file+'.lock'))
  fs.writeFileSync(path.join(folder,'restart-settings-v1 (conflicted copy).json'),'{}')
  await assert.rejects(readPrivate(a),/PRIVATE_CONFLICT/)
  await assert.rejects(writePrivate(a,{etag:changed.etag,data:doc(3)}),/PRIVATE_CONFLICT/)
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(folder,file))),doc(2))
})
test('Local folder: reject links, hardlinks, malformed or oversized data, git and machine fields',async t=>{
  const dir=temp(t), folder=path.join(dir,'vault'), f=path.join(folder,file)
  const t1={type:'folder',folder}
  await assert.rejects(readPrivate(t1),/PRIVATE_OFFLINE/)
  assert.equal(fs.existsSync(folder),false)
  fs.mkdirSync(folder)
  fs.writeFileSync(f,'not-json')
  await assert.rejects(readPrivate(t1),/PRIVATE_INVALID/)
  fs.writeFileSync(f,'x'.repeat(1_000_001))
  await assert.rejects(readPrivate(t1),/PRIVATE_SIZE/)
  fs.writeFileSync(f,JSON.stringify(doc()))
  fs.linkSync(f,path.join(dir,'outside'))
  await assert.rejects(readPrivate(t1),/PRIVATE_UNSAFE/)
  fs.symlinkSync(folder,path.join(dir,'alias'),'junction')
  assert.throws(()=>validateTarget({...t1,folder:path.join(dir,'alias')}),/PRIVATE_UNSAFE/)
  fs.mkdirSync(path.join(dir,'.git'))
  await assert.rejects(readPrivate(t1),/PRIVATE_UNSAFE/)
  for(const input of [{...doc(),token:'credential'}, {...doc(),projects:[{...doc().projects[0],roots:['/machine']}]},
    {...doc(),preferences:{key:'secret'}}]){
    await assert.rejects(writePrivate(t1,{etag:null,data:input}),/PRIVATE_INVALID/)
  }
  assert.throws(()=>validateTarget({type:'folder',folder:path.parse(folder).root}),/PRIVATE_UNSAFE/)
})
test('Target validation rejects executable options, public Hub, aliases and credential-bearing URLs',()=>{
  for(const bad of [null,{}, {...dav,command:'abc'}, {...s3,region:'bad\nname'}, {...s3,secret:'x'},
    {...target,url:'https://github.com/owner/a.github.io.git'}, {...target,url:'https://github.com/a/RestArtToolSet'},
    {...target,url:'https://github.com/a/other?token=x'}, {...target,url:'git@github.com:owner/repo'},
    ...['http://example.org','https://example.org?x','https://user@example.org','https://example.org/#file',
      'https://example.org/a/../b','https://example.org/%2e%2e','https://example.org/a%2fb',
      'https://example.org/a%252fb','https://127.0.0.1:8000/','https://foo.github.io/'].map(url=>({...dav,url}))])
    assert.throws(()=>validateTarget(bad),/PRIVATE_(UNSAFE|NOT_PRIVATE)/)
  assert.deepEqual(validateTarget({...dav,url:'https://storage.example.net/vault'}),dav)
  assert.equal(validateTarget(target).url,target.url.slice(0,-4))
})
test('GitHub Contents: only private repositories, revalidate on write, use blob SHA, reject stale updates',async()=>{
  let current,visibility='private',branch='main',writes=0
  const request=async({url,method,headers,body})=>{
    assert.equal(headers.Authorization,'Bearer example-test')
    assert.ok(url.startsWith('https://api.github.com/repos/example-workspace/isolated-settings'))
    if(!url.includes('/contents/'))return {status:200,body:JSON.stringify({
      full_name:'example-workspace/isolated-settings',private:visibility==='private',visibility,default_branch:branch})}
    assert.ok(url.includes('/contents/.restart-toolset/'+file))
    if(method==='GET')return current?{status:200,body:JSON.stringify(current)}:{status:404}
    const input=JSON.parse(body)
    assert.equal(input.branch,branch)
    if(input.sha!==current?.sha)return {status:409}
    writes++
    current={encoding:'base64',content:input.content,sha:String(writes).repeat(40),
      path:'.restart-toolset/'+file,type:'file'}
    return {status:201,body:JSON.stringify({content:current})}
  }
  const tx=createPrivateTransport({env:{RTA_PRIVATE_GITHUB_TOKEN:'example-test'},request})
  assert.equal((await tx.readPrivate(target)).data,null)
  const first=await tx.writePrivate(target,{etag:null,data:doc()})
  assert.deepEqual(await tx.readPrivate(target),{...first,data:doc()})
  await tx.writePrivate(target,{etag:first.etag,data:doc(2)})
  await assert.rejects(tx.writePrivate(target,{etag:first.etag,data:doc(3)}),/PRIVATE_CONFLICT/)
  visibility='public'
  await assert.rejects(tx.writePrivate(target,{etag:current.sha,data:doc(3)}),/PRIVATE_NOT_PRIVATE/)
  visibility='private'
  branch='codex/knowledge'
  await assert.rejects(tx.readPrivate(target),/PRIVATE_NOT_PRIVATE/)
  assert.equal(writes,2)
})
test('Remote adapters never retry or follow redirects. Errors never include returned credentials',async()=>{
  let calls=0
  const env={RTA_PRIVATE_DAV_URL:dav.url,RTA_PRIVATE_DAV_USER:'trial',RTA_PRIVATE_DAV_PASSWORD:'fixture-password'}
  for(const [status,problem] of [[301,'PRIVATE_TRANSPORT'],[401,'PRIVATE_AUTH'],[500,'PRIVATE_TRANSPORT'],
    [412,'PRIVATE_CONFLICT'],[200,'PRIVATE_ETAG'],[0,'PRIVATE_TRANSPORT']]){
    const tx=createPrivateTransport({env,request:async()=>{
      calls++
      if(!status)throw Error('fixture-password')
      return {status,headers:{location:'https://other.invalid'},body:'fixture-password'}
    }})
    await assert.rejects(tx.readPrivate(dav),{message:problem})
  }
  assert.equal(calls,6)
  const tx=createPrivateTransport({env,request:async()=>{calls++}})
  await assert.rejects(tx.readPrivate({...dav,url:'https://other.example.org/vault/'}),/PRIVATE_CREDENTIALS/)
  await assert.rejects(tx.readPrivate(target),/PRIVATE_CREDENTIALS/)
  assert.equal(calls,6)
})
test('WebDAV: create-only initial PUT, compare tags, reject weak validators and detect races',async()=>{
  let body,etag,puts=0
  const env={RTA_PRIVATE_DAV_URL:dav.url,RTA_PRIVATE_DAV_USER:'fixture',RTA_PRIVATE_DAV_PASSWORD:'pass'}
  const request=async req=>{
    assert.equal(req.url,dav.url+file)
    assert.equal(req.headers.Authorization,'Basic '+Buffer.from('fixture:pass').toString('base64'))
    if(req.method==='GET'){
      if(req.headers['If-Match']&&req.headers['If-Match']!==etag)return {status:412}
      return {status:body?200:404,body,etag}
    }
    if(!body)assert.equal(req.headers['If-None-Match'],'*')
    else if(req.headers['If-Match']!==etag)return {status:412}
    body=req.body
    etag='"rev-'+(++puts)+'"'
    return {status:puts===1?201:204}
  }
  const tx=createPrivateTransport({env,request})
  assert.equal((await tx.readPrivate(dav)).etag,null)
  const first=await tx.writePrivate(dav,{etag:null,data:doc()})
  assert.deepEqual(await tx.readPrivate(dav),{...first,data:doc()})
  const next=await tx.writePrivate(dav,{etag:first.etag,data:doc(2)})
  assert.notEqual(first.etag,next.etag)
  await assert.rejects(tx.writePrivate(dav,{etag:first.etag,data:doc(3)}),/PRIVATE_CONFLICT/)
  await assert.rejects(tx.writePrivate(dav,{etag:'*',data:doc(3)}),/PRIVATE_ETAG/)
  etag='W/"weak"'
  await assert.rejects(tx.readPrivate(dav),/PRIVATE_ETAG/)
  const ignored=createPrivateTransport({env,request:async r=>{
    assert.equal(r.method,'GET')
    return {status:200,etag:'"tag"',body}
  }})
  await assert.rejects(ignored.writePrivate(dav,{etag:'"tag"',data:doc(3)}),/PRIVATE_ETAG/)
  assert.equal(puts,2)
})
test('S3: curl signs through stdin only, honors region, conditional requests and version gate',async()=>{
  const env={RTA_PRIVATE_S3_URL:s3.url,AWS_ACCESS_KEY_ID:'fake-access',AWS_SECRET_ACCESS_KEY:'fake-secret',AWS_SESSION_TOKEN:'fake-session'}
  let writes=0
  const curl=async(args,stdin)=>{
    if(args.includes('--version'))return Buffer.from('curl 8.7.1 test')
    assert.ok(!args.includes('--location') && args[0]==='-q')
    assert.doesNotMatch(args.join(' '),/fake-|team|projects/)
    assert.match(stdin,/aws-sigv4 = "aws:amz:us-west-1:s3"/)
    assert.match(stdin,/user = "fake-access:fake-secret"/)
    assert.match(stdin,/x-amz-security-token: fake-session/)
    if(stdin.includes('request = "PUT"')){
      if(writes===0)assert.match(stdin,/If-None-Match: \*/)
      else if(!stdin.includes('If-Match: \\"tag-1\\"'))return Buffer.from('\n412\t')
      const encoded=stdin.split('\n').find(line=>line.startsWith('data-binary = ')).slice(14)
      assert.deepEqual(JSON.parse(JSON.parse(encoded)),doc(writes+1))
      writes++
      return Buffer.from('\n200\t"tag-'+writes+'"')
    }
    if(stdin.includes('If-Match:'))return Buffer.from('\n412\t')
    return writes?Buffer.from(JSON.stringify(doc(writes))+'\n200\t"tag-'+writes+'"'):Buffer.from('\n404\t')
  }
  const tx=createPrivateTransport({env,curl})
  assert.equal((await tx.readPrivate(s3)).etag,null)
  const first=await tx.writePrivate(s3,{etag:null,data:doc()})
  assert.deepEqual(await tx.readPrivate(s3),{...first,data:doc()})
  await tx.writePrivate(s3,{etag:first.etag,data:doc(2)})
  await assert.rejects(tx.writePrivate(s3,{etag:'"other"',data:doc(3)}),/PRIVATE_CONFLICT/)
  await assert.rejects(tx.readPrivate({...s3,url:'https://different.invalid'}),/PRIVATE_CREDENTIALS/)
  const noDriver=createPrivateTransport({env,curl:async()=>Buffer.from('curl 7.1.0')})
  await assert.rejects(noDriver.readPrivate(s3),/PRIVATE_DRIVER/)
  assert.equal(writes,2)
})
