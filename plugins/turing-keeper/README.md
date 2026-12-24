# Turing Keeper 0.3.2

项目进度可以附上文件依据，灵感只需正文或出处。没有接入项目管理时，Keeper 仍按真实目录保存记录。接入后，项目编号和证据所在目录共同决定读取哪份记录。只有编号、目录都相同，才能沿用旧绑定。移动目录后请重新关联，历史不会自动迁移。

## 查询一个侧栏项目

调用 `keeper_query` 或 `keeper_knowledge_query` 时传入 `projectId` 和 `root`，默认只查选定目录。加上 `allRoots: true` 可以查这个项目的全部授权目录。结果按目录分组，同名条目分开显示。某个目录丢失、暂停或尚未绑定时，其他目录的记录仍可查看。写入时一次只选一个目录。

同一路径被多个项目使用过时，须指明项目编号。只读 Hook 无法判断你选的是哪一个项目时，会保持静默。项目暂停管理、取消授权或被移除后，旧目录不能绕过项目授权。请先升级两款插件，并让它们读取同一份本机 Sync 设置。

## 工具检查

运行 `node --version` 确认 Node.js 为 22.13.0 或更高正式版。在本插件目录运行 `node keeper.mjs requirements_status`，或在 Codex 中调用 `keeper_requirements_status`。Keeper 不依赖 Git 运行。两款插件可共用已有的 Node.js。

如果完全找不到 Node.js，MCP 和 Hook 无法启动。先核对安装位置和 PATH，再重启 Codex。Manager 能启动时，也可以在「工具检查」点「重新检测」。Hook 需要另行审阅和信任。

## 在 Codex 里使用

安装后打开新任务，明确提出「把当前项目绑定到 Turing Keeper，项目编号为 demo」。需要回顾时，可以问「用 Turing Keeper 找出提到 README.md 的测试记录」。保存时，请先检查预览中的项目、摘要和文件，再确认这一次写入。

## 保存没有附件的灵感

先绑定当前项目。你可以说「把这个展览导览的想法存进灵感库，只放本机」。助手会整理标题、摘要和正文，给你看预览。你也可以只填资料出处。已有文件的测试记录仍可用原来的 `preview` 和 `apply`。

在本插件目录里，先运行下方命令行示例中定义函数及绑定项目的部分，再试以下操作。PowerShell 需使用 UTF-8 标准输入。

```powershell
$OutputEncoding = [System.Text.UTF8Encoding]::new($false)
node ./keeper.mjs knowledge_catalog
$idea = @{
  root=$project; knowledgeId='map-idea'; version=1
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
Invoke-TuringKeeperLocal knowledge_query @{root=$project; section='灵感库'; query='路线'}
```

- `knowledge_catalog` 列出分类和状态。标题最多 120 字符，摘要 500，正文 6000，来源 1024。正文和来源至少填一项。需要链接时请在来源里填写不含登录信息、参数或锚点的 HTTPS 地址。引用不会触发下载。
- 稳定编号 `knowledgeId` 限 1–80 个英文字母、数字、点、下划线或连字符，以字母或数字开头。`related` 填同项目知识编号，`capabilities` 填能力编号，每组最多 16 项。
- `level` 可选草稿 `draft`、已审阅 `reviewed`、可复用 `reusable`。`visibility` 可选私有 `private`、共享 `shared`、公开候选 `public`。默认使用私有草稿。草稿仅限私有。
- `validation` 可选灵感 `inspiration`、待验证 `unverified`、已验证 `verified`、采用中 `adopted`、已过时 `obsolete` 或存在争议 `disputed`。默认待验证。可复用或公开候选条目须为已验证或采用中。
- 保存新版时递增 `version`，把上一版的 `contentId` 或查询结果的外层 `id` 填入 `supersedes`。在另一台电脑接续时，先核对 Sync 收到的项目、内容和版本。可把原条目的 `entry` 作为 `baseEntry`，用它的外层 `id` 和下一版号创建独立预览。接收的原文不会自动变成本机证据。
- `knowledge_query` 支持按内容、编号、三项分类和三个状态筛选。默认只查当前有效版。加 `history=true` 可查所有版本，包括已过时条目。每页默认 25 条，`limit` 取 1–100，按返回的 `next` 设置 `offset`。
- 私有内容也以明文保存在本机。预览 15 分钟后失效。检查正文、出处与相关编号，别把敏感信息写入记录。保存不授权分享。已发出的内容无法通过本机改版撤回。

