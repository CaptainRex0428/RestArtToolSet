# Turing MCP 0.11.2

在项目中启用 Distill 和 MCP 的检索权限后，直接问「这个项目有哪些工作流」。可以查看文章或技能里整理出的步骤与连线，也可以从 Manager 的工作流工作室打开「项目流程」。这些记录与随包模板分开，查看和编辑副本都不会授予执行权限。详见[项目流程检索](skills/turing-mcp/references/workflows.md)。

在 RestArtToolSet 里找到 Turing MCP，点击「＋」。安装后新开一个 Codex 任务，试着问「用 Turing MCP 看看本机装了哪些插件」。单独安装时可以检查本机安装状态。要查设计和笔记，请再安装 Keeper。要查询本机资源索引、检查资产或提议修改通用技能，请再安装 Sync。

只想用已发布的功能包时，无需安装用于编制内容的 Distill 和 Catalog。安装、项目分配、授权和原生开关分别管理。

首次给角色配动作，请先在 Codex 安装并启用 3D、MCP、Sync 和 Manager，再新开任务。在 Manager 的「工程配置」为项目分配 3D 的「动画与绑定」、MCP 和 Sync，保存后授权使用功能包、MCP、Sync。按单项分配时，MCP 需要 `search` 和 `skill_find`，Sync 需要 `skill_find` 和 `pack_resolve`。获得项目安装权限后，到「功能包与配套工具」选择完整模式，核对计划并安装 Crayon Humans。先前只预选过技能的项目需要在装好 3D 后重新授权。

试着说「帮角色搜一下挥手动作」。检索只返回可用性和下一步，不下载工具或生成文件。操作示例见已安装的 3D 插件内 `skills/turing-animation-rigging/references/crayon.md`。宿主核对任务、项目和本地文件后，调用 MCP 插件内的 `crayon-run.mjs`。工具未安装、项目规则冲突、版本不符或授权撤销时停止。预览和导出未指定目标时，会在项目中新建以 `crayon-` 开头的目录。

如果看到「待蒸馏」，可以先安装这个包，给项目选好方向。技能发布后，更新插件并在当前项目重新授权。查询时以 `turing_pack_resolve` 返回的 `items` 为准。

## 查找建模方法

为项目分配并授权三维建模后，可以用「建个低模茶壶」查询。若 `routing.status` 为 `ready` 且该项返回 `hostLoad`，按 3D 包内索引自动选读 Blender Skills 1.3.0。新机器无需另装技能，已有可信且启用的同版入口时可复用。禁用、冲突或授权失效时停止。实际制作前另行核对 Blender 环境。

用户拒用、项目缺少该项权限或只想检查现有文件时，跳过这项加载。检索结果不会自动安装软件或执行脚本。

## 预览时自动查重

通过 Turing MCP 预览蒸馏、收录工具或准备知识条目时，插件会先查这个项目的知识库本机镜像。比如预览一套图标校验方法，可以在最外层传 `topic` 为「双尺寸图标」。省略时按任务读取候选说明、方法标题、工具名称或知识标题，蒸馏和收录也可用条目编号。主题最多 80 个字符，请勿填入凭据、路径、代码或正文。

查看返回结果最外层的 `hubLookup`。查询独立检查项目检索权限和知识库授权，不会扩大原有范围，也不会把主题或命中内容写进审批参数。

- `snapshot` 表示本机有快照。命中时最多返回两条记录的编号、引用和版本。用 `turing_search` 传同一项目、短主题、`sources=["hub"]` 和命中的 `entryId` 核对正文，确认适用条件后再决定复用、补充或新建。
- `empty`、`stale` 或 `partial=true` 表示查询不完整。镜像为空或过期时，只有获得本次联网许可，才用 `sync_git_profile` 核对目标、`sync_git_refresh` 刷新，再重新检索。不要为刷新调用 `sync_git_run`。
- `skipped` 表示跳过。根据 `reason` 判断是否缺少授权、目标或安全的查询主题。不能据此认定知识库没有相关资料。

这一步不联网，不会自动保存或发布。直接调用原插件时仍按相应技能说明先查资料。知识预览仍需用户明确指定该条入库。

