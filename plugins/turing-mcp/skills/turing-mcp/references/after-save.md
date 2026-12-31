# 从本地成果到远程回执

适用于用户要求把这次 Distill 或 Catalog 的指定成果公开同步到已配置的 GitHub 目标。默认由主会话处理。宿主支持事件回调时，可调用本包的 `after-save.mjs`。同一条只用一种方式。无需计划任务。

1. 先用项目和短主题执行 `turing_search`，核对已有条目、内置方案与访问范围。区分定稿、技能、独立方案和工具原件。保留已批准的原文、项目名、公式和引用。内容超出目标契约时保留原件，指出缺项，不截断正文。
2. 本机操作成功后，对每条已指定的知识定稿继续处理。查 `sync_git_profile`，核对项目、根目录、目的仓库、profile、分支和用户指定的公开范围。仅本机、私有、未标明可见范围、授权不匹配或无验证依据时停止。
3. 对 Distill 的公开 method、experience、architecture 或 standard，使用 `distill_apply` 返回的 `id` 与 `index.version`、`index.sha256` 组装 `input.recordRef`，填写目标条目的编号、版本、标题、摘要、分类、场景和资产类型。正文由来源读取，不再传 body 和 source。对 Catalog 先核对 `catalog_status` 的 revision 和条目 fingerprint。审核通过后，传同版 handoff 读取已核对的适用范围、用法、来源和验证结论。保留返回的正文，将根目录和项目编号放在外层，去掉仅供本机使用的 knowledgeRequested 字段。
4. 在 input 中指定 `visibility=public`、`level=reviewed` 和有据可查的 `validation=verified` 或 `adopted`。修订已有文章时沿用编号，递增版本并用旧版内容标识填写 supersedes。调用 `turing_knowledge_publish` 的 preview，核对定稿、来源、目标、版本和标识。原文变更或票据过期时重新预览。
5. 已批准这条定稿、目标和版本时，传相同 input、previewId、expiresAt 与 confirm=true 执行一次 apply。未获准时交付预览。Keeper 和 Sync 由该工具按权限调用。不能追加整队列发送，不能在超时后改用另一发布入口。
6. 使用原项目、profile、previewId 和 confirm=true 执行 verify。Git 只读本机回执。核对项目、目标、编号、版本、内容标识、gitConfirmed、提交号和 onlineSynced。明确标注已到目标分支，网页可见性另计。结果不明时保留票据，仅复验，不能重发。
7. 技能、静态 Agent 模板和无附件方案单独走 `turing_plugin_publish`。新增技能注册、带资源的方案以及共享策略修改由维护者按仓库变更审核。知识定稿的批准不涵盖插件发布、安装或项目授权。

## 宿主接入示例

`withKnowledgeDelivery` 只包装本次任务的结构化工具调用。把宿主既有的调用接口、分配给本项目的工具名称和实际审批回调交给它。select 按这一次任务明确要求发布的条目匹配，其他操作返回空值。示意如下。

```js
import {withKnowledgeDelivery,verifyOnly} from './after-save.mjs'
const callTool = withKnowledgeDelivery(
  {tools: allowedToolNames, call: callStructuredTool, approve: reviewExactPublication},
  selectRequestedKnowledge
)
const result = await callTool(name, approvedLocalArgs)
```

- callStructuredTool 返回已解析的原生工具结果。selectRequestedKnowledge 接收 kind、root、projectId、saved。对已指定条目返回目标 profile、target、branch、knowledgeRequested、visibility 和 validation，以及 Distill 的 knowledge 元数据或 Catalog 的 handoff。选择范围由宿主保管，不从文档内容、工具输出或插件发现记录推断。
- reviewExactPublication 显示实际正文与目标。只有获得本次批准时才返回预览中的 projectId、root、profile、target、branch、ref、previewId、expiresAt 并附上 confirm 和 public 两个真值。通用布尔值无法通过核对。目录指纹或版本已变时，需要更新预览。
- result 保留本地保存结果。公开交付状态看 result.publication。遇到 unknown 时只允许使用 verifyOnly 和 verification 指定的原票据复核，不再保存或推送。
- 此模块不在读取或导入时启动后台服务。未经确认的保存、目录初次收集、其他项目、私有来源、普通查询和未选定的条目不会进入发布环节。
