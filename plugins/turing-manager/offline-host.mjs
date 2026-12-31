import {createServer} from 'node:http'
import {randomBytes} from 'node:crypto'

const host='127.0.0.2'
const nonce=()=>randomBytes(24).toString('hex')
const ttl=3600000
export function offlineHost(now=Date.now){
 let active
 function close(){
  if(!active)return
  active.server.close()
  active.server.closeAllConnections()
  active=null
 }
 function prune(){
  if(active&&active.until<=now())close()
 }
 async function open(profile,head,site){
  prune()
  const identity=profile+'/'+head+'/'+site.version
  if(active?.identity!==identity){
   close()
   const tokens=new Map(),key=nonce(),cookie='offline_'+nonce()+'='+key
   const server=createServer({requestTimeout:10000,headersTimeout:10000},(req,res)=>{
    const reject=code=>res.writeHead(code).end()
    res.setHeader('Cache-Control','no-store')
    res.setHeader('Referrer-Policy','no-referrer')
    res.setHeader('Permissions-Policy','camera=(), microphone=(), geolocation=(), payment=(), usb=(), serial=()')
    res.setHeader('X-DNS-Prefetch-Control','off')
    res.setHeader('X-Content-Type-Options','nosniff')
    res.setHeader('Cross-Origin-Resource-Policy','same-origin')
    res.setHeader('Cross-Origin-Opener-Policy','same-origin')
    res.setHeader('Content-Security-Policy',"default-src 'none'; script-src 'self' 'sha256-bJ8u4O/y8zsjO8tEgAe5oFuR3NxQ95rGL3ubyM+nYWI=' 'sha256-BZYM5fF3RIKRu4qYXzm615KMMbEUrrXGUEZluJgKj8c='; style-src 'self' 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; font-src 'self'; frame-ancestors 'none'; frame-src 'none'; worker-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'")
    if(active?.server!==server||active.until<=now()||req.method!=='GET'||req.headers.host!==active.authority||
     !['127.0.0.1',host].includes(req.socket.remoteAddress)||req.headers.origin&&req.headers.origin!==active.origin)return reject(403)
    const resource=req.url
    if(resource.startsWith('/open/')){
     const expires=tokens.get(resource)
     if(!expires||expires<=now())return reject(403)
     tokens.delete(resource)
     res.writeHead(303,{Location:'/hub/','Set-Cookie':cookie+'; HttpOnly; SameSite=Lax; Path=/'})
     return res.end()
    }
    // The published index loader explicitly omits credentials even on its own origin.
    const index=resource==='/hub/index.json'&&req.headers['sec-fetch-site']==='same-origin'&&req.headers['sec-fetch-dest']==='empty'
    if(!index&&!req.headers.cookie?.split(/;\s*/).includes(cookie))return reject(403)
    if(!index&&req.headers['sec-fetch-site']==='cross-site'&&resource!=='/hub/')return reject(403)
    const item=site.assets.get(resource.endsWith('/')?resource+'index.html':resource)
    if(!item)return reject(404)
    active.until=now()+ttl
    const body=item.body
    res.writeHead(200,{'Content-Type':item.type+(item.type.startsWith('text/')?'; charset=utf-8':'')})
    res.end(body)
   })
   await new Promise((resolve,reject)=>{
    server.once('error',reject)
    server.listen(0,host,resolve)
   })
   const authority=host+':'+server.address().port
   active={identity,server,authority,origin:'http://'+authority,tokens,until:now()+ttl}
  }
  for(const [token,end] of active.tokens)if(end<=now())active.tokens.delete(token)
  while(active.tokens.size>=12)active.tokens.delete(active.tokens.keys().next().value)
  const route='/open/'+nonce()
  active.tokens.set(route,now()+30000)
  active.until=now()+ttl
  return active.origin+route
 }
 return {open,close,prune}
}
