// Optional, anonymous, single GET. Never import this module from an indexer.
import {lookup} from 'node:dns/promises'
import {get} from 'node:https'
import {isIPv4} from 'node:net'
export function routable(address){
  if(!isIPv4(address))return false
  const [a,b,c]=address.split('.').map(Number)
  return !([0,10,127].includes(a)||a>=224||a===100&&b>=64&&b<128||
    a===169&&b===254||a===172&&b>=16&&b<32||
    a===192&&(b===0||b===168||b===88&&c===99)||
    a===198&&(b===18||b===19||b===51&&c===100)||a===203&&b===0&&c===113||
    address==='168.63.129.16')
}
export function addressFor(source){
  if(typeof source!=='string'||source.length>1024||
    !/^https:\/\/(?:[a-z0-9-]{1,63}\.)+[a-z]{2,63}(?:\/[a-z0-9._~/-]*)?$/i.test(source)||
    /(?:^|\/)\.{1,2}(?:\/|$)|(?:token|password|secret|credential|api[-_]?key|github_pat_|sk-|gh[pousr]_|AKIA)[\w-]{5,}/i.test(source))return
  const url=new URL(source)
  if(/\.(?:invalid|localhost|internal|local|localdomain|lan|test|example|home|arpa|onion|corp)$|(?:^|\.)example\.(?:com|org|net)$/.test(url.hostname))return
  return url
}
const cap=96*1024
function parse(text,type){
  if(type!=='text/html'){
    const lines=text.split(/\r?\n/).map(s=>s.trim()).filter(Boolean)
    return {title:lines.find(s=>/^# /.test(s))?.slice(2),description:lines.find(s=>/^[\p{L}\p{N}]/u.test(s)),
      author:lines.find(s=>/^author: /i.test(s))?.slice(8),version:lines.find(s=>/^version: /i.test(s))?.slice(9)}
  }
  const head=text.split(/<\/head\b|<body\b/i)[0].replace(/<!--[\s\S]*?(?:-->|$)|<(script|style|template|noscript)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi,'')
  const out={title:head.match(/<title\b[^>]*>([^<]{1,500})<\/title\s*>/i)?.[1]?.trim()}
  for(const [tag] of head.matchAll(/<meta\s[^<>]{1,1400}>/gi)){
    const attrs=Object.fromEntries(Array.from(tag.matchAll(/\s(name|property|content)\s*=\s*(["'])(.*?)\2/gi),m=>[m[1].toLowerCase(),m[3].trim()]))
    const key=(attrs.name??attrs.property)?.toLowerCase().replace(/^og:/,'')
    if(['title','description','author','version'].includes(key)&&attrs.content)out[key]??=attrs.content
  }
  return out
}
export async function readPage(source,{resolve=lookup,request=get}={}){
  const url=addressFor(source)
  if(!url)return {}
  const controller=new AbortController()
  let timer
  try{
    const addresses=await Promise.race([resolve(url.hostname,{family:4,all:true}),new Promise((_,reject)=>{
      timer=setTimeout(()=>{controller.abort();reject(Error('timeout'))},4000)
    })])
    if(!addresses.length||!addresses.every(row=>routable(row.address)))return {}
    return await new Promise(resolve=>{
      const fail=()=>resolve({})
      const req=request(url,{agent:false,signal:controller.signal,family:4,rejectUnauthorized:true,
        lookup:(_host,_opts,done)=>done(null,addresses[0].address,4),
        headers:{Accept:'text/html,text/markdown,text/plain','Accept-Encoding':'identity'}},res=>{
        const type=String(res.headers['content-type']).split(';')[0].trim().toLowerCase()
        if(res.statusCode!==200||!['text/html','text/markdown','text/plain'].includes(type)||
          !['identity',undefined].includes(res.headers['content-encoding'])){
          res.destroy();return fail()
        }
        const chunks=[]
        let size=0,tail=''
        res.on('error',fail).on('aborted',fail).on('data',chunk=>{
          chunks.push(chunk.subarray(0,cap-size))
          size+=chunk.length
          const piece=tail+chunks.at(-1).toString('latin1')
          tail=piece.slice(-12)
          if(size>=cap||(type==='text/html'&&/<\/head\s*>/i.test(piece))){
            resolve(parse(Buffer.concat(chunks).toString('utf8'),type))
            res.destroy()
          }
        }).on('end',()=>resolve(parse(Buffer.concat(chunks).toString('utf8'),type)))
      })
      req.on('error',fail)
      controller.signal.addEventListener('abort',fail,{once:true})
    })
  }catch{return {}}finally{clearTimeout(timer)}
}
