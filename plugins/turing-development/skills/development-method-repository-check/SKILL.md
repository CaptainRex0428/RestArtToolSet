---
name: development-method-repository-check
description: "仓库完整性检查。核对 Git 清单、未跟踪源码、缺失文件和悬空 import。"
---

先用 `turing_pack_resolve` 或 `sync_pack_resolve` 核对当前项目的 `projectId`、准确的 `root` 和 `pluginId=turing-development`。仅在 `status=ready` 且 `items` 含 `development-method-repository-check` 时继续，遵守生效的项目规则。不可核验时停下，告知用户到 Manager 检查分配和授权。只读取当前任务所需资料，成果默认留在本项目。

组合任务逐项核对授权，跳过未授权部分。把证据缺口和已验证的结果分开记录。

# 仓库完整性检查

换机、打包或排查模块丢失时，先记下仓库根目录和提交号。只在已授权的本地仓库读取文件名及源码里的依赖声明。

1. 用 git ls-files -z 取得 tracked，另用 git ls-files --others --exclude-standard -z 取得未跟踪项。把工作树实际存在的普通文件和发布清单分别交给 present 和 release。清单还要覆盖被忽略但应交付的文件。
2. 对每份源码提取静态相对导入，动态路径、别名和包依赖单列待查。按文件所在目录解析，区分工作树不存在和仅本机存在的依赖。
3. 按文件修复缺漏或导入，避免把临时产物和私有配置加入清单。在干净检出中重复检查并按项目脚本实际构建。

输入为只读快照。示例处理每行一个的常见字面量声明，仅按精确路径查找。别名、注释、跨行和扩展名推断需用对应语言解析器复查。不会执行导入、暂存或推送。

参照[仓库完整性检查](references/method.md)与[可运行的正反例](references/method-examples.md)核对结果。
