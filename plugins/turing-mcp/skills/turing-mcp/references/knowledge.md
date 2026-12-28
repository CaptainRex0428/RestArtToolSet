# 协调定稿交接

## 预览与确认

1. 用户须明确选择当前项目中的一条内容存入自己的知识库。只讨论或要求记在项目里时，不生成知识预览。核对 `root`、`projectId`、权限和版本。缺项或暂停时停下，禁止绕过原插件。
2. 根据 Keeper 的结论和必要依据，用 `turing_knowledge_preview` 传 `knowledgeRequested=true`、`knowledgeId`、`version`、`title`、`summary`、`section`、`scenario`、`assetType` 及 `body` 或 `source`。默认私有草稿，`recordRef` 只能代替正文及来源预览一条私有草稿。首版为 1，若本机已有前版须加一并在 `supersedes` 传其 `contentId`。
3. 用户已审定脱敏正文、明确选定可见范围且有验证或采用依据时，另传 `finalized={visibility,level,validation}`。三项均必填，分别选 `private/shared/public`、`reviewed/reusable` 和 `verified/adopted`。不要和 `recordRef` 同用。不得默认公开或自行认定已验证。
4. 明示完整内容、可见性和范围。仅用户核准后将返回的 `input` 和预览的 `previewId`、`expiresAt`、`confirm=true` 交回 `keeper_knowledge_apply`。检查本机版本和 `handoff`。`saved`、`unchanged` 都不是知识库回执。

## 原插件负责写入

- `private` 仅留本机。用户要交接时另行审定可传的新版本，不能将私有草稿直接排队。`shared` 仅限授权的私有目录交换，写入目录不算知识库已收到。
- `public` 仅是候选。用 `sync_git_profile` 核对用户选定的目标，用单条回执确认是否已有。只有用户要求公开时才交给 Sync，逐页预览完整条目和范围，须另行批准该目标和版本。`sync_git_preview` 与 `sync_git_queue` 都需 `includeKnowledge=true`。排队仅选预览中与该版 `contentId` 相同的外层 `id`。操作由 Sync 按其预览、确认和授权规则执行。只在准许运行该项目队列时用 `sync_git_run`，不能从保存或排队推断用户已授权同步。

## 按版本核对

用 `turing_search` 传 `root`、`projectId`、简短 `query`、`sources=["hub"]`、`delivery={profile,knowledgeId,version,contentId}`，不附带其他筛选项。这只读取 Sync 最近的本机回执，不联网。应已授权 `turing_search`、`sync_git_status`、Keeper 查询和项目知识同步。

核对项目、目标、编号、版本和内容标识。`verified=true` 且 `status=pushed`、`pushed=true` 才能报告已推送。已核验的 `already_present` 表示目标已有这版，本次没有重复推送，说明核实时间。待批准、排队、冲突、过期、工具失败、旧版不支持或结果未知均不得宣称成功。禁止根据搜索命中、镜像或发布总数推断单条已入库。没有有效回执时说明限制，不自行重发。
