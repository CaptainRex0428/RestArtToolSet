import {join} from 'node:path'
import {createHash} from 'node:crypto'
import {text,packageMeta} from './installed.mjs'
const valid=v=>{if(!v)throw Error('INVALID_MCP_INDEX')}
const sha=s=>createHash('sha256').update(s).digest('hex')
export const hosts=['turing-keeper','turing-sync','turing-manager','turing-mcp','turing-distill','turing-catalog','turing-export']
export function serverInfo(dir,id){
  valid(hosts.includes(id))
  const {version}=packageMeta(dir,id),server=id.replace('-','_'),entry='./'+id.slice(7)+'.mjs'
  const raw=JSON.parse(text(join(dir,'.mcp.json'),8192))
  valid(Object.keys(raw).length===1&&Object.keys(raw.mcpServers).length===1)
  const spec=raw.mcpServers[server]
  valid(spec?.command==='node'&&spec.cwd==='.'&&Object.keys(spec).length===3&&
    JSON.stringify(spec.args)===JSON.stringify([entry,'mcp']))
  const fingerprint=sha(JSON.stringify([id,version,raw,sha(text(join(dir,entry)).replaceAll('\r\n','\n'))]))
  return {server,entry,fingerprint}
}
export function serverIndex(dir,id,operations){
  const server=serverInfo(dir,id)
  valid(Array.isArray(operations)&&operations.length>0&&operations.length<=160)
  const ids=new Set()
  for(const op of operations){
    valid(Object.keys(op).length===3&&typeof op.id==='string'&&/^[a-z][a-z0-9_]{1,95}$/.test(op.id)&&
      !ids.has(op.id)&&typeof op.purpose==='string'&&op.purpose.trim()&&op.purpose.length<=2000&&
      typeof op.fingerprint==='string'&&/^[a-f0-9]{64}$/.test(op.fingerprint))
    ids.add(op.id)
  }
  return {...server,operations,fingerprint:sha(JSON.stringify([server,operations]))}
}
export function toolMetadata(rows){
  return rows.map(({id,name,version,kind,source,purpose,features,license})=>{
    const info={id,name,version,kind,source,purpose,features,license}
    return {...info,fingerprint:sha(JSON.stringify(info))}
  })
}
