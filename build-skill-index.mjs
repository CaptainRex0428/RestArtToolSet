import {buildIndex,checkedIndex} from './plugins/turing-sync/skill-index.mjs'
import fs from 'node:fs'
import path from 'node:path'
import {fileURLToPath} from 'node:url'

const root=fileURLToPath(new URL('.',import.meta.url))
const market=JSON.parse(fs.readFileSync(path.join(root,'.agents/plugins/marketplace.json'),'utf8'))
const update=process.argv.includes('--write')
for(const {name} of market.plugins){
  if(!/^turing-[a-z0-9-]+$/.test(name))throw Error('Invalid package')
  const dir=path.join(root,'plugins',name)
  if(!fs.lstatSync(dir).isDirectory())throw Error(name)
  const file=path.join(dir,'skill-index.json')
  const current=fs.lstatSync(file,{throwIfNoEntry:false})
  if(current&&(!current.isFile()||current.nlink!==1))throw Error('Unsafe projection')
  if(update)fs.writeFileSync(file,JSON.stringify(buildIndex(dir),null,2)+'\n')
  const index=checkedIndex(dir)
  console.log(name,index.skills.length,'skills',index.skills.reduce((n,s)=>n+s.files.length,0),'linked files')
}