## 查看项目用过哪些技能

本机观察默认关闭。先给项目分配 Turing MCP 并在本机授权，再到 Manager 的项目星图选中项目，点「开启本机观察」，核对目录后确认。在 [Codex 的 `/hooks`](https://developers.openai.com/codex/hooks/#posttooluse) 里单独核对并信任 `turing-mcp@restart-toolset` 的 `PostToolUse`。从此时起，只有宿主发来的事件能被记录，之前的对话不会补录。

| 星图标记 | 能确认什么 |
| --- | --- |
| 读取入口 | 工具尝试读取某个技能的 `SKILL.md`。读过入口也不能证明采纳了方法。 |
| 执行脚本 | 命令直接指向技能目录下的专属脚本，例如用 Node 运行已核对的 GLB 检查脚本。 |
| MCP 调用 | 工具名、项目编号和目录都能核实。记录归到对应的 MCP 工具，不推断由哪个技能调用。 |

每项分开统计成功、失败和结果未知。仅有普通文本输出时，结果记为未知。项目分配、规则引用、自动检索和技能查找都不会计入使用次数。复杂命令、嵌套或共用目录、宿主没有上报的操作都可能漏记。星图没有记录时，仍有可能用过这个技能。

项目自己的技能还要授权 Sync 的 `sync_preview`。可识别的位置包括 `.agents/skills`、`.codex/skills` 和项目内插件的 `plugins/<名称>/skills`。市场技能只识别经过核验的 RestArtToolSet 安装副本。业务包另需有效的技能分配和本机授权。当前来源、版本或权限无法核实时，星图会隐藏相关记录。

观察数据只保存在本机，默认位置是 `~/.turing/toolset/sync/private/usage.sqlite`。库中保留项目与目录的组合摘要、事件去重摘要、资源标识、相对位置、版本或指纹、时间和结果。不会保存提示词、对话、命令原文、工具输出、文件内容或绝对路径，也不会写入项目、私有同步清单或知识库。点「关闭本机观察」会停止记录并隐藏历史，已有数据仍留在本机。重新关联或重新授权后，需要再次开启。

## 任务检索

在 [Codex CLI 的 `/hooks`](https://learn.chatgpt.com/docs/hooks#review-and-trust-hooks) 中检查 `turing-mcp@restart-toolset` 的 `UserPromptSubmit`，核对命令后再信任。请在项目里新开任务。在符合授权条件的项目里，提交带主题的任务会先核对本机权限。提示只含固定的检索和分工规则，不附任务原文、记录内容或命中数。模型需要用 `turing_search` 读取条目，引用编号。模型能否继续调用取决于宿主和当前任务权限。

手动检查时，让 Turing MCP 调用 `turing_search`，传入 `root` 和简短主题 `query`，先省略 `sources`。项目根或普通子目录只对应一个已关联且已授权的项目时，可以省略 `projectId`。路径重叠、链接目录和嵌套工程不会自动识别。需要人工选定范围时，提供稳定编号和准确根目录。

| 来源 | 还要满足的条件 |
| --- | --- |
| `workflows` | 已启用并授权对应技能，允许 MCP 的 `search`、`skill_find` 和 Sync 的 `skill_find`、`pack_resolve`。工作流随业务包安装 |
| `solutions` | 已授权功能包、所属方向和技能检索。查同一对象的多套内置实现，无需安装 Distill |
| `skills` | 允许 `turing_skill_find` 和 `sync_skill_find`，技能所属包已启用且本项目可用 |
| `index` | 允许 `sync_status`，已为项目建立索引。智能体、工具和项目技能仅返回当前根目录的索引信息 |
| `assets` | 已授权资产，允许 `turing_asset_check` 和 `sync_asset_status`。多目录项目不会自动扩大查询范围 |
| `tools` | 已授权 Catalog 的 `catalog_status`。命中目录不代表软件已经安装 |
| `experience` | 已授权 `distill_search`。项目方向只用于分类，不能当作已发布技能调用 |
| `notes`、`knowledge`、`design` | 项目已关联，Keeper 已获相应查询授权。设计依据还需 `keeper_knowledge_query` |
| `hub`、`exchange` | 本机已开启知识同步，已授权本项目的知识、Keeper 和 Sync，允许 `keeper_query`、`keeper_knowledge_query` 及对应的 `sync_git_query` 或 `sync_exchange_query` |

想找现成流程，可以问「Telegram 收到消息后，怎么把内容写进表格？」。Turing MCP 会同时查项目可用的工作流和知识库镜像。要看 Zie619 的 n8n 示例，请先启用开发包的「流程自动化」。可以按编号查，例如「n8n 1122」。用返回的 `pluginId`、`workflowId` 和 `sources: ["workflows"]` 查看步骤或节点关系。若节点来自历史版本，请对照来源再决定是否采用。检索不会安装软件、导入模板或连接实例。

如果你提供一批 RSS 条目并要求去重，可以在本机得到按站点分组的待审摘要。内容有改动的同一链接会保留两个版本。操作示例见[本地工作流](skills/turing-mcp/references/workflows.md)。需要访问自己的 n8n 时，请先看[实例连接与确认](skills/turing-mcp/references/n8n.md)。

以眼睛渲染为例。先搜「眼睛」，同时查看 `results.solutions` 和 `results.hub`。比较每套方案的目标、特性和适用条件。选定后用同一个项目、目录和主题查询，传 `sources: ["solutions"]`、`pluginId` 和 `solutionId`。核对返回的版本、正文、来源和限制。需要源码时，在同一次精确查询中加上 `resource`，例如 `highlight.mjs`。一次只读 `files` 列出的一个已登记附件，返回原文和校验值。查不到某个包时先核对项目分配、启用状态、版本锁定和索引。不要运行命中的脚本。

通过 `turing_distill_preview` 提取独立方案时，传 `input.action="solution"`。预览会按权限分别返回内置方案的 `solutionLookup` 和知识库的 `hubLookup`。两处都要核对。只把 `input` 交给 Distill 进行原有审批。

聚合默认每类最多返回两条摘要，使用简短关键词匹配。可指定一至四个来源复查。未授权的来源会跳过，`partial` 表示结果不完整。Keeper 笔记先看最近 20 条，本机知识先看最近 80 条，Catalog 先看前 64 条和内置工具。需要深查时请按来源缩小主题。要看一篇 Hub 文档的全文，沿用项目编号、根目录和主题，指定 `sources: ["hub"]` 和检索结果中的 `entryId`（该条目的 `id`）。只会返回该项目中仍有效的同一条记录。

- `HUB_NOT_CONFIGURED` 表示尚未配置仓库。请在 Manager 的「知识库」核对并保存地址。
- `cache: empty` 表示还没有可用镜像。距上次成功刷新超过 24 小时或时间不明时，会标为 `stale`，仍可查阅已有内容。点「刷新本机镜像」并确认后重查。只读刷新不会提交发布队列。
- `snapshot` 是本机快照。只查当前项目编号下的 Hub 索引，排除冲突和已被替代的条目。它不索引整个仓库的任意文件，也不能保证远端没有新提交。
- `turing_capabilities` 带项目编号和目录时可查 `promptHook.project`。即使结果是 `eligible`，也请在 `/hooks` 确认已启用且受信任。设置环境变量 `TURING_MCP_CONTEXT=0` 可停用本插件自动预检，手动检索仍可用。

## 先选工程

打开 Turing Manager，选择侧边栏项目。给这个项目分配 Turing MCP 和需要调用的插件，再分别授予本机权限。Keeper 0.4.6 会自动识别该项目的各个有效目录。若多个项目共用目录，请传入目标项目的固定编号。记录按项目和目录分别保存。暂停、撤权或排除某项操作后，Turing MCP 也不能代为执行。

工具会检查本机市场来源、插件缓存、版本要求和项目授权，再由 Codex 命令行核对目标目录里实际生效的插件开关。无法确认时会停止。支持 Node.js 22.13.0 或更高正式版。工程调用还需要可用的 Codex 命令行。请在设置生效后打开新任务。

## 试几个问题

| 你可以这样问 | 调用的工具 | 范围 |
| --- | --- | --- |
| 「这个项目能用哪些图灵工具？」 | `turing_capabilities` | 不带参数只看本机安装状态。指定项目和目录后才检查权限。 |
| 「查一下项目记忆和设计决策。」 | `turing_search` | 默认检索已授权来源。指定本机笔记、知识、设计或索引时，每类默认最多 4 条。 |
| 「把这个导览思路放进我的知识库，先给我看草稿。」 | `turing_knowledge_preview` | 明确选择知识库后，传入 `knowledgeRequested=true`，预览一条未核实的本机私有草稿。 |
| 「预览技能、智能体和钩子的改动。」 | `turing_contribution_preview` | 需另授予提案权限。只列本机变动，选定候选后要重新预览。 |
| 「为这个项目安装 3D 和配套工具，先看计划。」 | `turing_install_preview` | 用 Manager 预览安装、解除引用或回退。安装时可选轻量、标准或完整模式。 |
| 「只找三维材质复核的参考页。」 | `turing_skill_find` | 只返回获准范围内匹配的技能和资料路径。需要时再读相关文件。 |
| 「这个项目可以用哪些建模技能？」 | `turing_pack_resolve` | 查分配、排除项和本项目覆盖规则。出现冲突先处理，不覆盖文件。 |
| 「把这次改进提炼成可复用方法。」 | `turing_distill_preview` | 交给 Distill 预览。项目里的设计依据只按编号、版本和内容标识关联。 |
| 「把这个工具收到我们的工具目录。」 | `turing_catalog_preview` | 交给 Catalog 预览来源、适配与归类，单独决定是否安装。 |
| 「这个工具登记过吗？」 | `turing_asset_check` | 需另授予资产权限。默认只列本项目引用。带上完整候选资料才能检查编号、位置及同名同来源冲突。 |
| 「预览登记这个工具，再看看怎样让本项目引用它。」 | `turing_asset_preview` | 需资产权限。登记、添加引用、取消引用分开处理，均不安装软件。 |

Keeper 帮你比较方案、核对依据和整理定稿。默认不收录聊天、原始素材或操作流水。只说「记一下」时，按需留在当前项目。Distill 负责提炼可复用的方法。只有你点明哪一条要存到自己的知识库，Turing MCP 才协调入库预览。预览和本机保存都不会自动发布或访问远端。

只有默认聚合检索能从唯一授权的目录识别项目。指定来源或调用其他工程操作时，请提供 `projectId` 和已授权的根目录 `root`。共用一个目录的两个项目，编号仍然不同。搜索和知识草稿只用选定目录。变更提案和资产检查面向整个项目。项目有多个目录时，先核对所有目录的权限，并明确同意使用 `allRoots=true`。

查设计时，只有 `paths` 指定的证据文件会重新核对。未核对和已过期的记录不能直接当成当前规则。本机索引只显示目标目录内的部分定义，不会重新扫描。某项返回 `skipped` 说明这次没能查到这部分，`partial` 表示结果可能不全。

## 确认保存

下列本机预览由原插件执行保存。要发布指定条目，请走文末的单条自动发布流程。拿到预览后，先核对目标项目、内容、影响范围和到期时间。没有明确同意就停在这一步。要保存时，重新检查权限，只在原插件中使用对应的 `keeper_knowledge_apply`、`sync_contribution_apply`、`sync_asset_apply`、`distill_apply`、`catalog_apply` 或 `manager_install_apply`。按预览中的 `input` 传入原参数，附上 `previewId`、`expiresAt` 和 `confirm=true`。有变化或已过期时重新预览。

查重不会显示其他项目的登记详情。登记工具时，路径用 `${TOOLS_ROOT}/工具目录`，开发项目用 `${DEV_ROOT}/项目目录`。安装和验收说明只供人查看。要共享其他项目的资产，请在 Manager 中单独审核。

## 核对入库进度

`turing_knowledge_preview` 默认预览一条私有草稿。若你已审定正文和可见范围，且有验证或采用依据，可传 `finalized`，写明 `visibility`、`level`、`validation`。已有草稿时请另审新版本，用原版内容标识填写 `supersedes`。用户核准后由 Keeper 保存到本机。私有内容不外传，共享版仅限私有目录交换，公开候选还需在 Sync 单独核对目标、内容和版本，批准后才能排队并按授权推送。

只查结果时，用 `turing_search` 传 `root`、`projectId`、简短 `query`、`sources=["hub"]` 和 `delivery={profile,knowledgeId,version,contentId}`。不带其他筛选条件。需要项目的知识同步权限，以及 `turing_search`、`keeper_query`、`keeper_knowledge_query`、`sync_git_status` 的授权。工具只读取本机回执，不联网。请用 Sync 0.12.0 或更高版本核对线上结果。

只有目标、项目、编号、版本和内容标识都匹配，且有效回执显示 `delivery.onlineSynced=true`，才算已入库。`verified` 只核对一次传输。`pushed` 表示当次推送，`already_present` 表示目标已有同一版。Git 以推送成功为准，覆盖 GitHub Pages。旧回执没有线上证据时，报告尚未确认，勿重发。详见[交接与回执核对](skills/turing-mcp/references/knowledge.md)。

## 选一条经验或候选

只有你明确说「把这条经验放到我的知识库」时，才用 `distill_search` 核对所选记录的编号、版本和指纹。把这三个值作为 `recordRef` 交给 `turing_knowledge_preview`，同时填写 `knowledgeRequested=true`、项目、目录和知识条目的分类与版本。不再另传正文或来源。检查 Keeper 返回的私有草稿，确认后交给 Keeper 保存。写进个人知识库、跨设备传输和公开发布各自需要授权。

想查看改动时，先用 `turing_contribution_preview` 获取摘要。明确选择变更编号后，用 `review` 填写适用范围和测试说明。也可以通过 `review.candidate` 指定一个本机 Skill 或 Agent 候选。核对来源与差异后，交给 Sync 保存本机明文提案。测试说明来自提交者。详见[参数和保存范围](https://github.com/CaptainRex0428/RestArtToolSet/blob/main/docs/PRIVATE-ADAPTERS.md#local-content-review)。

## 遇到问题

- `MISSING` 或 `UNVERIFIED` 时，在 Manager 中核对市场、版本和安装状态。
- `CODEX_CLI_REQUIRED` 或 `CODEX_STATE_UNKNOWN` 时，先核对 Codex 命令行能否在目标项目读取插件状态。
- `DISABLED`、`PACKAGE_NOT_ASSIGNED` 或 `GRANT_REQUIRED` 时，先确认选对工程，再检查原生开关和项目授权。
- `PAUSED`、`BIND_REQUIRED` 时，核对项目编号、目录、Keeper 版本和暂停状态。
- `TIMEOUT` 或 `STALE_AUTHORIZATION` 时，重新核对环境和范围。之前的结果无法证明现在仍有权限。

本插件通过选定的工程编号和目录检查授权，无法识别用户在桌面上正看着哪个侧边栏项目。它也不能限制其他插件或用户自行执行的操作。

## 查询插件索引

用 `turing_search` 传实际目录 `root`、`query="*"` 和 `registry={}`，可以逐页查看当前项目有权访问的登记项。按类型筛选时，在 `registry` 中填 `kind`，例如 `skill`、`agent`、`solution`、`tool` 或 `mcp`。按编号另填 `id`，翻页把 `next` 填入 `offset`。查询仅返回用途、版本、逻辑入口和指纹等元数据，不含角色正文、命令或凭据。

项目私有登记、蒸馏候选与已发布技能分别标明范围。多个根目录共用项目时，查看 `omissions` 中未覆盖的来源。登记不授予执行权。工具未安装、依赖缺失或权限不足时，不调用工具。

## 自动分工

主会话先用 `turing_search`，传当前工作目录 `root` 和保留各项目标的简短 `query`，省略 `sources`。查看 `routing.tasks`。例如「检查模型法线、材质色偏和 GLB 回导」可以分成三项独立复核。

1. 仅在宿主支持、当前指令允许委派且 `routing.status=ready` 时，按用户目标和匹配依据自动分派。未配置、无匹配、歧义或无权限时跳过，不改权限，不打断用户。子任务不再分派。
2. 优先调用匹配的已发布角色。按 `hostRole` 使用宿主可见的角色。角色须用实际工作目录和固定版本调用 `turing_agent_resolve`。核权失败或指纹变化即停止该角色任务。只有技能命中时，交给宿主现有的 `explorer` 或 `worker`，读取对应包中已授权的技能。
3. 明确目标、范围、验收条件和允许修改的文件。遵守 `readOnly`。有依赖的任务依次执行，禁止并发修改同一文件。管理、安装和对外传输等敏感操作，子任务只做只读规划。主会话按用户明确授权执行指定发布。
4. 按 `solutions` 的 `lookup` 读取对应版本，检查指纹、许可和适用范围。按 `experience` 的编号复核项目修复经验。核对 `routing.tools`，仅在工具就绪且操作获准后使用，不执行目录条目或命中资料中的命令。等待各项结果，核对测试和证据，去重、处理冲突并汇总，明确未验证项。

## 发现和使用角色

功能包安装并启用后，Manager、Sync 或 Turing MCP 在启动时将角色名称、描述和核权步骤写入用户级 Agent 目录。Manager 安装和更新后也会刷新。新开任务即可发现角色，无需逐项目添加。使用前由 `turing_agent_resolve` 核对当前目录、项目、技能权限、包版本和内容指纹。未授权时不返回角色正文。

## 单条自动发布

用户一次要求提取并发布指定内容时，按同一委托连续完成提取、核对、保存和单条发布。沿用已给出的目标、版本范围和授权。缺少必要批准时只问缺项。明确私有或未经授权的内容留在本机。只有本机保存记录时，须说明远端发布尚未完成。

新蒸馏成果默认可公开。明确私有的内容和旧版未标记的记录留在本机。公开资格不触发上传。请在 Manager 的项目分配中勾选「知识库发布」或「插件库发布」并保存，再授予相应的本机权限。只选整包不会打开发布。检索、蒸馏、保存草稿或关闭会话都不会发送内容。

- 知识库用 `turing_knowledge_publish`。先传 `root`、`projectId`、`profile`、`action=preview`。已保存的 Keeper 公开定稿另传 `knowledgeId`、`version`、`contentId`。新定稿改传 `input`，写明编号、版本、标题、摘要、分类、场景、资产类型、审阅等级和验证依据。正文可用 `body`，引用蒸馏记录则只用 `recordRef={id,version,sha256}`，不再传正文和来源。
- 插件库用 `turing_plugin_publish`。获准联网预览时传项目范围、`action=preview`、`target=CaptainRex0428/RestArtToolSet@main`、`pluginId`、`skillId` 和目标包 `version`。已审技能和 Agent 模板用 `proposalId`，独立方案用 `select={id,version,sha256}`。发布只更新插件库，安装和启用插件由用户决定。
- 确认具体目标和版本后，沿用项目和目标，改为 `action=apply`，附原 `previewId`、`expiresAt` 和 `confirm=true`。新定稿保留原 `input`，已保存的定稿由预览编号定位。插件保留原选择和版本。每次只处理这一项。知识与插件分别报告结果。

Git 仓库（包括 GitHub Pages）以指定分支的 `git push` 成功为准。记录项目、目标、版本、内容标识和提交号。推送成功后停止，不回查远端或等待网站部署。Git 回执没有 24 小时时限。目标已有同版时说明未重复推送。失败或结果不明时不要重发。

## Selecting complementary methods

Query the complete goal, including exclusions and any required order. Only the authorized inventory contributes candidates. For a new layout, hierarchy and spacing may be separate tasks. Reviewing an existing layout can require a critique method instead. A matching role can carry out the task under the current project and version.

For a ready plan, the host checks each task's inputs, authority, dependencies and expected output. The host follows the specified sequence and only parallelizes independent work. A close match or a choice between alternatives returns up to four review candidates without dispatch. The host can use their scope to refine the query. A single response carries at most six tasks. The built-in topic vocabulary covers selected design terms and does not constitute a general translation service.
