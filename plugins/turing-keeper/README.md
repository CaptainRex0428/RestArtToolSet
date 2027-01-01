# Turing Keeper 0.5.5

收到 `[hub:workflow]` 正文时，Keeper 会先检查步骤和前置关系，再从标题、触发条件和输出补齐条目信息，默认归入「工作流库」。这一步不执行工作流，也不改变公开范围。

Keeper 帮你比较方案，核对证据，把决定、理由和适用范围整理成一份定稿。只想讨论时直接提问即可，默认不保存聊天、原始素材或操作流水。要在项目里留一笔，先看预览再确认。要把定稿放进自己的知识库，请点明是哪一条。Turing MCP 可协调预览和查询，Sync 负责按授权推送。

在 Manager 里关联一次项目，分配 Keeper 并授予本机权限，项目下的有效目录就都能使用。查看状态、查询和预览不会创建记录。首次确认保存时，Keeper 才在本机写入这条记录。

## 查询一个侧栏项目

调用 `keeper_query` 或 `keeper_knowledge_query` 时传入 `projectId` 和 `root`，默认只查选定目录。加上 `allRoots: true` 可以查这个项目的全部授权目录。结果按目录分组，同名条目分开显示。新目录显示零条记录。某个目录丢失或暂停时，其他目录的记录仍可查看。写入时一次只选一个目录。

两个项目可以共用同一个文件夹。遇到这种情况，先选择项目，Keeper 会沿用该项目在这个目录里的记录和暂停状态。两边的授权与记录各自独立。只读 Hook 无法判断你选的是哪一个项目时，会保持静默。项目暂停管理、取消授权或被移除后，旧目录不能绕过项目授权。请先升级 Keeper 和 Sync，让它们读取同一份本机 Sync 设置。

用 `keeper_status` 查看当前项目编号、登记目录数 `rootCount`、本机可用目录数 `availableRoots` 和目录是否共用 `sharedRoot`。已授权目录即使没有记录，也会显示 `bound: true` 和 `initialized: false`。换机后请核对本机路径和授权。只有项目编号与目录都匹配才沿用旧库。两份库同时匹配时，先核对冲突，Keeper 不会自动迁移或合并。

旧版未纳管目录仍可按明确要求调用 `keeper_bind`。已纳管的项目无需这一步，也不必单独授予该操作。

## 工具检查

运行 `node --version` 确认 Node.js 为 22.13.0 或更高正式版。在本插件目录运行 `node keeper.mjs requirements_status`，或在 Codex 中调用 `keeper_requirements_status`。Keeper 不依赖 Git 运行。两款插件可共用已有的 Node.js。

如果完全找不到 Node.js，MCP 和 Hook 无法启动。先核对安装位置和 PATH，再重启 Codex。Manager 能启动时，也可以在「工具检查」点「重新检测」。Hook 需要另行审阅和信任。

## 在 Codex 里使用

安装后打开新任务，选中已授权的项目。需要回顾时，可以问「用 Turing Keeper 找出提到 README.md 的测试记录」。保存时，请先检查预览中的项目、摘要和文件，再确认这一次写入。

## 记录和查阅设计决定

在已授权的项目中选定本次使用的目录。设计记录只存在本机，无需开启知识同步。每次操作都要指定一个项目编号 `projectId` 和一个已授权目录 `root`，不支持跨目录查询。

| 想做什么 | 可以这样说 | 使用的技能 |
| --- | --- | --- |
| 留下设计依据 | 「提炼地图模块的标签设计，只看 src/map.js 和 docs/map.md，先给我看草稿。」 | Keeper Design Distill |
| 接着做上次的功能 | 「改地图前，查一下当时为什么保留文字标签，核对这两个文件有没有变化。」 | Keeper Design Context |

**提炼设计。** 用 `keeper_design_preview` 预览一条结论。指定文件 `files`、功能 `feature` 或项目 `project` 时，都只检查你选的样本。每次选 1 至 8 个 UTF-8 文本文件，每个最多 1 MiB。每个文件引用一个非空行，例如 `{"path":"src/map.js","line":12}`。Keeper 检查行号，并计算整个文件的指纹。记录保留相对路径、行号和指纹，不附上源文件正文。

代码能说明现在怎么做，不能证明你当初为什么这样选。现有行为记为 `observation`，证据有矛盾时记为 `conflict`。只有你明确作过决定，才能使用 `decision` 和 `decisionConfirmed=true`。核对预览里的新旧内容，再单独确认是否保存。助手须在 15 分钟内用原参数、`previewId`、`expiresAt` 和 `confirm=true` 调用 `keeper_design_apply`。审批后文件有变化时，需重新预览。

**查阅设计。** 用 `keeper_design_context` 按 `designId`、`module`、关键词 `query` 或文件列表 `paths` 筛选。默认返回 4 条，每页最多 8 条。只复查 `paths` 中命中的证据。未查全时标为 `unchecked`，文件已改或无法读取时标为 `stale`，没有匹配记录时返回 `gap`。只有当前版本为已确认的决定、且所有文件指纹都匹配时，才会返回 `usableDecision=true`。仍需结合任务核对原意。

