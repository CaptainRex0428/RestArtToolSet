# 预览项目级关联

- 目标任务离开工具就无法完成，且存在已审核的便携发行件时，才考虑 required=true。缺少适用平台可能阻止标准安装。
- 只提高效率、需要人工配置、需要账号或仅提供参考资料时，用 required=false。手动项只在完整模式提示。
- 给 catalog_preview 传 projectId、root、action=attach、id、pluginId、required。改必需程度也用 attach。确认前列出受影响的包、来源、旧值和新值。
- 取消本地附加关联用 action=detach，传 id 和 pluginId，不传 required。不会隐藏业务包自带的工具，也不会影响已装文件或其他项目。

用户确定后，catalog_apply 原样复用请求，加 previewId、expiresAt 和 confirm=true。再查 catalog_status 的 bindings。解除已安装的项目引用另走 Manager。
