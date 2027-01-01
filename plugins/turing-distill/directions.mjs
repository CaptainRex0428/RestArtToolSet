// Classification data, not an installation manifest. A row describes an outcome,
// its checks, two hand-offs to neighbours, then searchable aliases.
const policies=[
  ['design','视觉设计','确定信息层级、版式和界面外观',
    '视觉规范|界面原型','字号和间距遵守同一套规则|各交互状态有对应画面',
    'image:图像处理|web:前端实现','视觉设计|版式设计|视觉层级|排版|UI设计|设计系统|界面设计|网页设计|品牌视觉|视觉排版|web design|visual design|UI design|typography|Figma'],
  ['writing','文本创作','把主题写成可直接使用的文字',
    '文案定稿|标题备选','核对原意和事实|读者能看懂关键行动',
    'media:平台运营|sales:销售跟进','文案|文章改写|润色|文本创作|写作|标题改写|校对|copywriting|proofreading|text editing'],
  ['image','图像制作','生成、修复或加工单幅图像',
    '分层图像|出图参数','像素尺寸达到约定值|能用源图和参数复现处理步骤',
    'design:视觉规范|video:视频剪辑','图片处理|图像处理|图像加工|图像编辑|图像生成|AI绘图|修图|抠图|生图|图像修复|ComfyUI|GIMP|image editing|image processing|image generation|inpainting'],
  ['presentation','演示与图表','把论点或数据组织成演示页和图表',
    '演示文稿|信息图','每页能说清一个论点|图表数值可追溯到数据源',
    'education:课程设计|design:界面原型','演示文稿|幻灯片|数据可视化|演示排版|演示设计|制作PPT|PPT|PowerPoint|slide deck|presentation slides|infographic|data visualization'],
  ['three-d','三维建模','制作三维模型并检查模型能否在不同软件间交换',
    '三维模型|网格检查报告','模型单位和坐标系可复核|导出后重新加载，面数和法线方向正确',
    'garment:服装制版|unreal:虚幻引擎','三维建模|3D建模|三维网格|模型导出|网格导出|模型检查|三维资产导出|拓扑检查|三维资产|Blender|3D asset|model export|3D model|3D modeling|mesh export|glTF|GLB'],
  ['garment','服装设计','从服装结构推导纸样并验证试穿效果',
    '服装纸样|试穿报告','裁片缝线长度相符|成衣尺寸符合尺码表',
    'three-d:三维建模|image:图像处理','服装制版|服装设计|打版|服装打版|版型设计|布料仿真|裁片|虚拟试衣|Marvelous Designer|CLO3D|pattern making|garment simulation'],
  ['animation-rigging','动画与绑定','给模型绑定骨骼并制作能在目标软件中回放的动作',
    '骨骼绑定文件|角色动作片段','关节弯曲时蒙皮没有明显穿插|动作循环起止姿势衔接自然',
    'three-d:网格检查报告|video:剪辑工程','动画绑定|骨骼动画|动画与绑定|绑定骨骼|animation and rigging|骨骼绑定|角色动画|蒙皮权重|动作重定向|rigging|skinning|motion retargeting|Crayon Humans|crayon-humans|人形动作|角色挥手|视频动作提取|角色动作匹配'],
  ['materials-textures','材质与贴图','为模型制作表面材质和配套纹理',
    '纹理贴图集|材质通道表','贴图重载后位置与模型吻合|各通道用途和色彩空间标注明确',
    'three-d:模型导出|unreal:UE着色器','材质与贴图|制作贴图|制作材质|materials and textures|材质贴图|材质制作|纹理绘制|UV展开|PBR贴图|texture painting|UV mapping'],
  ['unreal','TuringTA 技术美术','在引擎里调试实时画面，核对效果和性能开销',
    '虚幻材质图|实时特效性能报告','材质能在指定引擎版本编译|目标场景的帧耗时在预算内',
    'materials-textures:纹理贴图集|engine-development:渲染后端','技术美术|TuringTA|虚幻引擎|蓝图组件|UE材质|UE着色器|Unreal|UE5|UE4|Niagara|Unreal Engine|UE shader|technical art'],
  ['game-planning','游戏策划','确定目标玩家和游戏系统，列清首版要做的内容',
    '游戏策划案|游戏系统清单','目标玩家和核心体验明确|首版包含的功能及依赖可核对',
    'gameplay:胜负规则表|game-balance:成长曲线','游戏设计|游戏立项|系统策划|game design|game planning'],
  ['gameplay','玩法设计','明确玩家操作、反馈和胜负规则，制作可玩原型',
    '可玩原型|胜负规则表','能完成从开始到结算的流程|胜负条件可重复验证',
    'level-design:关卡设计|game-programming:游戏逻辑代码','玩法原型|游戏机制|交互规则|Godot|gameplay|core loop'],
  ['level-design','关卡设计','规划场景路线、挑战位置与通关节奏',
    '关卡白盒|通关路线图','出生点到终点有可走通的路线|关键节点的触发顺序符合预期',
    'gameplay:玩法原型|game-ai:敌人行为树','关卡布局|关卡白盒|关卡动线|level design|level blockout'],
  ['game-balance','数值系统','调节资源产出、角色成长与战斗平衡',
    '成长曲线|战斗平衡表','各等级升级成本可复算|不同角色的战斗结果在预设区间内',
    'game-planning:游戏策划案|game-testing:游戏回归报告','数值策划|战斗平衡|游戏经济|game balance|game economy'],
  ['game-programming','游戏程序','用代码实现玩家操作、游戏状态和存档读写',
    '游戏逻辑代码|存档模块','输入序列能触发约定的状态变化|读档后能恢复关键进度',
    'gameplay:玩法设计|engine-development:引擎内核','游戏编程|游戏逻辑|游戏开发|game programming|game development'],
  ['game-ai','游戏 AI','实现非玩家角色的感知、决策与移动',
    '敌人行为树|寻路用例','相同场景能复现预期决策|遇到阻挡时能改道或停止',
    'level-design:关卡白盒|ai-engineering:工具调用协议','游戏AI|NPC行为|行为树|角色寻路|game AI|pathfinding'],
  ['game-testing','游戏测试','复现游戏缺陷并检查修复是否影响其他玩法',
    '游戏缺陷单|游戏回归报告','按记录的版本和操作能复现问题|修复后的失败用例有复测结果',
    'game-balance:战斗平衡表|game-release:发行包','游戏验收|试玩测试|game testing|playtesting'],
  ['game-release','打包与发行','把可运行的游戏构建成目标渠道接受的安装包',
    '发行包|渠道提交清单','能在目标平台干净安装并启动|版本号、签名和渠道要求逐项核对',
    'game-testing:游戏回归报告|automation:批处理流程','游戏打包|游戏发行|game packaging|game release'],
  ['development','软件工程','维护通用代码、版本和测试质量',
    '代码补丁|回归测试集','测试能复现原问题|修复后相关用例通过',
    'web:前端实现|automation:批处理流程','软件工程|软件开发|程序编写|编程规范|单元测试|代码审查|版本控制|代码重构|后端开发|Git|unit test|code review|software engineering|refactoring'],
  ['web','网站开发','实现浏览器中的页面与交互',
    '前端页面|浏览器测试报告','桌面和移动端布局可用|关键交互在目标浏览器通过',
    'design:界面原型|development:版本控制','网站开发|网页开发|网页表单|前端实现|前端开发|网页交互|浏览器测试|响应式网页|Playwright|HTML|CSS|frontend|web development|front-end development|browser testing'],
  ['ai-engineering','AI 工程','定义智能体行为、工具接口和调用权限',
    '智能体配置|工具调用协议','协议请求和响应通过校验|越权调用会被拒绝',
    'automation:任务调度|development:代码审查','智能体开发|Agent 编排|模型适配器|AI 接口|技能开发|钩子开发|MCP开发|MCP接入|MCP服务|MCP 服务器|模型接入|AI工程|MCP server|agent development|prompt engineering|skill authoring|AI engineering|hook development'],
  ['automation','流程自动化','把可重复的操作串成能恢复的执行流程',
    '批处理流程|任务调度表','重复运行不会重复写入|中断后可从检查点恢复',
    'ai-engineering:工具调用协议|operations:业务流程','脚本自动化|批处理脚本|自动化流程|流程自动化|自动化脚本|项目自动化|批量处理|任务调度|定时任务|流水线编排|workflow automation|batch processing|task scheduling|cron'],
  ['engine-development','TuringEngineer 引擎开发','修改引擎底层模块并验证多个项目共用的运行能力',
    '引擎内核补丁|渲染后端模块','目标平台能编译并通过引擎测试|基准场景的渲染结果和耗时可复核',
    'unreal:实时特效性能报告|game-programming:存档模块','引擎开发|引擎内核|引擎源码|渲染后端|TuringEngineer|engine development|render backend'],
  ['video','视频制作','沿时间线剪辑画面或制作动画',
    '剪辑工程|视频成片','音画和字幕同步|时长与帧率符合交付要求',
    'audio:音频混音|media:平台运营','视频分镜|视频剪辑|视频制作|口播剪辑|动画制作|视频转码|剪辑时间线|video editing|video production|animation|Premiere Pro'],
  ['audio','音频与制谱','处理声音、转录语音或整理乐谱',
    '分轨音频|转录稿','音频无意外削波|录音与转录时间点可核对',
    'video:视频剪辑|writing:文本创作','音频处理|配音混音|音频混音|语音转录|语音合成|配音|制谱|音乐制作|transcription|audio mixing|speech synthesis|music notation|Audacity'],
  ['media','平台运营','按发布渠道安排内容、分发与复盘',
    '发布排期|渠道复盘表','平台和账号对应正确|能按同一口径回看发布效果',
    'writing:文案定稿|sales:销售跟进','自媒体|社媒运营|平台运营|渠道执行计划|公众号文章|账号运营|选题排期|小红书|公众号|知乎|抖音|B站|social media|content calendar|channel analytics'],
  ['education','课程与教学','确定学习目标并安排讲授、练习与反馈',
    '课程教案|教学活动单','练习对应学习目标|教师能据此判断掌握程度',
    'exam:试题组卷|presentation:演示文稿','课程设计|教学设计|课堂练习|教学评估|课程开发|教学活动|教研|教案|讲义|lesson plan|curriculum|teaching|instructional design'],
  ['exam','考试与题库','按考查目标组织试题、答案和评分依据',
    '试卷|评分细则','题目与答案逐项对应|分值和评分条件可复算',
    'education:教学设计|research:论文检索','考研|题库|试题组卷|模拟试卷|组卷|试题解析|评分标准|答案解析|question bank|exam paper|grading rubric'],
  ['research','研究与检索','围绕问题查证资料并给出有依据的研究结论',
    '文献综述|研究报告','文献出处可以复查|论点注明证据局限',
    'writing:文本创作|exam:试题解析','论文检索|文献综述|资料检索|研究综述|学术研究|论文分析|文献检索|研究分析|literature review|academic research|bibliography|Zotero'],
  ['project','项目管理','安排有限期项目的任务、里程碑与交接',
    '里程碑计划|项目交接单','每个节点有完成条件|接手方能找到依赖和未完事项',
    'governance:资产登记|operations:业务流程','项目管理|项目风险|项目排期|里程碑|任务分配|项目交接|project management|milestone plan|project handoff'],
  ['governance','资产与权限治理','核对资产归属、使用权限及留存规则',
    '资产登记表|权限审计记录','能追到资产原件和授权依据|撤权后访问会被拒绝',
    'project:项目排期|operations:机构运营','文件治理|文件权限|文件分类|资产登记|权限审核|权限管理|访问控制|资产治理|档案管理|asset registry|access control|permission audit'],
  ['operations','机构运营','安排反复发生的业务流程和经营复盘',
    '业务流程手册|经营报表','岗位交接条件明确|指标口径和统计周期可核对',
    'project:里程碑计划|sales:销售跟进','机构运营|运营研究|运营工作流|经营复盘|留存率|同期群|业务流程|经营管理|经营分析|运营管理|business operations|business process|operating procedure'],
  ['sales','销售','判断客户需求并推进商机',
    '商机记录|客户跟进计划','客户需求有可查依据|商机阶段和下一步明确',
    'media:渠道复盘表|operations:经营报表','销售跟进|客户需求|商机复盘|销售管理|销售转化|销售话术|商机管理|客户跟进|售前咨询|线索转化|CRM|lead qualification|sales pipeline|sales follow-up'],
  ['career','简历与求职','围绕求职者和目标岗位组织经历与面试材料',
    '求职简历|面试准备清单','经历能追溯到真实项目|关键能力与岗位要求逐项对应',
    'writing:文本创作|sales:销售话术','简历|求职|作品集|求职信|面试准备|模拟面试|岗位匹配|职业规划|resume|résumé|job application|interview prep|curriculum vitae']
]

