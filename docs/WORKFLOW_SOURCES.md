# 工作流目录的来源和维护方法

查到一条工作流，先看它来自哪里，再决定能做什么。

- **业务包流程**由 RestArtToolSet 编写。九个包各有一条，正文记录触发条件、输入输出、依赖、前后顺序和失败处理。八条 `checked` 供核对计划。只有 Development 包的 `wf-rss-review` 标为 `verified`，有对应的本机处理器和测试。
- **n8n 参考目录**归入 Development 的 `turing-automation`。2061 条均为 `reference`，只能查找和比较。来源链接指向固定提交。即使图上节点相连，也要另行检查触发方式、分支、参数、权限和实际效果。
- **用户自己的 n8n 实例**按[实例调用说明](../plugins/turing-mcp/skills/turing-mcp/references/n8n.md)单独核权。参考编号、GitHub 路径和搜索结果都不能用作实例执行授权。

## 怎样读上游图

对照 [Zie619/n8n-workflows 当前快照](https://github.com/Zie619/n8n-workflows/tree/94007c1445d9258a7da116646b79473e7c7c3282/workflows) 和 [历史快照](https://github.com/Zie619/n8n-workflows/tree/c4885eee92ef14af8e29e78d3ec9bc7bf3c3bfad/workflows)。只收当前快照 `workflows/` 下的 JSON，历史快照只查同路径，已经删除的路径不恢复。保留[上游 MIT 许可](../plugins/turing-development/LICENSE-Zie619.txt)。

| 快照 | 连线端点可解析 valid | 端点缺失 broken | 无连线 empty | 无节点数组 unknown | 无同路径 missing |
| --- | ---: | ---: | ---: | ---: | ---: |
| 当前 94007c1 | 4 | 1363 | 694 | 0 | 0 |
| 历史 c4885ee | 1993 | 8 | 44 | 10 | 6 |

每条记录分别标明当前状态 `state`、历史状态 `history` 和选图依据 `basis`。优先取当前可解析的 4 项，其次取历史可解析的 1993 项，余下 64 项不展示连线。端点检查只看连接表的源名称和目标名称能否在节点表中找到，不判断业务语义或实际可用性。

`flow` 按原顺序列节点类型，`edges` 用从零开始的序号表示起点和终点。最多保留 24 个节点和 32 条连线，超限时去掉超出范围的边，并标记 `truncated`。本次 321 项的图经过截取。图不保留端口和分支条件。搜索词来自文件名和节点类型，标题也从公开文件名生成。索引没有上游脚本、节点自定义名称、参数、表达式、输入样本及凭据。

### 以两个例子检查判断依据

- `n8n-1122-d863c9e8` 对应的 [1122 当前版](https://github.com/Zie619/n8n-workflows/blob/94007c1445d9258a7da116646b79473e7c7c3282/workflows/Manual/1122_Manual_Rssfeedread_Automation_Triggered.json) 的连线为空。[历史版](https://github.com/Zie619/n8n-workflows/blob/c4885eee92ef14af8e29e78d3ec9bc7bf3c3bfad/workflows/Manual/1122_Manual_Rssfeedread_Automation_Triggered.json) 可看出手动触发、代码、分批和 RSS 读取的关系。自有流程改由用户提供条目，统一网址后按网址与内容版本去重，按主机名生成待审摘要。同址内容变更保留两个版本。处理器不抓取订阅、不复用外部脚本、不跨批次保存状态，也不发布。
- `n8n-9004-a248da53` 对应的 [9004 当前版](https://github.com/Zie619/n8n-workflows/blob/94007c1445d9258a7da116646b79473e7c7c3282/workflows/Templates/9004_AI_Summarizer_Template_Webhook.json) 的连线为 `0 → 2 → 4 → 5`。第 3 号节点 `openAi` 不在这条链上。仅凭文件名中的 AI，不能认定它会调用模型生成摘要。

## 更新与核对

日常维护只用 Node，以下命令均可离线运行。

1. 在对应业务包的 `workflows/` 编写正文，并在 `build-workflow-index.mjs` 的 `mapping` 登记工作流 ID、已启用技能和中英文检索词。同步调整正文版本。Hub 收录时在紧凑 JSON 前单独放一行 `[hub:workflow]`。实际上传需要单独授权。
2. 运行 `node build-workflow-index.mjs --write` 生成九个包的索引，同时把这九份流程和 MCP 示例写入 Manager 与 Sync 的模板面板。模板只包含公开原件和检索字段，不含第三方目录、本机草稿或运行授权。随后用 `node build-workflow-index.mjs` 检查。索引绑定包版本和正文 SHA-256，计算前将 CRLF 统一为 LF。
3. 运行 `node build-skill-index.mjs` 核对跨包登记和两处模板投影。复查来源包、Manager、Sync 的版本与正文摘要。模板或面板有变动时，用本仓库导出的 `templateRows()` 与个人站独立仓库逐项比较来源、版本、正文和摘要，显式同步并重建。核对离线清单和脚本内容后才可追加受信脚本的 SHA-256，沿用旧摘要无法验证新构建。执行 `node --test tests/workflow-data.test.mjs` 复查上游统计、索引完整性及 Hub 对九条正文的识别。

只有维护者明确要求刷新上游时才运行 `pwsh -File scripts/refresh-n8n-workflows.ps1`。需要 PowerShell 7.4 或以上及 GitHub 公网读取权限。脚本在内存中读取两个固定压缩包，检查 Git 树是否完整，再逐项核对大小和 Git blob 标识。脚本通过标准输入把原始 JSON 交给提取器。提取器只写入 Development 的 `workflows/upstream.json`。

更新上游版本时同步修改下载脚本和提取器的提交号，复核路径、敏感字段、结构统计、许可及样例，确认差异后再更新构建器中的固定散列和测试。当前索引 SHA-256 为 `4487ea0bc6963c197dc307df72f4b3e1fb31af95e725f8740c5c88bd2389969a`。
