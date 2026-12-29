# 业务包和配套工具安装说明

先确认用户需要哪个包。市场有 6 个基础插件和 9 个业务包，均可单独安装。以游戏原型为例，在市场点 Turing Gamer 旁的「＋」，再到 Manager 的「工程配置」选择项目，勾选「玩法设计」并保存，核对本机授权。已安装旧版 3D 的项目也要完成这一步。只需要说明时停在这里，不读取配置或发起安装。

给 manager_install_preview 传实际的 projectId、root、pluginId、mode 和 action=install。Turing MCP 的 turing_install_preview 也能做预览。只接受实际业务包 ID。玩法原型传 turing-gamer，模型检查传 turing-three-d。用 turing_pack_resolve 或 sync_pack_resolve 核对当前项目可用的技能，不能用安装成功代替授权。

| mode | 本次范围 |
|---|---|
| light | 只处理插件，保留原工具引用 |
| standard | 加上必需的便携工具 |
| full | 同时纳入可选工具及人工配置提示 |

例如 turing-three-d 在受支持的 Windows x64 设备上可预览 F3D。只想看哪些软件需人工配置时可预览 full。未绑定工具和开发目录时先核对 TOOLS_ROOT 与 DEV_ROOT。

逐项列出 pluginAction、版本、工具作者、来源、许可、目标、大小及摘要。向用户指出哪些项要下载、哪些只会复用。canApply 为 false 时先解释 blockers，计划有变动需重新预览。
