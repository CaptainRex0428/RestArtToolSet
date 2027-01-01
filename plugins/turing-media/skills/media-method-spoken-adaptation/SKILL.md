---
name: media-method-spoken-adaptation
description: "口播时长。试读语速、停顿和渠道改稿。按实际试读语速、停顿和不同渠道的时长限制调整口播结构，保留关键事实及限定条件。"
---

先用 `turing_pack_resolve` 或 `sync_pack_resolve` 核对当前项目的 `projectId`、准确的 `root` 和 `pluginId=turing-media`。仅在 `status=ready` 且 `items` 含 `media-method-spoken-adaptation` 时继续，遵守生效的项目规则。不可核验时停下，告知用户到 Manager 检查分配和授权。只读取当前任务所需资料，成果默认留在本项目。

组合任务逐项核对授权，只处理本次获准的部分。

# 核算口播时长并检查渠道变体

按实际试读语速、停顿和不同渠道的时长限制调整口播结构，保留关键事实及限定条件。

1. 给每个必须保留的事实、限定词组合和出处分配编号。若渠道不允许使用必要事实，暂停该版，先换选题或取得授权。
2. 每个版本分别填写 audience、opening、limit、pauses、units、claims 和 allowed。按受众调整开头、解释顺序和结束动作，不能仅替换渠道名称。用 spokenVariants 估算时间，找出缺失事实、未获准内容以及重复开头。
3. 超时时先删重复铺垫，再缩短例子。保留数字的适用条件和来源，禁止靠加速掩盖超时。用实际录制秒数 measured 复核，改稿后清空旧实测值并重新录制。

按[口播时长 · 试读语速、停顿和渠道改稿](references/method.md)核对输入、判据和恢复步骤。用[可运行的 JavaScript 正反例](references/method-examples.md)复查边界。把缺少证据的部分列为待核，不自动发布或更改配置。
