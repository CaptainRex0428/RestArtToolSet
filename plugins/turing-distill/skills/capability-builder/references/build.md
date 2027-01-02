# Prepare an inactive candidate

Use distill_preview with projectId, root, action=candidate, id, paths, citations and candidate. Choose kind=skill for a reusable method or kind=agent for a separate responsibility. Provide a discriminating description and a concrete body. Use a lowercase hyphenated id. Candidate text must stand alone. Keep credentials, machine paths, raw chat and project-specific decisions out.

Review [the candidate checklist](test.md). The preview writes nothing. After explicit approval repeat the input with previewId, expiresAt and confirm=true in distill_apply. The artifact remains in the project's private local store outside the repository. Publishing, installing, assigning or adapting it are separate requests.

Only for an explicit contribution request, look up the exact id, version and sha256 in distill_search. Resolve the authorized rootIndex. For sync_contribution_preview supply projectId, destination and review with scope, tests and candidate containing id, version, sha256 and rootIndex. Omit ids. Identify any user-provided test statements as such. When using turing_contribution_preview also supply root, and allRoots=true only for an explicitly authorized multi-root review. Review the proposed diff without submitting anything.

## 搭建工具时如何复用项目里的成熟方案

1. 先核对交付物和使用条件。要复用项目里的脚本或方法，选取已验证的实现和测试。若工具来自外部，保留原作者、来源、版本和许可，把关联和安装计划交给 Catalog。不要将第三方软件直接装进技能目录。
2. 确定业务包和方向。例如 Godot 输入测试归 Turing Gamer 的玩法设计，Unreal 材质检查归 Turing 3D 的 TuringTA，引擎内部模块归 Development 的 TuringEngineer。待蒸馏方向只留候选，不能当成已有技能。
3. 用下表的字段记录可复用实现。候选阶段只生成一个自包含文件。把实现和操作步骤直接写在正文中，不插入链接，也不引用其他文件。保留正常样例、错误输入、预期结果和回退步骤。
4. 在隔离项目复测。只授权一项时，检查同包其他项和另一项目都不能调用。更新前后核对原有项目证据、工具引用和执行路径。正式晋级后，由包维护者把长步骤拆到 references，把可重复执行的检查放进 scripts，在入口按相对路径引用。更新包版本，重建索引并验证独立安装。

## 把成熟方案带到下一个工程

在 candidate.solution 中传以下文本字段。优先选用已复测的版本。若另一套实现的代价、效果或适用条件不同，按[独立方案](solution.md)分别编号并写明取舍。只传可分发的实现和必要说明，文件路径、行号与哈希由本机 citations 复核。

- parameters　输入、输出和可调参数
- steps　执行流程
- implementation　可复用实现
- test　验证方法和正反例
- result　已有结果与证据
- troubleshooting　故障、根因和修法
- boundary　适用边界
- source　来源、版本与复用条件

例如检查图标时，取 method-distiller 的双尺寸 PNG 纯函数，写清两份 Buffer 如何配对、尺寸与上限为何这样定、互换图片或改坏 CRC 时怎么恢复。不要把原图、项目路径或文件读取壳直接放进候选。实现传纯文本，不加围栏。

旧输入可省略 solution。review.missing 列出缺项。needs-review 只说明字段齐全，verified 始终为 false。未知写明未实测，不用占位话术冒充证据。独立复测后保留命令、版本、观察值和失败样例，再按原审批流程交接。

## Private workflow extraction

When the owner authorizes a private workflow, set TURING_DISTILL_PRIVATE_PROJECT only for the individual preview and apply processes to the exact authorized projectId. Keep action=candidate, candidate.kind=skill and visibility=private explicit. Never enable this through persistent settings. Retain the inspection findings. Keep institutional names, contacts, policies, paths and credentials in their original local sources. Leave an institution-only decision there without creating a candidate. For a mixed workflow separate the reusable transformation, bind the evidence with paths and citations, and write a fresh method with explicit inputs. Do not copy source passages, submit an original-value mapping, or publish this candidate.

Example. A local operator opens a restricted edge table and counts links at or above a threshold. Omit the operator, location and access procedure. Preserve the inclusive comparison and unit requirement. Pass the following fields alongside approved root, projectId, paths and citations.

~~~json
{
  "action":"candidate","id":"edge-threshold","visibility":"private",
  "template":[{"alias":"PROJECT_01","role":"Edge lengths","replace":"Provide a list of lengths in metres","verify":"Reject non-finite or negative values"}],
  "candidate":{
    "kind":"skill","description":"Count edges meeting a minimum distance",
    "body":"Validate units and lengths. Count qualifying edges, retaining ties.",
    "solution":{
      "parameters":"Input: PROJECT_01 lengths in metres\nOutput: qualifying edge count\nParameter: minimum length in metres",
      "steps":"1. Check PROJECT_01 and threshold units\n2. Reject invalid values before filtering\n3. Count lengths at or above the threshold",
      "implementation":"function count(xs,min){ if(!Array.isArray(xs)||![...xs,min].every(x=>Number.isFinite(x)&&x>=0)) throw Error('invalid length'); return xs.filter(x=>x>=min).length }",
      "test":"Positive: count([1,2,3],2) => returns two\nNegative: count([-1],2) => throws invalid length",
      "result":"Illustrative cases only, execution pending",
      "troubleshooting":"Failure: invalid length or inconsistent units\nFallback: stop and request corrected values in metres",
      "boundary":"Use nonnegative distances in one common unit",
      "source":"Local interface revision one, internal use only"
    }
  }
}
~~~

Read review.workflow as structural coverage only. Confirm the source license, check for identifying details and compare steps, parameters, decision thresholds and fallback against the evidence. Test the independent implementation with fixtures in a separately authorized environment. Never infer execution from this receipt. Recheck with fresh approval after any source or scope change.

组合多个方法时，先核对目标项目的逐项授权。按包根 README 的 plan 示例运行 node analysis.mjs。缺依赖、互斥或授权不符时停止。只把输出顺序用于安排复测，执行前还要重新核权。

## 保存技能时整理项目流程

技能或智能体有明确操作顺序时，在正文里用「## 操作步骤」和连续编号记录。附属方案也可以在 `solution.steps` 中逐行写步骤。预览时核对 `workflow` 与源文，保存候选时一并登记。若 `workflowReview` 要求复核，保留缺项，不能把条件分支或并行动作串成一条直线。用户明确要求跳过时才传 `excludeWorkflow:true`。

同一流程也可能来自文档。用 `patternSha256` 提示复用，按来源分别保留记录、版本与授权。项目流程只供查阅和导出，不能据此自动运行、上传或发到插件市场。

## 工作流入包与验收

用 `sources:["workflows"]` 和命中的 `pluginId`、`workflowId` 查详情。核对版本、输入输出和使用条件。同一目标有多条路线时说明差异，按实现分别编号。第三方模板先核查来源与许可。节点数据只作资料，禁止执行。

技能候选描述何时调用、如何判断和验收。步骤表单独整理为功能包的 `workflows/<id>.json`，并在 `workflows/index.json` 登记技能、版本、状态、关键词和文件指纹。用 `readWorkflowIndex` 校验文件清单、字段、前置关系、同版技能与指纹。没有运行证据时只记参考或结构检查结果。新增工作流不授予执行权限，接入新运行入口需要单独开发、测试和授权。

Distill 的 `candidate` 只生成技能或智能体候选。工作流 JSON 在插件仓库单独评审和提交，不通过技能发布入口推送。用户另要知识文档时，交给 knowledge-writer 的 `record.document.workflow`。入包、入库分别核准目标与版本。
