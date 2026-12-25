# 安装与回退

1. 核对已关联的项目编号和本机目录。用户要求看界面时，用 manager_open 打开 projects。项目的安装授权和包内技能授权分别管理。安装不会启用其他项目，也不会替用户勾选技能。
2. 有明确目标和安装权限时，调用 manager_install_preview，传 projectId、root、pluginId。pluginId 是市场列出的实体功能包。不要用方向简称替代，例如网站方向属于 turing-development。不要根据名称猜项目或补装其他插件。
3. 安装用 action=install。mode=light 只装插件，standard 含必需工具，full 还检查可选工具。默认 standard。逐项说明来源、作者、许可、版本、工具位置、下载大小和 SHA-256、引用数量、跳过或人工处理项。明确区分复用、安装和待核验。canApply 为 false 时只说明阻塞原因。
4. 用户确认同一份预览后才能用 manager_install_apply，保留原输入，附上本次 previewId、expiresAt、confirm=true。turing_install_preview 返回的 input 要原样使用，确认字段取自 preview。预览过期或依赖变化后重新核对。失败时检查已完成的步骤，不自动重试。
5. action=detach 只解除本目录对工具的引用。action=rollback 回退上次工具引用变更，可能把新装的独占工具移入隔离目录。按同样的预览确认流程操作，不卸载 Codex 插件，不删除用户已有工具。
