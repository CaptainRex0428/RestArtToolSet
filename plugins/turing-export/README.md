# Turing Export 0.1.3

选择已发布的技能和智能体，生成只含一个新插件的本地 Codex 市场 ZIP。只写入当前项目的 `turing-exports`。原始技能、角色和项目配置保持不变。接收方无需安装 Turing 系列插件。

## 发起一次分享

1. 在 RestArtToolSet 市场更新已安装的基础插件，单独安装 Turing Export。运行环境为 Node.js 22.13 或更高版本。管理项目请使用 Manager 0.16.1 和 Sync 0.13.1 或更新版本。若由 Turing MCP 协调，请更新至 0.7.1 或更高版本。
2. 在 Manager 的目标项目分配 Export 和要分享的业务技能。勾选本机授权「Export 将选定能力打包到本机」及「使用已分配的功能包与单项」。请确保 Export 和来源包在该项目已启用。分配、授权与安装是三个独立步骤。
3. 新开任务，说「把模型、材质、导出检查打包成学生用的三维质检助手，英文名 mesh-lab，版本 1.0.0」。如果只需要一个角色，可以直接点名。核对清单里的所有依赖、版本、外部工具与路径，确认可再分发后再生成。
4. 将 `turing-exports/mesh-lab-1.0.0/mesh-lab-1.0.0.zip` 解压到临时目录审阅。只分享 ZIP。旁边的 `recipe.json` 供本项目更新使用，请勿打包整个输出目录。导出不发布、不安装，也不执行包内脚本。

## 接收方

先检查文件和脚本，在解压后包含 INSTALL.md 的目录打开终端。以示例为例，使用支持本地市场的 Codex CLI 执行以下命令。

```sh
codex plugin marketplace add .
codex plugin add mesh-lab@mesh-lab-local
codex plugin list --marketplace mesh-lab-local --json
```

保留完整解压目录。新开任务调用已安装技能。若有智能体，审阅后把选中的 `plugins/mesh-lab/agents/*.toml` 复制到接收项目的 `.codex/agents/`，不要覆盖已有角色。重新打开项目会话。角色会先读取本包内对应的技能。详见 [Codex 插件包格式](https://developers.openai.com/plugins/build/plugins) 与 [项目角色配置](https://developers.openai.com/codex/subagents/)。

## 工具和更新方案

- `export_list` 返回可选 key、版本、描述和指纹。技能使用 `包/技能`，角色使用 `包/技能/角色`。可加 query 过滤。使用 `plans=true` 只查看本项目以往方案的名称和版本，最多检查 512 个目录项，截断时 partial 为真。
- `export_preview` 不写盘。指定 name、displayName、version 和 select，检查返回的 included、addedDependencies、dependencies、files、requirements、changes、sha256 和目标路径。复用方案时给出 name、previousVersion 和新 version，省略 select 与 displayName。将重新解析当前版本的依赖，diff 列出条目增删和内容指纹变化。旧包保留。
- `export_apply` 需要明确批准的 input、previewId、expiresAt 和 confirm=true。十分钟内有效。重新核验相同项目、来源、版本、授权和文件摘要。过期或变更请重新预览。已有目录不覆盖，改用新版本。
- 三项均需传真实项目根目录 root 和对应 projectId。可以单独分配工具，例如只开放清单与预览。预览与写入均不会自动启用新技能。

以三维质检助手为例，在 `export_preview` 的项目参数旁加上这些字段。

```json
{
  "name": "mesh-lab",
  "displayName": "三维模型质检助手",
  "version": "1.0.0",
  "select": [
    "turing-three-d/three-d-model-review",
    "turing-three-d/three-d-material-review",
    "turing-three-d/three-d-export-check"
  ]
}
```

## 分享边界

- 仅取核验过的已安装业务包，按当前项目的分配、单项排除、版本固定和本机审批过滤。仅包含已登记且从 SKILL.md 可达的 UTF-8 文件。项目覆盖规则、未发布草稿、知识库、私有素材、原系统的调度入口和用户目录均不作为来源。未选的历史角色和同目录其他模板不会随技能导出。
- 选择当前静态角色模板时自动纳入所属技能。引用额外技能请在文档正文或角色说明中显式写 `skill:turing-three-d/three-d-export-check` 或 `$turing-three-d:three-d-export-check`。递归去重并显示依赖关系，未授权的必要依赖会阻止生成。未知动态调用、未适配的 Turing 工具、缺失链接或同名冲突需要先调整原技能。不会从自然语言猜测未声明依赖。
- 在副本中转换已知的 Turing 引导语，保留内容里的授权边界，为角色绑定新插件及技能。外部软件、服务和许可证不会装入 ZIP。检查常见凭据、联系方式、机器路径和危险文件名，检查无法覆盖所有业务秘密和代码行为。分享前请人工审阅并在目标环境试用。
- ZIP 使用 UTF-8、STORE、固定顺序与时间戳。单个文件最多 1 MiB，合计最多 8 MiB、512 项。manifest.json 包含来源版本、指纹、依赖及文件校验值，不含项目路径和更新方案。用接收方另行获得的 SHA-256 核对整个 ZIP。

## 常见问题

| 提示 | 处理方法 |
| --- | --- |
| PROJECT_NOT_AUTHORIZED、PACKAGE_NOT_ASSIGNED、EXPORT_UNAVAILABLE | 在 Manager 核对本机授权、项目分配、安装来源、固定版本与开关。 |
| EXPORT_SELECTION_UNAVAILABLE、EXPORT_DEPENDENCY_UNAVAILABLE | 重新列可用条目。确认所选角色的所属技能及其他被引用技能都能分享。 |
| EXPORT_UNSUPPORTED_DEPENDENCY、EXPORT_LINK_INVALID | 检查引导指令、脚本导入、相对链接和未登记文件。 |
| SENSITIVE_CONTENT、LOCAL_PATH | 复查原始文件。去除敏感信息并重新发布可分享版本。 |
| EXPORT_STALE_PREVIEW、STALE_AUTHORIZATION | 重新核对范围后生成新预览。 |
| EXPORT_EXISTS、EXPORT_UNSAFE_OUTPUT | 改用新版本或检查输出目录中是否有链接或嵌套的其他项目。 |
| EXPORT_RECIPE_UNAVAILABLE | 确认在生成方案的同一个项目和目录中，并使用完整的旧版本号。 |

## 技术美术资料

Baker 与通用 TA 方法可以独立分享。接收方按自己的项目权限阅读，角色渲染方案只保留编号、资源目录和核对方法。附件需要另外取得。保持只读角色的限制。

材质写入、引擎开发、历史、恢复和角色装配依赖原项目、工程路径或源档案。独立导出清单会在 omissions 里标为 PROJECT_BOUND。它们和对应的装配 Agent 在完整 3D 包中使用。涉及工程的备份与恢复请核对 turingta-recovery 的范围，避免把项目快照放进独立分享包。
