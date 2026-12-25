# Turing Distill 0.1.1

想从现有项目提炼可复用的方法，先在 Manager 的「工程配置」里选中 Codex 侧边栏项目，关联本机目录，分配 Distill 并授予本机权限。插件使用 Node.js 22.13.0 或更高版本。检查文件不会改动项目。

只想记下本项目为什么这样设计，用 Keeper 的 `keeper-design-distill`。下次修改前可用 `keeper-design-context` 查阅原决定。Distill 需要引用设计时，只保留 `designRef` 中的 `designId`、`version` 和 `contentId`。它通过已安装、已启用且获授权的 Keeper 复核当前版本和原证据。两边不会重复记一份正文。

## 从一件事开始

| 你可以这样说 | 入口 | 得到什么 |
| --- | --- | --- |
| 只看这两个技能，查清它们又引用了哪些文件 | `project-inspector`、`dependency-mapper` | 入口、触发名、文件指纹、引用方向和未解析项 |
| 这两份技能看上去一样，真的能合并吗 | `capability-dedup` | 正文、依赖、用途和项目边界对照 |
| 保留两种实现，列出测试条件和差异 | `method-distiller` | 步骤、实现或出处、实测结果和适用范围 |
| 把这个模块画成可编辑的流程图 | `architecture-distiller` | 带来源行号的 Mermaid 图 |
| 给这套流程补一条可核对的规则 | `standard-distiller` | 逐项清单，已有规则发生冲突时停止 |
| 用原始报错找上次怎么修的 | `experience-distiller` | 复现、根因、证据、思路、实现、验证与边界 |
| 生成一个可审阅的 Skill 或 Agent 草案 | `capability-builder` | 还未启用的候选文件 |
| 让两个入口共用一份方法，再验证是否还能调用 | `project-adapter`、`integrity-validator` | 适配预览、来源记录、完整性检查和单步回滚 |

每个技能用短入口指向方法文档。需要核对细节时，再沿文档里的链接读检查表。提炼结果默认只保存在这台电脑上，按项目和目录分别管理。只有你指明要把某条内容存入自己的知识库，才另走 Keeper 的预览和确认，远端交换与公开发布各自需要授权。

## 保存在哪里

| 用途 | 位置 | 保存的内容 |
| --- | --- | --- |
| 本机私有记录 | `~/.turing/toolset/distill/`，可用 `TURING_DISTILL_HOME` 指定 | 方法、架构、规范、经验、候选草稿、证据引用、版本历史和最后一次回退所需的原文 |
| 插件临时文件 | 默认 `~/.turing/toolset/temp/` | 确认写入时短暂使用的文件指纹清单，里面没有正文和路径，操作结束后清理 |
| 项目仓库 | 明确要求适配时，使用原入口和 `.restart/distill/` | 运行所需的母版、引用清单和已批准的覆盖规则 |

检查和预览不会写文件。确认保存一条经验或候选也不会改动项目、Git 配置或忽略规则。换一台电脑打开同一项目，可以沿用已提交的适配文件，原电脑的笔记和回退记录留在原处。遇到旧版混合索引或不认识的字段，先保留现场，核对后再处理。已有文件仍需你自行检查是否适合提交。

想换临时目录，可以在 Manager 里配置，也可以在本机 `~/.turing/bindings.json` 设置 `TURING_TEMP_ROOT`。同名环境变量优先。清空临时目录不会删掉正式记录和回退数据。私有目录和临时目录需要彼此分开，选在 Git 仓库、受管项目、开发根、工具根和同步盘以外。请妥善保管本机明文记录。改动私有目录配置不会自动迁移旧资料。

## 检查和检索

`distill_inspect` 要求 `projectId`、`root` 和 `paths`。前两项分别是受管项目编号和已授权的绝对目录。`paths` 使用正斜杠相对路径，选 1 至 32 个文件或目录。选文件时只跟随它的引用，不扫描它所在的整个文件夹。选目录时会递归检查支持的文本文件。

程序检查常见的 Markdown 链接、插件清单、Hook 和 MCP 入口、脚本导入、配置引用。它不执行被检查的命令，也不访问网络。单文件最多 1 MiB，合计最多 256 个文件、8 MiB、24 层、2048 次路径访问。最多列出 512 组对照。动态路径、外部资源、缺失文件或越界引用不能作为自动适配依据。静态检查无法证明两个程序运行结果相同，仍需对照真实任务和权限。

`distill_status` 返回当前目录的索引状态、失效项和关系图。`distill_search` 用 `query` 检索已保存的经验、方法、图、规范和候选。可以粘贴脱敏后的错误片段。`history=true` 包含旧版，`offset` 和 `limit` 控制分页。规则按增量保存，检索会保留以前加入的规则。

