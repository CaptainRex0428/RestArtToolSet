# 脱离原工程的恢复流程

## 备份

portable.py 默认处理当前 turing-three-d 安装包，包含技能、独立角色模板、5 份渲染方案、资源和元数据。需要恢复旧项目时在 inventory、check、pack 后提供 --project 指向含四个原始技能、TA-Rex Agent 及关联渲染资料的工程。项目备份与插件备份分开保存。不要将本机项目备份上传。

```powershell
py -3 -B scripts/portable.py inventory
py -3 -B scripts/portable.py check
py -3 -B scripts/portable.py pack <new.zip>
py -3 -B scripts/portable.py verify <new.zip>
py -3 -B scripts/portable.py restore <new.zip> <unused-folder> --sha256 <approved-sha256>
```

将打包时的摘要另存于可信位置。恢复使用该摘要，不要用待恢复的不明包自行提供的值代替。解压前检查文件名、成员数、总大小、内容索引、摘要和链接。恢复到全新路径，核对原件、权限差异和兼容版本后再由 Manager 执行安装。回退使用前版包在另一新目录复验，保留当前用户修改。不要把 .codex、用户授权、密码库或配置目录整体加入备份。

## 原有脚本

ta_rex.py 保留原工程工作流 inventory、check、pack、verify、install、sync。必须显式指定原工程根、UE 根及相关工作区，不能把插件安装目录当作项目。sync_experience.py 是本机项目采集实现，只有用户明确指定经验采集和准确范围时才按目标项目授权使用。合成回归使用 validate_sync.py。已采集不等于完成语义复核。validate_distribution.py 在临时工程检查旧版 ZIP、拒绝覆盖、增量升级和内容恢复。

legacy 中的发行、安装、旧版任务脚本、Agent 定义及导出器作为文本存档。历史计划、会话授权、定时任务和发布设置不会被激活。Turing 资产与外部 Editor 的连接权限由当前工程核对，未迁移机器绑定或凭据。
