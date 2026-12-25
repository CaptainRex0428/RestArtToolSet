# Turing MCP 0.2.1

在 RestArtToolSet 里找到 Turing MCP，点击「＋」。安装后新开一个 Codex 任务，试着问「用 Turing MCP 看看本机装了哪些插件」。单独安装时可以检查本机安装状态。要查设计和笔记，请再安装 Keeper。要查询本机资源索引、检查资产或提议修改通用技能，请再安装 Sync。

只想用已发布的功能包时，无需安装用于编制内容的 Distill 和 Catalog。安装、项目分配、授权和原生开关分别管理。

如果看到「待蒸馏」，可以先安装这个包，给项目选好方向。技能发布后，更新插件并在当前项目重新授权。查询时以 `turing_pack_resolve` 返回的 `items` 为准。

## 先选工程

打开 Turing Manager，选择侧边栏项目。给这个项目分配 Turing MCP 和需要调用的插件，再分别授予本机权限。使用 Keeper 时，还要先绑定目标目录。暂停、撤权或排除某项操作后，Turing MCP 也不能代为执行。

工具会检查本机市场来源、插件缓存、版本要求和项目授权，再由 Codex 命令行核对目标目录里实际生效的插件开关。无法确认时会停止。支持 Node.js 22.13.0 或更高正式版。工程调用还需要可用的 Codex 命令行。请在设置生效后打开新任务。

## 试几个问题

| 你可以这样问 | 调用的工具 | 范围 |
| --- | --- | --- |
| 「这个项目能用哪些图灵工具？」 | `turing_capabilities` | 不带参数只看本机安装状态。指定项目和目录后才检查权限。 |
| 「查一下项目记忆和设计决策。」 | `turing_search` | 在本项目的 `notes`、`knowledge`、`design`、`index` 中任选。每类默认最多 4 条，最多可取 8 条。 |
| 「把这个导览思路放进我的知识库，先给我看草稿。」 | `turing_knowledge_preview` | 明确选择知识库后，传入 `knowledgeRequested=true`，预览一条未核实的本机私有草稿。 |
| 「预览技能、智能体和钩子的改动。」 | `turing_contribution_preview` | 需另授予提案权限。只列本机变动，选定候选后要重新预览。 |
| 「为这个项目安装 3D 和配套工具，先看计划。」 | `turing_install_preview` | 用 Manager 预览安装、解除引用或回退。安装时可选轻量、标准或完整模式。 |
| 「只找三维材质复核的参考页。」 | `turing_skill_find` | 只返回获准范围内匹配的技能和资料路径。需要时再读相关文件。 |
| 「这个项目可以用哪些建模技能？」 | `turing_pack_resolve` | 查分配、排除项和本项目覆盖规则。出现冲突先处理，不覆盖文件。 |
| 「把这次改进提炼成可复用方法。」 | `turing_distill_preview` | 交给 Distill 预览。项目里的设计依据只按编号、版本和内容标识关联。 |
| 「把这个工具收到我们的工具目录。」 | `turing_catalog_preview` | 交给 Catalog 预览来源、适配与归类，单独决定是否安装。 |
| 「这个工具登记过吗？」 | `turing_asset_check` | 需另授予资产权限。默认只列本项目引用。带上完整候选资料才能检查编号、位置及同名同来源冲突。 |
| 「预览登记这个工具，再看看怎样让本项目引用它。」 | `turing_asset_preview` | 需资产权限。登记、添加引用、取消引用分开处理，均不安装软件。 |

如果只说「记一下」，就留在当前项目里。Keeper 负责记录和回顾项目设计，Distill 提炼可复用的方法。只有明确说「存到我的知识库」才走知识草稿流程。预览和保存都不会自动发布或访问远端。

每次工程请求都要提供 `projectId` 和一个已授权的绝对目录 `root`。共用一个目录的两个项目，编号仍然不同。搜索和知识草稿只用选定目录。变更提案和资产检查面向整个项目。项目有多个目录时，先核对所有目录的权限，并明确同意使用 `allRoots=true`。

查设计时，只有 `paths` 指定的证据文件会重新核对。未核对和已过期的记录不能直接当成当前规则。本机索引只显示目标目录内的部分定义，不会重新扫描。某项返回 `skipped` 说明这次没能查到这部分，`partial` 表示结果可能不全。

## 确认保存

Turing MCP 不提供写入、安装、上传或任意命令执行工具。拿到预览后，先核对目标项目、内容、影响范围和到期时间。没有明确同意就停在这一步。要保存时，重新检查权限，只在原插件中使用对应的 `keeper_knowledge_apply`、`sync_contribution_apply`、`sync_asset_apply`、`distill_apply`、`catalog_apply` 或 `manager_install_apply`。按预览中的 `input` 传入原参数，附上 `previewId`、`expiresAt` 和 `confirm=true`。有变化或已过期时重新预览。

查重不会显示其他项目的登记详情。登记工具时，路径用 `${TOOLS_ROOT}/工具目录`，开发项目用 `${DEV_ROOT}/项目目录`。安装和验收说明只供人查看。要共享其他项目的资产，请在 Manager 中单独审核。

## 选一条经验或候选

只有你明确说「把这条经验放到我的知识库」时，才用 `distill_search` 核对所选记录的编号、版本和指纹。把这三个值作为 `recordRef` 交给 `turing_knowledge_preview`，同时填写 `knowledgeRequested=true`、项目、目录和知识条目的分类与版本。不再另传正文或来源。检查 Keeper 返回的私有草稿，确认后交给 Keeper 保存。写进个人知识库、跨设备传输和公开发布各自需要授权。

想查看改动时，先用 `turing_contribution_preview` 获取摘要。明确选择变更编号后，用 `review` 填写适用范围和测试说明。也可以通过 `review.candidate` 指定一个本机 Skill 或 Agent 候选。核对来源与差异后，交给 Sync 保存本机明文提案。测试说明来自提交者。详见[参数和保存范围](../../docs/PRIVATE-ADAPTERS.md#local-content-review)。

## 遇到问题

- `MISSING` 或 `UNVERIFIED` 时，在 Manager 中核对市场、版本和安装状态。
- `CODEX_CLI_REQUIRED` 或 `CODEX_STATE_UNKNOWN` 时，先核对 Codex 命令行能否在目标项目读取插件状态。
- `DISABLED`、`PACKAGE_NOT_ASSIGNED` 或 `GRANT_REQUIRED` 时，先确认选对工程，再检查原生开关和项目授权。
- `PAUSED`、`BIND_REQUIRED` 时，核对 Keeper 的暂停状态和绑定目录。
- `TIMEOUT` 或 `STALE_AUTHORIZATION` 时，重新核对环境和范围。之前的结果无法证明现在仍有权限。

本插件通过选定的工程编号和目录检查授权，无法识别用户在桌面上正看着哪个侧边栏项目。它也不能限制其他插件或用户自行执行的操作。
