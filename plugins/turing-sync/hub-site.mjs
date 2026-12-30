import https from 'node:https'
import {check,hash} from './scan.mjs'
import {decode} from './hub-git.mjs'
import {siteFor} from './hub-branch.mjs'

export async function siteSnapshot(config){
  const site=siteFor(config.url,config.provider)
  check(site&&config.siteUrl===site,'GIT_TARGET')
  const limit=4*1024*1024
  const raw=await new Promise((resolve,reject)=>{
    const request=https.get(site+'index.json',{agent:false,rejectUnauthorized:true,
      headers:{Accept:'application/json','Cache-Control':'no-cache'},signal:AbortSignal.timeout(15000)},async response=>{
      try{
        check(response.statusCode===200&&/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(response.headers['content-type']||''),'GIT_SITE_RESPONSE')
        const chunks=[]
        let bytes=0
        for await(const chunk of response){
          bytes+=chunk.length
          check(bytes<=limit,'GIT_SITE_SIZE')
          chunks.push(chunk)
        }
        try{resolve(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks)))}
        catch{throw Error('GIT_INDEX_INVALID')}
      }catch(error){reject(/^GIT_/.test(error.message)?error:Error('GIT_SITE_NETWORK'));response.destroy()}
    })
    request.on('error',()=>reject(Error('GIT_SITE_NETWORK')))
  })
  try{return {head:hash(raw),items:decode(raw)}}catch{throw Error('GIT_INDEX_INVALID')}
}
