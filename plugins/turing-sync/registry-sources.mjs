// Do not run tools/list from installed packages. The build checks that the
// registered schema digests still match the source-controlled MCP servers.
import path from 'node:path'
import {canonical,check} from './scan.mjs'
import {featureInventory} from './pack-state.mjs'
import {checkedIndex} from './skill-index.mjs'
import {hosts} from './registry-metadata.mjs'
import {knownTool,assigned,readRegistry,projectEnabled,projectScope} from './project-policy.mjs'

function allowed(p,service,id){
  const grant=key=>p.grants.includes(key)
  const has=(key,operation)=>grant(key)&&assigned(p,key,operation)
  if(service==='manager')return grant('install')&&p.packages.includes('turing-manager')&&
    ['manager_install_preview','manager_install_apply'].includes(id)
  const key=id==='turing_agent_resolve'?'turing_skill_find':id
  const prefix=service==='mcp'?'turing_':service+'_'
  if(!key.startsWith(prefix)||!knownTool(key)||!has(service,key.slice(prefix.length)))return false
  if(service==='export')return grant('packs')
  if(id==='turing_agent_resolve')return grant('packs')&&has('sync','skill_find')
  if(id.startsWith('turing_')){
    const name=id.slice(7)
    if(name==='skill_find'||name==='pack_resolve')return has('sync',name)&&(name==='skill_find'||grant('packs'))
    if(name==='knowledge_preview')return has('keeper',name)
    if(name==='install_preview')return grant('install')&&p.packages.includes('turing-manager')
    if(name==='distill_preview'||name==='catalog_preview')return has(name.split('_')[0],'preview')
    if(name==='plugin_publish'||name==='knowledge_publish')return has('sync',name)&&allowed(p,'sync','sync_'+name)
    if(name==='contribution_preview')return has('sync',name)&&grant('contribution')
    if(name.startsWith('asset_'))return has('sync',name==='asset_preview'?name:'asset_status')&&grant('assets')
  }
  if(service==='sync'){
    if(id==='sync_plugin_publish')return has('mcp','plugin_publish')&&grant('contribution')&&has('distill','search')&&has('sync','contribution_status')
    if(id.startsWith('sync_contribution_'))return grant('contribution')
    if(id.startsWith('sync_asset_'))return grant('assets')
    if(id==='sync_pack_resolve')return grant('packs')
    if(id.startsWith('sync_git_')||id.startsWith('sync_exchange_')||id==='sync_knowledge_publish')
      return grant('knowledge')&&has('keeper','knowledge_query')&&has('keeper','query')&&
        (id!=='sync_knowledge_publish'||has('mcp','knowledge_publish'))
  }
  return true
}
export function registeredSources({root,projectId},items){
  root=canonical(root)
  const epoch=()=>projectScope(root,projectId,'sync',undefined,'skill_find').epoch
  const before=epoch(),state=readRegistry(),p=state?.projects.find(x=>x.projectId===projectId&&x.linked&&x.roots.includes(root))
  check(p&&p.grants.includes('mcp')&&assigned(p,'mcp','search'),'PROJECT_NOT_AUTHORIZED')
  const sources=[]
  for(const row of featureInventory().rows){
    const pluginId=row.id,pluginVersion=row.version,service=pluginId.slice(7)
    if(!hosts.includes(pluginId)||!projectEnabled(row,root,projectId,state))continue
    const own=items.filter(s=>s.pluginId===pluginId&&s.pluginVersion===pluginVersion)
    if(!own.length)continue
    const index=checkedIndex(path.dirname(row.file))
    check(index.pluginId===pluginId&&index.version===pluginVersion&&index.mcp&&
      own.every(t=>index.skills.some(s=>s.skillId===t.skillId&&s.fingerprint===t.fingerprint)),'SOURCE')
    const common={pluginId,pluginVersion,scope:'project'}
    for(const op of index.mcp.operations){
      if(!allowed(p,service,op.id))continue
      if(!state.switches?.knowledge&&/^sync_(?:git_|exchange_|knowledge_publish)|^turing_knowledge_publish/.test(op.id))continue
      sources.push({...common,kind:'mcp',id:op.id,version:pluginVersion,purpose:op.purpose,features:[index.mcp.server,op.id],
        entry:index.mcp.server+'/'+op.id,fingerprint:op.fingerprint,skillIds:own.map(s=>s.skillId)})
    }
    if(service==='catalog'&&p.grants.includes('catalog')&&assigned(p,'catalog','status')){
      for(const tool of index.tools??[]){
        const {id,kind,version,purpose,features,source,fingerprint}=tool
        if(kind==='skill')continue // Catalog provenance is not an executable tool or a second skill.
        sources.push({...common,id,kind:kind==='mcp'?'mcp':'tool',version,purpose,features,source,
          entry:'catalog/'+id,fingerprint,skillIds:[],registration:'builtin'})
      }
    }
  }
  check(before===epoch()&&readRegistry().revision===state.revision,'STALE_AUTHORIZATION')
  return sources
}
