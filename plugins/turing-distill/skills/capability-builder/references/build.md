# Prepare an inactive candidate

Use distill_preview with projectId, root, action=candidate, id, paths, citations and candidate. Choose kind=skill for a reusable method or kind=agent for a separate responsibility. Provide a discriminating description and a concrete body. Use a lowercase hyphenated id. Candidate text must stand alone. Keep credentials, machine paths, raw chat and project-specific decisions out.

Review [the candidate checklist](test.md). The preview writes nothing. After explicit approval repeat the input with previewId, expiresAt and confirm=true in distill_apply. The artifact remains in the project's private local store outside the repository. Publishing, installing, assigning or adapting it are separate requests.

Only for an explicit contribution request, look up the exact id, version and sha256 in distill_search. Resolve the authorized rootIndex. For sync_contribution_preview supply projectId, destination and review with scope, tests and candidate containing id, version, sha256 and rootIndex. Omit ids. Identify any user-provided test statements as such. When using turing_contribution_preview also supply root, and allRoots=true only for an explicitly authorized multi-root review. Review the proposed diff without submitting anything.

## 把成熟方案带到下一个工程

在 candidate.solution 中传以下文本字段。优先使用已复测的版本，注明舍弃其它方案的原因。只传可分发的实现和必要说明，文件路径、行号与哈希由本机 citations 复核。

- parameters　输入、输出和可调参数
- steps　执行流程
- implementation　可复用实现
- test　验证方法和正反例
- result　已有结果与证据
- troubleshooting　故障、根因和修法
- boundary　适用边界
- source　来源、版本与复用条件

例如检查图标时，取 method-distiller 的双尺寸 PNG 纯函数，写清两份 Buffer 如何配对、尺寸与上限为何这样定、互换图片或改坏 CRC 时怎么恢复。不要把原图、项目路径或文件读取壳直接放进候选。实现传纯文本，不加围栏。

旧输入可省略 solution。review.missing 列出缺项。needs-review 只说明字段齐全，verified 始终为 false。未知写明未实测，不用占位话术冒充证据。独立复测后保留命令、版本、观察值和失败样例，再按原审批流程交接。
