import {test} from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import {spawnSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {crc32,inflateSync} from 'node:zlib'
import {createHash} from 'node:crypto'
import {checkedIndex} from '../plugins/turing-sync/skill-index.mjs'

const root=fileURLToPath(new URL('../',import.meta.url))
const json=file=>JSON.parse(fs.readFileSync(file,'utf8'))
const packages=json(path.join(root,'.agents/plugins/marketplace.json')).plugins
const chinese=(text,label)=>assert.match(text,/\p{Script=Han}/u,label)

test('marketplace: every package ships distinct local PNGs for the card and composer',()=>{
 const seen=new Set()
 for(const {name} of packages){
  const dir=path.join(root,'plugins',name)
  const ui=json(path.join(dir,'.codex-plugin/plugin.json')).interface
  assert.match(ui.brandColor,/^#[a-f0-9]{6}$/i,name)
  for(const [key,file,size] of [['logo','icon',256],['composerIcon','composer',64]]){
   const label=name+' '+key
   assert.equal(ui[key],'./assets/'+file+'.png',label)
   const asset=path.join(dir,ui[key])
   assert.ok(fs.lstatSync(asset).isFile(),label)
   const png=fs.readFileSync(asset)
   assert.ok(png.length<=2_000_000,label)
   assert.equal(png.subarray(0,16).toString('hex'),'89504e470d0a1a0a0000000d49484452',label)
   assert.equal(png.readUInt32BE(16),size,label)
   assert.equal(png.readUInt32BE(20),size,label)
   const blocks=[]
   for(let pos=8;pos<png.length;){
    const end=pos+8+png.readUInt32BE(pos)
    const kind=png.toString('ascii',pos+4,pos+8)
    assert.equal(crc32(png.subarray(pos+4,end)),png.readUInt32BE(end),label)
    if(kind==='IDAT')blocks.push(png.subarray(pos+8,end))
    pos=end+4
    if(pos===png.length)assert.equal(kind,'IEND',label)
   }
   const data=inflateSync(Buffer.concat(blocks),{maxOutputLength:size*(size*8+8)})
   assert.ok(data.length>size,label)
   const hash=createHash('sha256').update(data).digest('hex')
   assert.ok(!seen.has(hash),label+' duplicates an existing image')
   seen.add(hash)
  }
 }
})

test('marketplace: only packages with real skills offer Chinese starter prompts',()=>{
 for(const {name} of packages){
  const dir=path.join(root,'plugins',name)
  const card=json(path.join(dir,'.codex-plugin/plugin.json'))
  chinese(card.description,name)
  chinese(card.interface.shortDescription,name)
  if('longDescription' in card.interface)chinese(card.interface.longDescription,name)
  const index=checkedIndex(dir)
  const prompts=card.interface?.defaultPrompt
  assert.doesNotMatch([card.description,card.interface.shortDescription,card.interface.longDescription,...(prompts??[])].join('\n'),/预览/,name)
  if(!index.skills.length){
   assert.equal(prompts,undefined,name)
   continue
  }
  assert.ok(Array.isArray(prompts)&&prompts.length>0,name)
  assert.equal(new Set(prompts).size,prompts.length,name)
  for(const prompt of prompts)chinese(prompt,name)
  for(const skill of index.skills){
   chinese(skill.description,skill.skillId)
   const folder=path.join(dir,'skills',skill.skillId)
   assert.ok(fs.statSync(path.join(folder,'SKILL.md')).isFile())
   const yaml=path.join(folder,'agents/openai.yaml')
   if(fs.existsSync(yaml)){
    const content=fs.readFileSync(yaml,'utf8')
    chinese(content.match(/^\s*short_description:[ \t]*(.+)$/m)?.[1],skill.skillId)
    const match=content.match(/^\s*default_prompt:\s*(.+)$/m)
    if(match)chinese(match[1],skill.skillId)
   }
  }
 }
})

test('marketplace: local MCP tool descriptions are Chinese and server versions match plugin manifests',t=>{
 const temp=fs.realpathSync.native(os.tmpdir()),home=fs.mkdtempSync(path.join(temp,'prompt-check-'))
 t.after(()=>{assert.equal(path.dirname(home),temp);fs.rmSync(home,{recursive:true,force:true})})
 for(const {name} of packages){
  const cwd=path.join(root,'plugins',name),file=path.join(cwd,'.mcp.json')
  if(!fs.existsSync(file))continue
  for(const server of Object.values(json(file).mcpServers)){
   assert.equal(server.command,'node')
   assert.match(server.args[0],/^\.\/[a-z-]+\.mjs$/)
   assert.deepEqual(server.args.slice(1),['mcp'])
   const input=['initialize','tools/list'].map((method,id)=>JSON.stringify({jsonrpc:'2.0',id:id+1,method,params:{}})).join('\n')+'\n'
   const child=spawnSync(process.execPath,server.args,{cwd,input,encoding:'utf8',windowsHide:true,timeout:5000,
    env:{HOME:home,USERPROFILE:home,CODEX_HOME:home,SystemRoot:process.env.SystemRoot}})
   assert.equal(child.status,0,name)
   const [init,list]=child.stdout.trim().split(/\r?\n/).map(line=>JSON.parse(line).result)
   assert.equal(init.serverInfo.version,json(path.join(cwd,'.codex-plugin/plugin.json')).version,name)
   assert.ok(list.tools.length,name)
   for(const tool of list.tools)chinese(tool.description,tool.name)
  }
 }
})
