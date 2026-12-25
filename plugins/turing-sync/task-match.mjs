// Bounded offline matching for a task. A single-query lookup retains its
// existing exact semantics. Never follow links or execute a result.
export function checkedTerms(terms){
  if(!Array.isArray(terms)||!terms.length||terms.length>8||
    !terms.every(t=>typeof t==='string'&&t.trim()&&t.length<=64&&!/[\\/\x00-\x1f]/.test(t)))throw Error('INVALID_INPUT')
  return [...new Set(terms.map(t=>t.normalize('NFKC').toLowerCase()))]
}
export function rank(items,terms,value){
  const words=checkedTerms(terms)
  return items.map(item=>{
    const text=value(item).normalize('NFKC').toLowerCase()
    return {item,score:words.reduce((n,t)=>n+(text.includes(t)?Math.min(t.length,8)+1:0),0)}
  }).filter(row=>row.score).sort((a,b)=>b.score-a.score).map(row=>row.item)
}
export function documentText({entry}){
  return [entry.knowledgeId,entry.eventId,entry.id,entry.title,entry.summary,entry.body,entry.section,
    entry.scenario,entry.assetType,entry.tags].flat().filter(Boolean).join(' ')
}
