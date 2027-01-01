import {crayon,crayonStatus} from './crayon-source.mjs'

export const animation='turing-animation-rigging'
const named=/\bcrayon[- ]?humans?\b|蜡笔人/i
const human=/角色|人形|人体|主角|小人|玩家|模特|人物|人偶|人型|虚拟人|骨架|骨骼|双足|humanoid|character|\bvrm\b/i
const gesture=/挥手|招手|敬礼|鞠躬|鼓掌|招呼|挥拳|踢腿|跳舞|起跳|跳跃|奔跑|快跑|慢跑|跑步|行走|走路|走两步|慢走|快走|待机|站立|坐下|蹲下|翻滚|idle|walk|wave|run(?:ning)?|dance|jump/i
const motion=/为.{0,12}人形.{0,8}动作|(?:给我|帮我)(?:制作|做|匹配|生成)动作|动作库|套(?:用|上)?动作|匹配.{0,8}动作|(?:给|为|让|帮).{0,12}角色.{0,12}(?:动作|动画)|动作(?:匹配|迁移|适配|预览)|动作捕捉|动捕|motion capture|mocap/i
const capture=/(?:视频|录像|短片|mp4|webm|mov).{0,12}(?:动作|姿势|姿态|表演).{0,10}(?:迁移|传给|套用|套给|套到|重定向|应用|转到|匹配|转给|复现)|(?:视频|录像|短片|mp4|webm|mov).{0,16}(?:提取|捕捉|转成?|识别|复现|还原|生成).{0,8}(?:动作|姿势|姿态|骨骼|动画)|(?:提取|捕捉|识别|还原).{0,12}(?:视频|录像|短片).{0,8}(?:动作|姿态)|(?:视频|录像).{0,10}(?:动捕|动作提取)|(?:extract|capture).{0,15}(?:motion|pose).{0,10}video/i
const transfer=/(?:套用|传给|套到|迁移|重定向|匹配|转到|转给|应用到).{0,20}(?:动作|角色|骨架|人物|人形)|(?:动作|动画).{0,12}(?:套给|套到|重定向到|转给|传到|传给|迁移到)/i
const excluded=/非人形|非人型|非人类|四足|多足|动物|机械臂|机械爪|汽车|车辆|无人机|蜘蛛|恐龙|猫咪|小猫|小狗|犬类|马匹|怪兽|非人角色|非人骨架|quadruped|non[- ]?human|creature|animal|robot arm|镜头动画|动效|二维动画|2d\s*动画|ppt|剪辑|动画脚本|脚本开发|海报|游戏代码|贴图制作|视频文案|安装教程/i
const noRun=/与否|价格|成本|只想了解|只问|估价|估算|预算|报价|费用|多少钱|排期|工时|计划|只讲|只说|仅问|教程|说明|怎么|如何|能否|是否|只看方案|仅分析|只分析|只做分析|先分析|只读|先别|不做|不用|别用|别执行|别生成|不生成|不写|别写|不采用|勿用|拒用|拒绝|不许|禁用|停用|跳过|不使用|不要|禁止|无需|不允许|不需要|不执行|仅复核|只检查|只复核|只验收|只评估|先评估|只咨询|排除|关闭|改用|仅用|只用|只使用|评估可行性|estimate|budget|cost|how to|do not|don't|without|disable|skip|avoid|read[ -]?only/i
// Even preview writes local files. Evaluate write restrictions before stripping
// export-only exclusions, so "only preview, no files" cannot become writable.
const noFiles=/(?:不|别|勿|禁止|拒绝|无需|避免|严禁|不得|免于|只咨询|\b(?:don['’]t|do\s+not|no|never|avoid|without)\b)[^，,。；;.!?！？\n]{0,30}(?:保存|写入|写文件|生成.{0,4}文件|创建.{0,4}文件|落盘|存盘|存储|存文件|\b(?:sav(?:e|ing)|writ(?:e|ing|es)|persist(?:ing)?|files?|output|storage|disk|creat(?:e|ing)|generat(?:e|ing))\b)/i
const separate=/绑定骨骼|骨骼绑定|建骨|绑骨|蒙皮|关键帧|手动绘制|制作贴图|制作材质|绘制贴图|制作模型|建模|三维建模|(?:用|通过|使用)\s*(?:blender|maya|mixamo|motionbuilder|houdini|cascadeur)|(?:blender|maya)\s*(?:里|中)|制作视频|动画短片|动画视频|渲染视频|程序开发|实现.{0,10}控制器|状态机|游戏逻辑/i
const consult=/搜|(?<![检审排复核])查|挑|找|检索|列出|有哪些|浏览|筛选|推荐|search|list/i
const output=/导出|交付|保存|生成|制作|套用|匹配|提取|渲染|写入|输出|export|apply|extract/i

// Treat one performance, its requested clips, playback checks and target format as one goal.
export function motionGoal(query){
 const text=query.normalize('NFKC').toLowerCase()
 if(excluded.test(text)||separate.test(text)||/只做(?:检查|复核)|^(?:检查|复核|审查|排查|验收).{0,16}(?:重定向|滑步|接触漂移)/.test(text))return
 const video=capture.test(text)
 const photo=/(?:照片|图片|相片|png|jpe?g|webp)/.test(text)&&/姿势|姿态|pose/.test(text)&&/提取|还原|匹配|迁移|模仿|套到|复现|识别|应用/.test(text)
 const perform=gesture.test(text)&&(human.test(text)||consult.test(text)&&/动作/.test(text)||
   /模型|\.(?:glb|fbx|vrm)\b/.test(text)&&/动画|动作/.test(text))
 const match=photo||video||perform||human.test(text)&&transfer.test(text)||motion.test(text)||named.test(text)
 if(!match)return
 const intent=text.replace(/(?:不要|不用|别|不允许|禁止|无需|不使用|不)(?:直接)?(?:动|改动|改|改写|修改|覆盖|替换|碰)(?:我的|用户的|现有的)?(?:原件|原文件|源文件|原模型|源模型)|(?:不要|不用|别|不允许|禁止|无需|不使用|不)(?:开|开启|打开|用|调用|启动|连接)?(?:我的|本机)?摄像头/g,'')
 const denyExport=/(?:不|别|不要|不许|禁止|勿|无需|不可|不要再|不允许)\s*(?:直接|实际)?(?:导出|输出|交付|生成文件)|(?:只|仅)(?:看)?预览|preview only|no export/gi
 const normalized=intent.replace(denyExport,'')
 const noExport=normalized!==intent
 const unrigged=/(?:未|没|没有|还没|无|不带)(?:做过|做|进行|有)?(?:绑定|绑骨|骨骼|骨架|骨头|骨)|静态网格|unrigged/.test(text)
 const otherFormat=/(?:导出|交付|输出|写入|保存|export)(?:为|成|一个|至|到|to|as|格式|文件|动画|[:：]|\s)*(?:fbx|bvh|gltf|obj|vrm|usd[acz]?|abc|blend|mp4|mov|gif|webm|avi|dae|smd|vmd)(?![a-z0-9])/.test(text)
 const readOnly=unrigged||otherFormat||noFiles.test(intent)||noRun.test(normalized)||noExport&&!/预览|preview/i.test(intent)
 const action=consult.test(text)&&!output.test(text.replace(/匹配(?:的)?动作/g,'动作'))?'search':
   noExport?'preview':
   /导出|输出|交付|保存|写入|export/i.test(text)?'export':
   /预览|回放|播放|preview/i.test(text)?'preview':
   /检查|检测|审查|inspect/i.test(text)&&!output.test(text)?'inspect':
   named.test(text)&&!video&&!perform&&!motion.test(text)&&!transfer.test(text)?'search':'preview'
 return {action,readOnly,video,photo,unrigged,otherFormat,evidence:unrigged?'角色尚未绑定':otherFormat?'需另核对交付格式':photo?'照片姿势还原':video?'视频动作提取':perform?'角色动作':named.test(text)?'Crayon Humans':'动作匹配'}
}

export function motionPlan(goal,items,blocked){
 if(!goal)return
 const row=items.find(s=>s.pluginId==='turing-three-d'&&s.skillId===animation)
 if(!row)return {status:'none',tasks:[]}
 const {pluginId,pluginVersion,skillId,fingerprint}=row
 const readOnly=blocked||goal.readOnly||goal.action==='search'||goal.action==='inspect'
 const task={pluginId,pluginVersion,skillId,fingerprint,specialty:'动画与绑定',confidence:'high',
  hostRole:readOnly?'explorer':'worker',readOnly,evidence:[goal.evidence],
  acceptance:goal.unrigged?'先核对骨架、绑定和蒙皮条件。':goal.otherFormat?'核对目标格式和对应导出工具。':'核对角色骨架、动作来源、接触与滑步，按目标格式复导检查。'}
 const version=/^(\d+)\.(\d+)\.\d+$/.exec(pluginVersion)
 if(!blocked&&!goal.readOnly&&version&&(+version[1]>0||+version[2]>=6)){
  task.hostRun={pluginId:'turing-mcp',entry:'crayon-run.mjs',toolId:crayon.id,version:crayon.version,
   action:goal.action,status:'unchecked',executed:false,install:false,
   stdin:{fields:['projectId','root','query','request'],request:['action','query','offset','person','character','clips','motion','output','rootMotion','joints']},
   requiresMotion:goal.video||goal.photo,motionType:goal.video?'video':goal.photo?'photo':undefined,allowedActions:{search:['search'],inspect:['search','inspect'],preview:['search','inspect','preview'],export:['search','inspect','preview','export']}[goal.action]}
 }
 return {status:'ready',tasks:[task]}
}
export function motionPack(access,{root,projectId},task){
 const pack=access.call('motion_pack',{root,projectId,pluginId:'turing-three-d'})
 if(pack.status!=='ready'||pack.installedVersion!==task.pluginVersion||
    !pack.items?.includes(animation)||!Array.isArray(pack.conflicts)||pack.conflicts.length)throw Error('PACKAGE_NOT_ASSIGNED')
 return pack.overlays
}
export function resolveMotion(task,root){
 const run=task.hostRun
 if(!run)return
 run.status=crayonStatus(root).status
 run.next={ready:'核对输入和新输出目录后，按请求调用已安装的适配器。执行前再次核权。',missing:'未安装固定版本。请在 Manager 预览 3D 完整安装，获准后再安装。',
  unbound:'请先设置工具目录 TOOLS_ROOT。',unverified:'本机文件或目录未通过校验。请核对固定版本及完整性，不覆盖现有文件。'}[run.status]
}
