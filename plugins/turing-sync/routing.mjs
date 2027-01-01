import {resolvePack} from './layers.mjs'
import {currentTemplate,webReviewSkill} from './agent-projection.mjs'
import {registeredSources} from './registry-sources.mjs'
import fs from 'node:fs'
// Internal companion for an unfiltered search. Only verified current metadata leaves the package.
import path from 'node:path'
import {canonical,check} from './scan.mjs'
import {solutionIndex} from './solutions-index.mjs'
import {checkedIndex} from './skill-index.mjs'
import {featureInventory,approvedItems} from './pack-state.mjs'
import {projectEnabled,featurePackages,projectScope,readRegistry,assigned} from './project-policy.mjs'

export function routingCandidates(o){
  const {projectId}=o,root=canonical(o.root)
  check(Object.keys(o).length===2&&typeof projectId==='string','INVALID_INPUT')
  const auth=projectScope(root,projectId,'sync',undefined,'skill_find')
  check(auth.managed,'PROJECT_NOT_AUTHORIZED')
  const state=readRegistry(),project=state.projects.find(p=>p.projectId===projectId)
  check(project.grants.includes('mcp')&&assigned(project,'mcp','skill_find')&&assigned(project,'mcp','search'),'GRANT_REQUIRED')
  const items=[],workflowScopes=[],rows=featureInventory().rows
  for(const row of rows){
    const role=row.id.slice(7),feature=featurePackages.includes(row.id)
    const base=role==='manager'?project.grants.includes('install')&&assigned(project,'mcp','install_preview'):
      !feature&&project.grants.includes(role)&&assigned(project,role)
    if(!(base||feature&&project.grants.includes('packs')&&row.features?.active.length)||!projectEnabled(row,root,projectId,state))continue
    const pin=[...state.preferences.items,...project.items].filter(x=>x.startsWith('version:'+row.id+'@')).at(-1)?.split('@')[1]
    if(pin&&pin!=='market'&&pin!==row.version)continue
    const allowed=base?null:approvedItems(project,row.id).filter(s=>row.features.active.includes(s))
    if(!base&&!allowed.length)continue
    if(!fs.existsSync(path.join(path.dirname(row.file),'skill-index.json')))continue
    const index=checkedIndex(path.dirname(row.file))
    check(index.pluginId===row.id&&index.version===row.version,'SOURCE')
    if(feature&&fs.existsSync(path.join(path.dirname(row.file),'workflows'))){
      // Use the same inventory snapshot as skill routing. A conflict suppresses
      // just this pack's workflows, never other packs or ordinary skill lookup.
      try{
        const pack=resolvePack({root,projectId,pluginId:row.id},rows)
        workflowScopes.push({pluginId:row.id,version:row.version,status:pack.status,
          items:pack.status==='ready'?pack.items.filter(k=>allowed.includes(k)):[]})
      }catch(error){
        if(['STALE_AUTHORIZATION','PAUSED'].includes(error.message))throw error
        workflowScopes.push({pluginId:row.id,version:row.version,status:'blocked',items:[]})
      }
    }
    const solutions=feature?solutionIndex(path.dirname(row.file))?.solutions??[]:[]
    for(const {skillId,description,files,fingerprint} of index.skills)if(base||allowed.includes(skillId)){
      const agents=files.filter(x=>currentTemplate(row.id,skillId,x.template)).map(({template,sha256})=>({
        agentId:template.name,description:template.description,version:template.version,sha256}))
      const linked=solutions.filter(s=>s.skillId===skillId).map(({id,title,version,features,goal,fingerprint})=>({id,title,version,features,goal,fingerprint}))
      items.push({pluginId:row.id,pluginVersion:row.version,skillId,description,fingerprint,agents,solutions:linked})
    }
  }
  check(projectScope(root,projectId,'sync',undefined,'skill_find').epoch===auth.epoch&&readRegistry().revision===state.revision,'STALE_AUTHORIZATION')
  const sources=registeredSources(o,items)
  // Do not let an older planner offer a writable worker for this skill.
  const reviewItems=items.filter(webReviewSkill)
  if(reviewItems.length)return {projectId,workflowScopes,items:items.filter(i=>!webReviewSkill(i)),reviewItems,sources}
  return {projectId,workflowScopes,items,sources}
}

export async function registrySources(o){
  const revision=readRegistry()?.revision
  const {sources,projectId}=routingCandidates(o)
  check(projectId===o.projectId&&revision===readRegistry()?.revision&&Array.isArray(sources),'STALE_AUTHORIZATION')
  return {projectId,sources}
}