## 把选中的经验存进自己的知识库

可以先说「找一下上次地图筛选后丢失连线的报错」。看到结果后，再说「把 `edge-mismatch` 第 2 版存进我的知识库，先让我看预览」。只检索或保存经验不会触发入库。

助手从 `distill_search` 结果取出指定条目的 `id`、`version` 和 `sha256`。这三项组成 `recordRef`，可用 `distill:<编号>@<版本>#<指纹>` 追溯来源。收到明确请求后，在已获授权的项目里调用 `turing_knowledge_preview`，同时传入 `knowledgeRequested=true` 和 `recordRef`。若版本、证据或权限已变，先重新核对。

预览会去掉程序附加的证据清单，正文仍需你检查是否包含敏感信息。核对项目、来源和内容，明确同意后再用 `keeper_knowledge_apply` 保存到本机知识库。同步和公开发布另行决定。

如果选中的是 Skill 或 Agent 候选，可以说「把这个候选跟功能包做个对比，先看差异」。助手用 `sync_contribution_preview` 的 `review.candidate` 指明候选和目录编号。生成提案预览不会安装、推送或发布。

## 预览一个候选

在插件目录中运行以下 PowerShell 7 示例。先把 `$project` 设为已授权目录的绝对路径，再把项目编号、示例文件和候选内容换成自己的。示例文件必须存在，且有可引用的文本行。

```powershell
$OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$draft = @{
    root = $project
    projectId = 'gallery'
    action = 'candidate'
    id = 'map-check'
    paths = @('docs/notes.md')
    candidate = @{
        kind = 'skill'
        description = '检查地图筛选后是否丢失有向边'
        body = '对照筛选前后的节点清单，检查每条保留边的起点、终点和方向。列出缺失的边。'
    }
}
$plan = $draft | ConvertTo-Json -Depth 10 | node ./distill.mjs preview | ConvertFrom-Json
$plan | ConvertTo-Json -Depth 10
```

检查来源、变更路径和候选正文。只有你明确同意这个预览后，才执行下一段。批准有效期 15 分钟。项目授权、输入或文件变动后，需重新预览。

```powershell
$approved = $draft + @{previewId=$plan.previewId; expiresAt=$plan.expiresAt; confirm=$true}
$approved | ConvertTo-Json -Depth 10 | node ./distill.mjs apply
@{root=$project; projectId='gallery'} | ConvertTo-Json | node ./distill.mjs status
```

MCP 使用 `distill_preview` 和 `distill_apply`，参数相同。可选 `citations` 指定证据的 `path` 和从 1 开始的 `line`。未指定时使用所选文件的首个非空行。`action=record` 保存方法、架构、规则或排错经验，具体字段见对应技能的方法文档。预览中以 `private:` 开头的名称指向本机私有记录。单独生成候选不会启用它，也不会改动已有入口。

## 共用、覆盖与回滚

- 本项目共用方法时，`action=adapt` 的 `paths` 只填明确选定的重复入口，例如两个 `skills/<名称>/SKILL.md` 或两个 `agents/<名称>.toml`。适配保留原触发名、描述和入口，正文引用 `.restart/distill/masters/` 中的项目母版。请在每个原入口检查实际调用结果。脚本、Hook 和 MCP 仅参与检查，不自动改写。
- 跨项目复用已安装功能包时，每个项目独立授权。待蒸馏的方向无法改编，技能发布后需要重新授权。`action=adapt` 用 `pack` 里的 `pluginId` 和 `skillId` 指定获准的技能，省略 `paths`。可附上 `overlay`，分开保存组织规则和项目差异。项目更新不能删改已确认的组织规则。只有组织规则允许覆盖，且原文指纹一致，项目同名规则才能替换它。包内文件有变动时请重新核对。使用前通过 Sync 的 `sync_pack_resolve` 检查当前有效规则。
- 用 `action=update` 和原 `id` 预览新的项目母版 `body`、规则 `overlay` 或已更新的包。若来源已改变，先核对差异。分享改动必须另走贡献流程。索引位于 `.restart/distill/index.json`。清单只保留格式版本、项目编号和适配所需的能力信息。提交前请核对母版、入口、依赖路径与规则是否可以分享。
- `action=rollback` 配上最近一次变更的 `id`，单独预览和批准后还原文件。仅支持同一台机器、同一项目目录的最后一次变更。手工改过的目标文件不会被覆盖。异常中断后如提示 `RECOVERY_REQUIRED`，先保留现场并核对已写入文件和本地恢复记录。