## 自动提醒

先在 Codex 中审阅并信任 Hook。你随时可以绑定项目，未绑定、当前目录与绑定目录不符或暂停时，三个 Hook 都保持静默。不开启 Hook 也能用 MCP 或命令行。

| 触发时机 | Keeper 的操作 |
| --- | --- |
| `UserPromptSubmit` | 提醒助手按需查阅本项目的记录，不把历史内容直接插入对话。 |
| `PostToolUse` | 仅匹配本插件的 `keeper_bind`。绑定结果与本机项目、目录、修订号一致后，提醒助手可以查询。 |
| `Stop` | 临时检查最后一条助手回复中的完成信号。例如「已修复导出错误，测试通过」可能让 Codex 继续一轮，核对文件依据并准备预览。 |

收尾判断依赖中英文关键词，可能误判或漏判。已有预览或入库提示、缺少会话或轮次标识，以及 Hook 已触发续轮时都会跳过相应检查。建议的 `eventId` 来自会话和轮次标识的哈希，已按该编号保存的记录不会再次触发续轮。使用其他编号时请先查重。

Hook 不打开会话文件，不保存聊天，也不会执行 `keeper_apply`。你可以直接说「这次不要记录」。即使出现提醒，助手也应遵守你的选择。只有你确认具体预览后，助手才可保存记录。

## 命令行试用

在本插件目录运行以下 PowerShell 7 示例，需要 Node.js 22.13 或更新版本。请把 `$project` 和 `demo` 改成目标目录和项目编号，并准备好该目录下的 `README.md`。绑定会在本机创建记录文件。

```powershell
$project = $PWD.Path
$base = @{root=$project}
$entry = @{root=$project; eventId='demo-01'; kind='test'; summary='Reviewed the README'; evidence=@('README.md')}
function Invoke-TuringKeeperLocal([string]$Action, [hashtable]$Fields) {
    $Fields | ConvertTo-Json -Compress | node ./keeper.mjs $Action
    if ($LASTEXITCODE -ne 0) { throw 'Keeper failed' }
}
Invoke-TuringKeeperLocal bind @{root=$project; projectId='demo'}
$review = Invoke-TuringKeeperLocal preview $entry | ConvertFrom-Json
$review | ConvertTo-Json -Depth 5
```

检查预览，确认摘要属实且 `status` 为 `preview`。决定保存后，再在同一窗口运行下面两行写入和查询命令，最后核对状态。

```powershell
$approval = $entry + @{confirm=$true; expiresAt=$review.expiresAt; previewId=$review.previewId}
Invoke-TuringKeeperLocal apply $approval
Invoke-TuringKeeperLocal query @{root=$project; query='demo-01'}
Invoke-TuringKeeperLocal status $base
```

用 `Invoke-TuringKeeperLocal pause $base` 暂停，用 `Invoke-TuringKeeperLocal resume $base` 恢复。暂停期间可查状态，不能查记录或新增内容。MCP 的 12 个工具分别在命令名前加 `keeper_`，参数与命令行 JSON 一致。

## 写入边界

- 记录类型可选 `progress`、`decision`、`test`、`fix` 和 `blocker`。重复提交同一个事件时沿用 `eventId`。内容相同会返回 `unchanged`，同号不同内容会报错。
- 每次预览有效期 15 分钟。旧式项目记录的证据限项目内 1 至 8 个现有文件，使用正斜杠相对路径。Keeper 只核对文件大小和修改时间，不读取正文或计算内容哈希。大小和修改时间都相同的改动无法识别。项目修订或证据信息变化后需重新预览。
- 命令行允许使用者自行传入确认参数，无法独立验证是谁批准了预览。请只在可信的本机环境中使用。
- 记录以明文 JSON 保存在 `~/.turing/toolset/keeper/`，可通过 `TURING_KEEPER_HOME` 指定本机绝对目录。不要选择仓库或同步目录。程序不保存对话，不访问网络，不修改项目文件。摘要限制为 500 个字符，内置筛查只覆盖部分常见敏感格式。提交前请自行去除身份信息、机密和凭据，包括文件名中的敏感内容。
- 查询返回最近 20 条匹配结果。若写入中断，先检查 `status` 和事件编号。出现锁提示时先核实有无进程正在写入，避免重复操作。

在市场源码根目录可运行 `node --test tests/keeper.test.mjs`。测试仅使用系统临时目录。
