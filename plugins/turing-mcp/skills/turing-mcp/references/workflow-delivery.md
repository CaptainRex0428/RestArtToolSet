# 通用工作流交付规范

梳理跨步骤任务时，先明确谁来做、收到什么、何时算完成。只想查看方法时不运行。交付一份可以在画布、Manager 和宿主之间传递的流程，另附可读说明和校验信息。默认留在本机。是否写入知识库、发布或安装，按用户对具体目标和版本的授权另行处理。

## 从节点表生成成品

先列出触发条件、输入、输出、来源和依赖，再按前置关系整理节点。每步写稳定的 `id`、名称 `name`、动作和验收标准 `detail`、前置编号数组 `after`、失败处理 `failure`。需要多条支路时让它们共用前置节点，汇合时把各支路末端都列入 `after`。并行任务不得争用同一份可写文件。

第二版每步还要填 `kind`、`ref`、`when`。普通步骤用 `step`，流程控制用 `decision / parallel / approval / review / output`。仅 `agent / skill / solution / tool / mcp / knowledge` 可以填写登记编号。空编号留给项目匹配，不编造编号。只有直接前置的决策可以作为分支条件，例如 `check:yes`。每份最多 32 步，紧凑 JSON 不超过 5985 个字符。

以下在已核实的 Turing MCP 包根目录使用 Node.js 模块。只读[订阅条目复核示例](workflow-example.json)，也可以把 `meta` 和 `rows` 换成整理好的新表。用本机可信包内的模块，不从流程文本加载程序。

```js
import {readFileSync} from 'node:fs'
import {buildWorkflow, inspectWorkflow} from './workflow-delivery.mjs'
const source = readFileSync('./skills/turing-mcp/references/workflow-example.json', 'utf8')
const {steps: rows, ...meta} = JSON.parse(source)
const delivery = buildWorkflow(meta, rows)
const checked = inspectWorkflow(delivery.json, delivery.index)
console.log(checked.guide, checked.index)
```

- 把 `delivery.json` 原样保存为 UTF-8 的 `<id>.json`，不要再加换行。画布和 Manager 直接导入这个文件，宿主使用 `delivery.flow`。需要准备 Hub 正文时使用 `delivery.body`，首行是 `[hub:workflow]`。生成正文不产生提交。
- 随附 `delivery.guide` 和 `delivery.index`。说明包含条件、顺序、分支、汇合与失败处理。索引列出版本、步骤数、交接标识 `handle` 和文件指纹 `sha256`。第二版交接标识以 `restart-workflow:v2:` 开头，第一版沿用 `hub-n8n:v1:`。摘要字段顺序与画布一致。校验正文时统一使用 LF，忽略开头的 UTF-8 BOM 和一个文件末尾换行。二者都不能授予执行权限。随包登记还须核实归属技能、关键词和包版本，按现有索引流程复验。不要把文件指纹当成项目授权的 `fingerprint`。
- `inspectWorkflow` 可以读取第一版或第二版的 JSON 文本及带标记的正文。核对已交付物时务必传原索引。旧版只按人工步骤处理，保持原版标识。修改内容后递增版本，重新生成校验信息。仅通过结构检查不能证明实际运行成功。
- 模板只描述输入格式，真实输入、账号、令牌、项目路径、旧进度、审批和运行回执都要分开放。交付前逐项复核敏感内容，自动检查无法识别所有隐私。附上单独的验收记录，写明已核对的版本、实际走过的分支、结果、仍在等待的节点和未验证范围。

## 导入与验收

将示例导入画布，检查结构，应有五步。确认两条支路在“复核结果”汇合。Manager 会先核对整个流程的能力并要求提供 RSS 条目，选择“否”后会跳过去重。只在画布上预演时，无需项目授权或 RSS 输入。按[工作流检索与本机处理](workflows.md)在已授权项目中先规划，只在用户明确要求时开始。给整理分支提供两条标题和链接相同的测试记录，选择资料齐全，预期去掉一条重复记录，保留一条待审。复核通过后才到输出。另走缺项分支，确认整理步骤跳过。拒绝复核时输出应被拦住。

向用户分别报告计划、实际运行和人工反馈。缺少授权、处理器或输入时说明停在哪一步。不要把画布演示、检查通过或旧审批当成执行结果。
