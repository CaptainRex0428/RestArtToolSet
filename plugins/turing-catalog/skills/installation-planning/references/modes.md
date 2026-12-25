# 先看一份安装计划

给 manager_install_preview 传实际的 projectId、root、pluginId、mode 和 action=install。Turing MCP 的 turing_install_preview 也能做预览。只接受实际业务包 ID。

| mode | 本次范围 |
|---|---|
| light | 只处理插件，保留原工具引用 |
| standard | 加上必需的便携工具 |
| full | 同时纳入可选工具及人工配置提示 |

例如 turing-three-d 在受支持的 Windows x64 设备上可预览 F3D。只想看哪些软件需人工配置时可预览 full。未绑定工具和开发目录时先核对 TOOLS_ROOT 与 DEV_ROOT。

逐项列出 pluginAction、版本、工具作者、来源、许可、目标、大小及摘要。向用户指出哪些项要下载、哪些只会复用。canApply 为 false 时先解释 blockers，计划有变动需重新预览。