// This module has no I/O. The caller verifies live source lines, project
// membership and grants again on apply; this check never writes a direction.
const split=value=>value.split('|')
const builtins=policies.map(([id,name,scope,outputs,checks,handoffs,aliases])=>{
  const targets=split(handoffs).map(value=>value.split(':'))
  const marketActive=['design','writing','image','presentation','three-d','garment','animation-rigging','materials-textures','unreal','gameplay','development','web','ai-engineering','automation','engine-development','operations','media','sales','education','career','video','audio','exam','research','project','governance'].includes(id)
  return {id,name,scope,deliverables:split(outputs),acceptance:split(checks),
    exclusions:targets.map(([,reason])=>reason),redirects:targets.map(([to])=>to),
    keywords:split(aliases),status:marketActive?'active':'pending',marketActive}
})

const text=(minLength=2,maxLength=160)=>({type:'string',minLength,maxLength})
const list=(items,maxItems=8)=>({type:'array',items,minItems:2,maxItems,uniqueItems:true})
const obj=properties=>({type:'object',properties,required:Object.keys(properties),additionalProperties:false})
const slug={...text(2,48),pattern:'^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$'}
const profile={
  id:slug,name:text(2,48),scope:text(12,320),
  exclusions:list(text(4)),deliverables:list(text(4)),acceptance:list(text(6)),
  keywords:list(text(2,48),16)
}
export const directionSchema=obj({...profile,
  nearest:list(obj({id:slug,overlap:text(6,240),difference:text(6,240)})),
  evidence:list(obj({path:text(1,256),line:{type:'integer',minimum:1,maximum:1_048_576},claim:text(6,240)}),16)
})

