import {createHash} from 'node:crypto'
import {readPage} from './public-page.mjs'
import {validateRecord} from './tool-store.mjs'

export function collectInput(input,page={}){
  const record={...input.record}
  if(typeof record.source!=='string'||!record.source.startsWith('https://'))return input
  let url
  try{url=new URL(record.source)}catch{return input}
  const label=url.pathname.split('/').filter(Boolean).at(-1)??url.hostname
  const fill=(key,value)=>{
    if(record[key]===undefined||typeof record[key]==='string'&&!record[key].trim())record[key]=value
  }
  const hash=createHash('sha256').update(record.source).digest('hex').slice(0,14)
  fill('id','tool-'+hash)
  fill('kind','tool')
  fill('name',page.title?.slice(0,160).trim()||label.slice(0,160))
  fill('purpose',page.description?.slice(0,450).trim()||'待核验')
  fill('author',page.author||'待核验')
  fill('version',page.version||'待核验')
  fill('license','待核验')
  fill('features',['待核验'])
  return {...input,record}
}
export async function enrichCatalog(input){
  const r=input.record
  if(r.name&&r.author&&r.purpose&&r.version)return collectInput(input)
  const next=collectInput(input,await readPage(r.source))
  try{validateRecord(next.record);return next}catch{return collectInput(input)}
}
