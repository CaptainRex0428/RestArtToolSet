# Turing Catalog 0.3.12

搜索 `blender-skills`、三维建模或 [arjun988 的原仓库](https://github.com/arjun988/blender-skills)可查看 Blender Skills 1.3.0。它是 MIT 许可的技能资料。项目已收藏同一仓库时，优先显示原记录。仓库地址大小写不同、带 `.git` 或末尾斜线都能匹配。3D 0.5.0 随包提供这套资料，获准使用三维建模后无需另装技能。此处只列来源，Blender 软件需单独准备。

下次装 3D 包时，想一起装上常用的模型预览工具？用 Catalog 收录工具，核对原作者、许可和版本，再把它关联到 3D 包。如果包里已经有你要的工具，直接在 Manager 预览安装就行，无需先装 Catalog。

## 从一个链接开始

在 Manager 绑定当前项目，分配 Catalog 并授予相应权限。下面三句话分别对应查询、收录和关联。只提出查询时不会修改记录。

- “查一下这个项目里有没有模型预览工具。”
- “把这个链接收为待审核工具，保留原作者和许可证。”
- “我核对过发行文件了。预览把它作为可选工具关联到 3D 包的变化。”

记录保存在本机，按项目 ID 和实际根目录隔离。只有你明确要求时才考虑提交知识库。收录、审核和关联都不会下载软件，目录里的文字和链接只作资料使用。

## 同一个案例可以留下两种成果

下个项目还要检查插件图标时，Distill 让它直接沿用已经跑过的检查代码、样本和排错步骤。Catalog 帮你查清这套做法出自哪里、当初为什么选它、换个环境还能不能用。

先[查项目目录与已授权的知识库](skills/tool-discovery/references/lookup.md)，读到已有案例就对照实际版本和使用条件。只有你指定某条入库，才用 `catalog_status` 的 `handoff` 整理[选型、操作和验证细节](skills/tool-review/references/knowledge.md)。这一步只准备私有预览参数，不会保存或推送。

## 从现有项目提取工具

例如「看看这个项目的模型预览脚本和工具说明，已经收录的直接复用」。先查 `catalog_status`。需要提取时，项目还要安装并授权 Distill。用 `catalog_preview` 传入 `action=extract`、`id`、`projectId`、`root` 和 `paths`。在 `paths` 里选中工具说明和引用它的实际文件。

已有工具按来源核对。新工具的 JSON 说明可以直接使用[收录示例](skills/tool-discovery/references/collect.md)的 `record` 结构，需补齐作者、许可、版本、公开来源、用途和功能。另需已授权的资产登记或单独的引用文件印证来源。仅有名字、证据不全或来源冲突时先保留线索。

默认只提取。项目在 Manager 允许整理后，预览会一起列出待审工具和新增的分类入口。确认一次即可保存，原脚本、证据和调用方式不变。要撤回整次提取，请用 `distill_preview` 传 `action=rollback` 和原编号。若目录已有后续变更，请先核对差异。

`directions` 显示工具可能适用的方向。已有授权时还会查本机项目方向。需要独立增加方向，先由 Distill 核对相近方向、证据与验收办法。方向匹配不会自动安装或启用工具。

## 核对与维护

| 想做什么 | 按需阅读 |
|---|---|
| 发现同名工具，或只有一条链接 | [查重](skills/tool-discovery/references/lookup.md) · [收录示例](skills/tool-discovery/references/collect.md) |
| 决定是否值得引入 | [评估表](skills/tool-review/references/compare.md) · [审核条件](skills/tool-review/references/approval.md) |
| 检查原作者、许可和版本 | [上游来源](skills/source-verification/references/upstream.md) · [发行文件](skills/source-verification/references/release.md) |
| 选业务包和必需程度 | [八个包与方向](skills/tool-categorization/references/packages.md) · [关联或取消](skills/tool-categorization/references/binding.md) |
| 查看依赖是否已经满足 | [依赖图](skills/dependency-resolution/references/graph.md) · [复用判断](skills/dependency-resolution/references/reuse.md) |
| 选安装范围并核对结果 | [安装模式](skills/installation-planning/references/modes.md) · [确认与验证](skills/installation-planning/references/confirm.md) |
| 判断能否在另一台机器上使用 | [兼容矩阵](skills/compatibility-review/references/platform.md) · [故障排查](skills/compatibility-review/references/triage.md) |
| 更换版本、迁移或回退 | [维护步骤](skills/tool-maintenance/references/lifecycle.md) · [迁移清单](skills/tool-maintenance/references/transfer.md) |

## 业务包怎样带上工具

原生市场的“＋”负责安装插件。在 Manager 选择业务包，或让 Turing MCP 调用 `turing_install_preview`，可以一起预览工具。项目需有独立的 `install` 权限。新增自选工具还需保留 Catalog 查询权限。

- **轻量**只处理插件。**标准**加上必需工具。**完整**还列出可选工具和需手动配置的软件。
- 只有已核对的 GitHub Release 单文件和普通 ZIP 可参与自动安装，需锁定标签、平台、入口和 SHA-256。下载上限为 160 MB。确认后由 Manager 下载并校验。这个过程不会执行第三方安装脚本，也不会启动工具。
- 内置便携来源包括 [F3D 4.0.1](https://github.com/f3d-app/f3d/releases/tag/v4.0.1) 的 Windows x64 压缩包和 [jq 1.8.1](https://github.com/jqlang/jq/releases/tag/jq-1.8.1) 的部分平台文件。Blender、社区 MCP for Blender、GIMP 和 FFmpeg 提供上游说明，需用户自行核对和配置。认可某个工具不代表认可任意构建版本。
- Manager 将版本分别保存在 `TOOLS_ROOT` 下。自收录工具位于 `restart-tools/<id>/<version>`。回退只撤销当前项目对这个包的最近一次引用变更。若工具是上次新增的，且没有其他项目或包使用或保留它，Manager 可以将它移入同一根目录下的隔离文件夹。旧版和用户自有文件都会保留。
- 安装与项目分配分开。安装不会新增项目授权，撤销目录关联也不会卸载已安装的原生插件。

## 给集成开发者

需要 Node.js 22.13 或更新版本。所有请求都要传 `projectId` 和真实的绝对路径 `root`。下面展示查询参数和一次关联预览。用当前项目的值替换示例字段。

```json
{"projectId":"demo","root":"/projects/demo","query":"jq","limit":10}
```

```json
{"projectId":"demo","root":"/projects/demo","action":"attach","id":"jq","pluginId":"turing-sales","required":false}
```

1. `catalog_status` 查询当前项目。先区分 `builtins` 与 `items`，示例要求 jq 已在当前项目收录并完成审核。
2. `catalog_preview` 接受 `collect`、`collect_many`、`extract`、`review`、`attach`、`detach`、`replace`、`retire`、`rollback`、`adopt`。Turing MCP 也可通过 `turing_catalog_preview` 提交预览。
3. 批量收录用 `collect_many`，带上查询结果的 `expectedRevision`（即 `revision` 的值）和 1 至 32 项 `records`。整批只写待审核目录。逐项展示差异。用户确认且预览有效时，向 `catalog_apply` 提交原请求并增加 `previewId`、`expiresAt` 和 `confirm: true`。预览有效期为 15 分钟。若返回 `unchanged`，无需写入。
4. 安装由 Manager 的 `manager_install_preview` 和 `manager_install_apply` 单独处理。不会把目录变更的确认用于安装。

在插件目录内运行 `node catalog.mjs mcp` 启动 stdio 服务。命令行也可用 `node catalog.mjs status`、`preview` 或 `apply`，从标准输入接收对应的 JSON 请求。
