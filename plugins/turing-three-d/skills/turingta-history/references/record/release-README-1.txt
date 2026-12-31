
===== README.md =====
# TA-Rex

Rex 的技术美术专家、Codex skills / agent 和可迁移开发经验库。

本仓库是 **公开知识发行版**：包含 TA-Rex、Toon Development、UE Substrate、UE Material Agent 四个技能、独立 agent 定义，以及从工程历史复核的开发经验。它不是 Unreal Engine 插件，不包含引擎实现、生产资产、原始聊天或认证数据。

## 安装

从 Releases 下载 `ta-rex-<version>.zip` 和对应 `.sha256`，先核对 ZIP 校验值。Python 3.11+：

```powershell
python scripts/release.py verify <downloaded-zip>
python scripts/install.py --archive <downloaded-zip> --target-root <ProjectRoot>
```

安装器会先校验完整清单，再把技能放入 `.agents/skills`、agent 放入 `.codex/agents`。它只补缺失文件，跳过相同内容，遇到不同内容停止；不会删除已有记忆，也不会自动修改项目规则。升级前保留旧版和本地定制，按差异合并，不强制覆盖。

也可以将本 Git 仓库添加为 Codex 插件 marketplace；根目录的 `.agents/plugins/marketplace.json` 指向本仓库插件。插件加载与文件恢复是两层：安装后在新聊天确认技能被发现；独立 agent 需通过项目安装方式注册。

## 从哪里继续开发

- [角色渲染交接手册与五景别实拍](https://github.com/CaptainRex0428/CodexPlugin-TA-Rex/blob/main/handbooks/character-rendering/index.md) · 整体、头发、皮肤与眼睛共七篇，含引擎截图、GIF、MP4 与离线阅读器。完整图文媒体随 Git 仓库提供。
- [完整 Toon NPR/PBR 混合角色渲染经验：算法、源码、历史与迁移](skills/toon-development/references/toon-npr-pbr/README.md)
- [恢复状态与当前事实](docs/memories/recovery-2026-11-13.md)
- [Eye / Skin 恢复经验](skills/toon-development/references/recovery-2026-11-13-eye-skin-memory.md)
- [Hair / Translation 恢复经验](skills/toon-development/references/recovery-2026-11-13-hair-translation-memory.md)
- [完整经验索引](skills/ta-rex/references/index.md)
- [每周维护](docs/weekly-maintenance.md)
- [打包与发布](docs/release-workflow.md)

旧经验保留日期及失败原因；当前源码和用户后续纠正优先。尤其不要把历史阴影修复提交当成当前分支已包含，原生轮廓发影已有2026-11-17的正常构建和Role001双视角运行记录；多角色、性能及后续工作树变化仍需独立验收，11/13尚未实现的记录仅是历史。

## 维护与防丢失

仓库提交保存可审查历史；每个 Release 附带确定性 ZIP、SHA-256 和逐文件 manifest。每周由授权的本机任务读取本地工程经验，有实际语义更新才递增补丁版本、提交和推送；GitHub Actions 校验后发布。缺失技能或大量缩水时停止，禁止把误删同步成“清理”。失败留下本地日志和未提交内容，不覆盖已发布 tag 或资产。

本地完整恢复版 1.1.0 含 13 个技能及项目集成，不能直接当作本仓库的公开 Release；完整恢复备份与公开知识版分别保存。发布公开版不意味着丢弃本地 UI、媒体和项目工具技能。

本仓库不授予 Unreal Engine 或其他第三方内容的许可；没有声明未知归属内容为 MIT。目标工程的源码、工具、宿主付费技能和媒体服务应分别取得并配置。

格式依据：[官方插件打包文档](https://developers.openai.com/plugins/build/plugins)；自动维护使用 [Codex 非交互模式](https://learn.chatgpt.com/docs/non-interactive-mode)。

2026-11-17补充审计：[角色开发覆盖清单](skills/toon-development/references/toon-npr-pbr/10-coverage-audit.md)。补齐Eye六篇、NPR阴影专题、光平衡配置及VSM逐组件bias；公开知识和私有源码证据分开保存。

头发独立方案：[Hair-based Substrate ToonHairCard九章](skills/toon-development/references/toonhair-substrate/README.md)，包含散射、作者法线、AO、消费者、阴影与旧插件退役后的迁移合同。

