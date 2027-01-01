# Turing Development · 工程与开发

在插件市场安装并启用 Development 后，写代码、修错、重构或审查代码时，Codex 可以直接选用[通用开发规范](skills/turing-development/SKILL.md)。无需绑定项目或逐项勾选。规范只提供方法，不授予项目访问权。它参考 [Ponytail v5.4.0](skills/turing-development/references/origin.md)，不安装原版脚本或命令。

若已启用并信任 Turing MCP 的提交提示钩子，匹配的开发任务还会收到一条固定提醒。专门技能优先。已有 Ponytail 时只用一份。可在本次请求中说「跳过通用开发规范」。要全局停用，在插件设置中关闭 Development，本包的其他技能也会一并停用。

| 方向 | 标准入口 ID |
| --- | --- |
| 通用开发规范 | `turing-development` |
| Web 开发 | `turing-web` |
| AI Engineering | `turing-ai-engineering` |
| 自动化 | `turing-automation` |
| TuringEngineer 引擎开发 | `turing-engine-development` |

除通用开发规范外，先在 Manager 为当前项目分配并授权所需技能。下方三项检查方法也可以单独分配。获准开发网页后，如需网站本地验收，请另行确认项目已获准使用验收方法。

## 0.6.0 新增的三个入口

假设你要做一个作品详情页，数据由本地工具提供，还要批量导入作品。可以按任务选用以下入口。

- [Web 开发](skills/turing-web/references/example.md)处理页面切换。用户已经点开第二件作品，第一件作品的请求才返回。示例检查旧结果会不会盖住新页面或新错误提示。
- [AI 工程](skills/turing-ai-engineering/references/example.md)检查工具调用。示例只允许读取指定作品，拒绝多余字段。撤销授权后，即使有缓存也不能再读。
- [流程自动化](skills/turing-automation/references/example.md)处理批量导入。示例区分写入前失败和写入后丢失回执。前者可重新计划，后者要先核对目标记录。

三个示例都用内存数据在本地验证。接入真实服务、计费或发布前，仍需核对相应授权。

## UE 材质参数翻译

在 Manager 为项目启用 TuringEngineer 引擎开发。需要移植时，查看[接入步骤](skills/turing-engine-development/references/method.md)和[独立方案 UE-MATERIAL-LABEL-PORT-001](solutions/engineering/MaterialParameter/UE-MATERIAL-LABEL-PORT-001/SOLUTION.md)。

在参数的 Translation 中填入「粗糙度」，实例显示为 `Roughness - 粗糙度`。编译和运行时继续使用 `Roughness`。独立示例验证了标签和键的传递，目标工程仍需完成编译、界面、持久化与 cook 验证。

## 0.4.0 的使用场景

- [工程接入自检](skills/turing-development/references/environment-evidence.md)。换机或首次接入时，分开核对登记、安装和运行证据。只有目录还不能确认工具可用。

## 0.5.0 的检查方法

- [仓库完整性检查](skills/development-method-repository-check/references/method.md)。换一台电脑还能构建吗？对照 Git 和发布清单，找出漏提交的源码、缺件和找不到目标的相对 import。
- [网站本地验收](skills/web-method-acceptance/references/method.md)。选定页面和视口后，可以只查布局、交互或性能。缺少同一版本的实测记录时，保留待验状态。
- [AI 分段计费审批](skills/ai-engineering-method-stage-approval/references/method.md)。逐段对照审批记录，算清剩余额度，检查授权是否过期、请求是否重复，以及能否直接复用已有结果。

### 网站验收的只读角色

使用 `web-acceptance-reviewer` 前，先核对配套版本。Sync、MCP、Manager 分别需要 0.14.4、0.8.4、0.16.6 或配套的更新版本。旧版宿主无法识别这个只读角色。请先更新三个基础包，再升级 Development。

如果项目已分配 Development，继续使用旧版 Sync 可能报 `SKILL_INDEX_INVALID`，跨包搜索和任务路由会暂时不可用。更新后，到 Manager 确认当前项目已获准使用网站本地验收。

如果只查性能，请提供目标版本、页面、视口、耗时样本和预算。角色只读已有材料，缺少实测记录时会列出需要补测的页面。Export 0.1.3 可单独导出网站验收方法和示例，导出包不含这个角色。
