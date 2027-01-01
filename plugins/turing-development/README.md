# Turing Development 0.7.0 · 工程与开发

在插件市场安装并启用 Development 后，写代码、修错、重构或审查代码时，Codex 可以直接选用[通用开发规范](skills/turing-development/SKILL.md)。无需绑定项目或逐项勾选。规范只提供方法，不授予项目访问权。它参考 [Ponytail v5.4.0](skills/turing-development/references/origin.md)，不安装原版脚本或命令。

若已启用并信任 Turing MCP 的提交提示钩子，匹配的开发任务还会收到一条固定提醒。专门技能优先。已有 Ponytail 时只用一份。可在本次请求中说「跳过通用开发规范」。要全局停用，在插件设置中关闭 Development，本包的其他技能也会一并停用。

| 方向 | 标准入口 ID |
| --- | --- |
| 通用开发规范 | `turing-development` |
| Web 开发 | `turing-web` |
| AI Engineering | `turing-ai-engineering` |
| 自动化 | `turing-automation` |
| TuringEngineer 引擎开发 | `turing-engine-development` |

除通用开发规范外，先在 Manager 为当前项目分配并授权所需技能。下方三项检查方法也可以单独分配。获准开发网页后，如需网站本地验收，请另行确认项目已获准使用验收方法。

## 0.6.0 新增的三个入口

假设你要做一个作品详情页，数据由本地工具提供，还要批量导入作品。可以按任务选用以下入口。

- [Web 开发](skills/turing-web/references/example.md)处理页面切换。用户已经点开第二件作品，第一件作品的请求才返回。示例检查旧结果会不会盖住新页面或新错误提示。
- [AI 工程](skills/turing-ai-engineering/references/example.md)检查工具调用。示例只允许读取指定作品，拒绝多余字段。撤销授权后，即使有缓存也不能再读。
- [流程自动化](skills/turing-automation/references/example.md)处理批量导入。示例区分写入前失败和写入后丢失回执。前者可重新计划，后者要先核对目标记录。

三个示例都用内存数据在本地验证。接入真实服务、计费或发布前，仍需核对相应授权。

## UE 材质参数翻译

在 Manager 为项目启用 TuringEngineer 引擎开发。需要移植时，查看[接入步骤](skills/turing-engine-development/references/method.md)和[独立方案 UE-MATERIAL-LABEL-PORT-001](solutions/engineering/MaterialParameter/UE-MATERIAL-LABEL-PORT-001/SOLUTION.md)。

在参数的 Translation 中填入「粗糙度」，实例显示为 `Roughness - 粗糙度`。编译和运行时继续使用 `Roughness`。独立示例验证了标签和键的传递，目标工程仍需完成编译、界面、持久化与 cook 验证。

## 0.4.0 的使用场景

- [工程接入自检](skills/turing-development/references/environment-evidence.md)。换机或首次接入时，分开核对登记、安装和运行证据。只有目录还不能确认工具可用。

## 0.5.0 的检查方法

- [仓库完整性检查](skills/development-method-repository-check/references/method.md)。换一台电脑还能构建吗？对照 Git 和发布清单，找出漏提交的源码、缺件和找不到目标的相对 import。
- [网站本地验收](skills/web-method-acceptance/references/method.md)。选定页面和视口后，可以只查布局、交互或性能。缺少同一版本的实测记录时，保留待验状态。
- [AI 分段计费审批](skills/ai-engineering-method-stage-approval/references/method.md)。逐段对照审批记录，算清剩余额度，检查授权是否过期、请求是否重复，以及能否直接复用已有结果。

### 网站验收的只读角色

使用 `web-acceptance-reviewer` 前，先核对配套版本。Sync、MCP、Manager 分别需要 0.14.4、0.8.4、0.16.6 或配套的更新版本。旧版宿主无法识别这个只读角色。请先更新三个基础包，再升级 Development。

如果项目已分配 Development，继续使用旧版 Sync 可能报 `SKILL_INDEX_INVALID`，跨包搜索和任务路由会暂时不可用。更新后，到 Manager 确认当前项目已获准使用网站本地验收。

