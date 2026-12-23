# Turing Keeper 0.1.0

Keeper 按项目的真实目录保存简短记录，每条记录都附有文件依据。两份同名工程各有自己的记录，移动目录后也需要重新绑定，历史不会自动迁移。

## 在 Codex 里使用

安装后打开新任务，明确提出「把当前项目绑定到 Turing Keeper，项目编号为 demo」。需要回顾时，可以问「用 Turing Keeper 找出提到 README.md 的测试记录」。保存时，请先检查预览中的项目、摘要和文件，再确认这一次写入。

只读 Hook 需要你在 Codex 中单独审阅和信任。它在提交提示时只检查事件名和当前目录。已绑定且没有暂停时，它会提醒助手按需查询。未绑定、进入其他目录或暂停时保持静默。不开启 Hook 也可以直接用 MCP 或命令行。

## 命令行试用

在本插件目录运行以下 PowerShell 7 示例，需要 Node.js 22 或更新版本。请把 `$project` 和 `demo` 改成目标目录和项目编号，并准备好该目录下的 `README.md`。绑定会在本机创建记录文件。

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

用 `Invoke-TuringKeeperLocal pause $base` 暂停，用 `Invoke-TuringKeeperLocal resume $base` 恢复。暂停期间可查状态，不能查记录或新增内容。MCP 的七个工具分别在命令名前加 `keeper_`，参数与命令行 JSON 一致。

## 写入边界

- 记录类型可选 `progress`、`decision`、`test`、`fix` 和 `blocker`。重复提交同一个事件时沿用 `eventId`。内容相同会返回 `unchanged`，同号不同内容会报错。
- 每次预览有效期 15 分钟。证据限项目内 1 至 8 个现有文件，使用正斜杠相对路径。Keeper 只核对文件大小和修改时间，不读取正文或计算内容哈希。大小和修改时间都相同的改动无法识别。项目修订或证据信息变化后需重新预览。
- 命令行允许使用者自行传入确认参数，无法独立验证是谁批准了预览。请只在可信的本机环境中使用。
- 记录以明文 JSON 保存在 `~/.turing/toolset/keeper/`，可通过 `TURING_KEEPER_HOME` 指定本机绝对目录。不要选择仓库或同步目录。程序不保存对话，不访问网络，不修改项目文件。摘要限制为 500 个字符，内置筛查只覆盖部分常见敏感格式。提交前请自行去除身份信息、机密和凭据，包括文件名中的敏感内容。
- 查询返回最近 20 条匹配结果。若写入中断，先检查 `status` 和事件编号。出现锁提示时先核实有无进程正在写入，避免重复操作。

在市场源码根目录可运行 `node --test tests/keeper.test.mjs`。测试仅使用系统临时目录。
