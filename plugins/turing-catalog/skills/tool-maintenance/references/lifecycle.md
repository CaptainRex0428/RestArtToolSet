# 目录和安装分开回退

- 升级自收录项。查原记录的 fingerprint 和绑定。向 catalog_preview 提交 action=replace、previous=原指纹、record=新记录。更新会清除原审核及关联，需要重新审核、关联并在 Manager 预览。旧版目录保留。
- 取消后续随包安装。先对每个包预览 Catalog 的 detach。绑定全部解除后才可用 retire。原生插件和用户文件保留。
- 撤销上一笔目录编辑。检查 canRollback，预览 Catalog 的 rollback 并核对差异。范围是该项目上一次目录变更。
- 只解除已安装的工具引用。用 manager_install_preview 传 pluginId 和 action=detach。回退该项目该包的上一笔引用变动则用 action=rollback。共享文件保留，只有本次新增且独占的托管工具才可能移入隔离目录。

每次把项目、差异和保留项列给用户。确认后用相应服务的 apply 复用原输入、previewId、expiresAt，增加 confirm=true。执行后复查状态。
