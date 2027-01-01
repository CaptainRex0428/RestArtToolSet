// Receives verified blobs from refresh-n8n-workflows.ps1. No evaluation or workflow import.
import fs from 'node:fs'
import path from 'node:path'
import {createHash} from 'node:crypto'
import {fileURLToPath} from 'node:url'
const source='https://github.com/Zie619/n8n-workflows'
const current='94007c1445d9258a7da116646b79473e7c7c3282'
const historical='c4885eee92ef14af8e29e78d3ec9bc7bf3c3bfad'
const digest=s=>createHash('sha256').update(s).digest('hex')
function valid(x){if(!x)throw Error('Unexpected upstream data')}
const terms=[
 [/form/i,'表单'],[/calendly|scheduling/i,'预约'],[/create/i,'创建'],[/update/i,'更新'],[/send/i,'发送'],
 [/rss|feedread/i,'订阅源','订阅'],[/manualtrigger/i,'手动触发'],[/schedule|cron|interval/i,'定时'],[/webhook/i,'回调'],
 [/telegram/i,'电报'],[/email|gmail|smtp|imap/i,'邮件'],[/sheets|excel|spreadsheet/i,'表格'],
 [/chat|assistant/i,'聊天'],[/openai|langchain|agent|summariz/i,'人工智能'],[/summariz/i,'摘要'],
 [/drive|dropbox/i,'网盘'],[/sql|postgres|mongodb/i,'数据库'],[/calendar/i,'日历'],[/airtable/i,'多维表格'],
 [/notion/i,'笔记'],[/wordpress/i,'博客'],[/github/i,'代码仓库'],[/twitter|linkedin|instagram/i,'社交媒体'],
 [/slack|discord|message/i,'消息'],[/httpRequest/i,'接口请求'],[/pdf/i,'文档'],[/image/i,'图片'],[/video/i,'视频']
]
export function keywordsFor(title,nodes){
 const words=terms.filter(([pattern])=>pattern.test(title+' '+nodes.join(' '))).flatMap(([, ...words])=>words)
 return words.length?words:['自动化']
}
function inspect(raw){
 if(raw===undefined)return {state:'missing'}
 const data=JSON.parse(raw)
 if(!Array.isArray(data?.nodes))return {state:'unknown'}
 // Only neutral type identifiers leave this function. Never carry node names or parameters.
 const all=data.nodes.map(n=>String(n.type??'').split('.').pop()).map(v=>/^[a-zA-Z][a-zA-Z0-9_-]{0,62}$/.test(v)?v:'other')
 const ids=new Map(data.nodes.map((n,i)=>[n.name,i]))
 const pairs=[]
 let broken=false
 for(const [from,group] of Object.entries(data.connections??{})){
  if(!ids.has(from))broken=true
  for(const link of Object.values(group).flat(2)){
   if(!link)continue
   if(!ids.has(link.node))broken=true
   pairs.push([ids.get(from),ids.get(link.node)])
  }
 }
 const state=broken?'broken':pairs.length?'valid':'empty'
 return {state,all,pairs}
}
function row(file,now,prior){
 const live=inspect(now),old=inspect(prior)
 const graph=live.state==='valid'?live:old.state==='valid'?old:null
 const basis=!graph?'none':graph===live?'current':'historical'
 const labels=graph?.all??live.all??[]
 const nodes=[...new Set(labels)].slice(0,32)
 const flow=graph?.all.slice(0,24)??[]
 const edges=graph?.pairs.filter(pair=>pair.every(i=>i<flow.length)).slice(0,32)??[]
 const truncated=graph?flow.length!==labels.length||edges.length!==graph.pairs.length:false
 const name=path.posix.basename(file,'.json')
 const num=name.match(/^(\d+)_/)?.[1]
 const id='n8n-'+(num??'ref')+'-'+digest(file).slice(0,8)
 const title=name.replace(/^\d+_/,'').replace(/[_-]+/g,' ')
 const keywords=keywordsFor(title,nodes)
 return {id,path:file,title,keywords,nodes,state:live.state,history:old.state,basis,flow,edges,truncated}
}
export function extract(rows){
 const live=new Map(),prior=new Map()
 for(const [key,raw] of rows){
  const file=key.slice(5),map=key.startsWith('live-')?live:prior
  valid((map===live||key.startsWith('prior'))&&!map.has(file)&&typeof raw==='string')
  valid(/^workflows\/[A-Za-z0-9 _-]+\/[A-Za-z0-9 _+().-]+\.json$/.test(file)&&!file.includes('..'))
  map.set(file,raw)
 }
 valid(live.size===2061&&prior.size===2055&&[...prior.keys()].every(k=>live.has(k)))
 const items=[...live.keys()].sort().map(k=>row(k,live.get(k),prior.get(k)))
 const counts=(key,states)=>states.map(s=>items.filter(x=>x[key]===s).length).join(',')
 valid(counts('state',['valid','broken','empty'])==='4,1363,694')
 valid(counts('history',['valid','broken','empty','unknown','missing'])==='1993,8,44,10,6')
 valid(new Set(items.map(x=>x.id)).size===items.length)
 return {schema:1,source,current,historical,items}
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const doc=extract(JSON.parse(fs.readFileSync(0,'utf8')))
 const data=JSON.stringify(doc)+'\n'
 valid(Buffer.byteLength(data)<1800000)
 const base=fileURLToPath(new URL('../plugins/turing-development/workflows',import.meta.url))
 fs.mkdirSync(base,{recursive:true})
 const file=path.join(base,'upstream.json'),info=fs.lstatSync(file,{throwIfNoEntry:false})
 valid(fs.lstatSync(base).isDirectory()&&(!info||info.isFile()&&info.nlink===1))
 fs.writeFileSync(file,data)
 console.log(doc.items.length,Buffer.byteLength(data),digest(data))
}
