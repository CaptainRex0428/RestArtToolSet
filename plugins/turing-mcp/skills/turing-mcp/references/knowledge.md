# 协调定稿交接

## 指定单条入库

用户说「把这条蒸馏结果入库」或「发布这版定稿」时，按本技能「单条自动发布」流程调用 `turing_knowledge_publish`。先核对项目和目标，再用 `action=preview` 展示内容。用户已批准该条和目标后，用同一预览执行 `action=apply`。发布已保存的条目时，随原版本传回已核对的 `metadata`，保留作者和来源版本。无需运行整个项目队列。明确私有或旧版未标记的蒸馏记录留在本机。

## 仅在本机预览与保存

1. 用户须明确选择当前项目中的一条内容存入自己的知识库。只讨论或要求记在项目里时，不生成知识预览。核对 `root`、`projectId`、权限和版本。缺项或暂停时停下，禁止绕过原插件。
2. 根据 Keeper 的结论和必要依据，用 `turing_knowledge_preview` 传 `knowledgeRequested=true` 和选定的 `body` 或 `source`。已有信息照录，缺少的标题、摘要、编号和分类由预览补齐。无需用户填表。预览保持离线。用户直接给出公开链接并要求收录时，自动选择 Keeper 预览并传 `readPublicSource=true`，明确禁止联网时保持离线。默认私有草稿，`recordRef` 只能代替正文及来源预览一条私有草稿。首版为 1，若本机已有前版须加一并在 `supersedes` 传其 `contentId`。
3. 用户已审定正文、明确选定可见范围且有验证或采用依据时，另传 `finalized={visibility,level,validation}`。三项均必填，分别选 `private/shared/public`、`reviewed/reusable` 和 `verified/adopted`。不要和 `recordRef` 同用。沿用这条本机草稿流程时，保留默认私有设置，验证状态须有依据。
4. 明示完整内容、可见性和范围。仅用户核准后将返回的 `input` 和预览的 `previewId`、`expiresAt`、`confirm=true` 交回 `keeper_knowledge_apply`。检查本机版本和 `handoff`。`saved`、`unchanged` 都不是知识库回执。

## 手动交接与队列

- `private` 仅留本机。用户要交接时另行审定可传的新版本，不能将私有草稿直接排队。`shared` 仅限授权的私有目录交换，写入目录不算知识库已收到。
- `public` 仅是候选。用 `sync_git_profile` 核对用户选定的目标，用单条回执确认是否已有。只有用户要求公开时才交给 Sync，逐页预览完整条目和范围，须另行批准该目标和版本。`sync_git_preview` 与 `sync_git_queue` 都需 `includeKnowledge=true`。排队仅选预览中与该版 `contentId` 相同的外层 `id`。操作由 Sync 按其预览、确认和授权规则执行。只在准许运行该项目队列时用 `sync_git_run`，不能从保存或排队推断用户已授权同步。

项目文档默认保留项目名、模块、相对结构和获准展示的实现。先移除凭据和个人隐私，只按需替换具体敏感部分。遇到 `KNOWLEDGE_PATH_SEGMENT` 时，根据 `line` 在本机核对正文，说明接收限制。保留原文，不自动改写或绕过检查。

## 按版本核对

用 `turing_search` 传 `root`、`projectId`、简短 `query`、`sources=["hub"]`、`delivery={profile,knowledgeId,version,contentId}`，不附带其他筛选项。这只读取 Sync 最近的本机回执，不联网。应已授权 `turing_search`、`sync_git_status`、Keeper 查询和项目知识同步。

只要求本机保存时，核对本机结果即可。用户明确要求入库时，请跟进获准目标的线上结果。线上目标可以是私有远端。私有内容不得擅自外传或改为公开，公开站点和公开条目都需要独立批准。

核对目标、项目、编号、版本和内容标识。只有 Sync 0.12.0 或更高版本的有效回执显示 `delivery.onlineSynced=true`，才可报告已入库，并给出 `onlineCheckedAt`。Git 仓库（包括 GitHub Pages）以指定分支的 `git push` 成功为准。记录项目、目标、版本、内容标识和提交号。推送成功后停止，不回查远端或等待网站部署。Git 回执没有 24 小时时限。目标已有同版时说明未重复推送。失败或结果不明时不要重发。本地文件夹、私有目录交换、镜像命中和排队都不能证明已入库。

`verified=true` 只证明那次传输已核实。`status=pushed` 且 `pushed=true` 表示当次推送，`already_present` 表示目标已有这一版。单独复验不算重新推送。

非 Git 回执缺失、过期或结果不明时，按 `onlineReason` 和 `nextAction` 说明尚未完成的核验。只有获准联网复验后，才由 Sync 用 `sync_git_refresh` 传入 `profile`、`root`、`projectId`、`knowledgeId`、`version`、`contentId` 和 `confirm=true`，再用 `sync_git_status` 查同一条回执。只刷新镜像不能替代逐条复验。不要用 `sync_git_run` 代替核对，也不要自动重发。
