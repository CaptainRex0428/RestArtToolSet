import {mapping,verifyWorkflows,projectTemplates} from './build-workflow-index.mjs'
import {buildIndex,checkedIndex} from './plugins/turing-sync/skill-index.mjs'
import fs from 'node:fs'
import os from 'node:os'
import {createHash} from 'node:crypto'
import {spawnSync} from 'node:child_process'
import {hosts,serverInfo,serverIndex,toolMetadata} from './plugins/turing-sync/registry-metadata.mjs'
import {solutionIndex} from './plugins/turing-sync/solutions-index.mjs'
import {tools} from './plugins/turing-catalog/tool-recipes.mjs'
import {validateRecord} from './plugins/turing-catalog/tool-store.mjs'
import path from 'node:path'
import {fileURLToPath} from 'node:url'

const root=fileURLToPath(new URL('.',import.meta.url))
const market=JSON.parse(fs.readFileSync(path.join(root,'.agents/plugins/marketplace.json'),'utf8'))
const update=process.argv.includes('--write')
const seen=new Set(),ops=new Set(),expectedTools=toolMetadata(tools.map(validateRecord))
const toolIds=new Set(expectedTools.map(t=>t.id))
if(toolIds.size!==expectedTools.length)throw Error('Duplicate tools')
function operations(dir,name){
  const {entry}=serverInfo(dir,name)
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'restart-index-'))
  try{
    const env={HOME:tmp,USERPROFILE:tmp,CODEX_HOME:tmp,APPDATA:tmp,LOCALAPPDATA:tmp,TMP:tmp,TEMP:tmp,
      SystemRoot:process.env.SystemRoot,GIT_ALLOW_PROTOCOL:'file',GIT_TERMINAL_PROMPT:'0',
      HTTP_PROXY:'http://127.0.0.1:1',HTTPS_PROXY:'http://127.0.0.1:1'}
    const input=JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/list'})+'\n'
    const child=spawnSync(process.execPath,[path.join(dir,entry),'mcp'],{cwd:tmp,env,input,windowsHide:true,encoding:'utf8',timeout:15000,maxBuffer:4000000})
    if(child.status!==0)throw Error('MCP inventory failed '+name)
    return JSON.parse(child.stdout).result.tools.map(tool=>{
      if(ops.has(tool.name))throw Error('Duplicate operation '+tool.name)
      ops.add(tool.name)
      return {id:tool.name,purpose:tool.description,fingerprint:createHash('sha256').update(JSON.stringify(tool)).digest('hex')}
    }).sort((a,b)=>a.id<b.id?-1:a.id===b.id?0:1)
  }finally{fs.rmSync(tmp,{recursive:true,force:true,maxRetries:3})}
}
for(const {name,source} of market.plugins){
  if(seen.has(name)||source?.source!=='local'||source.path!=='./plugins/'+name)throw Error('Invalid market entry')
  seen.add(name)
  if(!/^turing-[a-z0-9-]+$/.test(name))throw Error('Invalid package')
  const dir=path.join(root,'plugins',name)
  if(!fs.lstatSync(dir).isDirectory())throw Error(name)
  const file=path.join(dir,'skill-index.json')
  const current=fs.lstatSync(file,{throwIfNoEntry:false})
  if(current&&(!current.isFile()||current.nlink!==1))throw Error('Unsafe projection')
  const projection=buildIndex(dir)
  verifyWorkflows(dir,projection)
  if(hosts.includes(name))projection.mcp=serverIndex(dir,name,operations(dir,name))
  else{
    if(fs.existsSync(path.join(dir,'.mcp.json')))throw Error('Unregistered MCP')
    const pack=JSON.parse(fs.readFileSync(path.join(dir,'pack.json'),'utf8'))
    if(!Array.isArray(pack.tools)||new Set(pack.tools).size!==pack.tools.length||pack.tools.some(t=>!toolIds.has(t)))throw Error('Unregistered tool '+name)
    solutionIndex(dir)
  }
  if(name==='turing-catalog')projection.tools=expectedTools
  if(update)fs.writeFileSync(file,JSON.stringify(projection,null,2)+'\n')
  const index=checkedIndex(dir)
  if(JSON.stringify(index)!==JSON.stringify(projection))throw Error('Stale registration '+name)
  console.log(name,index.skills.length,'skills',index.skills.reduce((n,s)=>n+s.files.length,0),'linked files')
}

if(Object.keys(mapping).some(id=>!seen.has(id)))throw Error('Missing workflow package')
if(hosts.some(id=>!seen.has(id)))throw Error('Missing base package')
console.log(projectTemplates(),'public workflow templates')
