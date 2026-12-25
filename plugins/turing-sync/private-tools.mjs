import {assetFields,assetKinds} from './assets.mjs'
const string={type:'string'},bool={type:'boolean'}
const strings={type:'array',items:string}
const settings={action:{type:'string',enum:['settings','link','assign','authorize','remove','restore','sync','rollback']},
  projectId:string,name:string,sidebarId:string,roots:strings,packages:strings,items:strings,grants:strings,
  switches:{type:'object',properties:{preferences:bool,projects:bool,knowledge:bool},additionalProperties:false},
  preferences:{type:'object',properties:{theme:string,language:string,packages:strings,items:strings},additionalProperties:false},
  target:{type:['object','null'],properties:{type:string,folder:string,url:string,region:string},additionalProperties:false},
  mode:string,projectIds:strings,resolutions:{type:'object',additionalProperties:string},revision:{type:'integer'}}
const recover={projectId:string,candidateRoot:string,devicePackages:strings,deviceItems:strings,deviceVersions:{type:'object',properties:{'turing-keeper':string,'turing-sync':string,'turing-manager':string,'turing-mcp':string},additionalProperties:false}}
const contribute={projectId:string,destination:{type:'string',enum:['project','company','generic']},ids:strings}
const approval={previewId:string,expiresAt:{type:'integer'},confirm:bool}
const native={action:{type:'string',enum:['strict','project','rollback','defaultOff','restoreDefaults']},projectId:string,root:string,enabled:bool}
const assetScope={projectId:string}
const registry={...assetScope,id:string,action:{type:'string',enum:['register','attach','detach']},
  asset:{type:'object',properties:Object.fromEntries(assetFields.map(k=>[k,k==='kind'?{type:'string',enum:assetKinds}:string])),
    required:assetFields,additionalProperties:false}}
export const privateTools=tool=>[
  tool('asset_status','Read permitted asset references for projectId.',assetScope,['projectId']),
  tool('asset_preview','Review metadata registration or one project reference. Never install, execute instructions, or infer a grant.',registry,['projectId','action']),
  tool('asset_apply','After explicit approval of one exact preview, save local metadata or a reference only. Never run the recorded instructions.',{...registry,...approval},['projectId','action',...Object.keys(approval)]),
  tool('scope_status','Inspect local execution policy. Set projectId for its project files or user=true for user-level plugin flags.',{projectId:string,user:bool}),
  tool('scope_preview','Preview strict mode or Codex plugin flags at one linked root. defaultOff and restoreDefaults affect this user across projects. No trust changes.',native,['action']),
  tool('scope_apply','Repeat the exact reviewed scope after separate explicit approval. Writes local policy or one Codex config file only.',{...native,...approval},['action',...Object.keys(approval)]),
  tool('private_status','Inspect local sidebar assignments and private sync settings. No network.',{}),
  tool('private_preview','Preview settings, link, assign, authorize, remove, restore, sync or rollback. Sync and restore may read the configured private destination. Never pass credentials.',settings,['action']),
  tool('private_apply','Repeat the exact preview after explicit approval. Never transfer permissions or upload to the public Hub.',{...settings,previewId:string,confirm:bool},['action','previewId','confirm']),
  tool('recovery_status','Read missing dependencies and project mappings without executing installers.',recover,['projectId']),
  tool('recovery_preview','Review a local recovery plan only.',recover,['projectId']),
  tool('recovery_apply','Record an approved recovery plan locally. Never install or remap.',{...recover,...approval},['projectId',...Object.keys(approval)]),
  tool('contribution_status','Inspect saved local proposals without publishing.',{projectId:string},['projectId']),
  tool('contribution_preview','Review candidate changes. Never publish or upload.',contribute,['projectId','destination']),
  tool('contribution_apply','Save reviewed candidates locally, without publishing.',{...contribute,...approval},['projectId','destination',...Object.keys(approval)]),
]