**修订和停用。** 保留 `designId`，将版本号加一，在 `supersedes` 填上一版的 `contentId`。停用时选 `retired`，提交空的 `citations`。所有修订都要预览和确认。指定 `designId` 并加上 `history=true` 可回看旧版。普通知识查询、私有交换和公开发布不会带出这组设计记录。

只分配单项权限时，查询需同时允许 `keeper_design_context` 和 `keeper_knowledge_query`。预览还需两项 `preview` 权限，写入再加两项 `apply` 权限，分别对应 `keeper_design_` 和 `keeper_knowledge_`。排除任一必需操作都会阻止相应请求。

## 先分清保存位置

工作成果默认留在项目。你说「把这个想法记在项目里」，助手可用 `keeper_preview` 和 `keeper_apply` 保存本机笔记。此时选 `kind=note`，可以不附文件。笔记只出现在 `keeper_query`，知识查询、设计回顾和 Sync 的私有交换、公开队列都不会带出它。

「记下这次的设计决定」用 Keeper 的设计记录。「提炼成其他项目能用的方法」用另行授权的 Distill。两者各自处理，只保存你选的那份结果。

## 明确要求存入知识库时

只有你指明「把这条放进我的知识库」，助手才可在预览和确认保存时传 `knowledgeRequested=true`。`handoff` 告诉你这一步完成了什么、下一步由谁处理。`preview` 表示供你核对，`local_only` 只说明本机有这版。私有草稿不外传。如需交接，请先选好可见范围，审定适合传输的新版本。

只要求本机保存时，核对本机结果即可。要入库，请先明确条目和获准的线上目标。公开发布还需单独批准，私有内容不得擅自改为公开。用 `sync_git_status` 核对 `root`、`projectId`、`profile`、`knowledgeId`、`version` 和 `contentId`。只有 Sync 0.12.0 或更高版本的有效回执显示 `delivery.onlineSynced=true`，才算已入库。Git 仓库（包括 GitHub Pages）以指定分支的 `git push` 成功为准。记录项目、目标、版本、内容标识和提交号。推送成功后停止，不回查远端或等待网站部署。Git 回执没有 24 小时时限。目标已有同版时说明未重复推送。失败或结果不明时不要重发。详见[定稿交接与回执](skills/turing-keeper/references/handoff.md)。

先选好当前项目。你可以说「把这个展览导览的想法存进灵感库，只放本机」。助手会整理标题、摘要和正文，给你看预览。你也可以只填资料出处。已有文件的测试记录仍可用原来的 `preview` 和 `apply`。

在本插件目录里，先运行下方命令行示例中定义函数及选择项目的部分，再试以下操作。PowerShell 需使用 UTF-8 标准输入。

```powershell
$OutputEncoding = [System.Text.UTF8Encoding]::new($false)
node ./keeper.mjs knowledge_catalog
$idea = @{
  root=$project; projectId='demo'; knowledgeRequested=$true; knowledgeId='map-idea'; version=1
  title='手绘导览'; summary='用观众的路线讲故事'; body='先画一张草图，标出观众停留的位置。'
  section='灵感库'; scenario='设计与创作'; assetType='知识与规范'
  validation='inspiration'
}
$draft = Invoke-TuringKeeperLocal knowledge_preview $idea | ConvertFrom-Json
$draft | ConvertTo-Json -Depth 8
```

检查项目、内容和可见范围。仅在确认本次本机保存后执行以下命令。

```powershell
$save = $idea + @{previewId=$draft.previewId; expiresAt=$draft.expiresAt; confirm=$true}
Invoke-TuringKeeperLocal knowledge_apply $save
Invoke-TuringKeeperLocal knowledge_query @{root=$project; projectId='demo'; section='灵感库'; query='路线'}
```

- `knowledge_catalog` 列出分类和状态。标题最多 120 字符，摘要 500，正文 6000，来源 1024。正文和来源至少填一项。需要链接时请在来源里填写不含登录信息、参数或锚点的 HTTPS 地址。引用不会触发下载。
- 稳定编号 `knowledgeId` 限 1–80 个英文字母、数字、点、下划线或连字符，以字母或数字开头。`related` 填同项目知识编号，`capabilities` 填能力编号，每组最多 16 项。
- `level` 可选草稿 `draft`、已审阅 `reviewed`、可复用 `reusable`。`visibility` 可选私有 `private`、共享 `shared`、公开候选 `public`。默认使用私有草稿。草稿仅限私有。
- `validation` 可选灵感 `inspiration`、待验证 `unverified`、已验证 `verified`、采用中 `adopted`、已过时 `obsolete` 或存在争议 `disputed`。默认待验证。可复用或公开候选条目须为已验证或采用中。
- 保存新版时递增 `version`，把上一版的 `contentId` 或查询结果的外层 `id` 填入 `supersedes`。在另一台电脑接续时，先核对 Sync 收到的项目、内容和版本。可把原条目的 `entry` 作为 `baseEntry`，用它的外层 `id` 和下一版号创建独立预览。接收的原文不会自动变成本机证据。
- `knowledge_query` 支持按内容、编号、三项分类和三个状态筛选。默认只查当前有效版。加 `history=true` 可查所有版本，包括已过时条目。每页默认 25 条，`limit` 取 1–100，按返回的 `next` 设置 `offset`。
- 私有内容也以明文保存在本机。预览 15 分钟后失效。检查正文、出处与相关编号，别把敏感信息写入记录。保存不授权分享。已发出的内容无法通过本机改版撤回。

