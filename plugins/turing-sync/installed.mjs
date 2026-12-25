import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {createHash} from 'node:crypto'

const win=process.platform==='win32'
export const fold=p=>win?p.toLowerCase():p
const {join}=path
const exact=p=>path.isAbsolute(p)&&!/^[/\\]{2}/.test(p)&&fold(fs.realpathSync.native(p))===fold(path.resolve(p))
function read(p,max=2_000_000){
 const i=fs.lstatSync(p)
 if(!i.isFile()||i.nlink!==1||i.size>max||!exact(p))throw Error('SOURCE')
 return fs.readFileSync(p)
}
export function text(p,max){return read(p,max).toString('utf8').replace(/^\uFEFF/,'')}
export function fingerprint(root){
 const hash=createHash('sha256')
 let size=0,count=0
 function visit(dir,depth){
  if(depth>10||!exact(dir))throw Error('SOURCE')
  for(const n of fs.readdirSync(dir).sort()){
   const p=join(dir,n)
   if(++count>512)throw Error('SOURCE')
   const i=fs.lstatSync(p)
   if(i.isDirectory())visit(p,depth+1)
   else{
    const buf=read(p)
    if((size+=buf.length)>8_000_000)throw Error('SOURCE')
    hash.update(JSON.stringify([path.relative(root,p),buf.length])).update(buf)
   }
  }
 }
 visit(root,0)
 return hash.digest('hex')
}
const builtins=['turing-keeper','turing-sync','turing-manager','turing-mcp']
export const pluginId=id=>typeof id==='string'&&/^turing-[a-z][a-z0-9-]{0,39}$/.test(id)
export const versionOk=v=>typeof v==='string'&&/^(?:0|[1-9]\d{0,5})(?:\.(?:0|[1-9]\d{0,5})){2}$/.test(v)
export function packageMeta(source,id){
 if(!pluginId(id))throw Error('SOURCE')
 const meta=JSON.parse(text(join(source,'.codex-plugin/plugin.json'),65536))
 const req=JSON.parse(text(join(source,'requirements.json'),65536))
 if(meta.name!==id||!versionOk(meta.version)||req.schema!==1||req.plugin!==id||req.version!==meta.version)throw Error('SOURCE')
 if(builtins.includes(id)){
  read(join(source,id.slice(7)+'.mjs'))
  read(join(source,'.mcp.json'))
 }
 return meta
}
export function inventory(onlyIds){
 if(onlyIds!==undefined&&(!Array.isArray(onlyIds)||!onlyIds.length||!onlyIds.every(pluginId)))throw Error('SOURCE')
 const codex=process.env.CODEX_HOME||join(os.homedir(),'.codex')
 const cfg=join(codex,'config.toml')
 const catalog=join(codex,'.tmp/marketplaces/restart-toolset')
 let raw=''
 try{raw=text(cfg)}catch{if(fs.existsSync(cfg))throw Error('SOURCE')}
 const sections=raw.split(/(?=^\s*\[)/m)
 const market=sections.filter(s=>/^\s*\[marketplaces\.["']?restart-toolset["']?\]/.test(s))
 const literal=(s,k)=>s?.match(new RegExp('^\\s*'+k+'\\s*=\\s*["\\x27]([^"\\x27]+)["\\x27]\\s*(?:#.*)?$','m'))?.[1]
 const valid=market.length===1&&literal(market[0],'source_type')==='git'&&/^((https:\/\/github\.com\/|git@github\.com:)?CaptainRex0428\/RestArtToolSet)(\.git)?$/i.test(literal(market[0],'source'))&&['main',undefined].includes(literal(market[0],'ref'))
 let listing
 if(valid)try{listing=JSON.parse(text(join(catalog,'.agents/plugins/marketplace.json')))}catch{}
 const trusted=listing?.name==='restart-toolset'&&Array.isArray(listing?.plugins)&&listing.plugins.length<=32&&
  listing.plugins.every(p=>pluginId(p?.name)&&p.source?.source==='local'&&p.source.path==='./plugins/'+p.name&&
   p.policy?.installation==='AVAILABLE'&&p.policy.authentication==='ON_INSTALL')&&
  new Set(listing.plugins.map(p=>p.name)).size===listing.plugins.length
 const plugins=[...new Set([...builtins,...(trusted?listing.plugins.map(p=>p?.name).filter(pluginId):[])])]
 const rows=plugins.filter(id=>!onlyIds||onlyIds.includes(id)).map(id=>{
  const tables=sections.filter(s=>s.trimStart().startsWith('[plugins."'+id+'@restart-toolset"]'))
  const enabled=tables.length===1&&/^\s*enabled\s*=\s*true\s*(?:#.*)?$/m.test(tables[0])
  const marked=tables.length===1&&/^\s*enabled\s*=\s*false\s*# restart-toolset default-off\s*$/m.test(tables[0])
  const row={id,enabled,marked,status:tables.length?'unverified':'missing'}
  if(!trusted)return {...row,status:'unverified'}
  try{
   if(!listing.plugins.some(p=>p.name===id)){
    if(!tables.length)return row
    throw Error('SOURCE')
   }
   const source=join(catalog,'plugins',id)
   const meta=packageMeta(source,id)
   row.version=meta.version
   row.hash=fingerprint(source)
   if(tables.length===0)return row
   const cache=join(codex,'plugins/cache/restart-toolset',id,meta.version)
   if(fingerprint(cache)!==row.hash||tables.length!==1||!/^\s*enabled\s*=\s*(true|false)\s*(?:#.*)?$/m.test(tables[0]))throw Error()
   row.file=join(cache,id.slice(7)+'.mjs')
   if(builtins.includes(id))read(row.file)
   row.status=enabled?'ready':'disabled'
  }catch{row.status='unverified'}
  return row
 })
 return {market:!market.length?'absent':trusted?'verified':'unknown',rows}
}

// Only the enabled, byte-identical companion from the pinned Git marketplace.
export function enabled(name){
 if(!['keeper','sync'].includes(name))return
 const row=inventory().rows.find(x=>x.id==='turing-'+name)
 if(row?.status==='ready'&&row.enabled)return {file:row.file,version:row.version}
}
