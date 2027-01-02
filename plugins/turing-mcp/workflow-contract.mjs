// BEGIN HUB WORKFLOW CONTRACT
function parseWorkflow(text) {
  if(typeof text!=='string'||text.length>5985||/\\|:\/\/|www\.|[<>\u202a-\u202e\u2066-\u2069]/i.test(text))return null
  let flow
  try{flow=JSON.parse(text)}catch{return null}
  const exact=(obj,keys)=>obj&&typeof obj==='object'&&!Array.isArray(obj)&&
    Object.keys(obj).length===keys.length&&keys.every(k=>Object.hasOwn(obj,k))
  const plain=s=>typeof s==='string'&&s.length>0&&s.trim()===s&&!/[\x00-\x1f\x7f]/.test(s)
  const id=s=>plain(s)&&/^[A-Za-z][A-Za-z0-9_-]{0,63}$/.test(s)
  const unique=a=>Array.isArray(a)&&a.every(plain)&&new Set(a).size===a.length
  const fields=['title','version','status','trigger','input','output','source']
  if(!exact(flow,['schema','id',...fields,'dependencies','steps'])||![1,2].includes(flow.schema)||
    !id(flow.id)||!fields.every(k=>plain(flow[k]))||!/^\d+\.\d+\.\d+$/.test(flow.version)||
    !['reference','checked','verified'].includes(flow.status)||!unique(flow.dependencies)||
    !Array.isArray(flow.steps)||!flow.steps.length||flow.steps.length>32)return null
  // Escapes are outside the portable body grammar. Count keys before JSON.parse hides duplicates.
  if((text.match(/"[^"]*"\s*:?/g)||[]).filter(s=>s.endsWith(':')).length!==11+(flow.schema===2?8:5)*flow.steps.length)return null
  const seen=new Set(),decisions=new Set()
  const kinds=['agent','skill','solution','tool','mcp','knowledge']
  const keys=['id','name','detail','after','failure']
  if(flow.schema===2)keys.push('kind','ref','when')
  for(const step of flow.steps){
    if(!exact(step,keys)||!id(step.id)||seen.has(step.id)||
      ![step.name,step.detail,step.failure].every(plain)||!unique(step.after)||!step.after.every(k=>seen.has(k)))return null
    if(flow.schema===2){
      if(![...kinds,'step','decision','parallel','review','approval','output'].includes(step.kind)||
         step.ref!==''&&(!kinds.includes(step.kind)||!plain(step.ref)||!/^[A-Za-z][A-Za-z0-9._:-]{0,127}$/.test(step.ref)))return null
      if(step.when!==''){
        if(!plain(step.when)||!/^([A-Za-z][A-Za-z0-9_-]{0,63}):(yes|no)$/.test(step.when))return null
        const source=step.when.split(':')[0]
        if(!step.after.includes(source)||!decisions.has(source))return null
      }
      if(step.kind==='decision')decisions.add(step.id)
    }
    seen.add(step.id)
  }
  return flow
}
// END HUB WORKFLOW CONTRACT
export {parseWorkflow}
