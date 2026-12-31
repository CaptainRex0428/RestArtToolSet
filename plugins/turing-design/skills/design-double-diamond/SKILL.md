---
name: design-double-diamond
description: "用双钻设计模型（Double Diamond）规划产品、服务流程、方案或项目计划。先界定值得解决的问题，再对比不同方案、试点交付，适合立项、范围收敛与多方协作。"
---

先用 `turing_pack_resolve` 或 `sync_pack_resolve` 核对当前项目的 `projectId`、准确的 `root` 和 `pluginId=turing-design`。仅在 `status=ready` 且 `items` 含 `design-double-diamond` 时继续，遵守生效的项目规则。不可核验时停下，告知用户到 Manager 检查分配和授权。只读取当前任务所需资料，成果默认留在本项目。

# 双钻设计模型

先说明这轮谁要决定什么、已有证据能支持到哪一步。沿用已确认的约束与研究。已定范围的排班或格式调整直接按原要求完成。

## 第一钻解决哪个问题

- 发现 Discover。追踪一条典型路径和一条例外路径，列出受影响的人、行为、等待、成本及竞争解释。区分观察、假设和资料缺口。
- 定义 Define。比较候选问题的影响、证据和可控性，选定优先人群、预期改变、边界和不做的事。说明什么证据会推翻定义。关键依据不足时，优先安排可逆的探索。

## 第二钻采用哪种办法

- 发展 Develop。提出机制不同的候选，与现状按同一尺度比较。保留被放弃的理由，优先试验最能改变选择的未知项。
- 交付 Deliver。做最小可检验版本，说明试点对象、成功信号、不可接受的副作用、回退办法和下一位决策者。根据证据扩大、改进或终止。若问题判断被推翻，回到第一钻。

Demo 用两句话交代问题取舍和方案取舍，再交付原型与试法。复杂项目用[两次决策记录与项目计划](references/decisions.md)，服务流程可读[交接试点示例](references/example.md)。需要深入用户观察时，可复用已授权的斯坦福设计思维产物。用户同时要求两种方法时，共用一份问题定义和测试记录。

方法来源见英国 Design Council 的 [The Double Diamond](https://www.designcouncil.org.uk/resources/the-double-diamond/) 与 [Framework for Innovation](https://www.designcouncil.org.uk/resources/framework-for-innovation/)。配套知识条目 `design-double-diamond-guide`。两次决策记录是本包建议。
