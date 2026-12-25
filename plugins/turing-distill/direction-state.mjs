import * as rules from './directions.mjs'
import {check,clean,hash,keys,list,local,outputRead,slug} from './scope.mjs'

export const schema=rules.directionSchema
export function projectDirections(ctx,index){
  const items=[]
  for(const row of index.records){
    if(row.type!=='direction')continue
    try{
      const raw=outputRead(ctx,row.path)
      if(hash(raw)!==row.sha256||!row.direction||row.direction.id!==row.id||
        !raw.endsWith(JSON.stringify(row.direction)+'\n')||row.provenance.some(ref=>hash(ctx.read(ref.path))!==ref.sha256))continue
      items.push(row.direction)
    }catch{/* A missing original cannot supply classification evidence. */}
  }
  return items
}
export function directionStatus(ctx,index,input){
  const custom=projectDirections(ctx,index)
  const result={projectId:ctx.projectId,directions:rules.directions(custom)}
  if(input.direction!==undefined)result.assessment=rules.validateDirection(custom,input.direction)
  return result
}
export function classifySubject(custom,subject){
  return rules.classifyDirection(custom,subject)
}
function checkText(value,depth=0){
  check(depth<=5,'INVALID_DIRECTION')
  if(typeof value==='string')clean(value,1500)
  else if(value&&typeof value==='object')for(const item of Object.values(value))checkText(item,depth+1)
}
export function directionPlan(ctx,input,index,scan,put){
  const {id,direction}=input
  keys(direction,['id','name','scope','exclusions','deliverables','acceptance','keywords','nearest','evidence'])
  checkText(direction)
  check(direction.id===id&&slug(id)&&!index.records.some(r=>r.id===id)&&!index.capabilities.some(c=>c.id===id),'DIRECTION_CONFLICT')
  list(direction.evidence,16)
  const provenance=[],digests=new Set(),paths=new Set()
  for(const item of direction.evidence){
    keys(item,['path','line','claim'])
    const file=scan.files.get(item.path)
    check(file&&input.paths.includes(item.path)&&!file.path.startsWith('.restart/')&&Number.isSafeInteger(item.line)&&item.line>=1&&
      typeof item.claim==='string'&&item.claim.trim().length>=6&&
      file.raw.split(/\r?\n/)[item.line-1]?.includes(item.claim)&&!file.risks.some(r=>r!=='project'),'INVALID_EVIDENCE')
    digests.add(hash(file.raw.replace(/\s+/g,' ').trim()))
    paths.add(item.path)
    provenance.push({path:item.path,line:item.line,sha256:file.sha256})
  }
  check(paths.size>=2&&digests.size>=2,'INVALID_EVIDENCE')
  const assessment=rules.validateDirection(projectDirections(ctx,index),direction)
  check(assessment?.accepted===true&&assessment.verdict==='independent','DIRECTION_NOT_INDEPENDENT')
  const file=local+'records/'+id+'/v1.md'
  const text='# '+direction.name+'\n\n'+direction.scope+'\n\n'+direction.keywords.join(' ')+'\n\n'+
    direction.deliverables.join('\n')+'\n\n## 证据\n\n'+JSON.stringify(direction)+'\n'
  put(file,text)
  index.records.push({id,type:'direction',version:1,path:file,sha256:hash(text),provenance,direction})
  return assessment
}
