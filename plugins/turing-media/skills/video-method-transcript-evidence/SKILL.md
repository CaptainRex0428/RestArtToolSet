---
name: video-method-transcript-evidence
description: "字幕时间码。视频转写、录音校对和逐字证据。为获准处理的视频建立可追溯逐段记录。优先选校准过的字幕，保留转写缺口和无语音时段，区分原话与概括。"
---

先用 `turing_pack_resolve` 或 `sync_pack_resolve` 核对当前项目的 `projectId`、准确的 `root` 和 `pluginId=turing-media`。仅在 `status=ready` 且 `items` 含 `video-method-transcript-evidence` 时继续，遵守生效的项目规则。不可核验时停下，告知用户到 Manager 检查分配和授权。只读取当前任务所需资料，成果默认留在本项目。

组合任务逐项核对授权，只处理本次获准的部分。

# 从字幕和录音整理时间码证据

为获准处理的视频建立可追溯逐段记录。优先选校准过的字幕，保留转写缺口和无语音时段，区分原话与概括。

1. 抽查片头、中段、片尾。将字幕时基与音轨对齐。发现偏移先修正并复查，无法对齐的段落不得标为字幕可靠。
2. 对有语音片段优先取已复听并确认同步的 caption，缺失时才用已获准并人工核听过的 transcript。两种记录都未核实或相互矛盾时标为待查。无语音片段不得据字幕补出原话。
3. 将每段起止时间、语音状态、两路记录及冲突标记传给 transcriptEvidence。片段必须覆盖所选完整范围，不允许时间重叠或跳空。多说话人重叠时先切成共同时间窗，标记无法分辨的区间。

按[字幕时间码 · 视频转写、录音校对和逐字证据](references/method.md)核对输入、判据和恢复步骤。用[可运行的 JavaScript 正反例](references/method-examples.md)复查边界。把缺少证据的部分列为待核，不自动发布或更改配置。
