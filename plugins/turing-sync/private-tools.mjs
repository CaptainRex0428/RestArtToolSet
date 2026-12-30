import {packageIds,featurePackages} from './project-policy.mjs'
import {assetFields,assetKinds} from './assets.mjs'
const string={type:'string'},bool={type:'boolean'}
const strings={type:'array',items:string}
const settings={action:{type:'string',enum:['settings','link','assign','authorize','structure','remove','restore','sync','rollback']},
  projectId:string,name:string,allowReorganize:bool,portable:bool,sidebarId:string,roots:strings,packages:strings,items:strings,grants:strings,
  switches:{type:'object',properties:{preferences:bool,projects:bool,knowledge:bool},additionalProperties:false},
  preferences:{type:'object',properties:{theme:string,language:string,packages:strings,items:strings},additionalProperties:false},
  target:{type:['object','null'],properties:{type:string,folder:string,url:string,region:string},additionalProperties:false},
  mode:string,projectIds:strings,resolutions:{type:'object',additionalProperties:string},revision:{type:'integer'}}
const recover={projectId:string,candidateRoot:string,devicePackages:strings,deviceItems:strings,deviceVersions:{type:'object',properties:Object.fromEntries(packageIds.map(id=>[id,string])),additionalProperties:false}}
const recordRef={type:'object',properties:{id:{type:'string',pattern:'^[a-z][a-z0-9-]{0,62}$'},version:{type:'integer',minimum:1},sha256:{type:'string',pattern:'^[a-f0-9]{64}$'}},required:['id','version','sha256'],additionalProperties:false}
const note={type:'string',minLength:1,maxLength:320}
const reviewFields={type:'object',properties:{scope:note,tests:{type:'array',items:note,minItems:1,maxItems:8},
  candidate:{...recordRef,properties:{...recordRef.properties,rootIndex:{type:'integer',minimum:0,maximum:31}},required:[...recordRef.required,'rootIndex']}},
  required:['scope','tests'],additionalProperties:false}
const contribute={review:reviewFields,projectId:string,destination:{type:'string',enum:['project','company','generic']},ids:strings}
const approval={previewId:string,expiresAt:{type:'integer'},confirm:bool}
const native={action:{type:'string',enum:['strict','project','rollback','defaultOff','restoreDefaults']},projectId:string,root:string,enabled:bool}
const assetScope={projectId:string}
const registry={...assetScope,id:string,action:{type:'string',enum:['register','attach','detach']},
  asset:{type:'object',properties:Object.fromEntries(assetFields.map(k=>[k,k==='kind'?{type:'string',enum:assetKinds}:string])),
    required:assetFields,additionalProperties:false}}
export const privateTools=tool=>[
  tool('skill_find','查已授权的技能引用。设 mode=solutions 查内置方案，指定 pluginId 和 solutionId 读一套正文。',{mode:{type:'string',enum:['solutions']},solutionId:string,resource:string,query:string,pluginId:{type:'string',enum:packageIds},limit:{type:'integer',minimum:1,maximum:12}},['projectId','query']),
  tool('pack_resolve','解析已分配的功能包和已审核的本机定制规则。不安装，不传输知识。',{pluginId:{type:'string',enum:featurePackages}},['projectId','pluginId']),
  tool('asset_status','查看指定 projectId 获准使用的资产引用。',assetScope,['projectId']),
  tool('asset_preview','预览元数据登记或单个项目引用。不得安装、执行指令或推定授权。',registry,['projectId','action']),
  tool('asset_apply','用户明确批准本次预览后，仅在本机保存元数据或引用。不执行登记中的指令。',{...registry,...approval},['projectId','action',...Object.keys(approval)]),
  tool('scope_status','查看本机执行规则。用 projectId 查项目文件，用 user=true 查用户级插件开关。',{projectId:string,user:bool}),
  tool('scope_preview','预览严格模式或单个关联目录的 Codex 插件开关。defaultOff 和 restoreDefaults 影响当前用户的所有项目，不更改信任设置。',native,['action']),
  tool('scope_apply','单独取得明确批准后，按原预览范围执行。仅写入本机规则或一个 Codex 配置文件。',{...native,...approval},['action',...Object.keys(approval)]),
  tool('private_status','查看本机侧边栏项目分配和私有同步设置，不联网。',{}),
  tool('private_preview','预览设置、关联、分配、授权、结构调整、移除、恢复、同步或回退。同步和恢复可能读取已配置的私有目标。请勿传入凭据。',settings,['action']),
  tool('private_apply','明确批准后按原预览执行。不传递权限，不上传到公开 Hub。',{...settings,previewId:string,confirm:bool},['action','previewId','confirm']),
  tool('recovery_status','核对缺失的依赖和项目映射，不执行安装程序。',recover,['projectId']),
  tool('recovery_preview','仅预览本机恢复计划。',recover,['projectId']),
  tool('recovery_apply','仅在本机记录已批准的恢复计划，不安装、不重新映射。',{...recover,...approval},['projectId',...Object.keys(approval)]),
  tool('contribution_status','查看本机保存的提案，不发布。仅在重新打开指定的本机审阅记录时使用 proposalId。',{projectId:string,proposalId:string},['projectId']),
  tool('contribution_preview','默认只查找元数据。查看本机差异需明确选择 ids 或一个 Distill 候选，并提供评审范围和测试。不发布、不上传。',contribute,['projectId','destination']),
  tool('contribution_apply','在本机保存已审核的候选项，不发布。',{...contribute,...approval},['projectId','destination',...Object.keys(approval)]),
]
