// Audited delivery metadata. Manager is the runtime owner. Keep the Catalog
// projection byte-identical. Neither published tools nor user input contain commands.
export const tools=[
  {id:'zie619-n8n-workflows',name:'n8n Workflows',kind:'workflow',author:'Zie619',
    source:'https://github.com/Zie619/n8n-workflows',license:'MIT',version:'94007c1445d9258a7da116646b79473e7c7c3282',
    purpose:'查找自动化流程、触发器和集成节点，比较当前版本与历史版本的连线。',features:['工作流参考','n8n','工作流库','节点检索'],
    manual:'Development 提供只读索引。项目启用自动化技能后，用 Turing MCP 搜索工作流。历史版本 c4885eee92ef14af8e29e78d3ec9bc7bf3c3bfad 仅供比对。目录不安装 n8n，不授予实例访问或运行权限。'},
  {id:'ponytail-development-method-v54',name:'Ponytail',kind:'skill',author:'Dietrich Gebert (DietrichGebert)',
    source:'https://github.com/DietrichGebert/ponytail/releases/tag/v5.4.0',license:'MIT',version:'5.4.0',
    purpose:'通用开发规范的方法来源。先查已有实现，修复根因并验证改动。',features:['代码复用','代码审查','技术债审计'],
    manual:'Development 0.3.0 起内置中文适配 turing-development。启用该包即可使用，不会安装上游脚本或命令。'},
  {id:'blender-skills-v130',name:'Blender Skills',kind:'skill',author:'arjun988',
    source:'https://github.com/arjun988/blender-skills',license:'MIT',version:'1.3.0',
    purpose:'Blender 建模方法参考。按三维建模任务选择所需章节，检查模型比例、拓扑和交付格式。',features:['blender-skills','三维建模','Blender 建模'],
    manual:'对应提交 904f095d8f36a6e72adaebb08d07f884a074743d。3D 0.5.0 随包提供建模资料。项目获准使用三维建模后，按任务自动选读，无需另装技能。Blender 软件需单独准备。'},
  {id:'crayon-humans',name:'Crayon Humans',kind:'tool',author:'hyp3rclaw',
    source:'https://github.com/hyp3rclaw/crayon-humans',license:'Apache-2.0 (code). Review each asset license separately.',version:'0.1.0',
    purpose:'给人形角色选取和匹配动作，检查脚底滑动，预览或导出 GLB。',features:['动画与绑定','动作库','动作匹配','视频动作提取','角色动作','动作重定向'],
    manual:'3D 完整安装可按固定提交 ecaa46b1ecac1da9aa24472ba515ad17c90b91c9 获取文件。浏览器与素材许可另行核对。'},
  {id:'f3d',name:'F3D',kind:'tool',author:'F3D contributors',
    source:'https://github.com/f3d-app/f3d',license:'BSD-3-Clause (see THIRD_PARTY_LICENSES.md)',version:'4.0.1',
    purpose:'预览三维模型，检查几何和材质。',features:['模型预览','离屏出图'],
    releases:[{platform:'win32-x64',format:'zip',tag:'v4.0.1',asset:'F3D-4.0.1-Windows-x86_64-raytracing.zip',
      entry:'bin/f3d-console.exe',bytes:110967948,sha256:'8df790b42a67904d887f728f974b10fb1a9329967f9467019000c06172e99daf'}]},
  {id:'jq',name:'jq',kind:'tool',author:'jqlang',
    source:'https://github.com/jqlang/jq',license:'MIT (see COPYING for third-party notices)',version:'1.8.1',
    purpose:'按字段筛选和核对 JSON 数据。',features:['结构化筛选','批量数据转换'],
    releases:[
      ['win32-x64','jq-windows-amd64.exe','23cb60a1354eed6bcc8d9b9735e8c7b388cd1fdcb75726b93bc299ef22dd9334'],
      ['linux-x64','jq-linux-amd64','020468de7539ce70ef1bceaf7cde2e8c4f2ca6c3afb84642aabc5c97d9fc2a0d'],
      ['linux-arm64','jq-linux-arm64','6bc62f25981328edd3cfcfe6fe51b073f2d7e7710d7ef7fcdac28d4e384fc3d4'],
      ['darwin-x64','jq-macos-amd64','e80dbe0d2a2597e3c11c404f03337b981d74b4a8504b70586c354b7697a7c27f'],
      ['darwin-arm64','jq-macos-arm64','a9fe3ea2f86dfc72f6728417521ec9067b343277152b114f4e98d8cb0e263603']
    ].map(([platform,asset,sha256])=>({platform,asset,sha256,tag:'jq-1.8.1',format:'file',entry:platform.startsWith('win32')?'jq.exe':'jq'}))},
  {id:'blender',name:'Blender',kind:'tool',author:'Blender Foundation and contributors',
    source:'https://www.blender.org/download/',license:'GPL-3.0-or-later (binaries, see distribution)',version:'manual',
    purpose:'建模、材质编辑和导出。',features:['三维编辑','资产导出'],
    manual:'请在 Blender 中核对版本、许可和导出格式。确认可用后，可以继续使用已有安装。'},
  {id:'blender-mcp',name:'MCP for Blender',kind:'mcp',author:'ahujasid and contributors',
    source:'https://github.com/ahujasid/mcp-for-blender',license:'GPL-3.0-or-later (2.4.0+), MIT (through 2.3.4)',version:'manual',
    purpose:'将 Blender 接入已授权的 MCP 工作流。',features:['场景查询','模型操作'],
    manual:'社区项目。先核对 Blender 与插件的版本，再按原作者说明配置并检查连接。不会自动信任服务。'},
  {id:'gimp',name:'GIMP',kind:'tool',author:'GIMP team',
    source:'https://www.gimp.org/downloads/',license:'GPL-3.0-or-later',version:'manual',
    purpose:'处理图片和分层设计素材。',features:['分层编辑','格式转换'],
    manual:'核对现有 GIMP 版本和需要的格式支持。'},
  {id:'ffmpeg',name:'FFmpeg',kind:'tool',author:'FFmpeg developers',
    source:'https://ffmpeg.org/download.html',license:'LGPL-2.1-or-later or GPL depending on build',version:'manual',
    purpose:'转码并检查音视频参数。',features:['转码','媒体探测'],
    manual:'核对本机 ffmpeg 和 ffprobe 的版本及编译选项。不同构建的许可和编码支持可能不同。'}
]
export const referenceOnly=t=>t.kind==='skill'||t.kind==='workflow'
export const builtins=new Map(tools.filter(t=>!referenceOnly(t)).map(t=>[t.id,t]))
export function artifactUrl(record,pin){
  return record.source+'/releases/download/'+pin.tag+'/'+pin.asset
}
