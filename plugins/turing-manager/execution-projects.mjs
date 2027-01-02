import {createHash} from 'node:crypto'
import {readRegistry} from './project-policy.mjs'

const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex')
export function executionProjects(){
 const state=readRegistry()
 return state?.projects.flatMap(p=>p.linked&&['mcp','sync','packs'].every(k=>p.grants.includes(k))?
  p.roots.map((root,i)=>({root,projectId:p.projectId,number:i+1,key:digest([p.projectId,root,p.epoch,state.revision])})):[])??[]
}
