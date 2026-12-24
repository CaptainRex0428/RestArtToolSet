const string={type:'string'},bool={type:'boolean'}
const strings={type:'array',items:string}
const settings={action:{type:'string',enum:['settings','link','assign','authorize','remove','restore','sync','rollback']},
  projectId:string,name:string,sidebarId:string,roots:strings,packages:strings,items:strings,grants:strings,
  switches:{type:'object',properties:{preferences:bool,projects:bool,knowledge:bool},additionalProperties:false},
  preferences:{type:'object',properties:{theme:string,language:string,packages:strings,items:strings},additionalProperties:false},
  target:{type:['object','null'],properties:{type:string,folder:string,url:string,region:string},additionalProperties:false},
  mode:string,projectIds:strings,resolutions:{type:'object',additionalProperties:string},revision:{type:'integer'}}
const recover={projectId:string,candidateRoot:string,devicePackages:strings,deviceItems:strings,deviceVersions:{type:'object',properties:{'turing-keeper':string,'turing-sync':string},additionalProperties:false}}
const contribute={projectId:string,destination:{type:'string',enum:['project','company','generic']},ids:strings}
const approval={previewId:string,expiresAt:{type:'integer'},confirm:bool}
export const privateTools=tool=>[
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