const normalize=s=>s.normalize('NFKC').toLowerCase().replace(/[-_\s]+/gu,' ').trim()
const compact=s=>normalize(s).replace(/[^\p{L}\p{N}]/gu,'')
const unsafe=/[\p{Cc}\p{Cf}\p{Cs}<>\\]|(?:[a-z]:|[a-z]+:\/\/|(?:^|\s)[~/])\/?|(?:^|[\s(])\.\.\/|(?:token|secret|password|api[ _-]?key)\s*[=:]/iu
const boilerplate=/^(?:待定|其他|其它|综合|通用|默认|未分类|未知|暂无|补充|测试|示例|新方向|独立方向|另一个方向|测试方向|无|不适用|todo|none|null|tbd|other|example|unknown|test|new)(?:方向|内容|分类|工具|技能|项目|任务|\d+)*$/iu
function fits(value,schema){
  switch(schema.type){
    case 'string':
      return typeof value==='string'&&value.length>=schema.minLength&&value.length<=schema.maxLength&&
        value.trim()===value&&!unsafe.test(value.normalize('NFKC'))&&
        (schema.pattern?new RegExp(schema.pattern).test(value):compact(value).length>=schema.minLength&&
          !boilerplate.test(compact(value))&&!/(.)\1{3}/u.test(value)&&/\p{L}/u.test(value))
    case 'integer': return Number.isSafeInteger(value)&&value>=schema.minimum&&value<=schema.maximum
    case 'array':
      return Array.isArray(value)&&value.length>=schema.minItems&&value.length<=schema.maxItems&&
        Array.from(value).every(item=>fits(item,schema.items))&&
        new Set(value.map(item=>typeof item==='string'?compact(item):JSON.stringify(item))).size===value.length
    case 'object':
      return !!value&&typeof value==='object'&&[Object.prototype,null].includes(Object.getPrototypeOf(value))&&
        Object.keys(value).length===schema.required.length&&
        schema.required.every(key=>Object.hasOwn(value,key)&&fits(value[key],schema.properties[key]))
  }
}

const fields=Object.keys(profile)
function catalogue(custom){
  const rows=[...builtins]
  if(!Array.isArray(custom))return rows
  const ids=new Set(rows.map(r=>r.id)), names=new Set(rows.map(r=>compact(r.name)))
  for(const item of custom){
    if(!item||typeof item!=='object'||!fields.every(k=>Object.hasOwn(item,k)&&fits(item[k],profile[k]))||
      ids.has(item.id)||names.has(compact(item.name)))continue
    const row=Object.fromEntries(fields.map(k=>[k,item[k]]))
    rows.push({...row,status:'project',marketActive:false})
    ids.add(item.id)
    names.add(compact(item.name))
  }
  return rows
}
export function directions(custom=[]){
  return structuredClone(catalogue(custom))
}

// Require Latin token boundaries (web ≠ webbing, git ≠ digital). A Chinese
// compound may contain an alias. Count a longer phrase only once.
const word=c=>!!c&&/[a-z0-9]/u.test(c)
function contains(line,term){
  if(!term)return false
  for(let i=line.indexOf(term);i>=0;i=line.indexOf(term,i+1)){
    if(!(word(term[0])&&word(line[i-1]))&&!(word(term.at(-1))&&word(line[i+term.length])))return true
  }
  return false
}
const terms=row=>[row.name,row.id,...row.deliverables,...row.keywords].map(normalize)
const positive=value=>normalize(value).replace(/(?:不包括|不涉及|不包含|不负责|无需|排除|不做|不含|\bwithout\b|\bexcluding\b|\bnot\b)[^，。；,;!?]*/gu,' ')

// A brand and a platform are hints, not evidence of the deliverable.
const hints=new Set(split('Figma|ComfyUI|GIMP|Blender|glTF|GLB|Marvelous Designer|CLO3D|Unreal|UE4|UE5|Godot|Git|Playwright|PowerPoint|Premiere Pro|Audacity|Zotero|CRM|小红书|公众号|抖音|B站|知乎|project|design|development|web|image|research|audio|video|media|writing|presentation|automation|sales|operations|career|education|game dev|garment|HTML|CSS').map(normalize))

// For suggested neighbours, also check the applicant's own work and source
// descriptions. Listing unrelated exclusions cannot qualify a proposal.
const bridges={
  design:'视觉|版式|界面|字体|色彩|layout|interface',
  writing:'文字|文案|段落|措辞|语义|text|prose',
  image:'像素|影像|图像|图层|分辨率|image|pixel',
  presentation:'图表|演示|数据展示|讲稿|slides|chart',
  'three-d':'坐标|网格|几何|材质|空间|模型|coordinate|mesh|geometry',
  garment:'面料|布料|裁片|纸样|服装|fabric|pattern',
  unreal:'渲染|关卡|蓝图|实时引擎|shader|rendering',
  'animation-rigging':'骨骼|蒙皮|动作|rigging',
  'materials-textures':'纹理|贴图|材质|texture',
  'game-planning':'玩家|游戏定位|系统策划|game design',
  gameplay:'玩法|交互规则|gameplay',
  'level-design':'关卡|路线|白盒|level design',
  'game-balance':'数值|平衡|成长曲线|game balance',
  'game-programming':'游戏逻辑|存档|game programming',
  'game-ai':'寻路|行为树|NPC|pathfinding',
  'game-testing':'试玩|游戏缺陷|playtesting',
  'game-release':'打包|发行|game release',
  'engine-development':'引擎内核|渲染后端|engine development',
  development:'代码|接口|软件|程序|版本|部署|software|code',
  web:'网页|浏览器|前端|网站|website|browser',
  'ai-engineering':'推理|智能体|提示词|大模型|训练数据|inference|agent',
  automation:'批量|调度|自动执行|工作流|脚本|workflow|scheduler',
  video:'视频|画面|动画|镜头|时间线|video|animation',
  audio:'音频|声音|语音|声音信号|乐谱|audio|sound',
  media:'发布|渠道|平台|账号|分发|audience|channel',
  education:'教学|课程|学习目标|练习|教师|teaching|lesson',
  exam:'考试|试题|题目|评分|答案|exam|question',
  research:'观测|数据来源|实验|文献|研究|样本|observation|evidence|study',
  project:'里程碑|任务|进度|交接|milestone|handoff',
  governance:'权限|资产|登记|归属|留存|记录|audit|ownership',
  operations:'业务|经营|机构|流程|统计|成本|预算|business|operations',
  sales:'客群|商机|客户|报价|销售|customer|sales',
  career:'求职|岗位|工作经历|招聘|面试|employment|job'
}

function score(rows,parts,{weak=false}={}){
  const corpus=parts.map(positive).join('，')
  const matches=[]
  for(const row of rows){
    const hits=[]
    for(const term of terms(row).sort((a,b)=>b.length-a.length)){
      if((weak||!hints.has(term))&&contains(corpus,term)&&!hits.some(prior=>contains(prior,term)))hits.push(term)
    }
    if(hits.length)matches.push({id:row.id,score:hits.length})
  }
  return matches.sort((a,b)=>b.score-a.score|| (a.id<b.id?-1:a.id>b.id?1:0))
}
function report(verdict,matches=[],...reasons){
  return {accepted:verdict==='independent',verdict,matches:matches.slice(0,6),reasons}
}
export function classifyDirection(custom,subject){
  const {id,name,kind,description,features}=subject??{}
  if(['evidence','reference','unknown','conflict','unresolved','credential','secret','private-evidence'].includes(kind))
    return report('excluded',[],'证据和归属未定的材料保留原位。')
  const parts=[name,description,...(Array.isArray(features)?features.slice(0,32):[])]
    .filter(v=>typeof v==='string'&&v.length<=2048&&v.trim())
  const rows=catalogue(custom)
  const matches=score(rows,parts)
  if(!matches.length){
    const hint=score(rows,typeof id==='string'&&id.length<=128?[...parts,id]:parts,{weak:true})
    return hint.length?report('overlap',hint,'只有名称线索，请核对实际交付物。'):
      report('unresolved',[],'缺少明确的方向线索，先保留原分类。')
  }
  if(matches.length>1)return report('cross',matches,'涉及多个方向，请按交付物分别引用。')
  return report('existing',matches,'优先复用已有方向。')
}

// At least two different terms must lead to different deliverables, checks
// and evidence claims. A list of new labels alone does not establish scope.
function independentOutputs(proposal,rows){
  const old=rows.flatMap(terms)
  const keywords=proposal.keywords.map(normalize).filter(term=>
    contains(normalize(proposal.scope),term)&&!old.some(existing=>contains(term,existing)||contains(existing,term)))
  const groups=[proposal.deliverables,proposal.acceptance,proposal.evidence.map(e=>e.claim),
    proposal.nearest.map(e=>e.difference)].map(group=>group.map(normalize))
  return keywords.some((term,i)=>keywords.slice(i+1).some(second=>
    !contains(second,term)&&!contains(term,second)&&groups.every(group=>
      group.some((item,j)=>contains(item,term)&&group.some((other,k)=>j!==k&&contains(other,second))))))
}
function almostSame(a,b){
  const left=compact(a),right=compact(b)
  if(left===right)return true
  if(Math.min(left.length,right.length)<4)return false
  const pairs=s=>new Set(Array.from(s.slice(1),(_,i)=>s.slice(i,i+2)))
  const x=pairs(left),y=pairs(right)
  const common=[...x].filter(v=>y.has(v)).length
  return 2*common/(x.size+y.size)>=0.8
}
function repeats(values){
  return values.some((v,i)=>values.slice(i+1).some(other=>almostSame(v,other)))
}
export function validateDirection(custom,direction){
  if(!fits(direction,directionSchema))
    return report('unresolved',[],'请按方向申请格式填写具体内容，核对字段、长度和重复项。')
  const {id,name,scope,deliverables,exclusions,acceptance,keywords,nearest,evidence}=direction
  const rows=catalogue(custom), byId=new Map(rows.map(r=>[r.id,r]))
  const existing=rows.find(r=>r.id===id||terms(r).some(alias=>compact(alias)===compact(name)||
    compact(alias)===compact(id)))
  if(existing)return report('existing',[{id:existing.id,score:1}],'名称或编号已对应现有方向。')
  const borrowed=rows.find(r=>almostSame(scope,r.scope)||deliverables.some(d=>r.deliverables.some(old=>almostSame(d,old))))
  if(borrowed)return report('overlap',[{id:borrowed.id,score:1}],'原方向已有相近的范围或交付物。')
  const outcomes=score(rows,[name,id,...keywords,...deliverables,...acceptance],{weak:true})
  if(outcomes.length>1)return report('cross',outcomes,'交付或验收已经跨越多个方向，请分别引用。')
  if(outcomes.length)
    return report('overlap',outcomes,'名称、交付物或验收与已有方向重合，请先核对是否应归入原方向。')
  const relevant=score(rows,[scope,...exclusions.map(v=>v.replace(/^(?:不包括|不涉及|不包含|不负责|不做|不含|排除)/u,''))])
  const context=[name,scope,...deliverables,...acceptance,...evidence.map(e=>e.claim)].map(positive).join('，')
  const adjacent=row=>[...terms(row),...(Object.hasOwn(bridges,row.id)?split(bridges[row.id]):[])].some(t=>contains(context,t))
  const covered=new Set(nearest.map(n=>n.id))
  if(covered.size!==nearest.length||relevant.length<2||relevant.some(m=>!covered.has(m.id))||
    nearest.some(n=>!byId.has(n.id)||!adjacent(byId.get(n.id))||!relevant.some(m=>m.id===n.id)||
      !terms(byId.get(n.id)).some(t=>contains(normalize(n.overlap),t))||
      !keywords.some(k=>contains(normalize(n.difference),normalize(k)))))
    return report('unresolved',relevant,'请对照范围和排除项涉及的每个相近方向，至少两项。写清共用的能力和另需验收的成果。')
  if(new Set(evidence.map(e=>e.path.normalize('NFKC').toLowerCase())).size!==evidence.length||
    evidence.some(e=>e.path.split('/').some(p=>!p||p==='.'||p==='..'||/[. ]$/u.test(p)))||
    [deliverables,acceptance,exclusions,evidence.map(e=>e.claim),nearest.map(n=>n.overlap),
      nearest.map(n=>n.difference)].some(repeats))
    return report('unresolved',relevant,'请分别提供不同的交付物、验收条件、对照理由和文件证据。')
  const measurable=/[0-9<>=≤≥±%]|小于|大于|等于|达到|上限|下限|以内|不超|低于|高于|误差|阈值|一致|无误|复测|通过|符合|合格|验证|核对|复核|复算|可追溯|可复现|可还原|可重现|匹配|对照|对齐|逐一|逐项|完整|无遗漏|\b(?:matches?|passes?|verified|within|equals?|exceeds?|compared|reproducible|validated)\b/iu
  if(acceptance.some(check=>!measurable.test(check)))
    return report('unresolved',relevant,'每项验收都要说明如何复核、与什么比对或达到何种数值。')
  if(!independentOutputs(direction,rows))
    return report('unresolved',relevant,'请把两项独立术语分别对应到范围、交付物、验收条件、相邻差异和原文证据。')
  return report('independent',relevant,'通过项目方向初检。保存前还要核实原文和实际归属。')
}
