# 从示例定稿到逐条回执

用一个不含真实资料的例子走一遍。只想学流程时，看到预览示例即可，不需要创建记录。**“就这么定”只确认决定。要入库还需用户明确指定内容，公开又需单独批准。**

## 一、只给选中的项目授权

1. 在 Manager「工程配置」选择 Codex 侧边栏项目。核对稳定的 `projectId` 与本机绝对目录 `root`，关联后分配并授权 Keeper。需要同步时再分配 Sync。要在对话里统一查询就加 Turing MCP。安装、分配、授权和 Codex 原生开关是不同步骤。
2. **只练习本机私有草稿时无需知识库目标、知识同步权限或联网**，只需选中的项目允许 Keeper 相关操作。确需同步知识时，在「私有设置 → 私有同步」打开「允许按项目授权知识同步」。在该项目授权「Keeper 记录」「Sync 项目同步」「允许审阅指定的入库内容」。用 Turing MCP 时还需授权它。逐次核对预览并确认，不要给所有项目默认开启。
3. Keeper 0.4.8 沿用 Manager 的项目关联。用 `keeper_status` 核对项目编号、目录和暂停状态。多个项目共用目录时，指定目标项目编号。同步时按操作分配须包含 `keeper_query`、`keeper_knowledge_query` 和本次确需的预览、保存、查询或同步操作。缺权限、项目不明确或记录已暂停时先停下来，不能借用其他项目。
4. 执行下文的项目操作时，每次都传同一组 `root` 和 `projectId`。仅在准备交接或发布时查 `sync_git_profile` 确认目标，用 `sync_git_status` 查看原有待发项。若尚未配置，可停在本机预览，等用户选择后再[接入目标](providers.md)。

## 二、为一条内容选三个字段

先查 `keeper_knowledge_catalog`，再用 `keeper_knowledge_query` 检查有无同一条目。保留已有编号，修订时版本加一，`supersedes` 取前一版的 `contentId`。如需引用外部前版，先审阅 `baseEntry`。只有明确要追溯时才传 `history=true`。不要按用途复制多份。

| 字段 | 判断方法 | 可选值 |
| --- | --- | --- |
| 板块 `section` | 去哪里找它？ | 灵感库、项目库、知识库、经验库、工作流库、AI 能力库、工具库、参考资源库、作品与案例库、管理方法库 |
| 资产类型 `assetType` | 它是什么？ | 项目与组合、知识与规范、AI 能力、工程实现、工具与模型、来源与参考、待核实来源 |
| 场景 `scenario` | 在什么工作中用？ | 基础能力、设计与创作、数字艺术与技术、工程与开发、影音与自媒体、教学与研究、机构与管理、简历与求职 |

这三个字段各选一项。比如示意图命名规则放在「知识库」，它属于「知识与规范」，主要用在「设计与创作」。包的安装分类、可见范围和验证状态另行判断。

## 三、在本机预览和保存

用户明确说「把示意图命名这条规则放进我的知识库，先给我看预览」后，可用 `keeper_knowledge_preview`。下面是示例输入，实际调用还需补上获准的 `root` 和 `projectId`，并先确认该编号未使用。也可通过 `turing_knowledge_preview` 协调只读预览。

```json
{
  "knowledgeRequested": true,
  "knowledgeId": "demo-figure-naming",
  "version": 1,
  "title": "示意图命名",
  "summary": "用主题和版本号区分同名示意图。",
  "body": "导出文件名采用主题加三位版本号，例如 layout-v001.png。修订后递增版本号。",
  "section": "知识库",
  "scenario": "设计与创作",
  "assetType": "知识与规范"
}
```

默认返回私有草稿 `private / draft / unverified`。核对正文、来源、可见范围和有效期。用户批准保存这一版后，用原预览输入及 `previewId`、`expiresAt`、`confirm=true` 调用 `keeper_knowledge_apply`。若由 Turing MCP 预览，应使用它返回的 `input`。按编号读回，记下 `contentId`。`saved` 或 `unchanged` 只能说明本机存在这版，`handoff` 只提示下一步。

- `private` 保留在项目里，不外传。若到此为止，不再提醒。
- `shared` 只走[私有目录交换](exchange.md)，另行审批。目录有文件不代表另一台电脑已收到。
- `public` 需经审阅并有已验证或已采用的依据。若从上例已保存的私有版本继续，用户应先选定可公开的定稿。保留编号，将 `version` 改为 `2`，`supersedes` 用第一版的 `contentId`。在 Keeper 新预览中显式设置 `visibility=public`、`level=reviewed` 和有实际依据的 `validation=verified` 或 `adopted`。经 Turing MCP 时把这三项放进 `finalized` 对象，不与 `recordRef` 合用。不得凭示例假定已验证。重新预览、批准并在本机保存，记下第二版的 `contentId`，不得发送第一版。