如果只查性能，请提供目标版本、页面、视口、耗时样本和预算。角色只读已有材料，缺少实测记录时会列出需要补测的页面。Export 0.1.3 可单独导出网站验收方法和示例，导出包不含这个角色。

## 0.7.0 工作流检索与本机处理

### 先找现有做法

对授权项目调用 `turing_search`。传项目编号、准确根目录和简短任务，首次省略 `sources`。例如“把 RSS 文章去重后整理成待审摘要”。除 `results.workflows` 外，还要看 `skills`、`solutions`、`experience`、`tools` 和 `hub`。区分检索为空、未授权、镜像过期和返回不全。

- 想看某条工作流，用原项目、根目录和主题，加 `sources:["workflows"]`、命中的 `pluginId` 和 `workflowId`。核对版本、`fingerprint`、输入输出与依赖。检索多条时用 `registry:{kind:"workflow",offset:0}` 搭配 `query:"*"`，按 `next` 翻页。
- 想看知识文档，另用 `sources:["hub"]` 和命中项的 `entryId` 查正文。知识编号与包内编号各自独立。
- 查看 Zie619 的模板时，`state` 和 `history` 分别表示当前版和历史版的连线检查结果。`basis` 指明图来自哪一版。`edges` 的数字对应 `flow` 从零开始的下标。标有 `truncated` 时只展示了部分内容。上游结构即便完整也只供参考，不导入、不自动下载、不执行。

### 按任务选入口

先检查 `routing.status`。有多个候选时只比较，不能替用户选一个实例直接运行。只有唯一任务返回 `hostRun.status=ready`，当前项目、技能和输入输出都核对通过后，才由主会话使用已安装 Turing MCP 的指定入口。

1. **只看步骤**。若返回 `workflow-run.mjs` 和 `plan`，按顺序读前置条件及异常处理。计划结果的 `executed` 为假。
2. **整理现成条目**。仅在用户要求处理并提供数据，且 `wf-rss-review` 明确返回 `run` 时，用 `node workflow-run.mjs`。标准输入传 `root`、`projectId`、完整 `query` 及返回的 `request`，在 `request.items` 放 1 到 100 条记录。每条有 `title`、不含凭据的 `url`，可附 `summary` 与 ISO 格式的 `published`，总输入不超过 256 KiB。同一网址的重复内容只留一条。内容有改动时分别保留。它只返回待审列表，不抓网页、不写文件、不发送。核对 `duplicateCount` 和 `reviewCount`。
3. **访问用户自己的 n8n**。只有用户明确要求访问实例，才按 Turing MCP 的 `references/n8n.md` 核对本机配置。由 `n8n-run.mjs` 先做离线 `plan`，再按授权查实例中的流程与版本。执行前核对手动或生产模式、版本、触发器、输入和副作用。取得当次批准后使用一次性票据。启动后继续查执行状态，结果不明时不要重发。模板编号不能代替实例编号。

### 收录新流程

选已验证的项目证据。输入来自第三方时保留来源、提交和许可，先查 Catalog 是否已登记。写清目标、触发条件、输入输出、依赖和步骤，另列失败处理和验收证据。不要复制原始节点参数、凭据或私人地址。

- **随包分发**。按所属技能登记到功能包的 `workflows/index.json`。每个 `<id>.json` 对应一条记录。记录包含 `id`、`skillId`、`title`、`version`、`status`、`keywords` 和按 LF 文本计算的 `sha256`。文件名用 2 至 63 位小写字母、数字和短横线，以字母开头，保留 `n8n-` 前缀给上游索引。正文遵守工作流格式，不附 Hub 标记。运行 Turing MCP 的 `readWorkflowIndex` 检查技能归属、文件和摘要，验证授权项目能检索，未授权项目不可用。新增条目默认只能查阅或生成计划。
- **写入知识库**。用 Distill 的知识编写技能单独整理 `record.document.workflow`，对照原始证据，按目标和版本核准后才交接给 Keeper 与 Sync。保存本地草稿不代表已推送。收录文档与发布功能包分开验收。
