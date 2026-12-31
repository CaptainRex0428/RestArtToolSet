# 从项目中提取独立方案

索引用来定位正文。蒸馏要理清层次，保留可迁移的细节。按“成果类型 → 领域 → 对象 → 方案编号 → 版本”查找。先用短主题查 `turing_search`，核对 `results.solutions` 与 `results.hub` 的可用性和命中，再按编号查看完整实现。没有访问权限时说清缺了哪份证据，仅处理已获准的输入。

## 选出需要独立保留的方案

1. 指明目标、受众、适用条件和失败边界。同一渲染目标下，固定光斑与跟随视角的球面高光可以并存。按画面要求、可用输入、性能和验证条件比较，分别编号。内容与证据完全相同时复用原编号。修订同一实现时追加版本。
2. 将项目路径、内部对象名和私有配置换成明确的输入、单位与接口。保留可复用实现、参数、推导、依赖版本、测试、负例、局限、回退方法。不能再分发的源码留在授权项目，标注可用范围，重新实现允许复用的部分。不得把未实测写成验证通过。
3. 原始文件与位置通过 `paths`、`citations` 留在项目私有索引。方案正文应能在另一工程读懂，不能依赖原项目中的文件、隐含变量或登录状态。架构用带方向和边界的图，规范用独立条目，故障保留复现、根因、修法和回归证据。
4. 需要技能、智能体或知识文章时，分别建候选、索引和审批记录。用编号标明关联。技能中可内联一段 `candidate.solution`，独立实现另走 `action=solution`。

## 在授权项目中留存

给 `distill_preview` 传 `root`、`projectId`、`action=solution`、小写编号 `id=eye-001`、选定的 `paths` 和 `solution`。顶层编号与方案编号忽略大小写后相同。下面的字段缺一不可。

- `solution.manifest` 是方案卡。填 `schema=1`、`id=EYE-001`、`version=1`、`domain=rendering`、`object=Eye`、`skillId=turing-three-d`、`title`、`goal`、`origin`、`license`、`verification`。特性 `features`、前提 `requirements`、取舍 `tradeoffs` 分别用字符串数组。私有候选把实现写在正文，`resources` 用空数组。
- `solution` 中另填原理 `principle`、参数 `parameters`、步骤 `steps`、完整实现 `implementation`、测试 `test`、观察结果 `result`、排障 `troubleshooting`、边界 `boundary`、来源和复用条件 `source`、回退 `rollback`。按原文传纯文本，代码围栏由生成器添加。
- 复核预览中的两份文件及 `index`。用户明确批准后，带原参数、`previewId`、`expiresAt` 和 `confirm=true` 交给 `distill_apply`。用 `distill_search` 按目标、特性或编号查找，再传当前 `select={id,version,sha256}` 与 `purpose=solution` 核对全文和清单。证据失效先复查。最近一次保存按原有 rollback 流程撤回。不会整理项目文件、安装、上传或调用 Catalog。

## 分层验收

- [ ] 每份成果均从索引命中正确编号、类型、版本和内容指纹。检索摘要不能取代全文。缺项、文件被改、同版冲突、引用断开都要先解决。
- [ ] 在隔离项目按说明复测正例、边界和回退。区分提交者提供的结果与独立复验。复测未完成只保留候选。
- [ ] 发布到插件需另行审查权限和许可。自动发布仅支持已启用技能下的无附件方案。用 `turing_plugin_publish` 指定 `select` 和目标版本。工具把获批版本的两份文件放在包内 `solutions/rendering/Eye/EYE-001/`，与 `skills`、`agents` 同级的是 `solutions`。维护者手工整理时可再加入已审查的文本附件，逐个登记到 `resources`，重新生成并核对 `solutions-index.json`。不把私有索引和原始路径随包分发。