## 四、只发布获批的那一版

1. **预览**。用户明确要求公开这条定稿时，调用 `sync_git_preview`，传 `includeKnowledge=true`。只在另有要求时传 `includeAssets=true`。翻页沿用本次选项和 `previewId`，令 `offset=next` 直到 `next=null`。展示目标、项目、正文、来源、路径、遗漏和冲突。剔除聊天、个人信息、凭据及敏感文件名。公开历史可能长期保留。
2. **核对**。选择 `action=push` 且 `entry.knowledgeId`、`entry.version` 正确的项，外层 `id` 必须等于本机该版 `contentId`。有冲突时展示两版差异，勿覆盖。预览还可能列出项目笔记，不勾选无关项。
3. **排队**。用户单独同意向这一个目标公开这一版后，才调用 `sync_git_queue`。沿用相同范围、`includeKnowledge=true`、当前 `profile` 和这次发布的 `previewId`，`ids` 仅含选中的外层编号，传 `public=true` 和 `confirm=true`。预览超过 15 分钟，或输入、目标、授权变化，重新预览并另行批准。
4. **同步**。再次查看 `sync_git_status` 的 `pendingIds`。`sync_git_run` 会先拉取，再处理**当前项目和目标下整个已批准队列**。确认本次允许运行这份队列后才传 `profile` 和 `confirm=true`。若只想读，请改用镜像刷新。
5. **验收**。用 `sync_git_status` 传原 `root`、`projectId`、`profile`、`knowledgeId`、`version` 和 `contentId`，逐项比对 `delivery`。只有 `delivery.onlineSynced=true` 才算已入库。报告核验时间 `onlineCheckedAt` 和线上版本 `onlineHead`。Git 仓库（包括 GitHub Pages）以指定分支的 `git push` 成功为准。记录项目、目标、版本、内容标识和提交号。推送成功后停止，不回查远端或等待网站部署。Git 回执没有 24 小时时限。目标已有同版时说明未重复推送。失败或结果不明时不要重发。
6. **重新核验**。获准联网后，用同样六项和 `confirm=true` 调用 `sync_git_refresh`。它只读取线上索引，更新本机证据，不运行队列。只传 `profile` 和 `confirm=true` 仅刷新镜像。WebDAV、HTTPS API 和 SFTP 核对远端索引。Git 成功后不执行此步。本机和 SMB 目录只能证明文件可读。

下表说明传输结果。`head` 和 `checkedAt` 对应那次传输核验。即使无法确认谁推送了这一版，也可以单独核实线上是否已有同版。

| `delivery.status` | 怎么向用户报告 |
| --- | --- |
| `pushed` 且 `verified=true`、`pushed=true` | 该版已推送。 |
| `already_present` 且 `verified=true`、`pushed=false` | 核对时目标已有该版，本次没有重复发送。 |
| `local_only`、`awaiting_approval`、`queued` | 只在本机、待审批或已排队，尚不能确认入库。 |
| `unknown` 且 `onlineSynced=true` | 已入库，推送来源不明。保留队列，不重发。 |
| 其余 `unknown`、`conflict`、缺字段、目标不符、失败或过期 | 说明不确定之处，停止重发，按[故障处理](troubleshoot.md)核对。 |

Distill 项目文档可以保留实际相对路径，例如 `Source/Renderer/Private/Frame.cpp`。Keeper 知识条目、Sync 和个人站点会拦截正文或来源中的 `/Private/`，忽略大小写。遇到这种情况，保留项目原文并说明发布限制，不自动改写或重发。

## 数据格式给开发者看

上面的 JSON 是**预览输入**。普通 Git 仓库所选分支的 `hub/index.json`、个人站点仓库的 `public/hub/entries.json` 与 WebDAV 的 `hub.json` 共用 `schema=2`，一份文件同时保存 `items` 和 `catalog`，旧版仍可读取。每个外层对象包含 `id`、`projectId` 和 `entry`。知识条目的 `entry.type` 为 `knowledge`，还有规范化后的正文、分类、版本、可见性、验证字段与创建时间。`knowledgeRequested`、授权和本机路径不写入索引。外层 `id` 由程序按项目与完整条目生成，区别于跨版本稳定的 `knowledgeId`。不要把示例直接粘贴到远端文件，手工改正文、顺序或空白都会破坏校验。

**实现定位** · `project-policy.mjs:74`、`exchange.mjs:88` 核对项目授权和 Keeper 记录归属。`knowledge-contract.mjs:4` 定义分类，`:31` 和 `:37` 规范化并校验。`hub-git.mjs:14` 校验索引，`hub.mjs` 的 `review` 处理筛选与排队，`hub.mjs` 的 `delivery` 核验单条回执。
