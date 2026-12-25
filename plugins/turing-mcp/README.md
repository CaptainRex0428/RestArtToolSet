# Turing MCP 0.1.1

在 RestArtToolSet 里找到 Turing MCP，点击「＋」。安装后新开一个 Codex 任务，试着问「用 Turing MCP 看看本机装了哪些插件」。单独安装时可以检查本机安装状态。要查设计和笔记，请再安装 Keeper。要查询本机资源索引、检查资产或提议修改通用技能，请再安装 Sync。

0.1.1 支持核对 Manager 0.1.1 的安装状态。六个工具的用途和项目权限保持不变。

## 先选工程

打开 Turing Manager，选择侧边栏项目。给这个项目分配 Turing MCP 和需要调用的插件，再分别授予本机权限。使用 Keeper 时，还要先绑定目标目录。暂停、撤权或排除某项操作后，Turing MCP 也不能代为执行。

工具会检查本机市场来源、插件缓存、版本要求和项目授权，再由 Codex 命令行核对目标目录里实际生效的插件开关。无法确认时会停止。支持 Node.js 22.13.0 或更高正式版。工程调用还需要可用的 Codex 命令行。请在设置生效后打开新任务。

## 试几个问题

| 你可以这样问 | 调用的工具 | 范围 |
| --- | --- | --- |
| 「这个项目可以调用哪些能力？」 | `turing_capabilities` | 不带参数只看本机安装状态。指定项目和目录后才检查权限。 |
| 「查地图标签的设计依据和笔记。」 | `turing_search` | 在本项目的 `notes`、`knowledge`、`design`、`index` 中任选。每类默认最多 4 条，最多可取 8 条。 |
| 「把这个导览思路整理成一条私有草稿，先给我看。」 | `turing_knowledge_preview` | Keeper 的本机草稿，默认未验证。 |
| 「看看项目里哪些 Skill、Agent、Hook 有改动，哪些适合共用？」 | `turing_contribution_preview` | 需另授予提案权限。只列本机变动，选定候选后要重新预览。 |
| 「这个工具登记过吗？」 | `turing_asset_check` | 需另授予资产权限。默认只列本项目引用。带上完整候选资料才能检查编号、位置及同名同来源冲突。 |
| 「预览登记这个工具，再看看怎样让本项目引用它。」 | `turing_asset_preview` | 需资产权限。登记、添加引用、取消引用分开处理，均不安装软件。 |

每次工程请求都要提供 `projectId` 和一个已授权的绝对目录 `root`。共用一个目录的两个项目，编号仍然不同。搜索和知识草稿只用选定目录。变更提案和资产检查面向整个项目。项目有多个目录时，先核对所有目录的权限，并明确同意使用 `allRoots=true`。

查设计时，只有 `paths` 指定的证据文件会重新核对。未核对和已过期的记录不能直接当成当前规则。本机索引只显示目标目录内的部分定义，不会重新扫描。某项返回 `skipped` 说明这次没能查到这部分，`partial` 表示结果可能不全。

## 确认保存

Turing MCP 不提供写入、安装、上传或任意命令执行工具。拿到预览后，先核对目标项目、内容、影响范围和到期时间。没有明确同意就停在这一步。要保存时，重新检查权限，只在原插件中使用对应的 `keeper_knowledge_apply`、`sync_contribution_apply` 或 `sync_asset_apply`。按预览中的 `input` 传入原参数，附上 `previewId`、`expiresAt` 和 `confirm=true`。有变化或已过期时重新预览。

查重不会显示其他项目的登记详情。登记工具时，路径用 `${TOOLS_ROOT}/工具目录`，开发项目用 `${DEV_ROOT}/项目目录`。安装和验收说明只供人查看。要共享其他项目的资产，请在 Manager 中单独审核。

## 遇到问题

- `MISSING` 或 `UNVERIFIED` 时，在 Manager 中核对市场、版本和安装状态。
- `CODEX_CLI_REQUIRED` 或 `CODEX_STATE_UNKNOWN` 时，先核对 Codex 命令行能否在目标项目读取插件状态。
- `DISABLED`、`PACKAGE_NOT_ASSIGNED` 或 `GRANT_REQUIRED` 时，先确认选对工程，再检查原生开关和项目授权。
- `PAUSED`、`BIND_REQUIRED` 时，核对 Keeper 的暂停状态和绑定目录。
- `TIMEOUT` 或 `STALE_AUTHORIZATION` 时，重新核对环境和范围。之前的结果无法证明现在仍有权限。

本插件通过选定的工程编号和目录检查授权，无法识别用户在桌面上正看着哪个侧边栏项目。它也不能限制其他插件或用户自行执行的操作。