## 自动提醒

先在 Codex 中审阅并信任 Hook。无法确定项目、无权查看状态或当前目录已暂停时，两个 Hook 都保持静默。不开启 Hook 也能用 MCP 或命令行。

| 触发时机 | Keeper 的操作 |
| --- | --- |
| `UserPromptSubmit` | 提醒助手按需查阅本项目的记录，不把历史内容直接插入对话。 |
| `PostToolUse` | 仅匹配本插件的 `keeper_bind`。绑定结果与本机项目、目录、修订号一致后，提醒助手可以查询。 |

普通完成消息不会触发续轮。已授权的项目里，助手只在收尾发现原创、已验证、能用于其他项目的实质经验时调用 `keeper_finish`。它会核对证据文件、验证结果和另一处用途。符合条件的新经验合并成一次询问。你可以直接说「仅留项目」或「这次不建议」。设 `TURING_KEEPER_SUGGESTIONS=0` 可关闭这类建议。

去重只在本机保存轮次和摘要的指纹。同一个受管项目的不同目录共用一份，换个会话也不会重复询问相同摘要。改写摘要可能再次触发。助手负责判断经验是否原创、验证是否充分，程序检查字段和文件，无法代替实际测试。

Hook 不打开会话文件，不保存聊天，也不会执行 `keeper_apply`。你可以直接说「这次不要记录」。即使出现提醒，助手也应遵守你的选择。只有你确认具体预览后，助手才可保存记录。

## 命令行试用

在本插件目录运行以下 PowerShell 7 示例，需要 Node.js 22.13 或更新版本。请把 `$project` 和 `demo` 改成目标目录和项目编号，并准备好该目录下的 `README.md`。本例使用已在 Manager 中关联并授权的项目。

```powershell
$project = 'C:\Projects\demo'
$base = @{root=$project; projectId='demo'}
$entry = @{root=$project; projectId='demo'; eventId='demo-01'; kind='test'; summary='Reviewed the README'; evidence=@('README.md')}
function Invoke-TuringKeeperLocal([string]$Action, [hashtable]$Fields) {
    $Fields | ConvertTo-Json -Compress | node ./keeper.mjs $Action
    if ($LASTEXITCODE -ne 0) { throw 'Keeper failed' }
}
Invoke-TuringKeeperLocal status $base
$review = Invoke-TuringKeeperLocal preview $entry | ConvertFrom-Json
$review | ConvertTo-Json -Depth 5
```

检查预览，确认摘要属实且 `status` 为 `preview`。决定保存后，再在同一窗口运行下面两行写入和查询命令，最后核对状态。

```powershell
$approval = $entry + @{confirm=$true; expiresAt=$review.expiresAt; previewId=$review.previewId}
Invoke-TuringKeeperLocal apply $approval
Invoke-TuringKeeperLocal query @{root=$project; projectId='demo'; query='demo-01'}
Invoke-TuringKeeperLocal status $base
```

用 `Invoke-TuringKeeperLocal pause $base` 暂停，用 `Invoke-TuringKeeperLocal resume $base` 恢复。暂停期间可查状态，不能查记录或新增内容。MCP 的 16 个工具分别在命令名前加 `keeper_`，参数与命令行 JSON 一致。

## 写入边界

- 记录类型可选 `note`、`progress`、`decision`、`test`、`fix` 和 `blocker`。重复提交同一个事件时沿用 `eventId`。内容相同会返回 `unchanged`，同号不同内容会报错。
- 每次预览有效期 15 分钟。旧式项目记录的证据限项目内 1 至 8 个现有文件，使用正斜杠相对路径。Keeper 只核对文件大小和修改时间，不读取正文或计算内容哈希。大小和修改时间都相同的改动无法识别。项目修订或证据信息变化后需重新预览。
- 命令行允许使用者自行传入确认参数，无法独立验证是谁批准了预览。请只在可信的本机环境中使用。
- 记录以明文 JSON 保存在 `~/.turing/toolset/keeper/`，可通过 `TURING_KEEPER_HOME` 指定本机绝对目录。不要选择仓库或同步目录。程序不保存对话，不访问网络，不修改项目文件。摘要限制为 500 个字符，内置筛查只覆盖部分常见敏感格式。提交前请自行去除身份信息、机密和凭据，包括文件名中的敏感内容。
- 查询返回最近 20 条匹配结果。若写入中断，先检查 `status` 和事件编号。出现锁提示时先核实有无进程正在写入，避免重复操作。

在市场源码根目录可运行 `node --test tests/keeper.test.mjs tests/keeper-design.test.mjs`。测试仅使用系统临时目录。
