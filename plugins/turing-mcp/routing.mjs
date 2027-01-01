import {attachWorkflows} from './workflow-route.mjs'
import {motionGoal,motionPlan,motionPack,resolveMotion} from './crayon-route.mjs'
import {toolCandidates} from './tool-routing.mjs'
import {agentRole,reviewRole,webReviewSkill} from './agent-projection.mjs'
import {reason} from './access.mjs'

// Domain vocabulary supplies extra evidence. Membership always comes from the current authorized index.
const operationsIntent=/机构运营|运营.{0,10}(?:研究方法|工作流)|运营(?:研究|方法|工作流|复盘|诊断|分析|试验|实验)|经营(?:分析|复盘)|业务流程|留存(?:率|分析)|同期群|转化漏斗|竞品(?:研究|分析)|市场研究|市场调研|用户访谈|用户旅程|复购率|每单成本|内容渠道|业务产能|产品试验|渠道分析|服务蓝图|单位经济|\b(?:aarrr|rfm|pdsa)\b|交付(?:产能|排队|瓶颈)|还能接几单|\b(?:business operations|cohort analysis|retention rate|conversion funnel)\b/i
const mediaIntent=/^自媒体$|平台运营|账号运营|社媒运营|自媒体(?:运营|选题|内容|策划)|内容(?:生产|排期|日历)|多渠道(?:图文|稿件|内容)|图文稿|渠道执行|渠道(?:发布|分发)计划|选题(?:计划|排期|策划)|(?:公众号|小红书|抖音|知乎|视频号|短视频|社媒).{0,8}(?:选题|文案|文章|推文|笔记|脚本|草稿|内容计划)|\b(?:content calendar|social media plan|channel publishing plan)\b/i
const salesIntent=/^销售$|销售(?:跟进|话术|沟通|访谈|转化|方案|复盘)|客户(?:需求|跟进|异议|沟通|访谈|回访)|跟进(?:客户|话术|草稿|邮件)|客户转化|商机(?:复盘|分析|管理|推进|评估)|复盘.{0,8}(?:商机|成交)|客户.{0,8}(?:太贵|嫌贵|价格高)|异议回复|销售咨询|售前咨询|成交复盘|线索(?:转化|分级)|\b(?:sales follow[ -]?up|lead qualification|sales pipeline)\b/i
const outcomeIntent=/学习成果|课程目标|课时安排|按目标分配课时|考核标准/
const educationMethods={
 'exam-method-question-boundaries':['题目拆分',/题目拆分|小题边界|共用题干|答案分点/,'核对题干、小题边界及可答性'],
 'education-method-learning-diagnosis':['学习诊断',/学习诊断|对照复测/,'匿名核对学习目标与表现，列出复测依据']
}
const managementMethods={
 'governance-method-conflict-review':['多来源冲突复核',/多来源冲突|同标题异文|同文异名|合并遗漏/,'保留来源差异，标明冲突与遗漏'],
 'project-method-handoff':['项目交接',/项目交接|交接清单|交接差异|交接记录|两次.{0,6}交接|\bproject handoff\b/i,'核对两次交接记录、变化和未决事项'],
 'governance-method-release-audit':['交付版本审计',/交付版本|文件版本审计|当前版核对|核对当前版|归档恢复|成品版本|\brelease audit\b/i,'核对当前版与历史记录，列出恢复依据'],
 'operations-method-exceptions':['流程例外',/流程例外|例外流程|流程异常|异常恢复|复工条件|\bprocess exceptions?\b/i,'核对停止条件、责任范围和复工证据']
}
const production={
 'turing-exam':['考试组卷',/^考试$|模拟口试|组卷|出卷|出题|考试命题|命题计划|题库|试题|试卷|模拟卷|模拟题|模拟考试|考试与题库|考试大纲|考试标准|考试(?:设计|命题|蓝图|评分)|评分细则|答案解析|参考答案|考研(?:真题|复试|面试)|研究生复试|\b(?:exam paper|mock exam|question bank|grading rubric)\b/i,'只用获准材料设计模拟题，核对题目、答案和分值'],
 'turing-research':['文献研究',/^研究分析$|研究与检索|查文献|搜文献|文献(?:检索|综述|研究|筛选|回顾|评述|梳理|分析|调研)|(?:检索|查找|梳理|筛选|综述|查阅).{0,6}文献|研究综述|研究检索|(?:找|搜索|查找|检索|搜集|查阅).{0,8}论文|学术研究|学术检索|证据综述|论文(?:检索|研究|综述|分析|查证)|\b(?:literature review|literature search|academic research|bibliography)\b/i,'核对范围、来源和证据缺口，不编造引文'],
 'turing-project':['项目管理',/项目(?:管理|里程碑|排期|进度|风险|拆解|依赖|分工|任务拆分|风险评估)|里程碑|风险(?:清单|台账|登记表)|任务分解|关键路径|\b(?:project management|milestones?|risk register)\b/i,'列出里程碑、依赖和风险应对，不更改项目配置'],
 'turing-governance':['文件与资产治理',/资产与权限治理|(?:文件夹|目录|文件|资产).{0,4}(?:分类|权限|留存期限)|文件(?:治理|归档|留存|整理|资产管理)|资产(?:治理|分类|权限|登记|清单|归属)|目录权限|档案管理|访问权限审计|\b(?:file governance|asset register|file permissions?|asset registry)\b/i,'只提供分类和权限核查建议，不移动、删除或修改文件'],
 'turing-education':['课程教学',/教案|课程练习|学员练习|课堂评估|课堂评价|课程教学|教学实施|课程制作|课程大纲|教学大纲|授课计划|教学(?:设计|评估|评价|反馈|活动|方案|计划)|课程(?:设计|评估|评价)|(?:课堂|课后|随堂)练习|练习设计|(?:设计|准备|安排).{0,6}(?:节|堂|门).{0,6}课|设计(?:一道|一组|一个|一套|几道)练习|^设计练习$|备课|\b(?:lesson plan|instructional design|classroom exercises?)\b/i,'给出教学步骤、练习和可观察的评价标准'],
 'turing-career':['简历与求职',/简历|作品集|求职|岗位匹配|职业发展|职业规划|面试|岗位描述|(?:招聘|求职|公司|岗位|应聘|企业).{0,8}(?:初面|二面|终面|复试)|\b(?:job application|interview prep|mock interview|portfolio review|résumé)\b/i,'根据获准的匿名材料核对经历，不代投或联系招聘方'],
 'turing-video':['视频制作',/分镜|镜头表|镜头清单|视频(?:制作|剪辑|验收|后期|交付|如何剪辑)|交片验收|粗剪|精剪|声画同步|剪辑制作|剪片|剪成.{0,6}(?:短片|视频|成片)|素材剪辑|剪辑(?:计划|方案|验收|时间线|视频)|剪(?:一段|一个|一条|辑)?(?:短|这段)?视频|成片(?:验收|检查|复核)|\b(?:storyboard|video editing|video production)\b/i,'列出镜头、剪辑与成片验收步骤，不假定已渲染'],
 'turing-audio':['音频制作',/配音|混音|旁白录制|录.{0,6}旁白|处理底噪|去除底噪|录音(?:制作|验收|方案)|音频(?:制作|验收|后期|剪辑|处理|降噪)|人声降噪|对白剪接|对白录音|音轨处理|母版交付|响度检查|\b(?:audio mixing|voice[ -]?over|audio production)\b/i,'核对录音、混音与试听依据，不假定已制作']
}
const editorial={
 'media-method-source-matrix':['来源矩阵',/来源矩阵|资料分配|渠道用途|素材授权/,'核对资料来源、渠道和用途'],
 'media-method-claim-review':['事实审查',/事实审查|成稿核查|事实核验|成稿事实|版本复审/,'列出证据缺口和版本差异'],
 'media-method-evidence-grading':['样本证据分级',/样本证据分级|证据分级|独立批次/,'核对样本和复用范围'],
 'media-method-spoken-adaptation':['口播时长',/口播时长|试读语速/,'核对语速和停顿'],
 'video-method-transcript-evidence':['字幕时间码',/字幕时间码|字幕证据|录音校对|视频转写|逐字证据/,'核对字幕时间和原话']
}
const designChecks={
 'design-method-spatial-review':['空间视线与动线',/空间视线|参观动线|空间动线|视线遮挡|展项可见性/,'逐站核对路线、可见性与遮挡证据'],
 'image-method-cover-crops':['封面裁切',/封面图?裁[切剪]|多比例安全区|缩略图检查/,'核对不同取景比例下的主体和标题'],
 'image-method-sprite-audit':['精灵帧透明检查',/精灵帧|精灵图透明|锚点漂移|棋盘底/,'逐帧检查透明通道、边缘和锚点'],
 'presentation-method-demo-timeline':['演示时间轴',/(?:演示|ppt)时间轴|演示动画|讲解同步|演示.{0,6}总帧数/,'检查帧数、转场和讲解同步']
}
const creative={
 'turing-design':['视觉设计',/^(?:先做|做)?设计(?:主入口)?$|布局设计|窄屏表现|视觉(?:设计|规范|排版|层级)|品牌视觉|版式|海报设计|(?:做|设计|制作).{0,5}海报|界面设计|(?:网页|网站)设计|平面设计|排版|ui\s*设计|\b(?:graphic design|visual design|ui design|page layout)\b/i,'按使用场景核对信息层级、版式和可读性'],
 'turing-writing':['写作',/写作|文本创作|文字编辑|改稿|文案|润色|改写|校对|撰写|拟标题|修改标题|列提纲|写(?!明|出方案).{0,5}(?:文章|短文|正文|博文|介绍|说明|导语|展签|通知|标题|稿件|邮件|文稿|演讲稿)|\b(?:copywriting|proofreading|text editing)\b/i,'明确读者与用途，保留原意并核对事实和引文'],
 'turing-image':['图像处理',/^(?:做)?图[像片]$|图[像片](?:制作|处理|加工|修复|编辑|生成|调整|裁剪|裁切)|修图|图像分层|分层母版|透明 png 导出|图[像片]构图|(?:图片|图像|照片).{0,4}(?:去背景|调色|去噪|提亮|去底|加文字)|修复照片|抠图|生图|配图|绘图|(?:修整|处理|修改|生成|制作|编辑|修复).{0,5}(?:图片|图像|照片|插图)|\b(?:image editing|image processing|image generation)\b/i,'核对原图授权、处理范围、尺寸和导出要求'],
 'turing-presentation':['演示文稿',/^(?:只做|做|制作)?演示$|演示(?:与图表|文稿|设计|大纲|排版|稿)|幻灯片|^(?:图表|讲稿)$|信息图|数据可视化|图表设计|制作图表|(?<![a-z0-9_-])pptx?(?![a-z0-9_-])|powerpoint|\b(?:slide deck|presentation slides|infographic|data visualization)\b/i,'按听众和时长组织页面，核对图表来源与讲述顺序']
}
const developmentChecks={
 'web-method-acceptance':['网站本地验收',/(?:网站|网页|页面|前端|web)\s*(?:开发的?)?(?:本地)?(?:验收|只读检查)|(?:本地验收|只读检查)(?:网站|网页)|\b(?:website|web page) acceptance\b/i,'核对指定页面、视口和版本的实测记录'],
 'development-method-repository-check':['仓库完整性检查',/仓库完整性|未跟踪源码|悬空\s*import|\brepository integrity\b/i,'对照受控清单检查源码、依赖与缺件'],
 'ai-engineering-method-stage-approval':['AI 分段计费审批',/分段计费|计费(?:授权|审批)|分阶段计费|\bstaged billing\b/i,'核对阶段、额度与有效授权，不发起计费']
}
const developmentEntries={
 'turing-web':['Web 开发',/^(?:只做\s*)?(?:web|前端|web\s*前端)$|(?:网站|网页|前端|web)\s*(?:开发|建设|实现|表单|交互|组件|页面|应用)|(?:开发|搭建|实现|构建|做|制作|创建|修复|改造|部署).{0,8}(?:网站|网页|前端|后台页面|登录页|响应式页面)(?!设计|视觉|排版|配图|文案|插画)|响应式网页|\b(?:web development|website development|front[ -]?end development|web form|web app|build a website)\b/i,'交付网页实现，核对交互状态、可访问性和本地测试'],
 'turing-ai-engineering':['AI 工程',/ai\s*(?:工程|接口|开发|集成|工作流)|(?:智能体|技能|钩子|agent|skill|hook|mcp)\s*(?:开发|编排|实现|接入|集成|服务|适配)|(?:开发|实现|编写|创建|接入|编排|集成).{0,6}(?:智能体|技能|钩子|agent|skill|hook|mcp|大模型|本地模型|模型接口)|接入模型|模型(?:接入|适配器|接口)|\b(?:ai engineering|ai integration|ai api|model adapter|model integration|(?:agent|skill|hook|mcp) (?:development|integration|orchestration|server)|(?:create|develop|build) (?:an? )?(?:agent|skill|hook|mcp server)|skill authoring|prompt engineering)\b/i,'核对接口契约、权限与失败分支，用离线样例验证'],
 'turing-automation':['流程自动化',/\bn8n\b|\brss\b|订阅源|^(?:自动化|脚本|script|scripting)$|自动化(?:脚本|流程|任务|测试)|批处理$|(?:做|浏览器|表单|任务)自动化|脚本自动化|流程自动化|项目自动化|批处理(?:脚本|任务|流程)|批量处理|任务调度|定时任务|流水线编排|(?:写|编写|开发|实现).{0,10}脚本|(?:python|powershell|shell|bash)\s*脚本|\b(?:automation|batch processing|batch script|task scheduling|cron|write a script|python script|shell script)\b/i,'核对执行范围、重复运行、失败恢复与确认条件']
}
const developmentRoutes={...developmentChecks,...developmentEntries}
const developmentObjective=text=>text.replace(/(?:使用|调用|启用|通过|用)\s*(?:现有的?|已有的?)?\s*(?:[a-z0-9_-]+\s+){0,3}(?:mcp|agent|skill|hook)(?:\s*(?:服务|工具|插件))?(?![a-z0-9_-])/gi,'')
const artEntries={
 'turing-animation-rigging':['动画与绑定',/动画(?:制作)?(?:与|和)?绑定|绑定(?:角色)?(?:骨骼|骨架)|绑骨|建骨|骨架绑定|三维动画|关键帧动画|机械臂绑定|骨骼(?:绑定|动画|蒙皮)|角色(?:绑定|动画|动作|蒙皮)|模型蒙皮|(?:刷|绘制|调整)权重|蒙皮(?:权重|绑定)|(?:制作|做|创建|调整|绘制|设计|修复).{0,8}(?:走路|行走|跑步|待机|跳跃|循环|三维|3d|角色)动画|(?:制作|刷|绘制|调整|修复).{0,6}蒙皮|(?:动作|步态|走路|跑步)循环|制作关键姿势|\b(?:animation\s*(?:&| )\s*rigging|rigging|skinning|skin weights|skeletal animation|character animation|walk cycle|rig (?:a |the )?character)\b/i,'核对骨架、蒙皮变形与动作回放'],
 'turing-materials-textures':['材质与贴图',/材质(?:与|和)?(?:贴图|纹理)|材质(?:制作|球制作)|纹理绘制|贴图绘制|纹素密度|orm\s*(?:贴图|通道|打包)|打包\s*orm|(?:金属度|粗糙度|法线|基础色|漫反射)贴图制作|制作纹理|(?:展开|拆分)\s*uv|uv\s*(?:展开|拆分)|(?:制作|做|绘制|创建|生成|烘焙|画|重绘|修改|调整).{0,10}(?:材质(?!实例|函数|参数|槽|复核|检查|色偏)|贴图|纹理)|pbr\s*(?:材质|贴图)|\b(?:materials?\s*(?:&| )\s*textures?|texture painting|uv mapping|uv unwrapping|pbr (?:textures?|materials?)|(?:create|paint|make|author|bake) (?:a |the )?(?:material|textures?))\b/i,'核对贴图通道、色彩空间和重载后的模型表面']
}
const artChecks={
 'animation-rigging-method-retarget-review':['骨骼重定向',/(?:动画|动作|骨骼|角色)重定向|(?:检查|复核)重定向|重定向(?:检查|复核)|滑步|接触漂移|\b(?:motion|animation|skeleton) retargeting\b/i,'核对骨骼映射以及回放中的接触漂移'],
 'materials-textures-method-uv-coverage':['UV 覆盖率',/uv\s*(?:格子?|贴图)?(?:覆盖率|利用率|占用率)|贴图(?:格子?)?利用率|跨格三角形|\buv (?:coverage|utilization)\b/i,'逐格核对面积并集和重叠处理']
}
const artRoutes={...artEntries,...artChecks}
const artWrite=/(?:打包\s*orm|orm\s*打包|绑骨|建骨|绑定(?:角色)?(?:骨骼|骨架)|制作|创建|新建|绘制|重绘|调整|烘焙|修改|生成|修复|展开|刷权重|做.{0,8}(?:动画|材质|贴图|骨架|骨骼)|\b(?:create|paint|make|author|bake|rig|animate)\b)/i
const artReview=/审批|检查|核对|验收|复核|审查|排查|\b(?:review|check|inspect)\b/i
function artTarget(text,names){
 const named=Object.keys(artRoutes).find(id=>names.has(id))
 if(named)return named
 if(/ppt|幻灯片|演示动画|界面绑定|控件绑定|ui\s*绑定|数据绑定|账号绑定|动画脚本|动画视频|视频剪辑|css\s*动画/i.test(text))return
 const check=Object.entries(artChecks).find(([,v])=>v[1].test(text))
 if(check)return check[0]
 const entry=Object.entries(artEntries).find(([,v])=>v[1].test(text))
 if(hints['turingta-author'][1].test(text))return 'turingta-author'
 if(!entry){
  // Without the requested specialist, do not guess from a shared tool or asset name.
  return ['turingta-material','three-d-blender-bridge'].find(id=>hints[id][1].test(text))
 }
 if(/blender.{0,8}(?:连接|桥接)|连接.{0,6}blender/i.test(text)&&hints['three-d-blender-bridge'][1].test(text))return 'three-d-blender-bridge'
 // Existing specialists own diagnostics and target-specific operations.
 for(const id of ['toon-sdf-normal-baker','turingta-material','turing-unreal'])
  if(hints[id][1].test(text))return id
 if(/材质色偏|贴图丢失|丢图|材质复核|材质检查|材质导入后反光过强/.test(text)||entry[0]==='turing-materials-textures'&&artReview.test(text)&&hints['three-d-material-review'][1].test(text))return 'three-d-material-review'
 return entry[0]
}
// A model to be built can include an export format, dimensions and a preview.
// These constraints do not request a separate audit of an existing file.
const modelAction=/制作|做|创建|建个|建一|修改|调整|重建|搭建|生成|缩小|放大|拉长|改成|加厚|倒角|减面|雕刻|建模(?=\s*[一-龥])|build|create|make/i
const modeling=/建模\s*(?:一|个|这|那).+|^(?:只做|仅做)?建模$|blender(?:[- ]skills)?\s*(?:帮我|给我|里|中)?\s*(?:做|制作|创建|建个|建一|修改|雕刻|搭建)|三维建模|3d\s*建模|blender\s*建模|\bblender[- ]skills\b|(?:低模|高模|道具|场景|角色|模型)建模|(?:制作|做|建个|建一|创建|建造|搭建|生成|修改|调整|重建|建模|雕刻|建一个).{0,36}(?:低模|高模|模型|三维|3d|网格|可导出\s*(?:glb|gltf|fbx))|(?:低模|高模|模型|网格).{0,16}(?:缩小|放大|加厚|拉长|改成|倒角|减面)|\b(?:3d modeling|blender modeling|(?:build|create|model|make) (?:a |an |the )?(?:low[- ]poly|3d model))\b/i
const modelScope=/模型.{0,16}(?:加厚|拉长|倒角|减面)|可编辑模型|三维|3d|blender|低模|高模|建模|网格|轮廓|倒角|减面|拓扑|多边形|三角面|[长宽高深厚]\s*\d+\s*(?:毫米|厘米|mm|cm)|\b(?:glb|gltf|fbx|low[- ]poly)\b/i
const modelAdvice=/只做验收|仅做验收|仅查看|只查看|只看|先别做|先不要|只读|仅分析|先分析|先评估|先看|只分析|只问|只做(?:分析|验收|检查|计划)|如何|咨询|教程|说明|是什么|怎么|预算|方案|计划|验收|检查|复核|排查|不(?:要)?建模|先不做|安装|配置|下载|\b(?:review|check|read.only|explain|how to|install)\b/i
const avoidBlender=/(?:不用|别用|跳过|禁用|关闭|不使用|不采用|排除|无需|不要|禁止|拒绝|without|avoid|skip|disable|do not use|don't use)[^,;。\n]{0,10}?blender(?!\s*mcp)|(?<!不|别|不要|无需|禁止|不用|不使)(?:使用|只用|改用|用|在|指定|限定|in |using )\s*(?:maya|3ds\s*max|cinema\s*4d|c4d|houdini|zbrush|犀牛|rhino)/i
// An object brief and its requested model files often occupy separate sentences.
const modelDelivery=/^(?:请)?(?:交付|输出|提供|导出|保存为|附上)\s*(?:可编辑(?:的)?模型|(?:glb|gltf|fbx)\b)/i
const objectRequest=/^(?:(?:请|帮我|给我)\s*)*(?:做|制作|建个|建一|创建|搭建|生成).+/i
const otherObject=/网站|网页|海报|插画|教程|图片|渲染图|产品图|预览图|分析|评估|检查|验证|脚本|程序|插件|演示|动画|材质|贴图/
const modelPreview=/^(?!.*(?:制作|检查|绘制|设计|生成|做|另|再)).{0,18}(?:产品图|预览图|渲染图)$/
function modelTarget(text,query,object){
 if(text!==object&&(!modeling.test(text)||!modelScope.test(query)))return false
 if(/海报|插画|图片|网页|网站|演示文稿|风格图|数据建模|建模(?:预测|分析|估算|计算|统计)|预测(?:销售|销量)|(?:大|语言|数学|商业|统计|业务|数据|金融|分类|机器学习|神经网络|本地|ai\s*)模型|模型(?:训练|接口|适配|接入|开发|推理|参数|服务)|效果图|图标|绘制插图|插件|脚本|视频|教程录制|动画(?:短片|视频)|材质实例|材质参数|导出检查|制作视频|模型法线|网格检查|模型复核|拓扑检查|blender.{0,8}(?:连接|桥接)|(?:连接|桥接).{0,8}blender/i.test(text))return false
 if(hints['three-d-export-check'][1].test(text)&&!/(?:低模|高模|模型|三维道具|三维场景|可导出|可编辑)/.test(text))return false
 return true
}
function supportsModelReference(version){
 const match=/^(\d+)\.(\d+)\.\d+$/.exec(version)
 return !!match&&(Number(match[1])>0||Number(match[2])>=5)
}
const modelReference=Object.freeze({
 skillId:'blender-skills',sourceId:'blender-skills-v130',version:'1.3.0',
 entry:'skills/turing-three-d/references/blender.md',mode:'bundled',native:'trusted-enabled-same-version',onDisabled:'stop',
 requiresHostVerification:true,install:false
})
const hints={
 ...artRoutes,
 ...developmentRoutes,
 ...designChecks,
 ...creative,
 ...editorial,
 ...production,
 ...managementMethods,
 ...educationMethods,
 'education-method-outcome-planning':['课程目标与课时安排',outcomeIntent,'将学习成果与练习和考核逐项对应'],
 'turing-media':['平台运营',mediaIntent,'仅拟项目内内容草稿和渠道计划，不登录或发布'],
 'turing-sales':['销售跟进',salesIntent,'核对需求，拟项目内跟进草稿，不联系客户或作承诺'],
 'turing-operations':['机构运营',operationsIntent,'核对统计口径和业务约束，给出可验证的下一步'],
 'turing-export':['导出独立插件',/(?:技能|智能体|插件|skills?|agents?).{0,12}(?:打包|独立插件|分享包|zip)|(?:打包|分享|导出).{0,12}(?:技能|智能体|插件|skills?|agents?)/i,'核对可分享范围和依赖'],
 'turingta-author':['材质资产写入',/材质资产写入|(?:编辑|修改|创建|新建)\s*(?:(?:ue[45]?|unreal|虚幻)\s*(?:中的?|里的?)?)?材质实例|材质实例(?:编辑|创建|写入)|新建材质函数|创建参数集合|ue-material-agent|修改材质参数/i,'核对目标、编译、保存与跨进程读回'],
 'turingta-engine':['引擎着色研发',/引擎着色研发|旧版着色路径|toon-development|ue-substrate|toonpayload|双编译器/i,'对照分支、编译器、着色路径和历史依据'],
 'turingta-history':['项目历史经验',/项目历史经验|查找历史事故|技术美术记忆|ta-rex|历史决策/i,'按来源和版本回查旧案，核对当前结论'],
 'turingta-recovery':['技能备份与恢复',/技能备份与恢复|恢复项目技能|技能备份|迁移恢复脚本|经验增量采集/i,'核对快照、冲突和隔离恢复证据'],
 'toon-sdf-normal-baker':['SDF Normal Baker',/sdf[ -]+normal[ -]+baker|鼻部法线烘焙|阴影图集生成法线|手绘阴影序列/i,'核对角度、UV、SDF 预览和导出法线误差'],
 'turingta-route':['技术美术分工',/技术美术分工|角色ta交接|渲染ta分派/i,'明确待查阶段与交接证据'],
 'turingta-material':['角色装配与材质',/角色装配与材质|角色装配|角色换装|材质槽错位|材质参数回读|角色衣服材质/i,'对齐网格分段、材质槽与实例参数'],
 'turingta-payload':['角色着色与数据传递',/角色着色与数据传递|eye-003|hair-001|skin-001|虹膜穿边|眼球折射|发片分层|发片逆光|脸身高光|手绘高光|脸部阴影方案|着色载荷|闭包读写/i,'按方案核对数据输入、着色、合成和回读'],
 'turingta-lookdev':['角色灯光与曝光',/角色灯光与曝光|角色过曝|脸部过曝|远近亮度|灰棚验收|角色扫光|角色入场景过曝/i,'控制单一变量并标明曝光与显示条件'],
 'turingta-shadow':['逐灯投影与自阴影',/逐灯投影与自阴影|自阴影|刘海双影|投影外泛|自投排除|casttoonshadow|tooncharacter/i,'核对每盏灯、投射边界与接收关系'],
 'turingta-transfer':['方案迁移与归档',/方案迁移与归档|角色方案迁移|技术美术迁移|角色管线迁移|离线依赖检查/i,'整理可移植实现、依赖和未验证项'],
 'turingta-trace':['运行时追踪',/运行时追踪|角色资源追踪|android偏移|日志时钟|流式加载追踪/i,'给出时间线、证据和首处分歧'],
 'turingta-ui':['界面绘制与命中',/界面绘制与命中|透视命中|控件命中|界面绘制|ui交接/i,'对齐控件绘制和命中区域'],
 'turingta-vfx':['Niagara 与角色特效',/Niagara 与角色特效|niagara|特效挂接|拖尾特效|命中特效/i,'核对挂接、事件、回收及性能预算'],
 'three-d-model-review':['模型复核',/(?:检查|复核)(?:现有|已有|既有|三维|3d\s*)模型$|模型法线|法线翻转|翻面|拓扑|网格检查|非流形|mesh audit|normals?(?![ -]+baker)/i,'列出网格问题、位置和复现证据'],
 'three-d-material-review':['材质复核',/丢图|材质导入后反光过强|材质色偏|材质通道|(?:检查|复核|分析)\s*orm|颜色空间|贴图丢失|材质检查|材质复核|roughness|色彩管理|pbr/i,'核对贴图通道与色彩空间，给出复核证据'],
 'three-d-export-check':['导出检查',/(?:glb|gltf|fbx).{0,8}(?:回导|导出|重导|检查|验收|验证)|(?:回导|导出|检查|验收).{0,8}(?:glb|gltf|fbx)|导出检查|round.trip/i,'核对导出与回导一致性，列明未验证项'],
 'turing-unreal':['TuringTA',/(?:ue[45]?|unreal|虚幻).{0,16}(?:shader|渲染性能|材质|着色器|gpu)|shader.{0,8}(?:耗时|性能)|turingta(?!-)/i,'定位渲染开销，区分测量结果和假设'],
 'turing-game-dev':['Gamer',/godot.{0,16}(?:判定|碰撞|跳跃|落地|输入|玩法|原型|游戏|移动)|玩法原型|游戏玩法|游戏开发|游戏碰撞/i,'给出复现条件和玩法验证结果'],
 'turing-garment':['服装设计',/服装设计|版型|制版|marvelous designer|服装打板/i,'核对版型与制作条件'],
 'three-d-blender-bridge':['Blender 连接',/blender.{0,8}(?:mcp|连接|桥接)/i,'核对连接状态和适用范围'],
 'turing-three-d':['三维建模',modeling,'按要求核对形态、尺寸与可交付性']
}
// A named method takes precedence. A generic request must describe a design
// decision, not merely mention a demo, a project or the word "design".
const methods={
 'design-stanford-thinking':{
  name:'斯坦福设计思维',named:/斯坦福(?:大学)?(?:的?设计(?:思维|模式|方法|模型|流程)?)?|(?<![a-z0-9_-])(?:stanford[ -]design[ -]thinking|d\.school|design-stanford-thinking)(?![a-z0-9_-])/i,
  signal:/^产品原型$|设计思维|design thinking|(?:用户|使用者)(?:访谈|调研|观察|研究|需求验证|体验设计)|同理心访谈|可用性测试|原型(?:设计|试验|验证|测试)|(?:验证|测试|设计|做|开发).{0,12}(?:产品原型|交互原型|体验原型|可测试的?\s*demo|产品\s*demo)|(?:做|设计|创建|开发)(?:一?个)?(?:小型?|小)?\s*demo\b|(?:demo|原型).{0,12}(?:用户|假设|体验|可用性)|(?:产品|交互)设计/i,
  acceptance:'说明用户任务和未验证假设，交付可观察的原型与测试判据'
 },
 'design-double-diamond':{
  name:'双钻设计模型',named:/双钻(?:石)?(?:设计|模型|模式|法|流程|框架)?|(?<![a-z0-9_-])(?:double[ -]?diamond|design-double-diamond)(?![a-z0-9_-])/i,
  signal:/服务设计|流程(?:设计|再造|优化)|(?:规划|设计|梳理|改进|优化|重构|重做).{0,12}(?:流程|产品方案)|(?:产品|服务|项目)(?:规划|立项|方案|计划)|(?:设计|比较|对比|评估|筛选).{0,8}方案|方案(?:设计|取舍|比较|选型)|范围收敛|试点交付|问题界定/i,
  acceptance:'交代问题与方案的取舍，列出试点依据、验收和退出条件'
 }
}
function designChoice(text,paired){
 const choices=Object.keys(methods)
 const named=choices.filter(k=>methods[k].named.test(text))
 if(named.length>1)return null
 if(named.length){
  const key=named[0],word=methods[key].named.exec(text)[0]
  if(/(?:不要(?:使?用|采用)?|不用|别用|无需(?:使用)?|不采用|不使用|跳过|排除)\s*$/.test(text.slice(0,text.indexOf(word))))return
  if(!paired&&/^斯坦福(?:大学)?$/.test(word)&&!/设计|模型|方法|思维|流程|模式|原型|产品|项目计划|demo/.test(text))return
  if(/双钻(?:石)?(?:戒|耳|项链|珠宝|价格|吊坠)/.test(text))return
  return {key,word,weight:98}
 }
 if(/仅(?:改|调整)|只(?:需|要)?(?:改|调整|润色|排期|排版|翻译|美化)|游戏玩法|玩法原型|原型链|设计模式|游戏碰撞|(?:安装|升级|卸载).{0,12}插件/i.test(text))return
 // Use the outer decision for a portfolio or process plan, and the concrete
 // experiment for a prototype. Never substitute an unrequested sibling.
 const key=/项目计划|项目规划|试点交付|方案取舍|范围收敛/.test(text)?'design-double-diamond':choices.find(k=>methods[k].signal.test(text))
 if(key)return {key,word:methods[key].signal.exec(text)[0],weight:74}
}
const safety=/发布|推送|传输|上传|同步|入库|授权|安装|管理器|项目管理|权限管理|删除|转账|支付|部署|publish|deploy|push|install|sync|permission/i
const common=/^(?:检查|复核|查看|使用|进行|审查|分析|项目|任务|工作|输出|验证|处理|帮我|执行|自动|需要|please|check|review|test|project|use|the|and|for)$/i
const words=text=>[...new Set([...new Intl.Segmenter('zh',{granularity:'word'}).segment(text.toLowerCase())]
 .filter(x=>x.isWordLike&&x.segment.length>=2&&!common.test(x.segment)).map(x=>x.segment))]
// A short standalone goal can be meaningful even if the segmenter splits
// it into single characters. Require a literal phrase in the skill's scope.
const negative=/(?:(?:不做|别做|不进行)(?=\s*(?:销售|媒体|平台运营|客户跟进|渠道执行|客户回访|教学|教育|教案|求职|简历|面试|音频|视频|配音|混音|分镜|剪辑|考试|研究|文献|出卷|出题|组卷|项目管理|文件治理|里程碑|网页设计|网站设计|短视频脚本|视觉设计|排版|写作|图像|配图|演示|幻灯片|ppt))|不(?=(?:生成|制作|修整|改写|润色)(?:图像|图片|配图|演示|幻灯片|ppt|说明|文案))|不(?:组卷|出卷|出题|命题)|不要|不用|别用|无需|不采用|不使用|跳过|(?<!自投)排除|禁止使用|禁用|不需要|(?<![a-z0-9_-])(?:skip|exclude|without|do not use|don't use)(?![a-z0-9_-]))/i
const disabled=/不(?:用|要|需)(?:分派|分工|委派|子任务)|禁止委派|不要检查|不要只|仅聊天|闲聊/i
const readOnlyRequest=/只读|(?:不要|禁止|不允许|无需|别|不)(?:再|直接|实际|做任何)?(?:修改|改动|写入|变更|保存|编辑)|\bread[ -]?only\b|\b(?:without|no|do not|don't)\s+(?:any\s+)?(?:chang|edit|writ|modif)/i
const alternative=/(?:或|(?<![a-z0-9_-])or(?![a-z0-9_-])|二选一)/
// Preserve registered compound labels when splitting adjacent goals.
const compounds=Object.values(hints).map(([label])=>label.toLowerCase()).filter(label=>label.includes('与')).concat(['动画制作与绑定','材质与纹理','研究与检索','资产与权限治理','考试与题库','图像生成与编辑','图像制作与编辑'])
const splitGoals=text=>text
 // Keep the common verb when two art deliverables share it.
 .replace(/((?:制作|创建|做).{0,8}(?:角色动画|骨骼动画|关键帧动画|走路动画|蒙皮|骨骼绑定|绑骨)|绑定骨骼|绑骨|建骨)(?:和|与|并)(?=贴图|纹理|材质(?!实例))/g,'$1、制作')
 .replace(/((?:制作|创建|做|绘制).{0,8}(?:贴图|材质|纹理))(?:和|与|并)(角色|骨骼|关键帧)?动画/g,
  (_,prefix,kind)=>prefix+'、制作'+(kind||'三维')+'动画')
 .replace(/(绑骨|骨骼绑定|建骨)(?:和|与)动画/g,'$1 动画')
 .replace(/(金属度|金属感|粗糙度|法线|基础色|漫反射|角色动作|骨骼绑定|蒙皮权重)(?:和|与)(?=粗糙度|金属度|法线|基础色|漫反射|蒙皮权重|角色动作)/g,'$1 ')
 .replace(/\b(animation|materials?)\s+and\s+(rigging|textures?)\b/gi,'$1 & $2')
 .replace(/动画和绑定|材质和(?:贴图|纹理)/g,s=>s.replace('和','与'))
 .replace(/(?<!参)与/g,(word,i,normalized)=>
 compounds.some(label=>normalized.startsWith(label,i-label.indexOf(word)))?word:'、').split(/、|以及|(?<!涉)及(?!时)|同时|并且|配合|搭配|结合|然后|接着|二选一|(?:再|最后)(?=建个|打包|绑骨|建骨|为.{0,8}(?:绑定|制作|绘制)|给.{0,8}(?:绑定|制作|绘制)|绑定|绘制|烘焙|展开|实现|接入|开发|编写|做|写|润色|修整|制作|改写|排版)|并(?=导出\s*(?:glb|gltf|fbx)|绑定|制作|绘制|烘焙|展开)|(?:再|并)(?=用|使用|检查|统一|建立|创建|审阅|评审|设计|复核|调整|优化|评估)|(?<!饱)和(?!度)|(?<!\+)\+(?!\+)|(?<![a-z0-9_-])(?:and|plus|then|or)(?![a-z0-9_-])|或者?/)
 .map(s=>s.trim()).filter(Boolean)
const scopedExclusions=Object.entries(hints).filter(([id])=>
 Object.hasOwn(developmentRoutes,id)||Object.hasOwn(artRoutes,id)||id==='turing-three-d'||/^(?:three-d-|turingta-|toon-sdf-normal-baker$|turing-unreal$)/.test(id))
const ids=text=>new Set(text.split(/[^a-z0-9_-]+/).filter(Boolean))
function goals(query,items){
 // Gather exclusions before ranking any clause, including ambiguity previews.
 const positive=[],excluded=[]
 for(const clause of query.split(/[,，;；。\n]/)){
  // Match exclusions against the same labels and aliases used for dispatch.
  const reject=/(?:不(?=检查|复核|制作|建模)|不制作|不绘制|不绑定|不做|别做|不进行|禁止|停用|关闭|不开发|不写|\b(?:do not|don't|avoid|no)\b)\s*/i.exec(clause)
  const target=reject&&clause.slice(reject.index+reject[0].length).trim()
  const general=negative.exec(clause)
  const match=target&&(!general||reject.index<general.index)&&scopedExclusions.some(([id,[,pattern]])=>
    ids(target).has(id)||pattern.test(target)||pattern.test(clause.slice(reject.index)))?reject:general
  if(!match)positive.push(...splitGoals(clause))
  else{
   positive.push(...splitGoals(clause.slice(0,match.index)))
   const suffix=clause.slice(match.index+match[0].length)
   const targetText=/^(?:不用|别用|不使用|禁止使用)$/.test(match[0])?developmentObjective('用'+suffix):suffix
   excluded.push(...splitGoals(targetText==='用'+suffix?suffix:targetText))
  }
 }
 if(!excluded.length)return {parts:positive,eligible:items}
 const denied=ids(excluded.join(' '))
 // A denied identifier applies to that item, not siblings sharing an ID token.
 const topics=excluded.map(s=>s.replace(/[a-z0-9]+(?:[-_][a-z0-9]+)+/g,' '))
 const blocked=designTopics.filter(([pattern])=>topics.some(t=>pattern.test(t)))
 const terms=new Set(topics.map(phrase).filter(Boolean))
 const parts=positive.filter(s=>!blocked.some(([pattern])=>pattern.test(s))&&!terms.has(phrase(s)))
 const veto=(id,description)=>{
  if(denied.has(id))return true
  const name=id.replaceAll('-',' ')
  // A recognized primary topic wins over secondary terms in the description.
  if(designTopics.some(([,pattern])=>pattern.test(name)))return blocked.some(([,pattern])=>pattern.test(name))
  const primary=description.toLowerCase().split(/[.,，。;；]/,1)[0]
  return blocked.some(([pattern])=>pattern.test(primary))||terms.has(phrase(primary))
 }
 const eligible=items.filter(({skillId,description})=>!veto(skillId,description)&&
  !topics.some(t=>Object.hasOwn(methods,skillId)&&methods[skillId].named.test(t)||
                   Object.hasOwn(hints,skillId)&&hints[skillId][1].test(t)))
  .map(item=>({...item,agents:item.agents.filter(a=>!veto(a.agentId,a.description))}))
 // A filtered goal may supply a shared review verb, never write intent.
 return {parts,eligible,sharedReview:positive.some(s=>review.test(s)&&!parts.includes(s))}
}
// Translate topics, not individual skill IDs. A method may mention several
// sibling methods in its examples. Only its own name supplies topic evidence.
const designTopics=[
 [/视觉层级|视觉层次|信息层级|\bvisual hierarchy\b/,/\bvisual hierarchy\b/],
 [/间距|留白|\b(?:spacing|white ?space)\b/,/\b(?:spacing|white ?space)\b/],
 [/布局网格|版式网格|布局栅格|\blayout grid\b/,/\blayout grid\b/],
 [/字体排印|文字排版|\btypography\b/,/\btypography\b/],
 [/配色方案|调色板|\bcolou?r palette\b/,/\bcolou?r palette\b/],
 [/颜色对比度|色彩对比度|\bcolou?r contrast\b/,/\bcolou?r contrast\b/]
]
const review=/审阅|评审|复核|检查|点评|诊断|评价|已有稿|现有稿|\b(?:critique|audit|evaluate|review|check|assess)\b/
const create=/新设计|新建|建立|创建|统一|设计一|制作|生成|\b(?:create|build|establish|define|generate|standardize|standardise)\b/
function intent(text){
 return review.test(text)===create.test(text)?null:review.test(text)?'review':'create'
}
function topicScore(topics,action,skillId,description){
 const name=skillId.replaceAll('-',' ')
 if(!topics.length||!designTopics.some(([,pattern])=>pattern.test(name)))return
 const topic=topics.find(([,pattern])=>pattern.test(name))
 if(!topic)return [0,[]]
 // Classify by the primary verb only, never by a later "For ... use ...".
 const primary=description.trim().toLowerCase().split(/[\s,，。；;]/,1)[0]
 const role=review.test(name)?'review':intent(primary)
 if(action&&role&&action!==role)return [0,[]]
 return [action&&role?90:82,[topic[0]]]
}
function phrase(text){
 const goal=text.replace(/^(?:请|帮我|先|使用|采用|综合|运用|检查|复核|评估|调整|优化|改善|修改|生成|拉开|实现|用|\s)+/,'').split('的').at(-1).trim()
 return /^[一-龥]{2,24}$/.test(goal)&&!common.test(goal)&&!/^(?:设计|工具|模型|技能|效果|方法|内容|问题|用户|系统|页面|方案|插件)$/.test(goal)?goal:''
}
function score(id,description,tokens,names,goal){
 if(names.has(id.toLowerCase()))return [100,[id]]
 const scope=description.normalize('NFKC').toLowerCase().split(/(?:[.;。；]\s*(?:for\b|see\b|refer to\b|可参阅|请参阅|另见|改用))/,1)[0]
  .split(/[，,。；;]/)
  .filter(s=>!/(?:不适用|不处理|不负责|排除|不包含|不支持|不用于)/.test(s)).join(' ')
 if(goal&&scope.includes(goal))return [scope.includes('「'+goal+'」')?78:72,[goal]]
 const specific=tokens.filter(w=>(w.length>=4||/[一-龥]/.test(w))&&scope.includes(w))
 return specific.length>=2||specific.some(w=>w.length>=5)?[Math.min(70,24+specific.length*9),specific.slice(0,4)]:[0,[]]
}
function ambiguous(tasks){
 // Review choices are metadata only, never a dispatch list or a new grant.
 const candidates=tasks.slice(0,4).map(({pluginId,skillId,evidence,agent})=>({
  pluginId,skillId,evidence,...(agent?{agentId:agent.agentId}:{})}))
 return {status:'ambiguous',tasks:[],candidates}
}
// Ponytail is reference guidance even when a tool or solution references it.
const guidanceOnly=({pluginId,skillId})=>pluginId==='turing-development'&&skillId===pluginId
export function plan(query,items){
 const none={status:'none',tasks:[]}
 if(!items.length||disabled.test(query))return none
 const normalized=query.normalize('NFKC').toLowerCase()
 // Keep related observations together even when punctuation splits the goal.
 const opsOff=/(?:关闭|停用|禁用|别用|跳过|不要用|不用|排除)\s*(?:机构运营|运营|turing-operations)/.test(normalized)
 // A package veto also covers its methods. A veto of the main entry does not.
 const excluded=[...normalized.matchAll(/(?:关闭|停用|禁用|别用|跳过|不用|排除|不使用|不要|无需|不需要|不做|别做|不进行|禁止使用)\s*(?:用|使用|做|进行)?\s*(自媒体|媒体|平台运营|turing-media|销售|turing-sales|教学|教育|求职|职业|视频|音频|turing-education|turing-career|turing-video|turing-audio|考试|研究|组卷|项目管理|项目主入口|文件治理|资产治理|运营|机构运营|turing-operations|turing-exam|turing-research|turing-project|turing-governance|设计与创作|设计包|视觉设计|设计|写作|图像|演示|turing-design|turing-writing|turing-image|turing-presentation|3d包|turing-three-d|turing 3d|3d(?![a-z0-9_-])|开发包|turing-development|网站开发|网页开发|web|ai\s*(?:工程|engineering)|自动化|turing-web|turing-ai-engineering|turing-automation)\s*(主入口|主技能|标准入口)?/g)]
 const designPackOff=excluded.some(([,target,entry])=>!entry&&/^(?:设计与创作|设计包|turing-design)$/.test(target))
 const artPackOff=excluded.some(([,target,entry])=>!entry&&/^(?:3d包?|turing 3d|turing-three-d)$/.test(target))
 const developmentPackOff=excluded.some(([,target,entry])=>!entry&&/^(?:开发包|turing-development)$/.test(target))
 const mediaOff=excluded.some(([,target])=>/媒体|平台运营|turing-media/.test(target))
 const mediaPackOff=excluded.some(([,target,entry])=>!entry&&/媒体|turing-media/.test(target))
 const salesOff=excluded.some(([,target])=>/销售|turing-sales/.test(target))
 const educationPackOff=excluded.some(([,target,entry])=>!entry&&/教育|turing-education/.test(target))
 const operationsPackOff=excluded.some(([,target,entry])=>!entry&&/^(?:运营|turing-operations)$/.test(target))
 const off=new Set(excluded.map(([,target])=>({视觉设计:'turing-design',设计:'turing-design',写作:'turing-writing',图像:'turing-image',演示:'turing-presentation',考试:'turing-exam',组卷:'turing-exam',研究:'turing-research',项目管理:'turing-project',项目主入口:'turing-project',文件治理:'turing-governance',资产治理:'turing-governance',教育:'turing-education',教学:'turing-education',求职:'turing-career',职业:'turing-career',视频:'turing-video',音频:'turing-audio'})[target]??target))
 for(const [,target] of excluded){
  if(/^(?:web|网站开发|网页开发)$/.test(target))off.add('turing-web')
  if(/^ai\s*(?:工程|engineering)$/.test(target))off.add('turing-ai-engineering')
  if(target==='自动化')off.add('turing-automation')
 }
 const paired=Object.values(methods).every(m=>m.named.test(normalized))&&!/双钻(?:石)?(?:戒|耳|项链|珠宝|价格|吊坠)|斯坦福大学的?申请/.test(normalized)
 const {parts:clauses,eligible,sharedReview}=goals(normalized,items)
 const motion=motionGoal(normalized)
 if(motion){
  if(artPackOff||/(?:跳过|禁用|关闭|不做|不使用|排除|停用|不用)\s*(?:动画与绑定|turing-animation-rigging)/.test(normalized))return none
  return motionPlan(motion,eligible,safety.test(normalized)||readOnlyRequest.test(normalized.replace(/(?:不要|不|别|禁止)(?:直接)?(?:改动|修改|编辑)(?:原件|原文件|源文件|原模型|源模型)/g,'')))
 }
 const object=clauses.some(t=>modelDelivery.test(t))&&!clauses.some(t=>modeling.test(t))?
   clauses.find(t=>objectRequest.test(t)&&!modelAdvice.test(t)&&!otherObject.test(t)):undefined
 const modelBrief=clauses.some(t=>modelTarget(t,normalized,object)&&!artTarget(t,ids(t)))
 // Count actual goals, not the individual dimensions and appearance notes in a model brief.
 const parts=modelBrief?clauses.filter(t=>!modelPreview.test(t)&&!/^(?:可?导出|交付|输出|保存为)\s*(?:glb|gltf|fbx)(?:格式|文件)?$/i.test(t)&&(modelTarget(t,normalized,object)||/先|再|另|然后|接着|请|制作|创建|写|做|检查|验证|分析|复核|验收|发布|部署/.test(t)||
   Object.values(hints).some(([,pattern])=>pattern.test(t))||[...ids(t)].some(id=>Object.hasOwn(hints,id)))):clauses
 const overall=sharedReview?'review':intent(parts.join(' '))
 if(parts.length>10)return none
 const observation=/(打开率|打开量|阅读量|下载量|访问量|安装量?).{0,12}(?:咨询|转化|复用|留存).{0,5}(?:少|低|差|下降|不足)/.exec(parts.join(' '))
 // Recruitment and admissions both use 复试. Explicit academic context takes priority.
 const academic=/考研|研究生复试|招考|(?:招生|入学).{0,10}(?:面试|复试)|试题组卷|论文研究/.test(normalized)
 const unclearInterview=/复试/.test(normalized)&&!/(?:求职|应聘|招聘|公司|企业|岗位|工作面试)/.test(normalized)
 const productionGoal=parts.some(part=>Object.values(production).some(([,pattern])=>pattern.test(part)))
 const tasks=new Map()
 for(const text of parts){
  if(/^(?:turing-development|通用开发规范)$/.test(text))continue
  if(productionGoal&&/^(?:验收|制作验收|交付验收|评估|反馈)$/.test(text))continue
  const tokens=words(text),candidates=[],choice=designChoice(text,paired)
  const names=ids(text),goal=phrase(text)
  const artGoal=artTarget(text,names)
  const topics=designTopics.filter(([pattern])=>pattern.test(text)).map(([pattern,name])=>[pattern.exec(text)[0],name])
  const action=intent(text)??overall
  const productionTopic=Object.values(production).some(([,pattern])=>pattern.test(text))
  const outcome=outcomeIntent.test(text)||names.has('education-method-outcome-planning')
  const av=production['turing-video'][1].test(text)||production['turing-audio'][1].test(text)
  const specificEducation=Object.entries(educationMethods).some(([id,[,pattern]])=>names.has(id)||pattern.test(text))
  const specificManagement=Object.entries(managementMethods).some(([id,[,pattern]])=>names.has(id)||pattern.test(text))
  const configuration=/项目.{0,6}(?:授权|配置|设置|插件开关)|(?:配置|授权).{0,4}项目|管理器|\bmanager\b/.test(text)
  const specificMedia=Object.entries(editorial).some(([id,[,pattern]])=>names.has(id)||pattern.test(text))
  const designCheck=Object.entries(designChecks).some(([id,[,pattern]])=>names.has(id)||pattern.test(text))
  const checkGoal=Object.entries(developmentChecks).some(([id,[,pattern]])=>names.has(id)||pattern.test(text))||names.has('web-acceptance-reviewer')
  const knowledgeSite=/知识库|建库|knowledge base/i.test(text)&&/网站|网页|站点|web|建库/i.test(text)
  const scriptContent=/短视频|口播|分镜|配音|拍摄|剧情|(?:视频|教学|直播|演示|影视|电影|广告|课程|游戏)脚本|(?:video|movie|podcast) script/i.test(text)||mediaIntent.test(text)
  // An existing tool used for another task is not an adapter to implement.
  const objective=developmentObjective(text)
  const buildGoal=Object.entries(developmentEntries).find(([id])=>names.has(id))?.[0]??
   (!knowledgeSite&&Object.entries(developmentEntries).find(([id,[,pattern]])=>pattern.test(objective)&&!(id==='turing-automation'&&scriptContent))?.[0])
  const model=!artGoal&&!buildGoal&&!checkGoal&&modelTarget(text,normalized,object)
  const advice=model&&(modelAdvice.test(text)||/(?:只|仅|先)(?:做)?(?:查看|看|分析|评估|咨询|验收|检查|计划)|先不(?:做|改|建模)/.test(normalized))
  const modelingOnly=model&&!advice&&!avoidBlender.test(normalized)
  const engineering=/代码|插件|程序|接口|编译|报错|异常|故障|崩溃|调试|脚本开发|\b(?:api|bug|error|debug)\b/i.test(text)
  const slides=creative['turing-presentation'][1].test(text)
  // A follow-up clause describing how to document an existing decision is not a second assignment.
  const rationale=/^(?:写明|说明|列出|注明|写出)/.test(text)&&Object.keys(methods).some(id=>tasks.has('turing-design/'+id))
  const creativeGoal=Object.values(creative).some(([,pattern])=>pattern.test(text))
  const otherDomain=productionTopic||outcome||specificEducation||specificMedia||specificManagement||mediaIntent.test(text)||salesIntent.test(text)||operationsIntent.test(text)
  for(const item of eligible){
   const {skillId,pluginId,pluginVersion,agents,description,fingerprint}=item
   if(guidanceOnly(item)||pluginId==='turing-three-d'&&artPackOff||pluginId==='turing-development'&&developmentPackOff||pluginId==='turing-design'&&designPackOff||pluginId==='turing-media'&&mediaPackOff||pluginId==='turing-education'&&educationPackOff||pluginId==='turing-operations'&&operationsPackOff)continue
   if(model&&skillId!=='turing-three-d'||skillId==='turing-three-d'&&modeling.test(text)&&!model)continue
   const namedAgent=agents.some(a=>names.has(a.agentId))
   // Decide before considering grants. Never substitute another package for a missing art slot.
   if(artGoal?skillId!==artGoal&&!names.has(skillId)&&!namedAgent:Object.hasOwn(artRoutes,skillId))continue
   const method=pluginId==='turing-design'&&Object.hasOwn(methods,skillId)?methods[skillId]:null
   if(method&&choice?.key!==skillId&&!names.has(skillId)&&!namedAgent)continue
   const [specialty,pattern,acceptance]=method?[method.name,null,method.acceptance]:Object.hasOwn(hints,skillId)?hints[skillId]:[skillId,null,'按技能要求提交可复核结果与限制']
   const ops=pluginId==='turing-operations'&&skillId===pluginId
   const media=pluginId==='turing-media'&&skillId===pluginId
   const sales=pluginId==='turing-sales'&&skillId===pluginId
   const match=model&&text===object?[text]:pattern?.exec(text)??(ops&&observation&&text.includes(observation[1])?[observation[1]]:null)
   const build=Object.hasOwn(developmentEntries,skillId),inspection=Object.hasOwn(developmentChecks,skillId)
   if(build&&(off.has(skillId)||!names.has(skillId)&&(checkGoal||buildGoal!==skillId)))continue
   if(inspection&&!match&&!names.has(skillId)&&!namedAgent)continue
   // Check the requested scope before eligibility. A missing entry must not
   // turn shared words such as "agent" or "website" into another assignment.
   if((checkGoal||buildGoal)&&!build&&!inspection&&!names.has(skillId)&&!namedAgent)continue
   const creativeEntry=Object.hasOwn(creative,skillId),checkEntry=Object.hasOwn(designChecks,skillId)
   if(checkEntry&&!match&&!names.has(skillId))continue
   if(creativeEntry&&(off.has(skillId)||!names.has(skillId)&&(!match||engineering||choice||designCheck||otherDomain||configuration||slides&&skillId!=='turing-presentation')))continue
   const managementMethod=Object.hasOwn(managementMethods,skillId)
   const educationMethod=Object.hasOwn(educationMethods,skillId)
   if((managementMethod||educationMethod)&&!match&&!names.has(skillId))continue
   if(configuration&&pluginId==='turing-operations'&&!names.has(skillId))continue
   const productionEntry=Object.hasOwn(production,skillId)
   if(productionEntry){
    if(off.has(skillId)||!match&&!names.has(skillId))continue
    if(!names.has(skillId)){
     if(pluginId==='turing-education'&&specificEducation||pluginId==='turing-media'&&specificMedia||pluginId==='turing-operations'&&specificManagement)continue
     if(skillId==='turing-research'&&/(?:市场|用户|竞品|客户|运营)研究/.test(text)&&!/论文|文献/.test(text))continue
     if(skillId==='turing-exam'&&/求职|公司面试|招聘面试/.test(text)&&!academic)continue
     if(skillId==='turing-education'&&(outcome||/教学计划/.test(text)&&outcomeIntent.test(normalized)))continue
     if((skillId==='turing-education'||skillId==='turing-career')&&(academic||unclearInterview))continue
    }
   }
   if(skillId==='education-method-outcome-planning'&&!outcome)continue
   // Do not substitute a package entry for an unavailable specialist or vice versa.
   if(media&&(mediaOff||!names.has(skillId)&&(!match||specificMedia||av)))continue
   if(sales&&(salesOff||!names.has(skillId)&&!match))continue
   if(Object.hasOwn(editorial,skillId)&&!names.has(skillId)&&!match&&
      (specificMedia||av||mediaIntent.test(text)||salesIntent.test(text)||operationsIntent.test(text)))continue
   // Generic description matches such as “流程” or “运营” cross specialist boundaries.
   if(ops&&(opsOff||specificManagement||(!names.has(skillId)&&(!match||/(?:平台运营|社媒运营|账号运营|销售跟进|销售话术|项目里程碑)/.test(text)))))continue
   // A missing or denied method must not turn shared words into an unrelated assignment.
   if((productionTopic||outcome||specificEducation||specificMedia||specificManagement||designCheck||rationale||choice||creativeGoal&&pluginId!=='turing-design')&&!match&&!method&&!names.has(skillId)&&!namedAgent)continue
   const topic=pluginId==='turing-design'&&!method&&!names.has(skillId)?topicScore(topics,action,skillId,description):null
   if(topic?.[0]===0&&!namedAgent)continue
   const [base,evidence]=namedAgent?[0,[]]:names.has(skillId)?[100,[skillId]]:method?[choice.weight,[choice.word]]:
    match?[80,[match[0]]]:topic??score(skillId,description,tokens,names,goal)
   const add=(weight,proof,agent)=>{
    const sensitive=safety.test(normalized)||build&&/计费|付费|扣款|付款|收费|billing|charge/.test(normalized)||['turing-manager','turing-sync','turing-mcp','turing-export'].includes(pluginId)
    const art=Object.hasOwn(artEntries,skillId)
    const readOnly=advice||Object.hasOwn(artChecks,skillId)||art&&artReview.test(text)||inspection&&!webReviewSkill(item)||checkEntry||creativeEntry||managementMethod||educationMethod||productionEntry||ops||media||sales||(agent?reviewRole({pluginId,skillId,agentId:agent.agentId}):webReviewSkill(item)||reviewRole(item))||sensitive||readOnlyRequest.test(normalized)||(model?!modelAction.test(text):art?!artWrite.test(text):topic?action!=='create':build&&/^(?:请|先|再|最后)?(?:搭建|构建|接入|写.{0,10}脚本|改造)/.test(text)?false:!/制作|创建|实现|生成|修复|修改|编写|开发|build|create|implement|fix/i.test(text))
    const task={pluginId,pluginVersion,skillId,fingerprint,specialty,acceptance:sensitive?'只提供操作计划、权限要求和风险，不执行变更':acceptance,
      evidence:proof,confidence:'high',readOnly,hostRole:agent?agentRole({pluginId,skillId,agentId:agent.agentId}):readOnly?'explorer':'worker'}
    if(modelingOnly&&pluginId==='turing-three-d'&&skillId===pluginId&&!sensitive&&!readOnlyRequest.test(normalized)&&
      supportsModelReference(pluginVersion))task.hostLoad=modelReference
    if(agent)task.agent={agentId:agent.agentId,version:agent.version,sha256:agent.sha256}
    candidates.push({weight,task})
   }
   if(base)add(base,evidence)
   for(const agent of agents){
    const [direct,proof]=score(agent.agentId,agent.description,tokens,names,goal)
    if(direct)add(direct===100?150:base?base+10:direct+5,proof,agent)
   }
  }
  candidates.sort((a,b)=>b.weight-a.weight)
  if(!candidates.length)continue
  if(candidates[1]&&candidates[0].weight-candidates[1].weight<5)
   return ambiguous(candidates.filter(c=>candidates[0].weight-c.weight<5).map(c=>c.task))
  const {task}=candidates[0]
  const key=task.pluginId+'/'+task.skillId
  if(tasks.has(key)&&tasks.get(key).hostRole!==task.hostRole)return ambiguous([tasks.get(key),task])
  tasks.set(key,task)
 }
 const selected=[...tasks.values()]
 if(selected.length>6||selected.length>1&&alternative.test(normalized))return ambiguous(selected)
 if(!selected.length)return none
 const result={status:'ready',tasks:selected}
 if(selected.length>1)result.combination={
  order:/先.+再|然后|接着|(?<![a-z0-9_-])then(?![a-z0-9_-])/.test(normalized)?'sequential':'independent',
  review:'按任务顺序核对各项授权和依赖，合并互补结果，遇冲突保留依据并停止自动采用。'
 }
 return result
}

const dedupe=(rows,key)=>[...new Map(rows.map(row=>[key(row),row])).values()]
export function enrich(result,scope,results,items){
 const {query,root,projectId}=scope
 const solutions=dedupe(results.solutions?.items??[],s=>s.pluginId+'/'+s.solutionId)
 const terms=words(query)
 const matches=solutions.filter(s=>terms.some(w=>[s.solutionId,s.title,s.object,...s.features,s.goal].join(' ').toLowerCase().includes(w)))
 const owners=new Set(matches.map(s=>s.pluginId+'/'+s.skillId))
 if(!disabled.test(query)&&!negative.test(query)&&result.status==='none'&&owners.size===1&&matches.some(s=>query.toLowerCase().includes(s.solutionId.toLowerCase())||
   terms.some(w=>s.title.includes(w)||s.object.toLowerCase()===w))){
  const candidate=items.find(x=>!guidanceOnly(x)&&owners.has(x.pluginId+'/'+x.skillId))
  if(candidate){
   const {pluginId,pluginVersion,skillId,fingerprint}=candidate
   result={status:'ready',tasks:[{pluginId,pluginVersion,skillId,fingerprint,specialty:skillId,confidence:'high',hostRole:'explorer',
    readOnly:true,acceptance:'核对方案适用范围、许可和验证证据',evidence:matches.map(x=>x.solutionId)}]}
  }
 }
 for(const task of result.tasks){
  task.solutions=matches.filter(s=>s.pluginId===task.pluginId&&s.skillId===task.skillId&&s.pluginVersion===task.pluginVersion)
   .map(({pluginId,pluginVersion,skillId,solutionId,version,fingerprint})=>({pluginId,pluginVersion,skillId,solutionId,version,fingerprint,
     lookup:{root,projectId,query:solutionId,sources:['solutions'],pluginId,solutionId}}))
  const signals=result.tasks.length===1?terms:words(task.evidence.join(' '))
  task.experience=dedupe((results.experience?.items??[]).filter(x=>x.type!=='direction'&&signals.some(w=>
    (x.id+' '+x.snippet).toLowerCase().includes(w))),x=>x.id)
    .map(({id,type,version,sha256})=>({id,type,version,sha256}))
 }
 return result
}
export function route(access,scope,results){
 const {root,projectId,query}=scope
 try{
  const indexed=access.call('routing_candidates',{root,projectId})
  const items=indexed.items.concat((indexed.reviewItems??[]).filter(webReviewSkill)).filter(row=>access.enabled(row.pluginId))
  const registered=indexed.sources.filter(row=>access.enabled(row.pluginId))
  const selected=plan(query,items)
  if(motionGoal(query)&&selected.status==='none')return {status:'none',tasks:[],tools:[],mcp:[]}
  const routing=enrich(selected,scope,results,items)
  if(routing.status==='ready')for(const task of routing.tasks)if(task.hostRun){
   motionPack(access,scope,task)
   resolveMotion(task,root)
  }
  routing.tools=items.some(x=>x.pluginId==='turing-catalog')?toolCandidates(access,scope,routing.tasks,items):[]
  routing.tools=routing.tools.filter(t=>t.registration!=='builtin'||registered.some(row=>row.pluginId==='turing-catalog'&&row.id===t.id&&row.version===t.version))
  const motionTask=routing.tasks.find(t=>t.hostRun)
  if(motionTask){
   const run=motionTask.hostRun
   const record=registered.find(r=>r.pluginId==='turing-catalog'&&r.id===run.toolId&&r.version===run.version)
   routing.tools=routing.tools.filter(r=>r.id!==run.toolId)
   if(record)routing.tools.unshift({id:record.id,name:'Crayon Humans',kind:'tool',version:record.version,
    source:record.source,purpose:record.purpose,status:run.status,verification:run.status,registration:'builtin',
    association:'skill',pluginId:motionTask.pluginId,skillId:motionTask.skillId,evidence:motionTask.evidence,missingDependencies:[]})
  }
  routing.mcp=matchOperations(query,registered)
  applyTools(routing,items,query)
  attachWorkflows(routing,scope,results,items,indexed,disabled.test(query)||negative.test(query))
  for(const task of routing.tasks)task.mcp=routing.mcp.filter(op=>op.skillIds.includes(task.skillId)).map(op=>op.id)
  return routing
 }catch(error){
  if(['STALE_AUTHORIZATION','TIMEOUT','PAUSED'].includes(reason(error)))throw error
  return {status:'none',tasks:[]}
 }
}

export function applyTools(routing,items,query){
 const precise=routing.tools.filter(row=>row.association==='skill'&&row.evidence.some(w=>
   [row.id,row.name].some(n=>n.toLowerCase()===w.toLowerCase())))
 const targets=new Set(precise.map(x=>x.pluginId+'/'+x.skillId))
 if(routing.status==='none'&&targets.size===1&&!disabled.test(query)&&!negative.test(query)){
  const item=items.find(i=>!guidanceOnly(i)&&targets.has(i.pluginId+'/'+i.skillId))
  if(item){
   const {pluginId,pluginVersion,skillId,fingerprint}=item
   routing.status='ready'
   routing.tasks.push({pluginId,pluginVersion,skillId,fingerprint,hostRole:'explorer',readOnly:true,specialty:skillId,
    acceptance:'核对工具用途、项目授权和依赖，不自动安装或执行',evidence:precise.map(x=>x.id),confidence:'high',solutions:[],experience:[]})
  }
 }
 for(const task of routing.tasks){
  task.tools=routing.tools.filter(row=>row.association==='skill'&&row.pluginId===task.pluginId&&row.skillId===task.skillId).map(row=>row.id)
  task.packageTools=routing.tools.filter(row=>row.association==='package'&&row.pluginId===task.pluginId).map(row=>row.id)
 }
}

export function matchOperations(query,registered){
 const text=query.normalize('NFKC').toLowerCase(),tokens=words(text)
 const matches=[]
 for(const {kind,id,pluginId,pluginVersion,version,purpose,entry,fingerprint,skillIds} of registered){
  if(kind!=='mcp'||!/^[a-z][a-z0-9_-]{1,95}$/.test(id)||!/^[0-9a-f]{64}$/.test(fingerprint))continue
  const exact=text.split(/[^a-z0-9_-]+/).includes(id)
  const evidence=exact?[id]:tokens.filter(w=>purpose.toLowerCase().includes(w))
  if(!exact&&evidence.length<2)continue
  matches.push({id,pluginId,pluginVersion,version,entry,fingerprint,skillIds,evidence:evidence.slice(0,4),automaticExecution:false,score:exact?100:evidence.length})
 }
 return matches.sort((a,b)=>b.score-a.score||a.id.localeCompare(b.id)).slice(0,8).map(({score,...row})=>row)
}
