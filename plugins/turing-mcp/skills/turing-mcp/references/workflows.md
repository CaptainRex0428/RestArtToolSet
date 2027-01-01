# 工作流检索与本机处理

1. 先用日常主题检索，保留目标和限制。例如「每天把 RSS 文章去重后生成待审摘要」。查 `results.workflows`，同时核对技能、内置方案与知识库镜像。若有 `omissions` 或来源跳过，说明缺失范围。没有权限时不换入口。
2. 沿用确切的 `root`、`projectId` 和主题，用 `sources:["workflows"]` 加结果中的 `pluginId`、`workflowId` 查单条。核对 `fingerprint` 和版本。想按登记表逐页查，改用 `query:"*"`、`registry:{kind:"workflow",offset:0}`，沿 `next` 翻页，不混用详情字段。
3. 随包步骤按 `after` 排序阅读，同时保留失败分支。上游记录的 `state`、`history` 分别标记当前和历史版本的结构状态。依据 `basis` 确定节点取自哪一版，`edges` 的两端都是 `flow` 的零基下标。遇到 `truncated` 要说明只列了部分节点。能解析结构不能证明可运行。引用条目编号和固定提交链接，不执行节点、导入 JSON、下载脚本或发送数据。
4. 当唯一任务的 `hostRun.status` 为 `ready` 且 `entry` 为 `workflow-run.mjs` 时，主会话核对原始要求、版本、覆盖规则和输入，使用当前已安装 MCP 包内的固定脚本。命令为 `node workflow-run.mjs`，标准输入传一个 JSON 对象，字段为 `root`、`projectId`、完整 `query` 和返回的 `request`。不接受路径、命令、账号或任意节点。不要在聊天中回显私有输入。
5. `plan` 只读随包步骤。`run` 只支持开发包已验证的 `wf-rss-review`。用户已经提供条目且明确要求整理时，把条目放进 `request.items`。每条需有 `title` 和无凭据的 `url`，可附 `summary` 和 ISO 格式的 `published`。最多 100 条，整份输入不超过 256 KiB。以下仅是单条的格式示例。

```json
{"title":"入门指南","url":"https://example.org/news/1","summary":"本周更新","published":"2026-01-01"}
```

本机按网址去掉跟踪参数，折叠重复项，按站点分组，保留正文摘要或日期有变化的版本。没有摘要时沿用标题。只返回待审结果，不抓取网页、不定时运行、不写文件、不发送。用户只想参考时不运行。缺少条目时说明所需字段，不能自造数据报完成。未收到成功结果时不要宣称完成。用户要求访问自有实例时另按 [n8n 实例](n8n.md) 处理。
