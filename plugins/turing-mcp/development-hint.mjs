import {dirname} from 'node:path'
import {inventory} from './installed.mjs'
import {describeFeatures} from './pack-state.mjs'

// No workspace inputs, project grants or project files are needed for this hint.
export function developmentHint(prompt){
  if(/(?:不要|不使用|不用|别用|无需|跳过|关闭|禁用).{0,12}(?:开发规范|通用规范|写代码|改代码|ponytail|turing-development)|\b(?:skip|disable|ignore|do not use) (?:the )?(?:ponytail|turing-development|(?:development|coding) (?:guide|standards?))\b/i.test(prompt))return ''
  const task=prompt.slice(0,4096)
  if(/(?:短视频|视频|影视|电影|口播|分镜|直播|广告|剧情|播客).{0,8}脚本|什么是|是什么意思|只(?:需要?)?(?:翻译|解释)|\bwhat is\b/i.test(task))return ''
  const coding=/(?:写|实现|开发|修改|重构|审查|评审|审计|检查|优化|调试|修复|排查|补充|添加|新增).{0,18}(?:代码|脚本|接口|函数|模块|组件|程序|插件|功能|单元测试|回归测试|bug|报错|崩溃|编译|内存泄漏|api)|代码(?:审查|评审|审计|重构)|技术债|修(?:个|一下)?(?:这个)?\s*bug|(?:ponytail|开发规范).{0,10}重构/i
  const english=/\b(?:refactor|debug|code review|fix (?:an? |the )?(?:bug|crash|regression)|(?:write|implement|review|audit|optimize) (?:an? |the |this )?(?:code|script|api|function|tests?|patch|diff|module))\b/i
  if(!coding.test(task)&&!english.test(task))return ''
  try{
    const id='turing-development'
    const row=inventory([id]).rows.find(r=>r.id===id)
    if(!row?.enabled||row.status!=='ready'||!describeFeatures(dirname(row.file),id,row.version).active.includes(id))return ''
    return '仅当本次确为开发任务且宿主已启用 turing-development 通用规范时，按需参考它。用户选择和专门技能优先，已有 Ponytail 时跳过。规范不授予项目访问权。'
  }catch{return ''}
}
