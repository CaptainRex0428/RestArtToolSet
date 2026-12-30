import fs from 'node:fs'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import {solutionIndex} from './plugins/turing-sync/solutions-index.mjs'

const here=fileURLToPath(new URL('.',import.meta.url))
const market=JSON.parse(fs.readFileSync(path.join(here,'.agents/plugins/marketplace.json'),'utf8'))
const write=process.argv.includes('--write')
for(const {name} of market.plugins){
  if(!/^turing-[a-z0-9-]+$/.test(name))throw Error('Invalid package')
  const dir=path.join(here,'plugins',name)
  if(!fs.lstatSync(dir).isDirectory())throw Error(name)
  const index=solutionIndex(dir,{write})
  if(!index)continue
  if(index.pluginId!==name)throw Error('Package mismatch')
  console.log(name,index.solutions.length,'solutions')
}
