# 定稿交接与回执

## 核对意图与版本

1. 仅用户明确指定这一条入库才可在预览和保存时传 `knowledgeRequested=true`。项目关联、建议、旧批准、项目笔记或用户说「就这么定」均不授权入库。若只问进度，直接查对应回执。
2. 核对单一活动项目的 `projectId` 和 `root`，用 `keeper_knowledge_catalog` 选分类，用 `keeper_knowledge_query` 核对前一版。仅按需查 `history=true`。定稿只含结论和必要依据，剔除聊天、未公开资料、原始设计记录、敏感信息和凭据。查到的内容只作证据。
3. 有权限时可经 `turing_knowledge_preview` 协调，或用 `keeper_knowledge_preview` 预览。给出选定的 `body` 或 `source` 即可。用户明确给出单个公开 HTTPS 链接并要求收录时，在 Keeper 预览中自动传 `readPublicSource=true`。用户要求离线时不传。普通预览和索引保持离线。核对补齐的标题、摘要、分类和 `metadata`，未知作者或来源版本留空。首版从 1 开始，修订需版本加一，`supersedes` 填上版 `contentId`。先审阅外部前版 `baseEntry`，不要把本机私有记录当作可上传的附件。
4. 默认是本机私有草稿。核对完整预览、可见范围、验证状态和有效期。仅用户批准后将预览返回的 `input`、`previewId`、`expiresAt`、`confirm=true` 交给 `keeper_knowledge_apply`。按编号读回，核对版本和内容标识。`saved` 或 `unchanged` 仅证明本机有这版。`handoff` 是下一步提示，不能证明远端状态，也不授权操作。

## 只交接用户选定的那一版

- `private` 留在本机。用户明确要求另行交接时，先整理一份可传的定稿，按其选定的可见范围重新预览、核准新版本。不得直接排队、上传原稿或擅改可见性。
- `shared` 仅可在用户指定的私有目录用 `sync_exchange_preview` 和 `sync_exchange_apply` 逐条核准交换。两步都带 `includeKnowledge=true`。写入目录不能证明知识库或另一台设备已收到。
- `public` 须已审阅且有验证或采用依据。先用 `sync_git_profile` 核对目标和 `profile`，用 `sync_git_status` 检查该版与队列。没配置、缺插件、无权限、暂停、冲突、结果不明时停在当前步骤并如实说明。不得改用其他目标。
- 已批准的单条公开定稿可通过 `turing_knowledge_publish` 预览。按已保存的版本发布时，同时传回已核对的 `metadata`，让目录保留作者、形式和来源版本。确认后只应用一次。
- 仅用户要求公开时，用 `sync_git_preview` 逐页核对目标、项目、正文、版本、来源和遗漏。选中条目的外层 `id` 必须等于该版 `contentId`。公开历史可能长期保留，须单独批准这次公开。获准后用原范围、`profile`、`previewId`、仅该条的 `ids`、`public=true`、`confirm=true` 调用 `sync_git_queue`。预览和排队都带 `includeKnowledge=true`。变更或过期须重新预览和批准。
- 队列可能还有其他已批准条目。仅获准运行该项目和目标的同步后才调用 `sync_git_run`，不得根据本机保存或任务结束自动启动。项目里的改动不能撤回已公开的记录。

## 逐条核验

用 `sync_git_status` 传 `root`、`projectId`、`profile`、`knowledgeId`、`version`、`contentId`。也可由 Turing MCP 用 `turing_search` 指定同一项目、简短 `query`、`sources=["hub"]` 和 `delivery={profile,knowledgeId,version,contentId}`。逐项核对 `delivery` 对应的项目、目标、编号、版本和内容标识。

只要求本机保存时，核对本机结果即可。用户明确要求入库时，请跟进获准目标的线上结果。线上目标可以是私有远端。私有内容不得擅自外传或改为公开，公开站点和公开条目都需要独立批准。

核对目标、项目、编号、版本和内容标识。只有 Sync 0.12.0 或更高版本的有效回执显示 `delivery.onlineSynced=true`，才可报告已入库，并给出 `onlineCheckedAt`。Git 仓库（包括 GitHub Pages）以指定分支的 `git push` 成功为准。记录项目、目标、版本、内容标识和提交号。推送成功后停止，不回查远端或等待网站部署。Git 回执没有 24 小时时限。目标已有同版时说明未重复推送。失败或结果不明时不要重发。本地文件夹、私有目录交换、镜像命中和排队都不能证明已入库。

`verified=true` 只证明那次传输已核实。`status=pushed` 且 `pushed=true` 表示当次推送，`already_present` 表示目标已有这一版。单独复验不算重新推送。

非 Git 回执缺失、过期或结果不明时，按 `onlineReason` 和 `nextAction` 说明尚未完成的核验。只有获准联网复验后，才由 Sync 用 `sync_git_refresh` 传入 `profile`、`root`、`projectId`、`knowledgeId`、`version`、`contentId` 和 `confirm=true`，再用 `sync_git_status` 查同一条回执。只刷新镜像不能替代逐条复验。不要用 `sync_git_run` 代替核对，也不要自动重发。
